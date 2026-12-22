import { ErrorRed } from './errores.ts';
import { esObjeto, pedir, type Presupuesto } from './http.ts';
import type { FetchFn } from './tipos.ts';

// Host FIJO: el token de Mercado Pago solo viaja a api.mercadopago.com, sin importar
// qué id o ruta llegue de afuera.
const HOST_MP = 'https://api.mercadopago.com';

export interface RespuestaMp {
  estado: number;
  cuerpo: unknown;
}
export interface ClienteMp {
  solicitar(metodo: 'GET' | 'POST' | 'PUT', ruta: string, cuerpo?: unknown): Promise<RespuestaMp>;
}

/** Mismo formato que aceptan las restricciones de la base para los ids de Mercado Pago. */
export const ID_MP = /^[A-Za-z0-9_-]{1,100}$/;
export const idMpValido = (v: unknown): v is string => typeof v === 'string' && ID_MP.test(v);

/**
 * Devuelve la respuesta de Mercado Pago salvo que sea una falla transitoria o de credenciales
 * (red, tiempo, 429, 5xx, 401, 403), que sube como ErrorRed para que se reintente. Los demás
 * 4xx (404, 400) los interpreta quien llama: un 404 puede ser «todavía no existe» o «no es nuestro».
 */
export function crearClienteMp(token: string, f: FetchFn, presupuesto: Presupuesto): ClienteMp {
  return {
    async solicitar(metodo, ruta, cuerpo) {
      if (!/^\/[A-Za-z0-9_/-]{1,200}$/.test(ruta) || ruta.includes('//')) throw new Error('ruta de Mercado Pago inválida');
      const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: 'application/json' };
      if (cuerpo !== undefined) headers['content-type'] = 'application/json';
      const r = await pedir(
        f,
        'mp',
        `${HOST_MP}${ruta}`,
        { method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) },
        presupuesto.plazo('mp'),
      );
      if (r.estado === 429 || r.estado >= 500 || r.estado === 401 || r.estado === 403) {
        throw new ErrorRed('mp', r.estado, `http_${r.estado}`);
      }
      return r;
    },
  };
}

// ---- Lectura defensiva de lo que contesta Mercado Pago ----

/** Número o texto numérico («1234.50»); cualquier otra cosa es inválida. */
export function leerMonto(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v === 'string' && /^\d{1,12}(\.\d{1,6})?$/.test(v.trim())) return Number(v.trim());
  return null;
}

