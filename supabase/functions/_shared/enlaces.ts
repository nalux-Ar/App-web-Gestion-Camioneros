const DOMINIO_MP = 'mercadopago.com.ar';

/**
 * Devuelve el enlace normalizado solo si es https, sin usuario ni clave, y su host es
 * exactamente mercadopago.com.ar o un subdominio. Se compara el host ya parseado (nunca
 * con `includes`): «mercadopago.com.ar.malo.com» y «malo.com/mercadopago.com.ar» no pasan.
 */
export function enlaceMercadoPago(valor: unknown): string | null {
  if (typeof valor !== 'string' || valor.length > 2048) return null;
  let u: URL;
  try {
    u = new URL(valor);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname;
  if (host !== DOMINIO_MP && !host.endsWith(`.${DOMINIO_MP}`)) return null;
  return u.href;
}
