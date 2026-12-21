import { isAuthApiError } from '@supabase/supabase-js';

import {
  GENERIC_ERROR_MESSAGE,
  SESSION_EXPIRED_MESSAGE,
  mapAuthError,
} from '@/features/auth/auth-errors';
import {
  AVISO_OTRA_CUENTA,
  limpiarAviso,
  marcarAviso,
  marcarSesionDeCuentaBorrada,
} from '@/features/auth/cuenta-borrada-en-transito';
import { borrarTodosLosBorradores } from '@/features/borrador/borrador-limpieza';
import { BORRAR_COBRO_ACTIVO } from '@/features/suscripcion/suscripcion-cobro-textos';
import { closeLocalSession } from '@/lib/close-local-session';
import { classifyDataError } from '@/lib/data-errors';
import { writeTimeoutSignal } from '@/lib/db';
import { supabase } from '@/lib/supabase';

/**
 * «Borrar mi cuenta» (migración 021). La lógica de la pantalla, sin React, para poder probar cada paso y cada error por separado.
 *
 * Orden (el que importa):
 *  1. `signInWithPassword` con el correo de la sesión y la contraseña que escribió. La base NUNCA ve la contraseña: lo que exige
 *     `borrar_mi_cuenta` es que el token traiga una contraseña escrita hace menos de 5 minutos (claim `amr`, firmado por Auth).
 *     Es el MISMO usuario: `AuthProvider` recibe un `SIGNED_IN` de la misma persona y no borra borradores ni vacía la caché.
 *  2. `rpc('borrar_mi_cuenta', { p_confirmacion: 'BORRAR' })`: siempre la palabra exacta (lo que se escribe se normaliza antes).
 *  3. Solo si salió bien: se limpian los borradores locales y se cierra la sesión en ESTE equipo (`scope: 'local'`: el usuario ya no
 *     existe en el servidor, no hay nada que cerrar allá). La caché de datos y la navegación las hace la pantalla.
 *
 * Con un borrado que salió bien NADA se puede deshacer. Con uno que falló, no se toca ningún dato local: lo escrito sigue ahí.
 */

export { RUTA_BORRAR_CUENTA } from './borrar-cuenta-ruta';

/** La palabra que exige la base, tal cual (mayúsculas, sin espacios). */
export const PALABRA_CONFIRMACION = 'BORRAR';

/** «  borrar » → «BORRAR». Solo recorta los bordes y pasa a mayúsculas: «BOR RAR» sigue sin valer. */
export function normalizarConfirmacion(escrito: string): string {
  return escrito.trim().toUpperCase();
}

/** ¿Escribió la palabra (sin importar mayúsculas ni espacios alrededor)? */
export function confirmacionValida(escrito: string): boolean {
  return normalizarConfirmacion(escrito) === PALABRA_CONFIRMACION;
}

// --- Textos (de «tú») ---
export const CONTRASENA_INCORRECTA = 'La contraseña no es correcta.';
/** La base no pudo borrar y no tocó nada (PT500): se puede volver a tocar el botón. */
export const NO_SE_PUDO_BORRAR = 'No pudimos borrar tu cuenta y no se borró nada. Prueba de nuevo en unos minutos.';
/** La respuesta se perdió por la red: puede haberse borrado o no. Se deja volver a intentar. */
export const NO_SABEMOS_SI_SE_BORRO =
  'No sabemos si la cuenta se borró por un problema de conexión. Vuelve a intentarlo: si ya se borró, no vas a poder entrar con tu correo.';
/** Lo mismo que `CONTRASENA_INCORRECTA`, pero tras un intento incierto: la cuenta pudo haberse borrado ya. */
export const CONTRASENA_INCORRECTA_O_YA_BORRADA =
  'La contraseña no es correcta. Si la cuenta ya se borró, no vas a poder entrar con tu correo.';
export const FALTA_CONTRASENA_RECIENTE =
  'Por seguridad, necesitamos tu contraseña otra vez. Escríbela y toca el botón de nuevo.';
