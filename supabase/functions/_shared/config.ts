import { ErrorConfig } from './errores.ts';
import type { Modo } from './tipos.ts';

// Las variables se leen con trim(). Si falta o está mal una, se lanza ErrorConfig con el
// NOMBRE de la variable (nunca su valor): quien llama responde 500 genérico y registra el nombre.

type Leer = (nombre: string) => string | undefined;

export interface ConfigBase {
  supabaseUrl: string;
  llaveSecreta: string;
  mpAccessToken: string;
  mpModo: Modo;
}

export interface ConfigSuscripcion extends ConfigBase {
  llavePublicable: string;
  appUrl: string;
  /** Orígenes que pueden llamar desde el navegador: APP_URL y, si hay, los extra de desarrollo. */
  origenesPermitidos: string[];
}

export interface ConfigWebhook extends ConfigBase {
  mpWebhookSecret: string;
}

function requerida(leer: Leer, nombre: string): string {
  const v = leer(nombre)?.trim();
  if (!v) throw new ErrorConfig(nombre);
  return v;
}

function esLocal(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** Un origen puro (https://host[:puerto]), sin ruta ni barra final. http solo para localhost. */
export function normalizarOrigen(valor: string, nombre: string): string {
  let u: URL;
  try {
    u = new URL(valor);
  } catch {
    throw new ErrorConfig(nombre);
  }
  const seguro = u.protocol === 'https:' || (u.protocol === 'http:' && esLocal(u.hostname));
  if (!seguro || u.username || u.password || u.search || u.hash || u.pathname.replace(/\/+$/, '') !== '') {
    throw new ErrorConfig(nombre);
  }
  return u.origin;
}

function llaveDefault(leer: Leer, nombre: string): string {
  const crudo = requerida(leer, nombre);
  let json: unknown;
  try {
    json = JSON.parse(crudo);
  } catch {
    throw new ErrorConfig(nombre);
  }
  const v = typeof json === 'object' && json !== null ? (json as Record<string, unknown>).default : undefined;
  if (typeof v !== 'string' || v.trim() === '') throw new ErrorConfig(nombre);
  return v.trim();
}

function base(leer: Leer): ConfigBase {
  const modo = requerida(leer, 'MP_MODO');
  if (modo !== 'prueba' && modo !== 'real') throw new ErrorConfig('MP_MODO');
  return {
    supabaseUrl: normalizarOrigen(requerida(leer, 'SUPABASE_URL'), 'SUPABASE_URL'),
    llaveSecreta: llaveDefault(leer, 'SUPABASE_SECRET_KEYS'),
    mpAccessToken: requerida(leer, 'MP_ACCESS_TOKEN'),
    mpModo: modo,
  };
}

export function leerConfigWebhook(leer: Leer): ConfigWebhook {
  return { ...base(leer), mpWebhookSecret: requerida(leer, 'MP_WEBHOOK_SECRET') };
}

export function leerConfigSuscripcion(leer: Leer): ConfigSuscripcion {
  const b = base(leer);
  const appUrl = normalizarOrigen(requerida(leer, 'APP_URL'), 'APP_URL');
  const extra = (leer('APP_ORIGENES_EXTRA') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .map((s) => normalizarOrigen(s, 'APP_ORIGENES_EXTRA'));
  return {
    ...b,
    llavePublicable: llaveDefault(leer, 'SUPABASE_PUBLISHABLE_KEYS'),
    appUrl,
    origenesPermitidos: [...new Set([appUrl, ...extra])],
  };
}
