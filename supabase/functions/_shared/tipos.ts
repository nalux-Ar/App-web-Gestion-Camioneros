// Tipos comunes de las Edge Functions del cobro automático. Todo lo que toca el
// mundo exterior (red, reloj, entorno, logs) entra por `Dependencias`: así la
// lógica se prueba con vitest sin Deno y sin red.

export type Modo = 'prueba' | 'real';

/** Solo valores simples: nunca objetos enteros, para no volcar datos de más a los logs. */
export type Datos = Record<string, string | number | boolean | null | undefined>;

export type Registrar = (evento: string, datos?: Datos) => void;

export type FetchFn = (entrada: string, init?: RequestInit) => Promise<Response>;

export interface Tiempos {
  /** Tope de cada llamada saliente (Mercado Pago, base, Auth). */
  porLlamadaMs: number;
  /** Tope de todo el pedido, con todas sus llamadas. */
  totalMs: number;
  /** Espera entre intentos cuando Mercado Pago contesta 404 «todavía no existe». */
  pausa404Ms: number;
  intentos404: number;
}

export interface Dependencias {
  leerEntorno: (nombre: string) => string | undefined;
  fetch: FetchFn;
  dormir: (ms: number) => Promise<void>;
  ahora: () => number;
  registrar: Registrar;
  tiempos?: Partial<Tiempos>;
}
