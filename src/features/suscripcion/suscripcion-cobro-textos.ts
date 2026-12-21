/**
 * Textos del cobro automático con Mercado Pago (migración 023). Español neutro, de «tú», palabras simples. Solo se ven cuando la base
 * lo prende: con el cobro apagado la pantalla usa los de `suscripcion-textos.ts`, como siempre.
 */
import type { CobroConProblema, TipoDeProblema } from './suscripcion-tipos';

// --- Pagar ---
export const TITULO_PAGAR_AUTOMATICO = 'Pagar tu suscripción';
export const BOTON_PAGAR_AUTOMATICO = 'Pagar con Mercado Pago';
export const ABRIENDO_MERCADO_PAGO = 'Abriendo Mercado Pago…';
export const TITULO_COMO_FUNCIONA = 'Cómo funciona';
export const COMO_FUNCIONA_SE_COBRA_SOLO = 'Se cobra solo, todos los meses, hasta que lo canceles.';
export const COMO_FUNCIONA_PRUEBA = 'Pagas ahora, pero tu mes pagado empieza cuando termina la prueba gratis: no pierdes ningún día.';
export const COMO_FUNCIONA_CANCELAR = 'Puedes cancelar cuando quieras, desde esta misma pantalla.';
export const COMO_FUNCIONA_VUELTA = 'Pagas en Mercado Pago y vuelves a Elan. Aquí vemos cuándo tu pago quedó activo.';

// --- Intento de pago (abrió Mercado Pago hace poco y todavía no hay noticias) ---
export const TITULO_ESPERANDO = 'Estamos esperando la confirmación de Mercado Pago';
export const TEXTO_ESPERANDO = 'Puede tardar unos minutos.';
export const BOTON_ACTUALIZAR = 'Actualizar';
export const ACTUALIZANDO = 'Actualizando…';
export const TEXTO_NO_PAGUES_DE_NUEVO = '¿No terminaste de pagar? Puedes volver a abrir Mercado Pago.';
export const BOTON_VOLVER_A_ABRIR = 'Volver a abrir Mercado Pago';
export const PREGUNTA_VOLVER_A_ABRIR = 'Si ya pagaste, no pagues de nuevo. ¿Quieres abrir Mercado Pago otra vez?';
export const BOTON_SI_ABRIR = 'Sí, abrir Mercado Pago';
export const BOTON_NO_ESPERAR = 'No, esperar';

// --- Vuelta de Mercado Pago ---
export const ESPERANDO_PAGO = 'Estamos confirmando tu pago con Mercado Pago. Puede tardar unos minutos.';
export const PAGO_LISTO_TITULO = 'Listo: tu pago automático quedó activo';
export const pagoListoDetalle = (hasta: string) => `Tienes acceso hasta el ${hasta}. Se cobra solo, todos los meses.`;
export const PAGO_SIN_NOTICIAS =
  'Todavía no recibimos la confirmación de Mercado Pago. Puede tardar unos minutos más. Toca «Actualizar» en un rato: si ya pagaste, no hace falta que pagues de nuevo.';

// --- Cobro automático vivo ---
export const TITULO_PAGO_AUTOMATICO = 'Tu pago es automático';
/** `hasta` null = la cuenta está vencida: el débito existe pero todavía no entró ningún pago que la ponga al día. */
export const textoActivo = (monto: string | null, hasta: string | null) =>
  `${monto ? `Mercado Pago te cobra ${monto} todos los meses.` : 'Mercado Pago te cobra solo, todos los meses.'} ${
    hasta ? `Tienes acceso hasta el ${hasta}.` : 'Todavía no vimos el pago: revisa tu medio de pago en Mercado Pago.'
  }`;
export const TITULO_PAGO_PAUSADO = 'Tu pago automático está pausado';
export const textoPausado = (hasta: string | null) =>
  `Mientras siga pausado en Mercado Pago, no se cobra. Puedes reactivarlo desde Mercado Pago o cancelarlo aquí.${hasta ? ` Tienes acceso hasta el ${hasta}.` : ''}`;