export const PALABRA_MAL = 'Escribe la palabra BORRAR para confirmar.';
/** El borrado se frenó porque hay un cobro automático vivo (PT409 con `cobro_automatico_activo`): no es definitivo, se cancela y se vuelve a intentar. */
export const COBRO_AUTOMATICO_ACTIVO = BORRAR_COBRO_ACTIVO;
export const OTROS_USUARIOS = 'Esta cuenta tiene otros usuarios y no se puede borrar desde la app. Escríbenos y te ayudamos.';
/** Se borró, pero este equipo no pudo cerrar su sesión (storage roto). Sin botón: ya no hay cuenta. */
export const BORRADA_SESION_ABIERTA =
  'Tu cuenta se borró, pero no pudimos cerrar la sesión en este equipo. Cierra esta pestaña o borra los datos del sitio en tu navegador.';

/** Lo que pasa al borrar, en palabras simples (un punto por renglón; la pantalla los muestra tal cual). */
export const AVISOS_BORRAR_CUENTA = [
  'Se borran para siempre tus viajes, gastos, clientes, camiones, entregas y devoluciones, y tu usuario.',
  'Se borra en el momento y no se puede deshacer: no podemos recuperar nada.',
  'Si más adelante creas una cuenta con este mismo correo, no tendrás otra prueba gratis.',
] as const;
export const AVISO_PAGO_NO_SE_DEVUELVE = 'Si ya pagaste la suscripción, el pago no se devuelve al borrar la cuenta.';

export type ResultadoBorrado =
  /** Se borró y la sesión de este equipo ya está cerrada: falta solo llevar a «Ingresar». */
  | { tipo: 'borrada' }
  /** Se borró, pero la sesión local no se pudo cerrar. */
  | { tipo: 'borrada-sesion-abierta'; mensaje: string }
  /** La contraseña era de OTRA cuenta (el ingreso devolvió otro usuario): no se llamó a la base. `cerrada`: la sesión local quedó cerrada. */
  | { tipo: 'otra-cuenta'; mensaje: string; cerrada: boolean }
  | {
      tipo: 'error';
      mensaje: string;
      /** No se sabe si se borró (la respuesta se perdió): el próximo intento lo tiene en cuenta. */
      incierto: boolean;
      /** No tiene sentido volver a tocar el botón (hay otros usuarios en la cuenta). */
      definitivo: boolean;
      /** La cuenta pudo haberse borrado ya y la sesión de este equipo sigue abierta: se ofrece «Cerrar sesión en este equipo». */
      ofrecerCerrar: boolean;
    };

function error(
  mensaje: string,
  extra: { incierto?: boolean; definitivo?: boolean; ofrecerCerrar?: boolean } = {},
): ResultadoBorrado {
  return {
    tipo: 'error',
    mensaje,
    incierto: extra.incierto ?? false,
    definitivo: extra.definitivo ?? false,
    ofrecerCerrar: extra.ofrecerCerrar ?? false,
  };
}

function esCredencialesInvalidas(falla: unknown): boolean {
  if (!isAuthApiError(falla)) return false;
  if (falla.code === 'invalid_credentials') return true;
  // Versiones viejas de Auth no mandaban `code` en este caso.
  return falla.code === undefined && falla.status === 400 && /invalid login credentials/i.test(falla.message);
}

/** El error del paso 1 (volver a poner la contraseña) en palabras. Nunca texto crudo del servidor. */
export function mensajeDeReautenticacion(falla: unknown, incierto = false): string {
  if (esCredencialesInvalidas(falla)) return incierto ? CONTRASENA_INCORRECTA_O_YA_BORRADA : CONTRASENA_INCORRECTA;
  return mapAuthError(falla); // sin señal, demasiados intentos, servicio caído…
}

/** El `message` que pone la base en el PT409 del cobro vivo (migración 023). */
const CODIGO_COBRO_ACTIVO = 'cobro_automatico_activo';

function mensajeDe(falla: unknown): string {
  return typeof falla === 'object' && falla !== null && typeof (falla as { message?: unknown }).message === 'string'
    ? (falla as { message: string }).message.trim()
    : '';
}

/**
 * El error del paso 2 (la llamada a la base) en palabras. Los códigos son los de la migración 021 y se leen del `code` tal cual
 * (PostgREST convierte `PT403` en un HTTP 403, pero el código viaja en el error). Lo que no se reconoce: si fue la conexión (sin
 * señal, tiempo agotado o un 5xx sin código) NO se sabe si se borró; el resto no tocó nada.
 */
