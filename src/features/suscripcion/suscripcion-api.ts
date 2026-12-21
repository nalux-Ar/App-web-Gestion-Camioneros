import { DataRequestError } from '@/lib/data-errors';
import { unwrap, writeTimeoutSignal } from '@/lib/db';
import { supabase } from '@/lib/supabase';
import { ERR_GENERICO, ERR_NO_SABEMOS_SI_SE_CANCELO } from './suscripcion-cobro-textos';
import { ErrorDeCobro, invocarSuscripcion } from './suscripcion-funcion';
import {
  esCobroEstado,
  esSituacion,
  esTipoDeProblema,
  type CobroConProblema,
  type CuentaSuscripcion,
  type FilaSumada,
  type MiSuscripcion,
} from './suscripcion-tipos';

/**
 * Llamadas a las funciones del cobro. Todas pasan por `unwrap` (el error conserva `code` y `status`, que `mapDataError` usa).
 *
 * La simulación de desarrollo (`suscripcion-simulacion.ts`) se importa SOLO acá y SIEMPRE dentro de `if (import.meta.env.DEV)`:
 * en producción esa rama se descarta y el módulo no entra en el build.
 */

function esFilaDeSuscripcion(fila: unknown): fila is MiSuscripcion {
  if (typeof fila !== 'object' || fila === null) return false;
  const f = fila as Record<string, unknown>;
  return esSituacion(f.situacion) && (f.estado === 'prueba' || f.estado === 'pagada') && typeof f.vence_el === 'string';
}

/**
 * La situación de la cuenta. `null` = «no se sabe» (la función no existe todavía, 0 filas o una forma inesperada): quien la usa
 * no muestra ningún aviso ni desactiva nada. Si la llamada falla, TIRA (la consulta queda en error, que se trata igual).
 */
export async function leerMiSuscripcion(signal?: AbortSignal): Promise<MiSuscripcion | null> {
  if (import.meta.env.DEV) {
    const { suscripcionSimuladaConCobro } = await import('./suscripcion-simulacion');
    const simulada = suscripcionSimuladaConCobro();
    if (simulada) return simulada;
  }
  const llamada = supabase.rpc('mi_suscripcion');
  const filas = unwrap(await (signal ? llamada.abortSignal(signal) : llamada));
  const fila: unknown = Array.isArray(filas) ? filas[0] : null;
  if (!esFilaDeSuscripcion(fila)) return null;
  // `sin_prueba` llegó con la migración 021: una base que todavía no la tiene no manda la columna, y eso es «tiene prueba» (false).
  return { ...fila, sin_prueba: fila.sin_prueba === true, ...normalizarCobro(fila) };
}

/**
 * Los cinco campos del cobro automático (migración 023). Una base que todavía no los manda, o que manda algo raro, es «cobro APAGADO»:
 * sin precio, sin poder pagar, sin cobro vivo (la pantalla se ve igual que antes). Un precio solo vale si es un número positivo.
 */
function normalizarCobro(fila: MiSuscripcion): Pick<MiSuscripcion, 'precio_mensual' | 'puede_pagar_automatico' | 'cobro_automatico' | 'cobro_estado' | 'intento_de_pago'> {
  const precio = Number(fila.precio_mensual);
  return {
    precio_mensual: fila.precio_mensual !== null && fila.precio_mensual !== undefined && Number.isFinite(precio) && precio > 0 ? precio : null,
    puede_pagar_automatico: fila.puede_pagar_automatico === true,
    cobro_automatico: fila.cobro_automatico === true,
    cobro_estado: esCobroEstado(fila.cobro_estado) ? fila.cobro_estado : null,
    intento_de_pago: fila.intento_de_pago === true,
  };
}

/** ¿Es la dueña de la plataforma? Cualquier cosa que no sea `true` es que no. */
export async function leerSoyAdmin(signal?: AbortSignal): Promise<boolean> {
  if (import.meta.env.DEV) {
    const { adminSimulado } = await import('./suscripcion-simulacion');
    if (adminSimulado()) return true;
  }
  const llamada = supabase.rpc('soy_admin_elan');
  const respuesta = unwrap(await (signal ? llamada.abortSignal(signal) : llamada));
  return respuesta === true;
}