export const TITULO_PAGO_PENDIENTE = 'Empezaste un pago y no lo terminaste';
export const TEXTO_PENDIENTE_PUEDE_PAGAR = 'Puedes seguir cuando quieras. Si ya no quieres pagar, cancélalo.';
export const TEXTO_PENDIENTE_SOLO_CANCELAR = 'Si ya no quieres pagar, cancélalo.';
export const TITULO_PAGO_VIVO = 'Tienes un pago automático en Mercado Pago';

// --- Cancelar ---
export const BOTON_CANCELAR_SUSCRIPCION = 'Cancelar la suscripción';
export const PREGUNTA_CANCELAR = '¿Cancelar la suscripción?';
export const CANCELAR_DEJA_DE_COBRAR = 'Dejamos de cobrarte desde ahora.';
export const cancelarConservasAcceso = (hasta: string) => `Sigues con acceso hasta el ${hasta}.`;
export const CANCELAR_NO_SE_DEVUELVE = 'No se devuelve el dinero ya pagado.';
export const BOTON_SI_CANCELAR = 'Sí, cancelar la suscripción';
export const BOTON_NO_VOLVER = 'No, volver';
export const CANCELANDO = 'Cancelando… Puede tardar un momento.';
export const CANCELADA_TITULO = 'Listo: cancelaste la suscripción';
export const canceladaDetalle = (hasta: string) => `Ya no se te va a cobrar. Sigues con acceso hasta el ${hasta}.`;
export const CANCELADA_DETALLE_SIN_FECHA = 'Ya no se te va a cobrar.';
export const NADA_PARA_CANCELAR_TITULO = 'No había ningún pago automático para cancelar';
export const NADA_PARA_CANCELAR_DETALLE = 'No tienes nada activo en Mercado Pago, así que no se te va a cobrar.';

// --- Errores (nunca texto crudo del servidor) ---
export const ERR_SESION = 'Por seguridad, ingresa de nuevo.';
export const ERR_SIN_CUENTA = 'No encontramos tu cuenta. Cierra la sesión, vuelve a entrar y prueba de nuevo.';
export const ERR_SOLICITUD = 'No pudimos completar la acción. Prueba de nuevo y, si sigue igual, escríbenos.';
export const ERR_COBRO_VIVO = 'Ya tienes un pago automático. Actualizamos tu suscripción.';
export const ERR_NO_DISPONIBLE_AUN = 'El pago automático todavía no está disponible.';
export const ERR_NO_DISPONIBLE = 'El pago automático no está disponible en este momento. Prueba de nuevo en unos minutos.';
export const ERR_MP_NO_RESPONDE = 'Mercado Pago no respondió. Prueba de nuevo en unos minutos.';
export const ERR_INTERNO = 'Algo salió mal de nuestro lado. Prueba de nuevo en unos minutos.';
export const ERR_GENERICO = 'No pudimos completar la acción. Prueba de nuevo en unos minutos.';
export const ERR_LENTO_PAGAR = 'La señal está lenta y no pudimos abrir Mercado Pago. Inténtalo de nuevo.';
export const ERR_ENLACE_INVALIDO = 'No pudimos abrir Mercado Pago de forma segura. Prueba de nuevo en unos minutos.';
export const ERR_SIN_SENAL_CANCELAR = 'No hay señal. Todavía NO se canceló. Cuando tengas señal, inténtalo de nuevo.';
export const ERR_NO_SABEMOS_SI_SE_CANCELO = 
  'No sabemos si se canceló: vuelve a intentarlo, no pasa nada si lo repites. Si sigue igual, pídenos la baja con el «Botón de baja».';
export const ERR_CANCELAR_NO_DISPONIBLE = 'No pudimos cancelar desde aquí en este momento. Pídenos la baja con el «Botón de baja».';

