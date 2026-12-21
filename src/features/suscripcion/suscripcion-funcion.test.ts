import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ invoke: vi.fn<(nombre: string, opciones: { body: unknown; signal: AbortSignal }) => Promise<{ data: unknown; error: unknown }>>() }));
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke: h.invoke } } }));

import { UserMessageError, mapDataError } from '@/lib/data-errors';
import { cancelarPagoAutomatico, crearPagoAutomatico } from './suscripcion-api';
import * as T from './suscripcion-cobro-textos';
import { ErrorDeCobro, TIEMPO_MAXIMO_FUNCION_MS, invocarSuscripcion, mensajeDeCodigo, type AccionDeCobro } from './suscripcion-funcion';

const TEXTO_CRUDO = 'TEXTO_CRUDO_DEL_SERVIDOR relation "mp_cobros" SELECT *';
const cuerpoHttp = (status: number, cuerpo: unknown) =>
  new FunctionsHttpError(new Response(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } }));
const conError = (error: unknown) => h.invoke.mockResolvedValue({ data: null, error });

async function falla(accion: AccionDeCobro): Promise<ErrorDeCobro> {
  try {
    await invocarSuscripcion(accion);
  } catch (e) {
    expect(e).toBeInstanceOf(ErrorDeCobro);
    return e as ErrorDeCobro;
  }
  throw new Error('tenía que fallar');
}

beforeEach(() => {
  h.invoke.mockReset();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});
afterEach(() => vi.restoreAllMocks());

describe('lo que se manda a la función', () => {
  it('solo la acción: nunca un id de cuenta ni de transportista', async () => {
    h.invoke.mockResolvedValue({ data: { enlace: 'https://www.mercadopago.com.ar/x' }, error: null });
    await crearPagoAutomatico();
    h.invoke.mockResolvedValue({ data: { cancelada: true }, error: null });
    await cancelarPagoAutomatico();
    expect(h.invoke.mock.calls.map(([nombre, o]) => [nombre, o.body])).toEqual([
      ['suscripcion', { accion: 'crear' }],
      ['suscripcion', { accion: 'cancelar' }],
    ]);
    expect(JSON.stringify(h.invoke.mock.calls)).not.toMatch(/transportista|user_id|monto|precio/i);
  });

  it('lleva un tiempo máximo mayor que los 45 s que tarda el servidor, y la señal no está cortada de entrada', async () => {
    h.invoke.mockResolvedValue({ data: { cancelada: false }, error: null });
    await cancelarPagoAutomatico();
    expect(TIEMPO_MAXIMO_FUNCION_MS).toBeGreaterThan(45_000);
    expect(h.invoke.mock.calls[0]![1].signal.aborted).toBe(false);
  });
});

describe('crear: la respuesta', () => {
  it('con {enlace} lo devuelve tal cual (quien lo abre lo valida)', async () => {
    h.invoke.mockResolvedValue({ data: { enlace: 'https://www.mercadopago.com.ar/subscriptions/checkout?x=1' }, error: null });
    expect(await crearPagoAutomatico()).toEqual({ enlace: 'https://www.mercadopago.com.ar/subscriptions/checkout?x=1', simulado: false });
  });

  it.each([[null], [{}], [{ enlace: '' }], [{ enlace: 5 }], ['texto']])('una respuesta sin enlace (%j) es un error genérico', async (data) => {
    h.invoke.mockResolvedValue({ data, error: null });
    await expect(crearPagoAutomatico()).rejects.toMatchObject({ userMessage: T.ERR_GENERICO });
  });
});

describe('cancelar: nunca se da por cancelada sin que el servidor lo confirme', () => {
  it('{cancelada:true} y {cancelada:false}', async () => {
    h.invoke.mockResolvedValue({ data: { cancelada: true }, error: null });
    expect(await cancelarPagoAutomatico()).toEqual({ cancelada: true });
    h.invoke.mockResolvedValue({ data: { cancelada: false }, error: null });
    expect(await cancelarPagoAutomatico()).toEqual({ cancelada: false });
  });

  it.each([[null], [{}], [{ cancelada: 'true' }], [{ cancelada: 1 }], ['ok'], [{ ok: true }]])('una respuesta rara (%j) NO es «cancelada»: es «no sabemos»', async (data) => {
    h.invoke.mockResolvedValue({ data, error: null });
    await expect(cancelarPagoAutomatico()).rejects.toMatchObject({ userMessage: T.ERR_NO_SABEMOS_SI_SE_CANCELO });
  });
});