export function resultadoDeErrorDeBorrado(falla: unknown): ResultadoBorrado {
  const code = typeof falla === 'object' && falla !== null && typeof (falla as { code?: unknown }).code === 'string'
    ? (falla as { code: string }).code
    : '';
  switch (code) {
    case '28000':
      return error(SESSION_EXPIRED_MESSAGE);
    case '22023':
      return error(PALABRA_MAL);
    case 'PT403':
      return error(FALTA_CONTRASENA_RECIENTE);
    case 'PT409':
      // Dos PT409 distintos: un cobro automático vivo (se arregla cancelando) y otros usuarios en la cuenta (no tiene arreglo desde la app).
      if (mensajeDe(falla).includes(CODIGO_COBRO_ACTIVO)) return error(COBRO_AUTOMATICO_ACTIVO);
      return error(OTROS_USUARIOS, { definitivo: true });
    case 'PT500':
      return error(NO_SE_PUDO_BORRAR);
    default:
      break;
  }
  const clase = classifyDataError(falla);
  if (clase === 'network' || clase === 'timeout' || clase === 'server') return error(NO_SABEMOS_SI_SE_BORRO, { incierto: true });
  if (clase === 'session') return error(SESSION_EXPIRED_MESSAGE);
  return error(GENERIC_ERROR_MESSAGE);
}

interface PedidoDeBorrado {
  /** El usuario de la sesión: el ingreso tiene que devolver ESTE mismo (si no, la contraseña es de otra cuenta y no se borra nada). */
  usuarioId: string;
  /** El correo de la sesión (nunca uno escrito a mano: se borra la cuenta con la que se entró). */
  correo: string;
  password: string;
  /** El intento anterior terminó sin saber si se borró. */
  incierto?: boolean;
}

/** Hace el borrado completo. NUNCA tira: todo se devuelve como resultado. */
export async function borrarMiCuenta({ usuarioId, correo, password, incierto = false }: PedidoDeBorrado): Promise<ResultadoBorrado> {
  // 1. Contraseña escrita ahora (la base lo comprueba en el token).
  let falla: unknown = null;
  let idDelIngreso: string | null = null;
  try {
    const { data, error: errorDeIngreso } = await supabase.auth.signInWithPassword({ email: correo, password });
    falla = errorDeIngreso;
    if (!errorDeIngreso) idDelIngreso = data?.user?.id ?? null;
  } catch (lanzada) {
    falla = lanzada;
  }
  if (falla) {
    // Tras un «no sabemos si se borró», una contraseña que ya no entra casi seguro es una cuenta que ya no existe: se ofrece cerrar.
    return error(mensajeDeReautenticacion(falla, incierto), { incierto, ofrecerCerrar: incierto && esCredencialesInvalidas(falla) });
  }

  // Otra cuenta: NO se llama a la base. La sesión que dejó el ingreso es la de esa otra cuenta, así que se cierra (aviso antes: el cierre
  // dispara SIGNED_OUT y «Ingresar» se monta antes de que la pantalla navegue).
  if (idDelIngreso !== usuarioId) {
    marcarAviso('otra-cuenta');
    const cerrada = await closeLocalSession();
    if (!cerrada) limpiarAviso();
    return { tipo: 'otra-cuenta', mensaje: AVISO_OTRA_CUENTA, cerrada };
  }

  // 2. El borrado. Con tiempo máximo, como toda escritura: si se corta, se dice que no se sabe (no que falló).
  falla = null;
  try {
    const respuesta = await supabase
      .rpc('borrar_mi_cuenta', { p_confirmacion: PALABRA_CONFIRMACION })
      .abortSignal(writeTimeoutSignal());
    falla = respuesta.error;
  } catch (lanzada) {
    falla = lanzada;
  }
  if (falla) return resultadoDeErrorDeBorrado(falla);

  // 3. Se borró. Lo local del usuario ya no sirve para nada: borradores y sesión (solo en este equipo).
  borrarTodosLosBorradores();
  marcarAviso('cuenta-borrada'); // antes del cierre: ver arriba
  const cerrada = await closeLocalSession();
  if (!cerrada) {
    limpiarAviso();
    marcarSesionDeCuentaBorrada(); // que una recarga del miembro no la mande a «Bienvenida»
  }
  return cerrada ? { tipo: 'borrada' } : { tipo: 'borrada-sesion-abierta', mensaje: BORRADA_SESION_ABIERTA };
}
