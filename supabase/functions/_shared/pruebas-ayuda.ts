// Ayudas SOLO para las pruebas: un «mundo» falso (Mercado Pago, la base y Auth) donde cualquier
// pedido que no se esperaba hace fallar la prueba, y un reloj falso. Todos los datos son inventados.
import type { Dependencias, FetchFn, Registrar } from './tipos.ts';

export const MP = 'https://api.mercadopago.com';
export const BASE = 'https://proyecto.test';
export const TOKEN_MP = 'TEST-token-mp-1234567890';
export const SECRETO_WEBHOOK = 'secreto-webhook-de-prueba';
export const LLAVE_SECRETA = 'sb_secret_PRUEBA_0000';
export const LLAVE_PUBLICABLE = 'sb_publishable_PRUEBA_1111';
export const TOKEN_USUARIO = 'token.del.usuario.de-prueba';
export const USER_ID = '11111111-2222-4333-8444-555555555555';
export const CORREO = 'persona.inventada@correo.test';

export interface PedidoVisto {
  metodo: string;
  url: string;
  clave: string;
  cabeceras: Record<string, string>;
  cuerpo: unknown;
}
export type Falso = { estado: number; cuerpo?: unknown } | 'red' | 'colgar';
type Fuente = Falso | ((p: PedidoVisto) => Falso | Promise<Falso>);

export function crearMundo() {
  const rutas = new Map<string, { cola: Fuente[]; siempre: boolean }>();
  const vistos: PedidoVisto[] = [];
  const inesperados: string[] = [];

  const clave = (metodo: string, url: string) => {
    const u = new URL(url);
    return `${metodo.toUpperCase()} ${u.origin}${u.pathname}`;
  };

  const fetch: FetchFn = async (entrada, init) => {
    const metodo = init?.method ?? 'GET';
    const cabeceras: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      cabeceras[k] = v;
    });
    let cuerpo: unknown = null;
    if (typeof init?.body === 'string') cuerpo = JSON.parse(init.body);
    const visto: PedidoVisto = { metodo, url: entrada, clave: clave(metodo, entrada), cabeceras, cuerpo };
    vistos.push(visto);
    const r = rutas.get(visto.clave);
    if (!r || r.cola.length === 0) {
      inesperados.push(visto.clave);
      throw new Error(`pedido inesperado: ${visto.clave}`);
    }
    const fuente = r.siempre ? r.cola[0]! : r.cola.shift()!;
    const f = typeof fuente === 'function' ? await fuente(visto) : fuente;
    if (f === 'red') throw new TypeError('fetch failed');
    if (f === 'colgar') {
      return new Promise<Response>((_, rechazar) => {
        init?.signal?.addEventListener('abort', () => rechazar(init.signal?.reason));
      });
    }
    return new Response(f.cuerpo === undefined ? null : JSON.stringify(f.cuerpo), { status: f.estado });
  };

  return {
    fetch,
    vistos,
    inesperados,
    /** Respuestas en orden, una por pedido. Un pedido de más es «inesperado». */
    en(metodo: string, url: string, ...fuentes: Fuente[]) {
      rutas.set(clave(metodo, url), { cola: fuentes, siempre: false });
    },
    /** La misma respuesta para todos los pedidos. */
    siempre(metodo: string, url: string, fuente: Fuente) {
      rutas.set(clave(metodo, url), { cola: [fuente], siempre: true });
    },
    veces(metodo: string, url: string) {
      const k = clave(metodo, url);
      return vistos.filter((v) => v.clave === k);
    },
    /** Pedidos a una función de la base, en orden. */
    rpc(fn: string) {
      return vistos.filter((v) => v.clave === `POST ${BASE}/rest/v1/rpc/${fn}`);
    },
  };
}
export type Mundo = ReturnType<typeof crearMundo>;

export function crearReloj() {
  const r = {
    t: 1_000_000,
    pausas: [] as number[],
    ahora: () => r.t,
    dormir: async (ms: number) => {
      r.pausas.push(ms);
      r.t += ms;
    },
  };
  return r;
}

export const ENTORNO_BASE: Record<string, string> = {
  MP_ACCESS_TOKEN: ` ${TOKEN_MP} `,
  MP_WEBHOOK_SECRET: SECRETO_WEBHOOK,
  APP_URL: 'https://app.test',
  MP_MODO: 'prueba',
  SUPABASE_URL: BASE,
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: LLAVE_SECRETA }),
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: LLAVE_PUBLICABLE }),
};

export function armarDeps(mundo: Mundo, entorno: Record<string, string | undefined> = {}, tiempos?: Dependencias['tiempos']) {
  const reloj = crearReloj();
  const registros: Array<Record<string, unknown>> = [];
  const registrar: Registrar = (evento, datos) => {
    registros.push({ evento, ...datos });
  };
  const env = { ...ENTORNO_BASE, ...entorno };
  const deps: Dependencias = {
    leerEntorno: (n) => env[n],
    fetch: mundo.fetch,
    dormir: reloj.dormir,
    ahora: reloj.ahora,
    registrar,
    tiempos,
  };
  return { deps, reloj, registros };
}

const enc = new TextEncoder();
export async function hmacHex(secreto: string, texto: string): Promise<string> {
  const llave = await crypto.subtle.importKey('raw', enc.encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const f = new Uint8Array(await crypto.subtle.sign('HMAC', llave, enc.encode(texto)));
  return [...f].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Todo lo que salió de la función hacia afuera, como un solo texto, para buscar secretos. */
export function textoDeSalida(registros: unknown[], respuestas: string[] = []): string {
  return JSON.stringify({ r: registros, s: respuestas });
}

// ---- cuerpos de respuesta (inventados) ----
export const respuestaBase = (...filas: unknown[]): Falso => ({ estado: 200, cuerpo: filas });
export const errorBase = (estado: number, code: string, message: string): Falso => ({ estado, cuerpo: { code, message, details: null, hint: null } });