export async function listarCuentas(signal?: AbortSignal): Promise<CuentaSuscripcion[]> {
  if (import.meta.env.DEV) {
    const { adminSimulado, listaSimulada } = await import('./suscripcion-simulacion');
    if (adminSimulado()) return listaSimulada();
  }
  const llamada = supabase.rpc('admin_listar_suscripciones');
  const filas = unwrap(await (signal ? llamada.abortSignal(signal) : llamada));
  // `cobro_automatico` llegó con la migración 023: una base que no lo manda es «sin cobro automático».
  return Array.isArray(filas) ? filas.map((f) => ({ ...f, cobro_automatico: f.cobro_automatico === true })) : [];
}

/**
 * Suma un mes a una cuenta. `clientRef` (un uuid por intento) hace la llamada idempotente: repetirla con el mismo no suma otro
 * mes. Devuelve la fila nueva, tal como la deja la base.
 */
export async function sumarMes(transportistaId: string, clientRef: string): Promise<FilaSumada> {
  if (import.meta.env.DEV) {
    const { adminSimulado, sumarMesSimulado } = await import('./suscripcion-simulacion');
    if (adminSimulado()) return sumarMesSimulado(transportistaId);
  }
  const filas = unwrap(
    await supabase
      .rpc('admin_sumar_mes', { p_transportista_id: transportistaId, p_client_ref: clientRef })
      .abortSignal(writeTimeoutSignal()),
  );
  const fila = Array.isArray(filas) && filas.length === 1 ? filas[0] : null;
  if (!fila) throw new DataRequestError({ message: 'respuesta inesperada de admin_sumar_mes' });
  return fila;
}

/** El resultado de pedir el pago. En desarrollo, con la simulación, `simulado` es true y NO hay enlace (la pantalla no navega). */
export interface PagoCreado {
  enlace: string | null;
  simulado: boolean;
}

/**
 * Pide a la función `suscripcion` el enlace de pago con cobro automático. Devuelve el enlace SIN validar (quien lo abre lo valida
 * antes de navegar). Tira `ErrorDeCobro` si algo sale mal, y también si la respuesta no trae la forma esperada.
 */
export async function crearPagoAutomatico(): Promise<PagoCreado> {
  if (import.meta.env.DEV) {
    const { crearPagoSimulado, suscripcionSimuladaConCobro } = await import('./suscripcion-simulacion');
    if (suscripcionSimuladaConCobro() !== null) {
      await crearPagoSimulado();
      return { enlace: null, simulado: true };
    }
  }
  const data = await invocarSuscripcion('crear');
  const enlace = typeof data === 'object' && data !== null ? (data as { enlace?: unknown }).enlace : undefined;
  if (typeof enlace !== 'string' || enlace === '') throw new ErrorDeCobro(ERR_GENERICO, { tipo: 'otro' });
  return { enlace, simulado: false };
}

/**
 * Cancela el cobro automático. `{ cancelada: true }` = el servidor confirmó la cancelación; `{ cancelada: false }` = no había nada
 * vivo. Cualquier otra cosa (una respuesta rara, un corte, el tiempo agotado) tira `ErrorDeCobro`: NUNCA se da por cancelada una
 * suscripción que el servidor no confirmó. Es seguro repetirla.
 */
export async function cancelarPagoAutomatico(): Promise<{ cancelada: boolean }> {
  if (import.meta.env.DEV) {
    const { cancelarSimulado, suscripcionSimuladaConCobro } = await import('./suscripcion-simulacion');
    if (suscripcionSimuladaConCobro() !== null) return cancelarSimulado();
  }
  const data = await invocarSuscripcion('cancelar');
  const cancelada = typeof data === 'object' && data !== null ? (data as { cancelada?: unknown }).cancelada : undefined;
  if (typeof cancelada !== 'boolean') throw new ErrorDeCobro(ERR_NO_SABEMOS_SI_SE_CANCELO, { tipo: 'otro' });
  return { cancelada };
}

/** Los pagos con problemas del panel de la dueña (`admin_cobros_con_problemas`). Las filas de una forma inesperada se descartan. */
export async function listarCobrosConProblemas(signal?: AbortSignal): Promise<CobroConProblema[]> {
  if (import.meta.env.DEV) {
    const { adminSimulado, problemasSimulados } = await import('./suscripcion-simulacion');
    if (adminSimulado()) return problemasSimulados();
  }
  const llamada = supabase.rpc('admin_cobros_con_problemas');
  const filas = unwrap(await (signal ? llamada.abortSignal(signal) : llamada));
  return Array.isArray(filas) ? filas.filter((f) => typeof f.mp_pago_id === 'string' && esTipoDeProblema(f.tipo_problema)) : [];
}
