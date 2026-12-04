/**
 * Los textos del borrador de «Nuevo viaje». Español neutro de «tú», palabras de todos los días (nada de «borrador», «clave» ni nombres
 * de la base) y sin ningún texto que venga del servidor. Cortos: tienen que entrar a 320 px con letra grande.
 */

/** La pregunta al abrir con algo sin guardar. `cuando` viene de `cuandoSeAnoto`: «de hoy a las 10:32». */
export function tituloDeLaPregunta(cuando: string): string {
  return `Tienes un viaje sin guardar (${cuando})`;
}

export const LO_QUE_ANOTASTE = 'Lo que anotaste:';

// --- el resumen de lo anotado (sin nombres de clientes) ---

export const ROTULO_RECORRIDO = 'Recorrido';
export const ROTULO_FECHA = 'Fecha';
export const ROTULO_COBRASTE = 'Lo que cobraste';
export const ROTULO_ENTREGAS = 'Entregas';
export const SIN_RECORRIDO = 'sin anotar';
export const SIN_ORIGEN = 'sin origen';
export const SIN_DESTINO = 'sin destino';
export const SIN_FECHA = 'sin fecha';
export const SIN_MONTO = 'sin monto';
export const MONTO_POR_REVISAR = 'monto por revisar';
export const SIN_ENTREGAS = 'ninguna';

export const SEGUIR = 'Seguir';
export const DESCARTAR = 'Descartar';
export const AVISO_AL_DESCARTAR = 'Puede que ya se haya guardado; descartar no lo borra. Revisa la lista.';
export const CONFIRMAR_DESCARTAR = 'Sí, descartar';
export const CANCELAR_DESCARTAR = 'Cancelar';
export const VER_MIS_VIAJES = 'Ver mis viajes';

export const TITULO_YA_ESTABA = 'Ya estaba guardado, revísalo en Viajes.';
export const PUEDE_TENER_DATOS_ANTERIORES = 'Puede tener los datos de un intento anterior.';
export const LO_QUE_HABIAS_ANOTADO = 'Lo que habías anotado:';
export const ENTENDIDO = 'Entendido';

/** El botón que vuelve a abrir «Nuevo viaje» con lo que haya guardado ahora. */
export const VOLVER_A_ABRIR = 'Volver a abrir';

/** El aviso, con el formulario a la vista, de que otra ventana tomó o quitó lo guardado. */
export const CAMBIO_EN_OTRA_VENTANA = 'Este viaje cambió en otra ventana. Lo que escribas aquí no se guarda ni se envía.';

/** Las salidas cuando no se puede seguir en este formulario: título, explicación y botón. */
export const SALIDAS = {
  'no-abierto': {
    titulo: 'No pudimos abrir ese viaje',
    explicacion: 'Inténtalo de nuevo.',
    boton: 'Volver a intentar',
    conLista: false,
  },
  'no-esta': {
    titulo: 'Ese viaje sin guardar ya no está',
    explicacion: 'Puede que se haya guardado o descartado en otra ventana. Revisa la lista antes de anotarlo de nuevo.',
    boton: 'Continuar',
    conLista: true,
  },
  'otra-ventana': {
    titulo: 'Este viaje se abrió en otra ventana',
    explicacion:
      'Desde aquí no se envió nada. Sigue en la otra ventana o vuelve a abrirlo aquí. Antes de anotarlo de nuevo, revisa la lista de Viajes.',
    boton: VOLVER_A_ABRIR,
    conLista: true,
  },
  desaparecio: {
    titulo: 'Este viaje sin guardar ya no está',
    explicacion: 'No se envió nada desde aquí. Revisa la lista de Viajes y vuelve a abrir «Nuevo viaje».',
    boton: VOLVER_A_ABRIR,
    conLista: true,
  },
  cerrado: {
    titulo: 'Aquí ya no se puede guardar',
    explicacion: 'No se envió nada. Revisa la lista de Viajes y vuelve a abrir «Nuevo viaje».',
    boton: VOLVER_A_ABRIR,
    conLista: true,
  },
} as const;

// --- el formulario de un viaje recuperado ---

export const VIAJE_RECUPERADO = 'Recuperamos tu viaje sin guardar. Revísalo antes de guardarlo.';
export const CAMION_QUE_YA_NO_ESTA = 'El camión que habías elegido ya no está disponible. Revisa el camión.';
export const NO_SE_ENVIO_REVISA = 'Todavía no se envió: revisa estos cambios y vuelve a guardar.';

/** «Quitamos el cliente de la entrega 2 porque ya no existe. Elige otro.» Nunca el nombre: no se guarda. */
export function clienteQuitado(numeroDeEntrega: number): string {
  return `Quitamos el cliente de la entrega ${numeroDeEntrega} porque ya no existe. Elige otro.`;
}

/**
 * La opción del selector de una entrega recuperada cuyo cliente todavía no se pudo comprobar (la lista se está pidiendo, falló o
 * vino cortada). Corta: el selector no parte líneas y a 320 px con letra grande una frase larga se queda sin lo importante.
 */
export const CLIENTE_SIN_REVISAR_OPCION = 'Cliente sin revisar';
/** El error de la entrega si se toca «Guardar» y ese cliente no está en la lista que tenemos. */
export const CLIENTE_SIN_REVISAR_ERROR = 'No pudimos revisar este cliente. Elígelo de nuevo en la lista.';
/**
 * Lo que se le dice a la persona si toca «Guardar» en un viaje recuperado mientras todavía se revisan sus clientes (la lista se está
 * pidiendo de nuevo o está en pausa): no se envió nada. Sale por la barra de guardado, con botón para reintentar.
 */
export const REVISANDO_CLIENTES = 'Estamos revisando tus clientes. Espera un momento y vuelve a guardar.';
