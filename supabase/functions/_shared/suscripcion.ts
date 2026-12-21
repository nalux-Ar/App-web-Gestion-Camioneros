import { crearBaseCobro, crearClienteBase, type BaseCobro } from './base.ts';
import { cancelarEnMp } from './cobros.ts';
import { leerConfigSuscripcion, type ConfigSuscripcion } from './config.ts';
import { enlaceMercadoPago } from './enlaces.ts';
import { describirError, ErrorBase, ErrorConfig, ErrorRed } from './errores.ts';
import { crearPresupuesto, esObjeto, leerCuerpoLimitado, pedir, respuestaJson, type Presupuesto } from './http.ts';
import { crearClienteMp, idMpValido, leerMonto, type ClienteMp } from './mercadopago.ts';
import type { Dependencias, Modo, Registrar, Tiempos } from './tipos.ts';

// Función `suscripcion` (con sesión): la persona pide pagar con cobro automático («crear»)
// o cancelarlo («cancelar»). El navegador solo manda la acción; cuenta, monto, plan y modo
// salen SIEMPRE de la sesión y de la base.
//
// Contrato (la pantalla traduce los `codigo`):
//   POST  { accion: 'crear' }     -> 200 { enlace }        (https, host de Mercado Pago)
//   POST  { accion: 'cancelar' }  -> 200 { cancelada: boolean }  (false = no había nada vivo)
//   error -> { codigo, mensaje } con estos códigos estables:
//     sin_sesion 401 · origen_no_permitido 403 · metodo_no_permitido 405 · solicitud_invalida 400
//     sin_cuenta 404 · cobro_vivo 409 · cobro_apagado 503 · cobro_en_prueba 423
//     no_disponible 503 · mercado_pago_no_responde 502 · no_se_pudo_cancelar 502 · error_interno 500

const TIEMPOS: Tiempos = { porLlamadaMs: 10_000, totalMs: 45_000, pausa404Ms: 0, intentos404: 0 };
const MAX_CUERPO = 2 * 1024;
// Las que manda el SDK de Supabase (una prueba las compara con node_modules/@supabase/supabase-js/dist/cors.mjs).
export const CABECERAS_PERMITIDAS = 'authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage';
const MAX_VUELTAS_CANCELAR = 5;
const RAZON_PLAN = 'Elan, suscripción mensual';

const MENSAJES: Record<string, string> = {
  sin_sesion: 'Tu sesión venció. Vuelve a iniciar sesión.',
  origen_no_permitido: 'No se pudo completar la solicitud.',
  metodo_no_permitido: 'No se pudo completar la solicitud.',
  solicitud_invalida: 'No se pudo completar la solicitud.',
  sin_cuenta: 'No encontramos tu cuenta.',
  cobro_vivo: 'Ya tienes un cobro automático activo.',
  cobro_apagado: 'El pago automático todavía no está disponible.',
  cobro_en_prueba: 'El pago automático todavía no está disponible.',
  no_disponible: 'El pago automático no está disponible en este momento. Inténtalo de nuevo en unos minutos.',
  mercado_pago_no_responde: 'Mercado Pago no respondió. Inténtalo de nuevo en unos minutos.',
  no_se_pudo_cancelar: 'No pudimos confirmar la cancelación. No se borró nada: inténtalo de nuevo y, si sigue igual, escríbenos.',
  error_interno: 'Algo salió mal de nuestro lado. Inténtalo de nuevo en unos minutos.',
};
const ESTADOS: Record<string, number> = {
  sin_sesion: 401,
  origen_no_permitido: 403,
  metodo_no_permitido: 405,
  solicitud_invalida: 400,
  sin_cuenta: 404,
  cobro_vivo: 409,
  cobro_apagado: 503,
  cobro_en_prueba: 423,
  no_disponible: 503,
  mercado_pago_no_responde: 502,
  no_se_pudo_cancelar: 502,
  error_interno: 500,
};

type Extra = Record<string, string>;

function error(codigo: string, extra?: Extra): Response {
  return respuestaJson(ESTADOS[codigo] ?? 500, { codigo, mensaje: MENSAJES[codigo] ?? MENSAJES.error_interno }, extra);
}

/** Cabeceras de CORS solo para un origen permitido (nunca `*`). */
function cabecerasCors(origen: string): Extra {
  return {
    'access-control-allow-origin': origen,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': CABECERAS_PERMITIDAS,
    'access-control-max-age': '600',
    vary: 'Origin',
  };
}

