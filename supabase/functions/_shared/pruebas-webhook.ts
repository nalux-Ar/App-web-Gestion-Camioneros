// Ayudas SOLO para las pruebas del webhook: datos inventados y una forma de armar avisos firmados.
import { expect } from 'vitest';
import {
  armarDeps, BASE, crearMundo, hmacHex, MP, SECRETO_WEBHOOK, type Mundo,
} from './pruebas-ayuda.ts';
import type { Dependencias } from './tipos.ts';
import { manejarWebhook } from './webhook.ts';

export const PRE = 'abc123def456';
export const OTRO = 'fff000eee111';
export const PLAN = 'plan9999';
export const TID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
export const CUOTA = '777';
export const PAGO = '999';
export const FECHA = '2026-01-10T10:00:00.000-03:00';

export const preapproval = (o: Record<string, unknown> = {}) => ({
  id: PRE, status: 'authorized', preapproval_plan_id: PLAN, last_modified: FECHA, ...o,
});
export const cuota = (o: Record<string, unknown> = {}) => ({
  id: Number(CUOTA), preapproval_id: PRE, status: 'processed', transaction_amount: 5, payment: { id: Number(PAGO), status: 'approved' }, ...o,
});
export const pago = (o: Record<string, unknown> = {}) => ({
  id: Number(PAGO), status: 'approved', transaction_amount: 1234.5, currency_id: 'ARS', date_last_updated: FECHA,
  date_approved: FECHA, live_mode: false, point_of_interaction: { transaction_data: { subscription_id: PRE } }, ...o,
});
export const filaCobro = (o: Record<string, unknown> = {}) => ({
  resultado: 'registrado', accion: 'ninguna', transportista_id: TID, estado: 'authorized', es_duplicado: false, cuenta_existe: true, otro_cobro_id: null, ...o,
});
export const filaPago = (o: Record<string, unknown> = {}) => ({
  resultado: 'sumado', sumo_mes: true, motivo: null, transportista_id: TID, pagado_hasta: FECHA, ...o,
});

export const U_PRE = (id = PRE) => `${MP}/preapproval/${id}`;
export const U_CUOTA = (id = CUOTA) => `${MP}/authorized_payments/${id}`;
export const U_PAGO = (id = PAGO) => `${MP}/v1/payments/${id}`;
export const U_RPC = (fn: string) => `${BASE}/rest/v1/rpc/${fn}`;

let mundos: Mundo[] = [];
/** Para el afterEach de cada archivo: un pedido que nadie esperaba es un error de la prueba. */
export function revisarInesperados(): void {
  const ms = mundos;
  mundos = [];
  for (const m of ms) expect(m.inesperados).toEqual([]);
}

export function montar(entorno: Record<string, string | undefined> = {}, tiempos?: Dependencias['tiempos']) {
  const mundo = crearMundo();
  mundos.push(mundo);
  return { mundo, ...armarDeps(mundo, entorno, tiempos) };
}
export type W = ReturnType<typeof montar>;

export interface Aviso {
  tipo?: string | null;
  id?: string | null;
  firmaId?: string | null;
  secreto?: string;
  requestId?: string | null;
  ts?: string;
  firma?: string | null;
  metodo?: string;
  cuerpo?: unknown;
}

export async function avisar(w: W, a: Aviso = {}): Promise<Response> {
  const id = a.id === undefined ? PRE : a.id;
  const firmaId = a.firmaId === undefined ? id : a.firmaId;
  const requestId = a.requestId === undefined ? 'req-1' : a.requestId;
  const ts = a.ts ?? '1704908010';
  let manifiesto = '';
  if (firmaId) manifiesto += `id:${firmaId.toLowerCase()};`;
  if (requestId) manifiesto += `request-id:${requestId};`;
  manifiesto += `ts:${ts};`;
  const v1 = await hmacHex(a.secreto ?? SECRETO_WEBHOOK, manifiesto);
  const q = new URLSearchParams();
  if (id) q.set('data.id', id);
  const tipo = a.tipo === undefined ? 'subscription_preapproval' : a.tipo;
  if (tipo) q.set('type', tipo);
  const headers: Record<string, string> = {};
  const firma = a.firma === undefined ? `ts=${ts},v1=${v1}` : a.firma;
  if (firma !== null) headers['x-signature'] = firma;
  if (requestId) headers['x-request-id'] = requestId;
  const metodo = a.metodo ?? 'POST';
  return manejarWebhook(
    new Request(`https://funcion.test/mp-webhook?${q}`, {
      method: metodo,
      headers,
      body: metodo === 'POST' ? JSON.stringify(a.cuerpo ?? { action: 'x', data: { id: 'ignorado' } }) : undefined,
    }),
    w.deps,
  );
}

export const eventos = (w: W, nombre: string) => w.registros.filter((r) => r.evento === nombre);

/** Flujo corto: cuota -> pago -> base. */
export function flujoCuota(w: W, opts: { pago?: Record<string, unknown>; resultadoPago?: Record<string, unknown> } = {}) {
  w.mundo.en('GET', U_CUOTA(), { estado: 200, cuerpo: cuota() });
  w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago(opts.pago) });
  w.mundo.en('POST', U_RPC('cobro_registrar_pago'), { estado: 200, cuerpo: [filaPago(opts.resultadoPago)] });
}
export const avisoCuota = (w: W, a: Aviso = {}) => avisar(w, { tipo: 'subscription_authorized_payment', id: CUOTA, ...a });
export const avisoPago = (w: W) => avisar(w, { tipo: 'payment', id: PAGO });
