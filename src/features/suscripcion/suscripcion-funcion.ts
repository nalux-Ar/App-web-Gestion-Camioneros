import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from '@supabase/supabase-js';

import { NETWORK_ERROR_MESSAGE, SERVER_ERROR_MESSAGE } from '@/features/auth/auth-errors';
import { UserMessageError } from '@/lib/data-errors';
import { writeTimeoutSignal } from '@/lib/db';
import { supabase } from '@/lib/supabase';
import {
  ERR_CANCELAR_NO_DISPONIBLE,
  ERR_COBRO_VIVO,
  ERR_GENERICO,
  ERR_INTERNO,
  ERR_LENTO_PAGAR,
  ERR_MP_NO_RESPONDE,
  ERR_NO_DISPONIBLE,
  ERR_NO_DISPONIBLE_AUN,
  ERR_NO_SABEMOS_SI_SE_CANCELO,
  ERR_SESION,
  ERR_SIN_CUENTA,
  ERR_SIN_SENAL_CANCELAR,
  ERR_SOLICITUD,
} from './suscripcion-cobro-textos';

/**
 * La llamada a la función de servidor `suscripcion` (acciones `crear` y `cancelar`). El servidor saca la cuenta de la sesión: acá solo
 * viaja la acción (nunca un id de cuenta ni de transportista).
 *
 * `supabase.functions.invoke` NO tira ante un error: lo devuelve en `error`, de TRES clases distintas:
 *  - `FunctionsHttpError`: la función contestó con un error; el cuerpo (`{ codigo, mensaje }`) viaja en `error.context` (un `Response`).
 *  - `FunctionsRelayError`: el servicio no pudo ni ejecutar la función.
 *  - `FunctionsFetchError`: no hubo respuesta (sin señal, o se cortó por el tiempo máximo).
 * Además, una función sin publicar contesta un 404 que NO trae `codigo`. Todo se convierte en un `ErrorDeCobro` con un texto propio:
 * del `mensaje` del servidor no se muestra nada.
 */

export type AccionDeCobro = 'crear' | 'cancelar';

/** Más que los 45 s que el servidor se da a sí mismo: si se corta acá, es de verdad que no hubo respuesta. */
export const TIEMPO_MAXIMO_FUNCION_MS = 60_000;

export type TipoDeFalla = 'codigo' | 'sin-senal' | 'tiempo' | 'servicio' | 'sin-publicar' | 'otro';

export class ErrorDeCobro extends UserMessageError {
  /** El `codigo` estable del servidor, o `null` si la falla no vino de la función. */
  readonly codigo: string | null;
  readonly tipo: TipoDeFalla;

  constructor(userMessage: string, opciones: { codigo?: string | null; tipo: TipoDeFalla; cause?: unknown }) {
    super(userMessage, { retryable: true, cause: opciones.cause });
    this.name = 'ErrorDeCobro';
    this.codigo = opciones.codigo ?? null;
    this.tipo = opciones.tipo;
  }
}

/** Los códigos que manda la función y que la app sabe contar (los demás se tratan como desconocidos). */
const CODIGOS_CONOCIDOS = [
  'sin_sesion',
  'origen_no_permitido',
  'metodo_no_permitido',
  'solicitud_invalida',
  'sin_cuenta',
  'cobro_vivo',
  'cobro_apagado',
  'cobro_en_prueba',
  'no_disponible',
  'mercado_pago_no_responde',
  'no_se_pudo_cancelar',
  'error_interno',
] as const;

function esCodigoConocido(valor: unknown): valor is (typeof CODIGOS_CONOCIDOS)[number] {
  return typeof valor === 'string' && (CODIGOS_CONOCIDOS as readonly string[]).includes(valor);
}

/** El texto propio de cada `codigo`. Al cancelar, todo lo que deja la duda de si llegó a cancelarse dice «no sabemos si se canceló». */
export function mensajeDeCodigo(codigo: string | null, accion: AccionDeCobro): string {
  if (!esCodigoConocido(codigo)) return accion === 'cancelar' ? ERR_NO_SABEMOS_SI_SE_CANCELO : ERR_GENERICO;
  switch (codigo) {
    case 'sin_sesion':
      return ERR_SESION;
    case 'origen_no_permitido':
    case 'metodo_no_permitido':
    case 'solicitud_invalida':
      return ERR_SOLICITUD;
    case 'sin_cuenta':
      return ERR_SIN_CUENTA;
    case 'cobro_vivo':
      return ERR_COBRO_VIVO;
    case 'cobro_apagado':
    case 'cobro_en_prueba':
      return ERR_NO_DISPONIBLE_AUN;
    case 'no_disponible':
      return accion === 'cancelar' ? ERR_NO_SABEMOS_SI_SE_CANCELO : ERR_NO_DISPONIBLE;
    case 'mercado_pago_no_responde':
      return accion === 'cancelar' ? ERR_NO_SABEMOS_SI_SE_CANCELO : ERR_MP_NO_RESPONDE;
    case 'no_se_pudo_cancelar':
      return ERR_NO_SABEMOS_SI_SE_CANCELO;
    case 'error_interno':
      return accion === 'cancelar' ? ERR_NO_SABEMOS_SI_SE_CANCELO : ERR_INTERNO;
  }
}

