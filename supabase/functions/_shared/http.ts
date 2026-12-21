import { ErrorRed } from './errores.ts';
import type { FetchFn, Registrar, Datos } from './tipos.ts';

/** Registro por defecto: una línea JSON por evento (los logs de Supabase la indexan). */
export const registrarJson: Registrar = (evento: string, datos?: Datos) => {
  const linea = JSON.stringify({ evento, ...datos });
  if (datos?.nivel === 'error') console.error(linea);
  else console.log(linea);
};

export interface Presupuesto {
  restante(): number;
  /** Tiempo permitido para la próxima llamada; si el presupuesto se agotó, falla (transitorio). */
  plazo(origen: 'mp' | 'base' | 'auth'): number;
}

/** Reloj de todo el pedido: Mercado Pago espera la respuesta del aviso como máximo 22 s. */
export function crearPresupuesto(ahora: () => number, totalMs: number, porLlamadaMs: number): Presupuesto {
  const fin = ahora() + totalMs;
  return {
    restante: () => fin - ahora(),
    plazo(origen) {
      const resto = fin - ahora();
      if (resto <= 0) throw new ErrorRed(origen, 0, 'presupuesto_agotado');
      return Math.min(porLlamadaMs, resto);
    },
  };
}

/**
 * Un pedido saliente con tope de tiempo. `redirect: 'manual'` evita que una redirección
 * se lleve el encabezado de autorización a otro lado.
 */
export async function pedir(
  f: FetchFn,
  origen: 'mp' | 'base' | 'auth',
  url: string,
  init: RequestInit,
  ms: number,
): Promise<{ estado: number; cuerpo: unknown }> {
  try {
    const res = await f(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(ms) });
    const texto = await res.text();
    let cuerpo: unknown = null;
    if (texto.length > 0 && texto.length <= 1_000_000) {
      try {
        cuerpo = JSON.parse(texto);
      } catch {
        cuerpo = null;
      }
    }
    return { estado: res.status, cuerpo };
  } catch {
    throw new ErrorRed(origen, 0, 'red_o_tiempo');
  }
}

export function esObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function respuestaJson(estado: number, cuerpo: unknown, extra?: Record<string, string>): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

export type CuerpoLeido = { ok: true; texto: string } | { ok: false; motivo: 'grande' };

/** Lee el cuerpo cortando en `maxBytes`: no se confía en content-length. */
export async function leerCuerpoLimitado(req: Request, maxBytes: number): Promise<CuerpoLeido> {
  const declarado = Number(req.headers.get('content-length'));
  if (Number.isFinite(declarado) && declarado > maxBytes) return { ok: false, motivo: 'grande' };
  if (!req.body) return { ok: true, texto: '' };
  const lector = req.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await lector.cancel().catch(() => undefined);
      return { ok: false, motivo: 'grande' };
    }
    partes.push(value);
  }
  const todo = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    todo.set(p, pos);
    pos += p.byteLength;
  }
  return { ok: true, texto: new TextDecoder().decode(todo) };
}
