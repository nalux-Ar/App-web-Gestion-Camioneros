/**
 * Configuración del cobro por suscripción, en UN solo lugar.
 *
 * El link de pago y el precio vienen de variables de entorno (`.env.example`, y en Vercel): el precio es información
 * comercial y el repo es público, así que NO se escribe en el código. Las dos variables son públicas (van al bundle), pero
 * no sensibles: el link de un cobro de Mercado Pago es, por diseño, para que lo abra cualquiera.
 *
 * Se leen al llamar (no al cargar el módulo) para que las pruebas puedan cambiarlas con `vi.stubEnv`.
 */

/** Días de prueba gratis y de gracia: SOLO para los textos. Quien decide la situación de cada cuenta es la base. */
export const DIAS_DE_PRUEBA = 30;
export const DIAS_DE_GRACIA = 7;

/** Dominios de Mercado Pago aceptados para el link de pago (con todos sus subdominios). */
const DOMINIOS_DE_PAGO = ['mercadopago.com.ar', 'mercadopago.com', 'mpago.la', 'mpago.li'] as const;

const PRECIO_MAXIMO = 1_000_000_000;

/**
 * El link de pago, o `null` si está vacío o no sirve. Solo `https:` y de Mercado Pago (el dominio exacto o un subdominio:
 * `evilmercadopago.com` NO pasa), sin usuario ni contraseña en la dirección y sin puerto. Devuelve la dirección ya normalizada
 * por `URL`. Cualquier otra cosa (`javascript:`, `http:`, otro sitio, texto suelto) cuenta como vacío: el botón queda desactivado.
 */
export function validarLinkDePago(crudo: unknown): string | null {
  if (typeof crudo !== 'string') return null;
  const texto = crudo.trim();
  if (texto === '') return null;
  let url: URL;
  try {
    url = new URL(texto);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '' || url.port !== '') return null;
  const host = url.hostname.toLowerCase();
  const esDeMercadoPago = DOMINIOS_DE_PAGO.some((dominio) => host === dominio || host.endsWith(`.${dominio}`));
  return esDeMercadoPago ? url.href : null;
}

/** El precio mensual, o `null` si está vacío o no es un entero positivo (sin signos, decimales ni separadores). */
export function validarPrecioMensual(crudo: unknown): number | null {
  if (typeof crudo !== 'string') return null;
  const texto = crudo.trim();
  if (!/^\d{1,10}$/.test(texto)) return null;
  const valor = Number(texto);
  return Number.isSafeInteger(valor) && valor > 0 && valor <= PRECIO_MAXIMO ? valor : null;
}

export interface SuscripcionConfig {
  /** `null`: sin link válido (el botón de pago queda desactivado). */
  linkDePago: string | null;
  /** `null`: sin precio válido (no se muestra la línea del precio). */
  precioMensual: number | null;
}

export function leerSuscripcionConfig(): SuscripcionConfig {
  return {
    linkDePago: validarLinkDePago(import.meta.env.VITE_SUSCRIPCION_LINK_PAGO),
    precioMensual: validarPrecioMensual(import.meta.env.VITE_SUSCRIPCION_PRECIO_MENSUAL),
  };
}

/**
 * El enlace que devuelve la función `suscripcion` (cobro automático), validado OTRA VEZ acá aunque el servidor ya lo mire: solo
 * `https:`, sin usuario, contraseña ni puerto, y con el host (ya parseado, nunca con `includes`) igual a `mercadopago.com.ar` o un
 * subdominio. Es más estricto que `validarLinkDePago` (que acepta también los dominios cortos del link manual). `null` = no abrir.
 */
export function validarEnlaceAutomatico(crudo: unknown): string | null {
  if (typeof crudo !== 'string' || crudo.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(crudo.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
  const host = url.hostname.toLowerCase();
  return host === 'mercadopago.com.ar' || host.endsWith('.mercadopago.com.ar') ? url.href : null;
}
