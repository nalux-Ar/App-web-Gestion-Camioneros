/**
 * Después de «Borrar mi cuenta» (o de descubrir que la contraseña era de otra cuenta) se llega a «Ingresar» con un aviso. Viaja por DOS
 * caminos, a propósito:
 *
 *  1. Un flag de MÓDULO (memoria de esta pestaña, nunca storage ni URL): se marca justo ANTES de cerrar la sesión local. Hace falta porque
 *     el cierre dispara SIGNED_OUT y `RequireAuth` monta «Ingresar» ANTES de que la pantalla alcance a navegar con su `state`: «Ingresar»
 *     lo lee al montarse (`avisoPendiente`) y lo consume en un efecto (`limpiarAviso`).
 *  2. El `state` del enrutador (como el correo en `correo-en-transito.ts`), de respaldo. Quien lo recibe no confía en lo que trae: solo
 *     vale el booleano `true` exacto.
 *
 * Además, el flag «sesión de una cuenta ya borrada»: se borró pero este equipo no pudo cerrar la sesión; mientras esté puesto, la app
 * no manda a esa persona a «Bienvenida» (el usuario ya no existe) sino a un mensaje con el botón de cerrar la sesión.
 */
export interface CuentaBorradaEnTransito {
  cuentaBorrada: true;
}

export const AVISO_CUENTA_BORRADA = 'Tu cuenta se borró.';
export const AVISO_OTRA_CUENTA = 'Esa contraseña es de otra cuenta. Por seguridad cerramos la sesión: vuelve a entrar.';

export type TipoDeAviso = 'cuenta-borrada' | 'otra-cuenta';

export const TEXTO_DE_AVISO: Record<TipoDeAviso, string> = {
  'cuenta-borrada': AVISO_CUENTA_BORRADA,
  'otra-cuenta': AVISO_OTRA_CUENTA,
};

let pendiente: TipoDeAviso | null = null;
let sesionDeCuentaBorrada = false;

export function marcarAviso(tipo: TipoDeAviso): void {
  pendiente = tipo;
}
/** Lo que hay anotado, sin consumirlo (seguro dentro de un inicializador de `useState`, que React puede correr dos veces). */
export function avisoPendiente(): TipoDeAviso | null {
  return pendiente;
}
export function limpiarAviso(): void {
  pendiente = null;
}

export function marcarSesionDeCuentaBorrada(): void {
  sesionDeCuentaBorrada = true;
}
export function hayCuentaBorradaConSesionAbierta(): boolean {
  return sesionDeCuentaBorrada;
}
export function limpiarSesionDeCuentaBorrada(): void {
  sesionDeCuentaBorrada = false;
}

/** Lo que va en `navigate('/ingresar', { state })`. */
export function estadoCuentaBorrada(): CuentaBorradaEnTransito {
  return { cuentaBorrada: true };
}

/** Lo que se lee de `useLocation().state` (que puede ser cualquier cosa). */
export function leerCuentaBorradaDeState(state: unknown): boolean {
  if (typeof state !== 'object' || state === null) return false;
  return (state as { cuentaBorrada?: unknown }).cuentaBorrada === true;
}
