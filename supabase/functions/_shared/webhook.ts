import { crearBaseCobro, crearClienteBase } from './base.ts';
import { aplicarCobro, consultarPreapproval, type ContextoCobro } from './cobros.ts';
import { leerConfigWebhook, type ConfigWebhook } from './config.ts';
import { describirError, ErrorConfig, ErrorRed } from './errores.ts';
import { verificarFirma } from './firma.ts';
import { crearPresupuesto, leerCuerpoLimitado, respuestaJson, type Presupuesto } from './http.ts';
import { crearClienteMp, describirFormaPago, idMpValido, leerCuota, leerPago, type PagoMp } from './mercadopago.ts';
import type { Dependencias, Modo, Tiempos } from './tipos.ts';

// Función `mp-webhook` (sin sesión): recibe los avisos de Mercado Pago.
//
// Regla de oro: el aviso NO es un dato, es solo un «mirá este id». Se verifica la firma, y
// después todo (estado, monto, fechas) se vuelve a consultar a Mercado Pago con nuestro
// token. La base aplica los hechos de forma idempotente, así que repetir un aviso no suma dos veces.
//
// Respuestas: 200 = listo o no hay nada que hacer (incluye lo ajeno); 401 = firma mala;
// 400 = falta el id firmado; 500 = falla transitoria o inconsistencia: que Mercado Pago reintente.

const TIEMPOS: Tiempos = { porLlamadaMs: 5000, totalMs: 20_000, pausa404Ms: 3000, intentos404: 4 };
const MAX_CUERPO = 16 * 1024;
const TIPOS = ['subscription_preapproval', 'subscription_authorized_payment', 'payment'] as const;
type Tipo = (typeof TIPOS)[number];

interface Ctx extends ContextoCobro {
  cfg: ConfigWebhook;
  presupuesto: Presupuesto;
  tiempos: Tiempos;
  dormir: (ms: number) => Promise<void>;
}

const ok = () => respuestaJson(200, { ok: true });
const falla = (estado: number) => respuestaJson(estado, { ok: false });

export async function manejarWebhook(req: Request, deps: Dependencias): Promise<Response> {
  const { registrar } = deps;
  if (req.method !== 'POST') return respuestaJson(405, { ok: false }, { allow: 'POST' });

  let cfg: ConfigWebhook;
  try {
    cfg = leerConfigWebhook(deps.leerEntorno);
  } catch (e) {
    registrar('webhook_config_invalida', { nivel: 'error', ...(e instanceof ErrorConfig ? { variable: e.variable } : {}) });
    return falla(500);
  }

  const url = new URL(req.url);
  const dataId = url.searchParams.get('data.id');

  // 1) La firma, ANTES de cualquier pedido a la base o a Mercado Pago.
  const firmaOk = await verificarFirma({
    secreto: cfg.mpWebhookSecret,
    xSignature: req.headers.get('x-signature'),
    xRequestId: req.headers.get('x-request-id'),
    dataId,
  });
  if (!firmaOk) {
    registrar('webhook_firma_invalida', { con_firma: req.headers.has('x-signature') });
    return falla(401);
  }

  // 2) Solo se usa el id FIRMADO (el de la URL), en minúsculas como en el manifiesto.
  if (!dataId) {
    registrar('webhook_sin_id', { nivel: 'error', tipo: url.searchParams.get('type') ?? url.searchParams.get('topic') });
    return falla(400);
  }
  const id = dataId.toLowerCase();

  // 3) El tipo NO está firmado: solo decide qué se consulta (siempre con el id firmado).
  let tipo = url.searchParams.get('type') ?? url.searchParams.get('topic');
  if (!tipo) {
    const c = await leerCuerpoLimitado(req, MAX_CUERPO);
    if (c.ok) {
      try {
        const j: unknown = JSON.parse(c.texto);
        if (typeof j === 'object' && j !== null && typeof (j as { type?: unknown }).type === 'string') {
          tipo = (j as { type: string }).type;
        }
      } catch {
        tipo = null;
      }
    }
  }
  if (!tipo || !(TIPOS as readonly string[]).includes(tipo)) {
    registrar('webhook_tipo_ignorado', { tipo: tipo?.slice(0, 60) ?? null });
    return ok();
  }
  if (!idMpValido(id)) {
    registrar('webhook_id_invalido', { nivel: 'error', tipo });
    return ok();
  }

  const tiempos: Tiempos = { ...TIEMPOS, ...deps.tiempos };
  const presupuesto = crearPresupuesto(deps.ahora, tiempos.totalMs, tiempos.porLlamadaMs);
  const ctx: Ctx = {
    cfg,
    presupuesto,
    tiempos,
    dormir: deps.dormir,
    registrar,
    mp: crearClienteMp(cfg.mpAccessToken, deps.fetch, presupuesto),
    base: crearBaseCobro(crearClienteBase(cfg, deps.fetch, presupuesto)),
  };

  try {
    const resultado = await procesar(ctx, tipo as Tipo, id);
    registrar('webhook_ok', { tipo, id, resultado });
    return ok();
  } catch (e) {
    // Transitorio o inconsistencia nuestra: 500 para que Mercado Pago reintente.
    registrar('webhook_fallo', { nivel: 'error', tipo, id, ...describirError(e) });
    return falla(500);
  }
}

