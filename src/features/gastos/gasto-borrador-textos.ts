/**
 * Los textos del borrador de «Nuevo gasto». Español neutro de «tú», palabras de todos los días (nada de «borrador», «clave» ni nombres
 * de la base) y sin ningún texto que venga del servidor.
 */

/** La pregunta al abrir con algo sin guardar. `cuando` viene de `cuandoSeAnoto`: «de hoy a las 10:32». */
export function tituloDeLaPregunta(cuando: string): string {
  return `Tienes un gasto sin guardar (${cuando})`;
}

export const LO_QUE_ANOTASTE = 'Lo que anotaste:';
export const SIN_MONTOS = 'Todavía no anotaste montos.';
export const SIN_CATEGORIA_EN_EL_RESUMEN = 'Sin categoría';
export const CATEGORIA_QUE_YA_NO_ESTA = 'Categoría que ya no está';
export const SIN_MONTO = 'sin monto';
export const MONTO_POR_REVISAR = 'monto por revisar';
export const TOTAL_ANOTADO = 'Total anotado';

export const SEGUIR = 'Seguir';
export const DESCARTAR = 'Descartar';
export const AVISO_AL_DESCARTAR = 'Puede que ya se haya guardado; descartar no lo borra. Revisa la lista.';
export const CONFIRMAR_DESCARTAR = 'Sí, descartar';
export const CANCELAR_DESCARTAR = 'Cancelar';
export const VER_MIS_GASTOS = 'Ver mis gastos';

export const ES_DE_OTRO_VIAJE = 'Ojo: este gasto es de otro viaje, no del que estabas mirando.';
export const NO_TIENE_VIAJE = 'Ojo: este gasto no está unido a ningún viaje.';

export const TITULO_YA_ESTABA = 'Ya estaba guardado, revísalo en Gastos.';
export const PUEDE_TENER_DATOS_ANTERIORES = 'Puede tener los datos de un intento anterior.';
export const SI_FALTA_ALGUNO = 'Si falta alguno, anótalo como un gasto nuevo.';
/** Lo mismo con UNA sola línea: si lo que se estaba anotando era otro gasto, no se guardó. */
export const SI_NO_ES_EL_MISMO = 'Si no es el mismo, anótalo como un gasto nuevo.';
export const LO_QUE_HABIAS_ANOTADO = 'Lo que habías anotado:';
export const ENTENDIDO = 'Entendido';

/** El botón que vuelve a abrir «Nuevo gasto» con lo que haya guardado ahora. */
export const VOLVER_A_ABRIR = 'Volver a abrir';

/** El aviso, con el formulario a la vista, de que otra ventana tomó o quitó lo guardado. */
export const CAMBIO_EN_OTRA_VENTANA = 'Este gasto cambió en otra ventana. Lo que escribas aquí no se guarda ni se envía.';

/** Las salidas cuando no se puede seguir en este formulario: título, explicación y botón. */
export const SALIDAS = {
  'no-abierto': {
    titulo: 'No pudimos abrir ese gasto',
    explicacion: 'Inténtalo de nuevo.',
    boton: 'Volver a intentar',
    conLista: false,
  },
  'no-esta': {
    titulo: 'Ese gasto sin guardar ya no está',
    explicacion: 'Puede que se haya guardado o descartado en otra ventana. Revisa la lista antes de anotarlo de nuevo.',
    boton: 'Continuar',
    conLista: true,
  },
  'otra-ventana': {
    titulo: 'Este gasto se abrió en otra ventana',
    explicacion:
      'Desde aquí no se envió nada. Sigue en la otra ventana o vuelve a abrirlo aquí. Antes de anotarlo de nuevo, revisa la lista de Gastos.',
    boton: VOLVER_A_ABRIR,
    conLista: true,
  },
  desaparecio: {
    titulo: 'Este gasto sin guardar ya no está',
    explicacion: 'No se envió nada desde aquí. Revisa la lista de Gastos y vuelve a abrir «Nuevo gasto».',
    boton: VOLVER_A_ABRIR,
    conLista: true,
  },
  cerrado: {
    titulo: 'Aquí ya no se puede guardar',
    explicacion: 'No se envió nada. Revisa la lista de Gastos y vuelve a abrir «Nuevo gasto».',
    boton: VOLVER_A_ABRIR,
    conLista: true,
  },
} as const;

// --- el formulario de un gasto recuperado ---

export const GASTO_RECUPERADO = 'Recuperamos tu gasto sin guardar. Revísalo antes de guardarlo.';
export const VIAJE_QUE_YA_NO_EXISTE = 'El viaje que habías elegido ya no existe. Quedó sin viaje.';
export const CAMION_QUE_YA_NO_ESTA = 'El camión que habías elegido ya no está disponible. Revisa el camión.';
export const PARA_ELEGIR_OTRA_CATEGORIA = 'Si quieres elegir otra categoría, toca «Empezar de nuevo».';
export const NO_SE_ENVIO_REVISA = 'Todavía no se envió: revisa estos cambios y vuelve a guardar.';

/** «Quitamos «Peajes» porque ya no está disponible. Habías anotado $ 800.» (sin nombre si la categoría ya no existe). */
export function categoriaQuitada(nombre: string | null, monto: string | null): string {
  const que = nombre === null ? 'una categoría que' : `«${nombre}» porque`;
  return `Quitamos ${que} ya no está disponible.${monto === null ? '' : ` Habías anotado ${monto}.`}`;
}

export const NO_PUDIMOS_REVISAR_EL_VIAJE = 'No pudimos revisar el viaje que habías elegido.';
/**
 * La opción del selector para el viaje recuperado que todavía no está en la lista (se está pidiendo, o su pedido falló). Corta: el
 * selector no parte líneas y a 320 px con letra grande una frase larga se queda sin lo importante.
 */
export const VIAJE_SIN_REVISAR_OPCION = 'Viaje sin revisar';
/** El error del campo si se toca «Guardar» y el pedido de ese viaje falló. */
export const REINTENTA_O_QUITA_EL_VIAJE = 'No pudimos revisar ese viaje. Toca Reintentar o elige «Sin viaje».';

// --- la revisión antes de enviar ---

export const SIN_SENAL_AL_REVISAR =
  'No hay señal. No pudimos revisar si ya estaba guardado, así que no se envió. Lo escrito sigue aquí. Cuando vuelva, toca Reintentar.';
export const SENAL_LENTA_AL_REVISAR = 'La señal está lenta y no pudimos revisar si ya estaba guardado. No se envió. Toca Reintentar.';
export const NO_PUDIMOS_REVISAR = 'No pudimos revisar si ya estaba guardado, así que no se envió.';
export const NO_PUDIMOS_REVISAR_CATEGORIAS = 'No pudimos revisar tus categorías, así que no se envió. Toca Reintentar.';
export const REVISANDO_EL_VIAJE =
  'Todavía estamos revisando el viaje que habías elegido, así que no se envió. Espera un momento y toca Reintentar.';

// --- la revisión antes de «Empezar de nuevo» (en un gasto nuevo y en uno recuperado) ---

export const REVISANDO_AL_EMPEZAR = 'Revisando si ya estaba guardado…';
/** No nombra «Reintentar»: el de la barra de guardado guardaría, que no es lo que se pidió. */
export const NO_PUDIMOS_REVISAR_AL_EMPEZAR = 'No pudimos revisar si ya estaba guardado. No cambiamos nada.';
