import type { MiSuscripcion } from '@/features/suscripcion/suscripcion-tipos';

/**
 * Borrar la cuenta NO frena un cobro automático de Mercado Pago: hay que cancelarlo antes.
 *  - Con el cobro automático de Elan (migración 023) la base SABE si hay un cobro vivo (`cobro_automatico`): en ese caso la tarjeta trae el
 *    botón de cancelar (el mismo de Suscripción) y borrar queda apagado hasta que la base confirme que ya no hay (la base también lo
 *    impide: `borrar_mi_cuenta` da PT409 `cobro_automatico_activo`).
 *  - Sin cobro vivo, quien pagó alguna vez (o no se sabe) tiene que marcar la casilla «Ya cancelé…»: pudo pagar por el link de antes.
 */
export type SituacionDeCobro =
  /** Todavía se está leyendo la suscripción. */
  | 'cargando'
  /** La cuenta pagó alguna vez (aunque ya esté vencida): puede tener un cobro automático. */
  | 'pago'
  /** Nunca pagó (sigue en la prueba, o la prueba terminó sin pagar). */
  | 'prueba'
  /** Hay un cobro automático vivo (autorizado, pausado o sin terminar): se cancela ahí mismo y borrar espera a que la base lo confirme. */
  | 'automatico'
  /** No se pudo leer (falló, o la base no devolvió nada): se trata como si hubiera pagado. */
  | 'no-se-sabe';

export function situacionDeCobro(entrada: {
  suscripcion: (Pick<MiSuscripcion, 'estado'> & { cobro_automatico?: boolean }) | null;
  cargando: boolean;
}): SituacionDeCobro {
  if (entrada.cargando) return 'cargando';
  if (entrada.suscripcion === null) return 'no-se-sabe';
  if (entrada.suscripcion.cobro_automatico === true) return 'automatico';
  return entrada.suscripcion.estado === 'pagada' ? 'pago' : 'prueba';
}

/** ¿Hay que pedir la casilla «Ya cancelé…» antes de dejar borrar la cuenta? */
export function pideCancelarSuscripcion(situacion: SituacionDeCobro): boolean {
  return situacion === 'pago' || situacion === 'no-se-sabe' || situacion === 'automatico';
}

/** Cuánto se espera la lectura de la suscripción antes de tratarla como «no se sabe» (nadie queda trabado). */
export const ESPERA_MAXIMA_SUSCRIPCION_MS = 8000;

export const TITULO_CANCELAR_SUSCRIPCION = 'Primero cancela la suscripción';
export const TEXTO_NO_FRENA_EL_COBRO =
  'Si tu pago es automático, borrar tu cuenta de Elan no frena el cobro: Mercado Pago te va a seguir cobrando todos los meses hasta que canceles.';
export const TEXTO_COMO_CANCELAR_ANTES = 'Entra a tu cuenta de Mercado Pago, busca tus suscripciones y cancela la de Elan. Si no puedes,';
export const ENLACE_PEDIR_LA_BAJA = 'pídenos la baja';
/** Va después del enlace: con la cuenta ya borrada no se puede cruzar el pedido de baja con la cuenta. */
export const TEXTO_ESPERA_LA_RESPUESTA = 'y espera nuestra respuesta antes de borrar la cuenta.';
export const CASILLA_YA_CANCELE = 'Ya cancelé la suscripción, o no tengo un cobro automático.';
export const FALTA_CASILLA_CANCELAR = 'Marca la casilla de arriba para poder borrar tu cuenta.';
export const VIENDO_SUSCRIPCION = 'Estamos viendo tu suscripción…';
/** Para la cuenta que nunca pagó: un renglón más en la lista de avisos (sin casilla). */
export const AVISO_SI_YA_PAGASTE_CANCELA = 'Si ya pagaste con Mercado Pago, cancela primero la suscripción: borrar la cuenta no frena el cobro.';
export const AVISO_SI_NO_PUEDES = 'Si no puedes,';
