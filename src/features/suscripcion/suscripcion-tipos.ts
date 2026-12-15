import type { Database } from '@/lib/database.types';

type Funciones = Database['public']['Functions'];

/** Lo que devuelve `mi_suscripcion()` (una fila) — los tipos salen de `database.types.ts`. */
export type MiSuscripcion = Funciones['mi_suscripcion']['Returns'][number];

/** La situación de la cuenta frente al cobro: prueba gratis, al día, en gracia (venció hace poco) o solo para mirar. */
export type Situacion = MiSuscripcion['situacion'];

/** Una cuenta en el panel de la dueña (`admin_listar_suscripciones` y `admin_sumar_mes` devuelven esta misma forma). */
export type CuentaSuscripcion = Funciones['admin_listar_suscripciones']['Returns'][number];

/**
 * ¿La cuenta nació «solo para mirar» porque su correo ya había usado la prueba gratis (migración 021)? Solo cuenta mientras la
 * situación sea `solo_lectura`: si después pagó (`al_dia`), ya no hay nada que decirle de la prueba.
 */
export function esCuentaSinPrueba(s: Pick<MiSuscripcion, 'situacion' | 'sin_prueba'>): boolean {
  return s.situacion === 'solo_lectura' && s.sin_prueba === true;
}

export const SITUACIONES: readonly Situacion[] = ['prueba', 'al_dia', 'gracia', 'solo_lectura'];

export function esSituacion(valor: unknown): valor is Situacion {
  return typeof valor === 'string' && (SITUACIONES as readonly string[]).includes(valor);
}
