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

/** El estado del cobro automático vivo (`cobro_estado`). */
export type CobroEstado = NonNullable<MiSuscripcion['cobro_estado']>;

const ESTADOS_DE_COBRO: readonly CobroEstado[] = ['pending', 'authorized', 'paused'];

export function esCobroEstado(valor: unknown): valor is CobroEstado {
  return typeof valor === 'string' && (ESTADOS_DE_COBRO as readonly string[]).includes(valor);
}

/** Lo que devuelve `admin_sumar_mes` (no trae `cobro_automatico`: quien lo usa mezcla con la fila que ya tenía). */
export type FilaSumada = Funciones['admin_sumar_mes']['Returns'][number];

/** Un pago con problemas del panel de la dueña (`admin_cobros_con_problemas`, migración 023). */
export type CobroConProblema = Funciones['admin_cobros_con_problemas']['Returns'][number];
export type TipoDeProblema = CobroConProblema['tipo_problema'];

export const TIPOS_DE_PROBLEMA: readonly TipoDeProblema[] = [
  'contracargo',
  'devuelto',
  'rechazado',
  'en_disputa',
  'sin_cuenta',
  'monto_raro',
  'moneda_rara',
  'modo_raro',
  'sin_cobro',
];

export function esTipoDeProblema(valor: unknown): valor is TipoDeProblema {
  return typeof valor === 'string' && (TIPOS_DE_PROBLEMA as readonly string[]).includes(valor);
}