describe('cada código de error del servidor tiene su texto propio (nunca el crudo)', () => {
  const PAGAR: Record<string, string> = {
    sin_sesion: T.ERR_SESION,
    origen_no_permitido: T.ERR_SOLICITUD,
    metodo_no_permitido: T.ERR_SOLICITUD,
    solicitud_invalida: T.ERR_SOLICITUD,
    sin_cuenta: T.ERR_SIN_CUENTA,
    cobro_vivo: T.ERR_COBRO_VIVO,
    cobro_apagado: T.ERR_NO_DISPONIBLE_AUN,
    cobro_en_prueba: T.ERR_NO_DISPONIBLE_AUN,
    no_disponible: T.ERR_NO_DISPONIBLE,
    mercado_pago_no_responde: T.ERR_MP_NO_RESPONDE,
    no_se_pudo_cancelar: T.ERR_NO_SABEMOS_SI_SE_CANCELO,
    error_interno: T.ERR_INTERNO,
  };
  const STATUS: Record<string, number> = { sin_sesion: 401, origen_no_permitido: 403, metodo_no_permitido: 405, solicitud_invalida: 400, sin_cuenta: 404, cobro_vivo: 409, cobro_apagado: 503, cobro_en_prueba: 423, no_disponible: 503, mercado_pago_no_responde: 502, no_se_pudo_cancelar: 502, error_interno: 500 };

  it.each(Object.entries(PAGAR))('crear + %s', async (codigo, texto) => {
    conError(cuerpoHttp(STATUS[codigo]!, { codigo, mensaje: TEXTO_CRUDO }));
    const e = await falla('crear');
    expect(e.userMessage).toBe(texto);
    expect(e.codigo).toBe(codigo);
    expect(e.userMessage).not.toContain('CRUDO');
    expect(mapDataError(e)).toBe(texto); // el patrón de formularios lo muestra tal cual
  });

  it.each(Object.keys(PAGAR))('cancelar + %s: o su texto propio, o «no sabemos si se canceló» (nunca «cancelada»)', async (codigo) => {
    conError(cuerpoHttp(STATUS[codigo]!, { codigo, mensaje: TEXTO_CRUDO }));
    const e = await falla('cancelar');
    expect(e.userMessage).not.toContain('CRUDO');
    expect(e.userMessage).not.toMatch(/Listo|cancelaste/);
    expect(e.codigo).toBe(codigo);
    const incierto = ['no_disponible', 'mercado_pago_no_responde', 'no_se_pudo_cancelar', 'error_interno'];
    if (incierto.includes(codigo)) expect(e.userMessage).toBe(T.ERR_NO_SABEMOS_SI_SE_CANCELO);
    else expect(e.userMessage).toBe(PAGAR[codigo]);
  });

  it('un código que no conocemos: texto genérico (y «no sabemos» al cancelar)', async () => {
    conError(cuerpoHttp(500, { codigo: 'algo_nuevo', mensaje: TEXTO_CRUDO }));
    expect((await falla('crear')).userMessage).toBe(T.ERR_GENERICO);
    expect((await falla('cancelar')).userMessage).toBe(T.ERR_NO_SABEMOS_SI_SE_CANCELO);
    expect(mensajeDeCodigo(null, 'crear')).toBe(T.ERR_GENERICO);
  });
});