// --- Avisos de arriba, con cobro automático andando ---
/** En la prueba, con el débito autorizado y el primer pago todavía sin confirmar (cuando se confirma, la cuenta pasa a «al día»). */
export const AVISO_AUTOMATICO_PRUEBA = 'Tu pago automático está activo. Falta que Mercado Pago confirme el primer pago: no tienes que hacer nada.';
export const AVISO_AUTOMATICO_EN_GRACIA_TITULO = 'Mercado Pago todavía no pudo cobrar tu suscripción';
export const AVISO_AUTOMATICO_EN_GRACIA = 'Revisa tu medio de pago en Mercado Pago. Cuando se cobre, sigues usando Elan como siempre.';
export const AVISO_AUTOMATICO_SOLO_LECTURA_TITULO = 'Elan quedó solo para mirar';
export const AVISO_AUTOMATICO_SOLO_LECTURA = 'Mercado Pago no pudo cobrar tu suscripción. Revisa tu medio de pago en Mercado Pago.';

// --- Borrar mi cuenta ---
export const BORRAR_TEXTO_COBRO_AUTOMATICO =
  'Tienes un pago automático con Mercado Pago. Para borrar tu cuenta, primero cancélalo: si no, Mercado Pago te seguiría cobrando.';
export const BORRAR_NO_PUEDO_CANCELAR = '¿No puedes cancelarlo desde aquí? Escríbenos y';
export const BORRAR_FALTA_CANCELAR = 'El botón se activa cuando confirmemos que cancelaste el pago automático.';
export const BORRAR_CONFIRMANDO = 'Estamos confirmando la cancelación. Toca «Actualizar» en unos segundos.';
export const BORRAR_CANCELADA = 'Ya puedes borrar tu cuenta.';
export const BORRAR_COBRO_ACTIVO = 'Tu pago automático sigue activo. Cancélalo primero para poder borrar la cuenta.';
export const BORRAR_PAGO_EN_CURSO_TITULO = 'Puede haber un pago en curso';
export const BORRAR_PAGO_EN_CURSO =
  'Abriste Mercado Pago hace poco y todavía no recibimos la confirmación. Espera unos minutos antes de borrar tu cuenta: si el pago se confirma después, no podríamos cancelarlo desde aquí.';
export const ENLACE_VER_MI_SUSCRIPCION = 'Ver mi suscripción';

// --- Panel de la dueña ---
export const MARCA_PAGO_AUTOMATICO = 'Pago automático';
export const PROBLEMAS_TITULO = 'Pagos con problemas';
export const PROBLEMAS_DESCRIPCION = 'Pagos de Mercado Pago que conviene mirar. Solo se ven: desde aquí no se cambia nada.';
export const PROBLEMAS_ERROR = 'No pudimos ver los pagos con problemas ahora.';
export const CUENTA_BORRADA = 'Cuenta borrada';
export const CUENTA_SIN_IDENTIFICAR = 'Cuenta sin identificar';
/** A quién es el pago: el nombre de la cuenta, «Cuenta borrada» si ya no existe o «Cuenta sin identificar» si no se sabe. */
export function cuentaDelProblema(p: Pick<CobroConProblema, 'nombre' | 'cuenta_existe'>): string {
  if (p.nombre) return p.nombre;
  return p.cuenta_existe === false ? CUENTA_BORRADA : CUENTA_SIN_IDENTIFICAR;
}
export const PAGO_SUMO_MES = 'Este pago sumó 1 mes.';
export const PAGO_NO_SUMO_MES = 'Este pago no sumó ningún mes.';

export const PROBLEMA_EN_PALABRAS: Record<TipoDeProblema, string> = {
  contracargo: 'La persona desconoció este pago ante su banco (contracargo). Mercado Pago puede descontarlo.',
  devuelto: 'Este pago se devolvió.',
  rechazado: 'Mercado Pago no pudo cobrar este pago.',
  en_disputa: 'Este pago está en disputa en Mercado Pago.',
  sin_cuenta: 'Llegó un pago de una cuenta que ya no existe.',
  monto_raro: 'El monto cobrado no es el que se esperaba.',
  moneda_rara: 'El pago llegó en otra moneda.',
  modo_raro: 'El pago es de otro modo (prueba o real) que el de la cuenta.',
  sin_cobro: 'Mercado Pago avisó un pago aprobado, pero no pudimos guardarlo.',
};
