import type { Datos } from './tipos.ts';

/** Falla transitoria hablando con otro sistema (red, tiempo, 5xx, 429, credenciales). Se reintenta. */
export class ErrorRed extends Error {
  readonly origen: 'mp' | 'base' | 'auth';
  readonly estado: number;
  readonly motivo: string;
  constructor(origen: 'mp' | 'base' | 'auth', estado: number, motivo: string) {
    super(`${origen}:${motivo}`);
    this.name = 'ErrorRed';
    this.origen = origen;
    this.estado = estado;
    this.motivo = motivo;
  }
}

/** La base contestó con un error de negocio o de datos (PT404, 22023, etc.). */
export class ErrorBase extends Error {
  readonly estado: number;
  readonly codigoPg: string | null;
  readonly mensajeBase: string | null;
  constructor(estado: number, codigoPg: string | null, mensajeBase: string | null) {
    super(`base:${codigoPg ?? estado}`);
    this.name = 'ErrorBase';
    this.estado = estado;
    this.codigoPg = codigoPg;
    this.mensajeBase = mensajeBase;
  }
}

/** Falta o está mal una variable de entorno. Lleva el NOMBRE, nunca el valor. */
export class ErrorConfig extends Error {
  readonly variable: string;
  constructor(variable: string) {
    super(`config:${variable}`);
    this.name = 'ErrorConfig';
    this.variable = variable;
  }
}

/** Resumen apto para logs: códigos y nombres, jamás el mensaje (podría traer datos). */
export function describirError(e: unknown): Datos {
  if (e instanceof ErrorRed) return { error: 'red', origen: e.origen, estado_http: e.estado, motivo: e.motivo };
  if (e instanceof ErrorBase) return { error: 'base', estado_http: e.estado, codigo_pg: e.codigoPg, mensaje_base: e.mensajeBase };
  if (e instanceof ErrorConfig) return { error: 'config', variable: e.variable };
  return { error: e instanceof Error ? e.name : 'desconocido' };
}
