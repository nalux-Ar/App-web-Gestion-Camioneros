import { DataRequestError } from '@/lib/data-errors';
import { unwrap, writeTimeoutSignal } from '@/lib/db';
import { supabase } from '@/lib/supabase';
import { esSituacion, type CuentaSuscripcion, type MiSuscripcion } from './suscripcion-tipos';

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
    const { suscripcionSimulada } = await import('./suscripcion-simulacion');
    const simulada = suscripcionSimulada();
    if (simulada) return simulada;
  }
  const llamada = supabase.rpc('mi_suscripcion');
  const filas = unwrap(await (signal ? llamada.abortSignal(signal) : llamada));
  const fila: unknown = Array.isArray(filas) ? filas[0] : null;
  if (!esFilaDeSuscripcion(fila)) return null;
  // `sin_prueba` llegó con la migración 021: una base que todavía no la tiene no manda la columna, y eso es «tiene prueba» (false).
  return { ...fila, sin_prueba: fila.sin_prueba === true };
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
  return Array.isArray(filas) ? filas : [];
}

/**
 * Suma un mes a una cuenta. `clientRef` (un uuid por intento) hace la llamada idempotente: repetirla con el mismo no suma otro
 * mes. Devuelve la fila nueva, tal como la deja la base.
 */
export async function sumarMes(transportistaId: string, clientRef: string): Promise<CuentaSuscripcion> {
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
