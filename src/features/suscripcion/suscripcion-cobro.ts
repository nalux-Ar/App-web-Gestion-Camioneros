import { esCobroEstado, type MiSuscripcion } from './suscripcion-tipos';

/**
 * Qué pantalla de cobro le toca a la cuenta, según lo que dice `mi_suscripcion()`. Es lógica pura (sin React) para poder probar cada
 * estado. Con el cobro APAGADO en la base (`precio_mensual` null y los tres booleanos en false: lo de hoy) siempre da `'apagado'` y
 * la pantalla se ve igual que antes de la migración 023. Si la base no manda los campos nuevos, también es `'apagado'`.
 */
export type VistaDeCobro =
  /** Sin cobro automático: el link de las variables de entorno o «El pago todavía no está disponible». */
  | 'apagado'
  /** Puede pagar con Mercado Pago y no hay nada empezado. */
  | 'puede_pagar'
  /** Abrió un pago hace poco y todavía no hay noticias: se evita que pague dos veces. */
  | 'intento'
  /** Empezó un pago y no lo terminó (`pending`). */
  | 'pendiente'
  /** Cobro automático andando (`authorized`). */
  | 'activo'
  /** Cobro automático pausado en Mercado Pago (`paused`). */
  | 'pausado'
  /** Hay un cobro vivo pero la base no dijo en qué estado: solo se puede cancelar. */
  | 'vivo';

type DatosDeCobro = Pick<
  MiSuscripcion,
  'precio_mensual' | 'puede_pagar_automatico' | 'cobro_automatico' | 'cobro_estado' | 'intento_de_pago'
>;

/** El precio de la base, o `null` si no es un número positivo. */
export function precioDeLaBase(s: Pick<MiSuscripcion, 'precio_mensual'> | null): number | null {
  const p = s?.precio_mensual;
  return typeof p === 'number' && Number.isFinite(p) && p > 0 ? p : null;
}

/** ¿Se puede pagar con cobro automático ahora (la base lo permite y hay un precio que mostrar)? */
export function puedePagarAutomatico(s: Pick<MiSuscripcion, 'precio_mensual' | 'puede_pagar_automatico'> | null): boolean {
  return s !== null && s.puede_pagar_automatico === true && precioDeLaBase(s) !== null;
}

/** ¿Hay un cobro vivo (también pausado o sin terminar)? Es lo que se puede cancelar y lo que no deja borrar la cuenta. */
export function hayCobroVivo(s: Pick<MiSuscripcion, 'cobro_automatico'> | null): boolean {
  return s?.cobro_automatico === true;
}

/** ¿El cobro automático está andando (`authorized`)? */
export function cobroAndando(s: Pick<MiSuscripcion, 'cobro_automatico' | 'cobro_estado'> | null): boolean {
  return s !== null && s.cobro_automatico === true && s.cobro_estado === 'authorized';
}

export function vistaDeCobro(s: DatosDeCobro | null): VistaDeCobro {
  if (s === null) return 'apagado';
  if (s.cobro_automatico === true) {
    if (!esCobroEstado(s.cobro_estado)) return 'vivo';
    if (s.cobro_estado === 'authorized') return 'activo';
    if (s.cobro_estado === 'paused') return 'pausado';
    return 'pendiente';
  }
  if (puedePagarAutomatico(s)) return s.intento_de_pago === true ? 'intento' : 'puede_pagar';
  return 'apagado';
}

/** ¿Esta vista tiene el botón para pagar (el principal o el secundario)? Solo si la base deja pagar. */
export function ofrecePagar(vista: VistaDeCobro, s: Pick<MiSuscripcion, 'precio_mensual' | 'puede_pagar_automatico'> | null): boolean {
  if (vista === 'puede_pagar' || vista === 'intento') return true;
  return vista === 'pendiente' && puedePagarAutomatico(s);
}

/**
 * Hasta cuándo tiene acceso (para los textos): lo pagado, o el vencimiento (el fin de la prueba) si todavía no pagó. `null` si la
 * cuenta ya venció (en gracia o solo para mirar): esa fecha ya pasó y «sigues con acceso hasta…» sería mentira.
 */
export function accesoHasta(s: Pick<MiSuscripcion, 'situacion' | 'pagado_hasta' | 'vence_el'>): string | null {
  if (s.situacion !== 'prueba' && s.situacion !== 'al_dia') return null;
  return s.pagado_hasta ?? s.vence_el;
}
