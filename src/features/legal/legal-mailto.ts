import { PEDIDOS, type TipoDePedido } from './legal-textos';

const LARGO_MAXIMO_CORREO_CUENTA = 254;

/** El correo de la cuenta, en una sola línea y sin caracteres de control, o '' si no hay (el renglón queda para completar a mano). */
function limpiarCorreoDeCuenta(correo: string | null | undefined): string {
  if (typeof correo !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return correo.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, ' ').trim().slice(0, LARGO_MAXIMO_CORREO_CUENTA);
}

/** El cuerpo del correo: tres renglones para completar (el primero ya viene con el correo de la cuenta, si hay sesión). */
export function cuerpoDelPedido(correoDeLaCuenta: string | null | undefined): string {
  return [
    `Correo de mi cuenta en Elan: ${limpiarCorreoDeCuenta(correoDeLaCuenta)}`.trimEnd(),
    'Nombre:',
    'Motivo (opcional):',
    '',
  ].join('\r\n');
}

/**
 * El enlace `mailto:` de un pedido, con el asunto y el cuerpo codificados (`encodeURIComponent`). `correo` ya viene validado
 * (`validarCorreo`): no lleva nada que pueda abrir otro parámetro (`?`, `&`, `#`, `%`…).
 */
export function armarMailto(tipo: TipoDePedido, correo: string, correoDeLaCuenta?: string | null): string {
  const asunto = encodeURIComponent(PEDIDOS[tipo].asunto);
  const cuerpo = encodeURIComponent(cuerpoDelPedido(correoDeLaCuenta));
  return `mailto:${correo}?subject=${asunto}&body=${cuerpo}`;
}