async function leerCodigo(contexto: unknown): Promise<{ codigo: string | null; status: number | null }> {
  const status = typeof (contexto as { status?: unknown } | null)?.status === 'number' ? (contexto as { status: number }).status : null;
  try {
    const cuerpo: unknown = await (contexto as { json: () => Promise<unknown> }).json();
    const codigo = typeof cuerpo === 'object' && cuerpo !== null ? (cuerpo as { codigo?: unknown }).codigo : undefined;
    return { codigo: typeof codigo === 'string' ? codigo : null, status };
  } catch {
    return { codigo: null, status };
  }
}

/** Convierte lo que devolvió `invoke` (o lo que tiró) en un `ErrorDeCobro`. Nunca tira. */
export async function aErrorDeCobro(falla: unknown, accion: AccionDeCobro, signal?: AbortSignal): Promise<ErrorDeCobro> {
  if (falla instanceof FunctionsHttpError) {
    const { codigo, status } = await leerCodigo(falla.context);
    if (codigo !== null) return new ErrorDeCobro(mensajeDeCodigo(codigo, accion), { codigo, tipo: 'codigo', cause: falla });
    // Sin `codigo`: no la contestó nuestra función. 404 = todavía no está publicada; 401 = el puerto de entrada rechazó la sesión.
    if (status === 404) {
      return new ErrorDeCobro(accion === 'cancelar' ? ERR_CANCELAR_NO_DISPONIBLE : ERR_NO_DISPONIBLE_AUN, { tipo: 'sin-publicar', cause: falla });
    }
    if (status === 401) return new ErrorDeCobro(ERR_SESION, { codigo: 'sin_sesion', tipo: 'codigo', cause: falla });
    return new ErrorDeCobro(mensajeDeCodigo(null, accion), { tipo: 'otro', cause: falla });
  }
  if (falla instanceof FunctionsRelayError) {
    return new ErrorDeCobro(accion === 'cancelar' ? ERR_NO_SABEMOS_SI_SE_CANCELO : SERVER_ERROR_MESSAGE, { tipo: 'servicio', cause: falla });
  }
  if (falla instanceof FunctionsFetchError) {
    const causa = (falla.context ?? null) as { name?: unknown } | null;
    const cortada = signal?.aborted === true || causa?.name === 'AbortError' || causa?.name === 'TimeoutError';
    if (cortada) {
      return new ErrorDeCobro(accion === 'cancelar' ? ERR_NO_SABEMOS_SI_SE_CANCELO : ERR_LENTO_PAGAR, { tipo: 'tiempo', cause: falla });
    }
    // Se cortó la conexión con el pedido en vuelo: al cancelar no se sabe si llegó.
    return new ErrorDeCobro(accion === 'cancelar' ? ERR_NO_SABEMOS_SI_SE_CANCELO : NETWORK_ERROR_MESSAGE, { tipo: 'sin-senal', cause: falla });
  }
  return new ErrorDeCobro(mensajeDeCodigo(null, accion), { tipo: 'otro', cause: falla });
}

/**
 * Llama a la función y devuelve el cuerpo ya parseado (sin validar su forma: eso lo hace quien la usa). Sin señal desde antes de
 * mandar nada: se dice «todavía NO» sin llamar. NUNCA dice que algo salió bien si la función no lo confirmó.
 */
export async function invocarSuscripcion(accion: AccionDeCobro): Promise<unknown> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ErrorDeCobro(accion === 'cancelar' ? ERR_SIN_SENAL_CANCELAR : NETWORK_ERROR_MESSAGE, { tipo: 'sin-senal' });
  }
  const signal = writeTimeoutSignal(TIEMPO_MAXIMO_FUNCION_MS);
  let respuesta: { data: unknown; error: unknown };
  try {
    respuesta = await supabase.functions.invoke('suscripcion', { body: { accion }, signal });
  } catch (lanzada) {
    throw await aErrorDeCobro(lanzada, accion, signal);
  }
  if (respuesta.error) throw await aErrorDeCobro(respuesta.error, accion, signal);
  return respuesta.data;
}
