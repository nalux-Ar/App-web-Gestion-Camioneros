/**
 * Configuración de los textos legales, en UN solo lugar.
 *
 * Quién responde por el servicio y el correo de contacto vienen de variables de entorno (`.env.example`, y en Vercel): el repo
 * es público, así que NI el nombre NI el correo se escriben en el código, en las pruebas ni en los comentarios. Son valores
 * públicos (van al bundle: los textos legales los muestran a cualquiera), pero no deben vivir en el repo.
 *
 * Se leen al llamar (no al cargar el módulo) para que las pruebas puedan cambiarlos con `vi.stubEnv`.
 */

/** Lo que dicen los textos cuando no hay responsable configurado. */
export const RESPONSABLE_POR_DEFECTO = 'el equipo de Elan';
/** Lo que se muestra donde va el correo cuando no hay uno válido. */
export const CORREO_NO_DISPONIBLE = '(correo de contacto no disponible todavía)';
/** Lo que dice (a la vista) un botón de enviar desactivado por falta de correo. */
export const AVISO_CORREO_NO_DISPONIBLE = 'El correo de contacto todavía no está disponible.';

const LARGO_MAXIMO_RESPONSABLE = 80;
const LARGO_MAXIMO_CORREO = 254;

// Caracteres de control, de formato invisible y de dirección de escritura (los que sirven para disfrazar un texto).
// eslint-disable-next-line no-control-regex
const CARACTERES_RAROS = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/;

/** Un correo simple y estricto: una sola `@`, parte local sin símbolos de URL, dominio con al menos un punto y etiquetas válidas. */
const CORREO = /^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

/** El responsable, ya recortado, o `null` si está vacío, es muy largo o tiene caracteres de control. */
export function validarResponsable(crudo: unknown): string | null {
  if (typeof crudo !== 'string') return null;
  const texto = crudo.trim();
  if (texto === '' || texto.length > LARGO_MAXIMO_RESPONSABLE) return null;
  if (CARACTERES_RAROS.test(texto)) return null;
  return texto;
}

/** El correo, ya recortado, o `null` si está vacío o no pasa el formato (espacios, `?`, `&`, `#`, `%`, `<`, `>`, comillas, saltos de línea, dos `@`…). */
export function validarCorreo(crudo: unknown): string | null {
  if (typeof crudo !== 'string') return null;
  const texto = crudo.trim();
  if (texto === '' || texto.length > LARGO_MAXIMO_CORREO) return null;
  return CORREO.test(texto) ? texto : null;
}

export interface LegalConfig {
  /** `null`: sin responsable válido (los textos dicen `RESPONSABLE_POR_DEFECTO`). */
  responsable: string | null;
  /** `null`: sin correo válido (los botones de enviar quedan desactivados). */
  correo: string | null;
}

export function leerLegalConfig(): LegalConfig {
  return {
    responsable: validarResponsable(import.meta.env.VITE_LEGAL_RESPONSABLE),
    correo: validarCorreo(import.meta.env.VITE_LEGAL_CORREO),
  };
}
