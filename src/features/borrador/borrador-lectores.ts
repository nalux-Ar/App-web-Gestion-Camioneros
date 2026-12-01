import { isValidDateString } from '@/lib/dates';
import { charLength } from '@/lib/text';
import { isUuid } from '@/lib/uuid';

/**
 * Ayudantes para leer un borrador guardado en el navegador. Lo que sale de `localStorage` es texto que pudo escribir otra versión de la
 * app, quedar cortado o ser tocado a mano: no se confía en su forma. Cada ayudante recibe un valor DESCONOCIDO y devuelve el valor ya
 * comprobado o `null` (rechazado). Nada se corrige ni se recorta: un dato rechazado invalida el borrador entero.
 *
 * Los usan el sobre del borrador (`borrador-sobre.ts`) y el lector de datos de cada formulario, que arma su objeto campo por campo
 * (nunca con un spread de lo leído).
 *
 * Ojo con los topes de `leerTexto`: si un lector rechaza algo que el formulario deja escribir, ese borrador deja de actualizarse (el
 * escritor no guarda lo que no podría volver a leer). Conviene un tope holgado, no el límite exacto del campo.
 */

/** Un objeto simple (ni `null` ni lista), para leer sus campos uno por uno. */
export function leerObjeto(valor: unknown): Readonly<Record<string, unknown>> | null {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor) ? (valor as Record<string, unknown>) : null;
}

/** Texto (también vacío) de hasta `maximo` caracteres (code points, como cuenta la base). */
export function leerTexto(valor: unknown, maximo: number): string | null {
  return typeof valor === 'string' && charLength(valor, maximo) <= maximo ? valor : null;
}

export function leerBooleano(valor: unknown): boolean | null {
  return typeof valor === 'boolean' ? valor : null;
}

export function leerUuid(valor: unknown): string | null {
  return isUuid(valor) ? valor : null;
}

/** Un uuid, o '' (así dicen los formularios «nada elegido»). */
export function leerUuidOVacio(valor: unknown): string | null {
  return valor === '' ? '' : leerUuid(valor);
}

/** Una fecha 'YYYY-MM-DD' que existe en el calendario. */
export function leerFecha(valor: unknown): string | null {
  return typeof valor === 'string' && isValidDateString(valor) ? valor : null;
}

/** Una fecha, o '' (un campo de fecha borrado). */
export function leerFechaOVacia(valor: unknown): string | null {
  return valor === '' ? '' : leerFecha(valor);
}

/** Uno de los valores de la lista (puede incluir ''). */
export function leerOpcion<T extends string>(valor: unknown, opciones: readonly T[]): T | null {
  return opciones.find((opcion) => opcion === valor) ?? null;
}

/** Una lista de hasta `maximo` elementos, todos aceptados por `leerElemento`. Una más larga se rechaza entera: no se recorta. */
export function leerLista<T>(valor: unknown, maximo: number, leerElemento: (elemento: unknown) => T | null): T[] | null {
  if (!Array.isArray(valor) || valor.length > maximo) return null;
  const lista: T[] = [];
  for (const elemento of valor) {
    const leido = leerElemento(elemento);
    if (leido === null) return null;
    lista.push(leido);
  }
  return lista;
}
