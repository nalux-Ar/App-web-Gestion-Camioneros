/**
 * El correo que ya escribió en «Ingresar» viaja a «¿Olvidaste tu contraseña?» (y vuelve) por el `state` del enrutador, para que no
 * lo tenga que escribir otra vez. Reglas, a propósito:
 * - NUNCA por la URL (queda en el historial, en los registros del servidor y en lo que se comparte) ni por localStorage /
 *   sessionStorage: el `state` vive solo en la entrada del historial de esa pestaña.
 * - Quien lo recibe NO confía en lo que trae: solo acepta un texto (`string`), sin espacios en los bordes, de 1 a 254 caracteres
 *   (el máximo de una dirección de correo). Cualquier otra cosa (otro tipo, vacío, demasiado largo) se ignora y el campo arranca vacío.
 * - Quien lo manda tampoco manda nada si el correo está vacío.
 * Un solo lugar para esas reglas: lo usan «Ingresar» y «¿Olvidaste tu contraseña?».
 */
export const MAX_CORREO_LENGTH = 254;

export interface CorreoEnTransito {
  correo: string;
}

function correoValido(valor: unknown): string {
  if (typeof valor !== 'string') return '';
  const limpio = valor.trim();
  return limpio.length > 0 && limpio.length <= MAX_CORREO_LENGTH ? limpio : '';
}

/** Lo que va en `<Link state={…}>`: `undefined` (no se manda nada) si no hay un correo válido. */
export function estadoConCorreo(correo: string): CorreoEnTransito | undefined {
  const limpio = correoValido(correo);
  return limpio === '' ? undefined : { correo: limpio };
}

/** Lo que se lee de `useLocation().state` (que puede ser cualquier cosa): el correo, o '' si no sirve. */
export function leerCorreoDeState(state: unknown): string {
  if (typeof state !== 'object' || state === null) return '';
  return correoValido((state as { correo?: unknown }).correo);
}