interface Ctx {
  cfg: ConfigSuscripcion;
  mp: ClienteMp;
  base: BaseCobro;
  registrar: Registrar;
  fetch: Dependencias['fetch'];
  presupuesto: Presupuesto;
}

export async function manejarSuscripcion(req: Request, deps: Dependencias): Promise<Response> {
  const { registrar } = deps;
  let cfg: ConfigSuscripcion;
  try {
    cfg = leerConfigSuscripcion(deps.leerEntorno);
  } catch (e) {
    registrar('suscripcion_config_invalida', { nivel: 'error', ...(e instanceof ErrorConfig ? { variable: e.variable } : {}) });
    return error('error_interno');
  }

  // CORS: un origen ajeno nunca recibe cabeceras de permiso. Sin cabecera Origin (llamadas
  // de servidor) se sigue: la identidad la da el token, no el origen.
  const origen = req.headers.get('origin');
  let cors: Extra = {};
  if (origen !== null) {
    if (!cfg.origenesPermitidos.includes(origen)) return error('origen_no_permitido');
    cors = cabecerasCors(origen);
  }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return error('metodo_no_permitido', { ...cors, allow: 'POST, OPTIONS' });

  const tiempos: Tiempos = { ...TIEMPOS, ...deps.tiempos };
  const presupuesto = crearPresupuesto(deps.ahora, tiempos.totalMs, tiempos.porLlamadaMs);
  const ctx: Ctx = {
    cfg,
    registrar,
    fetch: deps.fetch,
    presupuesto,
    mp: crearClienteMp(cfg.mpAccessToken, deps.fetch, presupuesto),
    base: crearBaseCobro(crearClienteBase(cfg, deps.fetch, presupuesto)),
  };

  try {
    return conCabeceras(await atender(req, ctx), cors);
  } catch (e) {
    registrar('suscripcion_fallo', { nivel: 'error', ...describirError(e) });
    if (e instanceof ErrorRed) return conCabeceras(error(e.origen === 'mp' ? 'mercado_pago_no_responde' : 'no_disponible'), cors);
    return conCabeceras(error('error_interno'), cors);
  }
}

function conCabeceras(r: Response, extra: Extra): Response {
  for (const [k, v] of Object.entries(extra)) r.headers.set(k, v);
  return r;
}

async function atender(req: Request, ctx: Ctx): Promise<Response> {
  const userId = await identificar(req, ctx);
  if (userId === null) return error('sin_sesion');

  const c = await leerCuerpoLimitado(req, MAX_CUERPO);
  if (!c.ok) return error('solicitud_invalida');
  let accion: unknown;
  try {
    const j: unknown = JSON.parse(c.texto);
    accion = esObjeto(j) ? j.accion : undefined;
  } catch {
    accion = undefined;
  }
  // Cualquier otro campo del cuerpo se ignora a propósito.
  if (accion === 'crear') return crear(ctx, userId);
  if (accion === 'cancelar') return cancelar(ctx, userId);
  return error('solicitud_invalida');
}

/**
 * Identidad: el user_id sale SOLO de Auth, con el token de la persona y la llave PUBLICABLE
 * en `apikey`. La llave secreta no pasa por acá.
 */
async function identificar(req: Request, ctx: Ctx): Promise<string | null> {
  const m = /^Bearer\s+(\S{1,4096})$/i.exec(req.headers.get('authorization') ?? '');
  if (!m) return null;
  const r = await pedir(
    ctx.fetch,
    'auth',
    `${ctx.cfg.supabaseUrl}/auth/v1/user`,
    { method: 'GET', headers: { apikey: ctx.cfg.llavePublicable, authorization: `Bearer ${m[1]}`, accept: 'application/json' } },
    ctx.presupuesto.plazo('auth'),
  );
  if (r.estado >= 500 || r.estado === 429) throw new ErrorRed('auth', r.estado, 'http');
  if (r.estado !== 200 || !esObjeto(r.cuerpo)) return null;
  const id = r.cuerpo.id;
  return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : null;
}

