// «Nuevo viaje» y la edición: los kilómetros, la nota y los problemas de cada entrega van plegados detrás de un botón («Agregar …»).
// Textos y reglas PURAS de esos pliegues.
import type { KmModo, ViajeFormErrors, ViajeFormField, ViajeFormValues } from './viaje-form';

/** El botón que despliega los kilómetros. */
export const BOTON_AGREGAR_KM = 'Agregar kilómetros';
/** El campo del modo «recorridos» (un solo número) y su ayuda. */
export const ETIQUETA_KM_DEL_VIAJE = 'Km del viaje';
export const AYUDA_KM_DEL_VIAJE = 'Los km que hiciste en el viaje, en total.';
/** El grupo de los dos km del tablero: su nombre (solo para lectores de pantalla) y su ayuda. */
export const LEYENDA_KM_DEL_TABLERO = 'Km del tablero';
export const AYUDA_KM_DEL_TABLERO = 'Los km del tablero al salir y al llegar. Si el viaje sigue en curso, anota solo el de salida.';
/** Los dos botones que cambian la forma de anotar los kilómetros. */
export const BOTON_ANOTAR_TABLERO = 'Anotar los del tablero';
export const BOTON_ANOTAR_TOTAL = 'Anotar solo el total';

/** El botón que despliega la nota, y cómo se llama el campo (en la base la columna sigue siendo `observaciones`). */
export const BOTON_AGREGAR_NOTA = 'Agregar nota';
export const ETIQUETA_NOTA = 'Nota';

/** El botón que despliega «Problemas o novedades» en una entrega. */
export const BOTON_AGREGAR_PROBLEMA = 'Agregar un problema';
/** Su nombre accesible: hay uno por entrega, así que dice de cuál es. EMPIEZA con el texto que se ve. */
export function nombreDeAgregarProblema(numero: number): string {
  return `${BOTON_AGREGAR_PROBLEMA} en la entrega ${numero}`;
}

/** ¿Hay algo escrito? (Solo espacios no cuenta: se guarda como vacío.) */
export function hayTexto(texto: string): boolean {
  return texto.trim() !== '';
}

/** ¿Hay algún dato de km, en cualquiera de las dos formas? Entonces los km se ven desplegados: un pliegue cerrado no esconde datos. */
export function hayDatosDeKm(values: Pick<ViajeFormValues, 'kmInicial' | 'kmFinal' | 'kmRecorridos'>): boolean {
  return [values.kmInicial, values.kmFinal, values.kmRecorridos].some(hayTexto);
}

/** ¿Hay algún error de km? Despliega los km en el mismo render en que aparece. */
export function hayErrorDeKm(campos: ViajeFormErrors['campos']): boolean {
  return campos.kmInicial !== undefined || campos.kmFinal !== undefined || campos.kmRecorridos !== undefined;
}

/** El primer campo de cada forma de anotar los km: a dónde va el foco al desplegar y al cambiar de forma. */
export function primerCampoDeKm(modo: KmModo): ViajeFormField {
  return modo === 'recorridos' ? 'kmRecorridos' : 'kmInicial';
}