async function procesar(ctx: Ctx, tipo: Tipo, id: string): Promise<string> {
  if (tipo === 'subscription_preapproval') return procesarCobro(ctx, id);
  if (tipo === 'subscription_authorized_payment') return procesarCuota(ctx, id);
  return procesarPago(ctx, id, null, 'aviso');
}

// ---- subscription_preapproval ----

async function procesarCobro(ctx: Ctx, id: string): Promise<string> {
  const c = await consultarPreapproval(ctx, id);
  if (c.tipo === 'no_existe') {
    // Un aviso firmado de un id que Mercado Pago no conoce (por ejemplo una simulación del panel
    // o un débito de otro ambiente) no va a mejorar solo: 200 y se deja registro.
    ctx.registrar('cobro_no_encontrado', { nivel: 'error', cobro_id: id });
    return 'ignorado_no_existe';
  }
  if (c.tipo === 'invalido') {
    ctx.registrar('cobro_respuesta_invalida', { nivel: 'error', cobro_id: id });
    return 'ignorado_invalido';
  }
  const res = await aplicarCobro(ctx, c.pre);
  return res === null ? 'ignorado_sin_plan' : res.resultado;
}

// ---- subscription_authorized_payment ----

async function procesarCuota(ctx: Ctx, id: string): Promise<string> {
  // La cuota puede tardar un poco en existir: 404 se reintenta unas veces, mientras alcance el tiempo.
  let r = await ctx.mp.solicitar('GET', `/authorized_payments/${id}`);
  for (let n = 1; r.estado === 404 && n < ctx.tiempos.intentos404; n++) {
    if (ctx.presupuesto.restante() < ctx.tiempos.pausa404Ms + 2 * ctx.tiempos.porLlamadaMs) break;
    await ctx.dormir(ctx.tiempos.pausa404Ms);
    r = await ctx.mp.solicitar('GET', `/authorized_payments/${id}`);
  }
  if (r.estado === 404) {
    // Sin respuesta definitiva: 500 y Mercado Pago vuelve a avisar en 15 minutos.
    ctx.registrar('cuota_404', { nivel: 'error', cuota_id: id });
    throw new ErrorRed('mp', 404, 'cuota_404');
  }
  const cuota = r.estado === 200 ? leerCuota(r.cuerpo, id) : null;
  if (!cuota) {
    ctx.registrar('cuota_invalida', { nivel: 'error', cuota_id: id, http: r.estado });
    return 'ignorado_invalido';
  }
  // «processed» NO significa pagado, y la cuota no trae el estado real del pago: se mira el
  // pago. Sin pago todavía (scheduled / recycling), no hay nada que sumar.
  if (cuota.pagoId === null) {
    ctx.registrar('cuota_sin_pago', { cuota_id: id, estado_cuota: cuota.status.slice(0, 30) });
    return 'sin_pago';
  }
  return procesarPago(ctx, cuota.pagoId, cuota.preapprovalId, 'cuota');
}

// ---- payment (y el pago de una cuota) ----

function modoDelPago(live: boolean, mpModo: Modo): Modo {
  // «real» solo si el pago es real Y las credenciales cargadas son reales; todo lo demás es prueba.
  return live && mpModo === 'real' ? 'real' : 'prueba';
}