export function aIso(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

const idTexto = (v: unknown): string | null => {
  const s = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : v;
  return idMpValido(s) ? s : null;
};

export interface Preapproval {
  id: string;
  planId: string | null;
  status: 'pending' | 'authorized' | 'paused' | 'cancelled';
  modificado: string;
}

/** `esperado`: el id que se pidió; si la respuesta trae otro, no se usa. */
export function leerPreapproval(c: unknown, esperado: string): Preapproval | null {
  if (!esObjeto(c)) return null;
  const id = idTexto(c.id);
  if (id === null || id.toLowerCase() !== esperado.toLowerCase()) return null;
  const s = typeof c.status === 'string' ? c.status.toLowerCase() : '';
  const status = s === 'canceled' ? 'cancelled' : s;
  if (status !== 'pending' && status !== 'authorized' && status !== 'paused' && status !== 'cancelled') return null;
  const modificado = aIso(c.last_modified) ?? aIso(c.date_created);
  if (modificado === null) return null;
  const planId = c.preapproval_plan_id === undefined || c.preapproval_plan_id === null ? null : idTexto(c.preapproval_plan_id);
  return { id, planId, status, modificado };
}

export interface Cuota {
  preapprovalId: string;
  status: string;
  pagoId: string | null;
}

export function leerCuota(c: unknown, esperado: string): Cuota | null {
  if (!esObjeto(c)) return null;
  const id = idTexto(c.id);
  const preapprovalId = idTexto(c.preapproval_id);
  if (id === null || id !== esperado || preapprovalId === null) return null;
  const pago = esObjeto(c.payment) ? idTexto(c.payment.id) : null;
  return { preapprovalId, status: typeof c.status === 'string' ? c.status : '', pagoId: pago };
}

export interface PagoMp {
  id: string;
  status: string;
  monto: number;
  moneda: string;
  modificado: string;
  pagadoAt: string | null;
  liveMode: boolean;
  /**
   * SUPUESTO a comprobar en modo prueba: dónde pone Mercado Pago el id de la suscripción en un pago.
   * El respaldo `metadata.preapproval_id` se saca cuando la prueba confirme el campo real.
   */
  preapprovalId: string | null;
}

export function leerPago(c: unknown, esperado: string): PagoMp | null {
  if (!esObjeto(c)) return null;
  const id = idTexto(c.id);
  if (id === null || id !== esperado) return null;
  const monto = leerMonto(c.transaction_amount);
  const modificado = aIso(c.date_last_updated) ?? aIso(c.date_created);
  if (typeof c.status !== 'string' || typeof c.currency_id !== 'string' || monto === null || modificado === null) return null;
  const poi = esObjeto(c.point_of_interaction) ? c.point_of_interaction : null;
  const td = poi && esObjeto(poi.transaction_data) ? poi.transaction_data : null;
  const meta = esObjeto(c.metadata) ? c.metadata : null;
  const preapprovalId = idTexto(td?.subscription_id) ?? idTexto(meta?.preapproval_id);
  return {
    id,
    status: c.status.toLowerCase(),
    monto,
    moneda: c.currency_id.toUpperCase(),
    modificado,
    pagadoAt: aIso(c.date_approved),
    liveMode: c.live_mode === true,
    preapprovalId,
  };
}

/**
 * DIAGNÓSTICO TEMPORAL (práctica con plata simulada, 2026-12-22): el primer pago de una suscripción
 * llegó sin el id de la suscripción en los campos que lee `leerPago`, y por eso el mes recién se suma
 * cuando Mercado Pago reintenta el aviso de la cuota (~17 minutos). Esto deja en el registro los
 * NOMBRES de los campos del pago (nunca sus valores) y el valor solo de los campos cuyo nombre habla de
 * suscripción, plan o referencia, o que son tipos de Mercado Pago, y solo si el valor tiene forma de id.
 * Nunca datos de la persona: el pagador, la tarjeta y los montos quedan solo como nombres.
 * Se saca cuando se encuentre el campo que vincula el pago con la suscripción.
 */
const RUTA_CON_VALOR = /(preapproval|subscription|plan|reference|^operation_type$|^point_of_interaction\.type$|^order\.(type|id)$|^metadata\.)/i;
// En cualquier nivel (también adentro de metadata): un tramo que habla de la persona, la tarjeta o un monto nunca lleva valor.
const RUTA_SIN_VALOR =
  /(^|[._])(payer|card|cardholder|identification|email|phone|dni|cuit|cuil|document|doc|name|address|zip|ip|token|amount|shipments)(?=$|[._[])/i;
// Donde el valor lo puede poner otro sistema, solo dígitos de 7 a 11 puede ser un DNI, CUIT o teléfono: no se registra.
const RUTA_LIBRE = /^(external_reference$|metadata\.)/;
const SOLO_DIGITOS_PERSONALES = /^\d{7,11}$/;
const MAX_CAMPOS = 400;
const MAX_TEXTO = 6000;

export function describirFormaPago(c: unknown): { campos: string; valores: string } {
  const campos: string[] = [];
  const valores: string[] = [];
  const recorrer = (v: unknown, ruta: string, prof: number) => {
    if (campos.length >= MAX_CAMPOS) return;
    if (Array.isArray(v)) {
      campos.push(`${ruta}[${v.length}]`);
      if (v.length > 0 && prof < 4) recorrer(v[0], `${ruta}[0]`, prof + 1);
      return;
    }
    if (esObjeto(v)) {
      if (ruta) campos.push(`${ruta}{}`);
      if (prof >= 4) return;
      for (const k of Object.keys(v).sort()) {
        if (!/^[A-Za-z0-9_]{1,60}$/.test(k)) continue;
        recorrer(v[k], ruta ? `${ruta}.${k}` : k, prof + 1);
      }
      return;
    }
    campos.push(ruta);
    if (RUTA_SIN_VALOR.test(ruta) || !RUTA_CON_VALOR.test(ruta)) return;
    const texto = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : v;
    if (idMpValido(texto)) {
      if (RUTA_LIBRE.test(ruta) && SOLO_DIGITOS_PERSONALES.test(texto)) valores.push(`${ruta}=(solo dígitos, no se registra)`);
      else valores.push(`${ruta}=${texto}`);
    }
    else if (v === null || v === '') valores.push(`${ruta}=(vacío)`);
  };
  recorrer(c, '', 0);
  return { campos: campos.join(',').slice(0, MAX_TEXTO), valores: valores.join(',').slice(0, MAX_TEXTO) };
}