/** Errores de negocio de la base -> código estable. null = no es uno conocido. */
function codigoDeBase(e: unknown): string | null {
  if (!(e instanceof ErrorBase)) return null;
  const porMensaje: Record<string, string> = {
    sin_cuenta: 'sin_cuenta',
    cobro_apagado: 'cobro_apagado',
    cobro_en_prueba: 'cobro_en_prueba',
    cobro_vivo: 'cobro_vivo',
  };
  const porSqlstate: Record<string, string> = { PT404: 'sin_cuenta', PT503: 'cobro_apagado', PT423: 'cobro_en_prueba', PT409: 'cobro_vivo' };
  return (e.mensajeBase !== null ? porMensaje[e.mensajeBase] : undefined) ?? (e.codigoPg !== null ? porSqlstate[e.codigoPg] : undefined) ?? null;
}

// ---- crear ----

interface PlanMp {
  id: string;
  enlace: string | null;
  status: string;
  coincide: boolean;
}

function leerPlan(c: unknown, esperado: string, monto: number): PlanMp | null {
  if (!esObjeto(c) || c.id !== esperado || !esObjeto(c.auto_recurring)) return null;
  const ar = c.auto_recurring;
  const m = leerMonto(ar.transaction_amount);
  return {
    id: esperado,
    enlace: enlaceMercadoPago(c.init_point),
    status: typeof c.status === 'string' ? c.status : '',
    coincide: m !== null && Math.abs(m - monto) < 0.005 && ar.currency_id === 'ARS' && ar.frequency === 1 && ar.frequency_type === 'months',
  };
}

async function crear(ctx: Ctx, userId: string): Promise<Response> {
  let prep;
  try {
    prep = await ctx.base.preparar(userId);
    // El modo de la base y el de las credenciales cargadas tienen que ser el mismo.
    if (prep.modo !== ctx.cfg.mpModo) {
      ctx.registrar('modo_no_coincide', { nivel: 'error', modo_base: prep.modo, modo_credenciales: ctx.cfg.mpModo });
      return error('no_disponible');
    }

    // ¿Hay un plan guardado y sigue sirviendo? Si no, se retira y se prepara de nuevo.
    for (let vuelta = 0; vuelta < 2 && prep.mpPlanId !== null; vuelta++) {
      const v = await verificarPlan(ctx, prep.mpPlanId, prep.monto);
      if (v.enlace !== null) return respuestaJson(200, { enlace: v.enlace });
      if (v.vive) {
        // El plan sirve pero Mercado Pago no devolvió un enlace usable: no se puede ofrecer.
        ctx.registrar('plan_sin_enlace', { nivel: 'error', plan_id: prep.mpPlanId });
        return error('no_disponible');
      }
      await ctx.base.retirarPlan(prep.mpPlanId);
      ctx.registrar('plan_retirado', { plan_id: prep.mpPlanId, user_id: userId, desactivar: v.desactivar });
      // Activo pero con datos que no sirven: también se apaga en Mercado Pago (si no, el enlace viejo seguiría andando).
      if (v.desactivar) await desactivarPlan(ctx, prep.mpPlanId);
      prep = await ctx.base.preparar(userId);
    }
    if (prep.mpPlanId !== null) return error('no_disponible');

    return await crearPlan(ctx, userId, prep.monto, prep.modo);
  } catch (e) {
    const codigo = codigoDeBase(e);
    if (codigo !== null) return error(codigo);
    throw e;
  }
}

/**
 * vive = existe, está activo y con monto/moneda/frecuencia correctos.
 * desactivar = está activo pero NO sirve (hay que apagarlo en Mercado Pago además de retirarlo).
 * Un 404 o un plan cancelado solo se retiran. Una respuesta que no se puede leer no decide nada: ErrorRed.
 */
async function verificarPlan(ctx: Ctx, planId: string, monto: number): Promise<{ vive: boolean; enlace: string | null; desactivar: boolean }> {
  const muerto = { vive: false, enlace: null, desactivar: false };
  if (!idMpValido(planId)) return muerto;
  const r = await ctx.mp.solicitar('GET', `/preapproval_plan/${planId}`);
  if (r.estado === 404) return muerto;
  if (r.estado !== 200) throw new ErrorRed('mp', r.estado, 'plan_no_legible');
  const p = leerPlan(r.cuerpo, planId, monto);
  if (p === null || (p.status !== 'active' && p.status !== 'cancelled')) throw new ErrorRed('mp', 200, 'plan_ilegible');
  if (p.status === 'cancelled') return muerto;
  if (!p.coincide) return { vive: false, enlace: null, desactivar: true };
  return { vive: true, enlace: p.enlace, desactivar: false };
}