async function procesarPago(ctx: Ctx, pagoId: string, preapprovalDeCuota: string | null, origen: 'aviso' | 'cuota'): Promise<string> {
  if (!idMpValido(pagoId)) return 'ignorado_invalido';
  const r = await ctx.mp.solicitar('GET', `/v1/payments/${pagoId}`);
  if (r.estado === 404) {
    if (origen === 'cuota') throw new ErrorRed('mp', 404, 'pago_404'); // la cuota dice que existe: reintentar
    ctx.registrar('pago_no_encontrado', { nivel: 'error', pago_id: pagoId });
    return 'ignorado_no_existe';
  }
  const pago = r.estado === 200 ? leerPago(r.cuerpo, pagoId) : null;
  if (!pago) {
    ctx.registrar('pago_invalido', { nivel: 'error', pago_id: pagoId, http: r.estado });
    return 'ignorado_invalido';
  }
  const cobroId = preapprovalDeCuota ?? pago.preapprovalId;
  if (cobroId === null) {
    // DIAGNÓSTICO TEMPORAL: ver describirFormaPago.
    ctx.registrar('pago_sin_cobro_forma', { pago_id: pago.id, estado: pago.status, ...describirFormaPago(r.cuerpo) });
    // Un pago aprobado sin suscripción puede ser plata nuestra que no supimos reconocer.
    if (pago.status === 'approved') ctx.registrar('pago_aprobado_sin_cobro', { nivel: 'error', pago_id: pago.id });
    return 'ignorado_no_es_suscripcion';
  }

  let res = await registrarPago(ctx, pago, cobroId);

  if (res.resultado === 'cobro_desconocido') {
    // El débito todavía no está en la base: se consulta, se anota y se reintenta UNA vez.
    const c = await consultarPreapproval(ctx, cobroId);
    if (c.tipo !== 'ok') {
      ctx.registrar('pago_cobro_no_legible', { nivel: 'error', pago_id: pago.id, cobro_id: cobroId, consulta: c.tipo });
      // Ilegible no es lo mismo que ajeno: puede ser un pago nuestro, así que se reintenta.
      if (c.tipo === 'invalido') throw new ErrorRed('mp', 0, 'cobro_ilegible');
      return 'ignorado_cobro_ajeno';
    }
    const anotado = await aplicarCobro(ctx, c.pre);
    if (anotado === null || anotado.resultado === 'plan_desconocido') return 'ignorado_plan_ajeno';
    res = await registrarPago(ctx, pago, cobroId);
    if (res.resultado === 'cobro_desconocido') {
      ctx.registrar('pago_cobro_sigue_desconocido', { nivel: 'error', pago_id: pago.id, cobro_id: cobroId });
      throw new ErrorRed('base', 200, 'cobro_desconocido');
    }
  }

  if (res.resultado === 'no_suma' && res.motivo === 'cuenta_inexistente') {
    // Pagó y la cuenta ya no existe: no hay a quién sumarle, y el débito no debe seguir cobrando.
    const c = await consultarPreapproval(ctx, cobroId);
    if (c.tipo === 'no_existe') ctx.registrar('cuenta_inexistente_cobro_404', { nivel: 'error', cobro_id: cobroId, pago_id: pago.id });
    else if (c.tipo === 'invalido') throw new ErrorRed('mp', 0, 'cobro_ilegible');
    else await aplicarCobro(ctx, c.pre);
  }

  if (pago.status === 'approved' && !res.sumoMes) {
    ctx.registrar('pago_aprobado_sin_sumar', {
      nivel: 'error',
      pago_id: pago.id,
      cobro_id: cobroId,
      resultado: res.resultado,
      motivo: res.motivo,
    });
  }
  return res.resultado;
}

function registrarPago(ctx: Ctx, pago: PagoMp, cobroId: string) {
  return ctx.base.registrarPago({
    pagoId: pago.id,
    cobroId,
    monto: pago.monto,
    moneda: pago.moneda,
    estado: pago.status,
    modo: modoDelPago(pago.liveMode, ctx.cfg.mpModo),
    modificado: pago.modificado,
    pagadoAt: pago.pagadoAt,
  });
}