describe('los tres tipos de error de functions.invoke, más la función sin publicar', () => {
  it('FunctionsHttpError con cuerpo que no es JSON: genérico', async () => {
    conError(cuerpoHttp(500, '<html>' + TEXTO_CRUDO));
    const e = await falla('crear');
    expect(e.userMessage).toBe(T.ERR_GENERICO);
    expect(e.tipo).toBe('otro');
  });

  it('FunctionsHttpError 404 SIN «codigo» = la función todavía no está publicada', async () => {
    conError(cuerpoHttp(404, { code: 'NOT_FOUND', message: 'Requested function was not found' }));
    const crear = await falla('crear');
    expect(crear.tipo).toBe('sin-publicar');
    expect(crear.userMessage).toBe(T.ERR_NO_DISPONIBLE_AUN);
    const cancelar = await falla('cancelar');
    expect(cancelar.tipo).toBe('sin-publicar');
    expect(cancelar.userMessage).toBe(T.ERR_CANCELAR_NO_DISPONIBLE);
  });

  it('un 404 CON codigo «sin_cuenta» no es «sin publicar»', async () => {
    conError(cuerpoHttp(404, { codigo: 'sin_cuenta', mensaje: 'x' }));
    expect((await falla('crear')).tipo).toBe('codigo');
  });

  it('FunctionsHttpError 401 sin codigo (el puerto de entrada rechazó la sesión) → «ingresa de nuevo»', async () => {
    conError(cuerpoHttp(401, { code: 401, message: 'Invalid JWT' }));
    expect((await falla('crear')).userMessage).toBe(T.ERR_SESION);
  });

  it('FunctionsRelayError: servicio caído', async () => {
    conError(new FunctionsRelayError(new Response(null, { status: 500 })));
    const crear = await falla('crear');
    expect(crear.tipo).toBe('servicio');
    expect(crear.userMessage).toContain('servicio no está disponible');
    expect((await falla('cancelar')).userMessage).toBe(T.ERR_NO_SABEMOS_SI_SE_CANCELO);
  });

  it('FunctionsFetchError sin señal en medio del pedido: crear dice sin señal; cancelar «no sabemos si se canceló»', async () => {
    conError(new FunctionsFetchError(new TypeError('Failed to fetch')));
    const crear = await falla('crear');
    expect(crear.tipo).toBe('sin-senal');
    expect(crear.userMessage).toBe('No hay señal. Revisa la conexión y prueba de nuevo.');
    expect((await falla('cancelar')).userMessage).toBe(T.ERR_NO_SABEMOS_SI_SE_CANCELO);
  });

  it('FunctionsFetchError por tiempo agotado (AbortError / TimeoutError): crear «señal lenta»; cancelar «no sabemos si se canceló»', async () => {
    for (const nombre of ['AbortError', 'TimeoutError']) {
      conError(new FunctionsFetchError(new DOMException('signal timed out', nombre)));
      const crear = await falla('crear');
      expect(crear.tipo).toBe('tiempo');
      expect(crear.userMessage).toBe(T.ERR_LENTO_PAGAR);
      const cancelar = await falla('cancelar');
      expect(cancelar.tipo).toBe('tiempo');
      expect(cancelar.userMessage).toBe(T.ERR_NO_SABEMOS_SI_SE_CANCELO);
    }
  });

  it('si el tiempo máximo corta la señal, se cuenta como tiempo agotado aunque el error no diga su nombre', async () => {
    h.invoke.mockImplementation(async (_n, o) => {
      vi.spyOn(o.signal, 'aborted', 'get').mockReturnValue(true);
      return { data: null, error: new FunctionsFetchError(new Error('x')) };
    });
    expect((await falla('cancelar')).tipo).toBe('tiempo');
  });

  it('invoke tira en vez de devolver el error: también se convierte (nunca texto crudo)', async () => {
    h.invoke.mockRejectedValue(new Error(TEXTO_CRUDO));
    const e = await falla('crear');
    expect(e.userMessage).toBe(T.ERR_GENERICO);
    expect(JSON.stringify(e.userMessage)).not.toContain('CRUDO');
  });

  it('sin conexión desde antes: ni llama. Crear: «No hay señal»; cancelar: «todavía NO se canceló»', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    expect((await falla('crear')).userMessage).toBe('No hay señal. Revisa la conexión y prueba de nuevo.');
    expect((await falla('cancelar')).userMessage).toBe(T.ERR_SIN_SENAL_CANCELAR);
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it('el error es un UserMessageError reintentable (el patrón de formularios lo muestra tal cual)', async () => {
    conError(cuerpoHttp(502, { codigo: 'mercado_pago_no_responde', mensaje: 'x' }));
    const e = await falla('crear');
    expect(e).toBeInstanceOf(UserMessageError);
    expect(e.retryable).toBe(true);
  });
});
