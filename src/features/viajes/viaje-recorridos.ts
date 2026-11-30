import type { ViajeFormValues } from './viaje-form';
import type { ViajeOpcion } from './viaje-opciones';

/**
 * «Repetir un recorrido»: en un viaje NUEVO, mientras Origen y Destino están vacíos, se ofrecen los recorridos (par origen y
 * destino) de los viajes más recientes para completar los dos de un toque. Textos y reglas puras (sin React ni Supabase).
 */

/** El título visible del grupo (y su nombre para el lector de pantalla). */
export const TITULO_REPETIR_RECORRIDO = 'Repetir un recorrido';

/** Cuántos recorridos distintos se ofrecen como máximo: pocos, para que se elijan de un vistazo y no tapen el formulario. */
export const MAX_RECORRIDOS = 3;

export interface Recorrido {
  /** Identifica al recorrido (la `key` en pantalla): origen y destino en su forma comparable. */
  clave: string;
  /** Tal como se escribió en el viaje más reciente que lo hizo, sin los espacios de los costados. */
  origen: string;
  destino: string;
}

/**
 * Las marcas que quedan al descomponer con NFD (U+0300 a U+036F: tildes, diéresis…), menos la virgulilla de la «ñ», que es
 * otra letra y no un acento. Armada con códigos numéricos a propósito (como en cliente-nombre.ts): con los caracteres
 * literales no se podría leer en el código.
 */
const ENIE_O_MARCA = new RegExp(
  `(n${String.fromCharCode(0x303)})|[${String.fromCharCode(0x300)}-${String.fromCharCode(0x36f)}]`,
  'g',
);

/** Forma comparable de un lugar: sin distinguir mayúsculas, acentos ni espacios de más. Solo sirve para comparar. */
function lugarComparable(lugar: string): string {
  return lugar
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(ENIE_O_MARCA, (_marca, enie: string | undefined) => enie ?? '');
}

/**
 * Los primeros `MAX_RECORRIDOS` recorridos DISTINTOS de `viajes`, en su orden (vienen del más nuevo al más viejo: gana la
 * grafía del más reciente). La ida y la vuelta son recorridos distintos. Un viaje sin origen o sin destino no cuenta.
 */
export function recorridosRecientes(viajes: ReadonlyArray<Pick<ViajeOpcion, 'origen' | 'destino'>>): Recorrido[] {
  const porClave = new Map<string, Recorrido>();
  for (const viaje of viajes) {
    if (porClave.size === MAX_RECORRIDOS) break;
    const origen = viaje.origen.trim();
    const destino = viaje.destino.trim();
    if (origen === '' || destino === '') continue;
    // Como par (JSON), no pegados con un separador: un lugar puede tener cualquier carácter.
    const clave = JSON.stringify([lugarComparable(origen), lugarComparable(destino)]);
    if (!porClave.has(clave)) porClave.set(clave, { clave, origen, destino });
  }
  return [...porClave.values()];
}

/** Los recorridos se ofrecen solo con Origen Y Destino vacíos: así elegir uno nunca pisa algo que la persona escribió. */
export function recorridoSinEscribir({ origen, destino }: Pick<ViajeFormValues, 'origen' | 'destino'>): boolean {
  return origen.trim() === '' && destino.trim() === '';
}
