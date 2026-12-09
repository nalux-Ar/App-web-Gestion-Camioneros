import { isPasswordValid } from './password';

/**
 * Estado de las dos contraseñas de una pantalla de contraseña NUEVA (Restablecer, Crear cuenta):
 * - `idle`: no hay nada que decir (el segundo campo está vacío, o coinciden pero todavía no cumplen los requisitos: la lista de
 *   requisitos de arriba ya dice qué falta, no se pinta nada de verde).
 * - `match`: coinciden Y cumplen los requisitos: los dos campos se pintan de verde y aparece el texto «Las contraseñas coinciden».
 * - `mismatch`: el segundo campo tiene texto y no es igual al primero.
 */
export type PasswordMatchState = 'idle' | 'match' | 'mismatch';

export function getPasswordMatchState(password: string, confirmation: string): PasswordMatchState {
  if (confirmation.length === 0) return 'idle';
  if (password !== confirmation) return 'mismatch';
  return isPasswordValid(password) ? 'match' : 'idle';
}