async function crearPlan(ctx: Ctx, userId: string, monto: number, modo: Modo): Promise<Response> {
  // Sin X-Idempotency-Key: la documentación de Mercado Pago no lo contempla para este recurso.
  const r = await ctx.mp.solicitar('POST', '/preapproval_plan', {
    reason: RAZON_PLAN,
    auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: monto, currency_id: 'ARS' },
    back_url: `${ctx.cfg.appUrl}/suscripcion?volvio=1`,
  });
  const cuerpo = r.cuerpo;
  const nuevoId = (r.estado === 200 || r.estado === 201) && esObjeto(cuerpo) && idMpValido(cuerpo.id) ? cuerpo.id : null;
  if (nuevoId === null) {
    ctx.registrar('plan_no_creado', { nivel: 'error', http: r.estado });
    return error('no_disponible');
  }
  const propio = leerPlan(cuerpo, nuevoId, monto);
  if (!propio || propio.enlace === null || propio.status !== 'active' || !propio.coincide) {
    // Si no, cada clic crearía un plan que después se retira y se vuelve a crear.
    ctx.registrar('plan_creado_no_sirve', { nivel: 'error', plan_id: nuevoId });
    await desactivarPlan(ctx, nuevoId);
    return error('no_disponible');
  }

  let guardado;
  try {
    guardado = await ctx.base.guardarPlan(userId, monto, modo, nuevoId);
  } catch (e) {
    ctx.registrar('plan_sin_guardar', { nivel: 'error', plan_id: nuevoId });
    // Si la base contestó que no (no fue un corte), el plan quedó sin dueño: se desactiva.
    // Si fue un corte no se toca: puede haberse guardado igual, y si no, la próxima vez
    // verificarPlan lo encuentra vivo pero la base no lo conoce y se crea otro.
    if (e instanceof ErrorBase) await desactivarPlan(ctx, nuevoId);
    throw e;
  }
  if (guardado.guardado && guardado.mpPlanId === nuevoId) return respuestaJson(200, { enlace: propio.enlace });

  // Carrera: otro pedido guardó su plan primero. Gana ese; el nuestro sobra.
  ctx.registrar('plan_perdio_carrera', { plan_id: nuevoId, ganador: guardado.mpPlanId });
  await desactivarPlan(ctx, nuevoId);
  const v = await verificarPlan(ctx, guardado.mpPlanId, monto);
  if (v.enlace === null) return error('no_disponible');
  return respuestaJson(200, { enlace: v.enlace });
}

/** Mejor esfuerzo: nunca rompe el pedido. */
async function desactivarPlan(ctx: Ctx, planId: string): Promise<void> {
  try {
    const r = await ctx.mp.solicitar('PUT', `/preapproval_plan/${planId}`, { status: 'cancelled' });
    ctx.registrar('plan_desactivado', { plan_id: planId, http: r.estado });
  } catch (e) {
    ctx.registrar('plan_desactivado_fallo', { nivel: 'error', plan_id: planId, ...describirError(e) });
  }
}

// ---- cancelar ----

async function cancelar(ctx: Ctx, userId: string): Promise<Response> {
  let canceladas = 0;
  for (let vuelta = 0; vuelta <= MAX_VUELTAS_CANCELAR; vuelta++) {
    const id = await ctx.base.paraCancelar(userId);
    if (id === null) return respuestaJson(200, { cancelada: canceladas > 0 });
    if (vuelta === MAX_VUELTAS_CANCELAR) break;
    const r = await cancelarEnMp(ctx, id);
    if (r === 'cancelado') {
      canceladas++;
      continue;
    }
    // 404: Mercado Pago no conoce ese débito (típico: uno de prueba con credenciales reales).
    // NO se da por cancelado. Para destrabar a mano: ver el encabezado de la migración 023
    // («Pasar cobro_config.modo de prueba a real»), que marca el cobro como cancelado en la base.
    ctx.registrar('cancelar_fallo', { nivel: 'error', cobro_id: id, motivo: r, user_id: userId });
    return error('no_se_pudo_cancelar');
  }
  ctx.registrar('cancelar_demasiadas_vueltas', { nivel: 'error', user_id: userId });
  return error('no_se_pudo_cancelar');
}
