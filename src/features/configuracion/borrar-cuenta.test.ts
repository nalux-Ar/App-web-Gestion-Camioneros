import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// La lógica de «Borrar mi cuenta» sin React: el orden (contraseña → base → limpieza local) y cada error. Mock de supabase (auth + rpc);
// la limpieza de borradores, el cierre de sesión local y los mapeos de errores son código REAL del proyecto. Datos inventados.
const h = vi.hoisted(() => ({
  llamadas: [] as string[],
  rpcArgs: [] as unknown[],
  senales: [] as unknown[],
  signIn: vi.fn<(c: { email: string; password: string }) => Promise<{ data?: unknown; error: unknown }>>(),
  rpc: vi.fn<() => Promise<{ error: unknown }>>(),
  signOut: vi.fn<(o?: { scope?: string }) => Promise<{ error: unknown }>>(),
  getSession: vi.fn<() => Promise<{ data: { session: unknown }; error: unknown }>>(),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithPassword: (c: { email: string; password: string }) => {
        h.llamadas.push('signIn');
        return h.signIn(c);
      },
      signOut: (o?: { scope?: string }) => {
        h.llamadas.push('signOut');
        return h.signOut(o);
      },
      getSession: () => h.getSession(),
    },
    rpc: (fn: string, args: unknown) => {
      h.llamadas.push(`rpc:${fn}`);
      h.rpcArgs.push(args);
      return {
        abortSignal: (senal: unknown) => {
          h.senales.push(senal);
          return h.rpc();
        },
      };
    },
  },
}));

import { claveDeBorrador } from '@/features/borrador/borrador-sobre';
import { NETWORK_ERROR_MESSAGE, SESSION_EXPIRED_MESSAGE, GENERIC_ERROR_MESSAGE } from '@/features/auth/auth-errors';
import {
  BORRADA_SESION_ABIERTA,
  CONTRASENA_INCORRECTA,
  CONTRASENA_INCORRECTA_O_YA_BORRADA,
  FALTA_CONTRASENA_RECIENTE,
  NO_SABEMOS_SI_SE_BORRO,
  NO_SE_PUDO_BORRAR,
  COBRO_AUTOMATICO_ACTIVO,
  OTROS_USUARIOS,
  PALABRA_CONFIRMACION,
  PALABRA_MAL,
  borrarMiCuenta,
  confirmacionValida,
  mensajeDeReautenticacion,
  normalizarConfirmacion,
  resultadoDeErrorDeBorrado,
} from './borrar-cuenta';

const CORREO = 'persona@ejemplo.com';
const CLAVE = 'una-clave-de-ejemplo';
const USUARIO = 'a0000000-0000-4000-8000-000000000001';
const BORRADOR = claveDeBorrador(USUARIO, 'gasto');

const credencialesMal = () => new AuthApiError('Invalid login credentials', 400, 'invalid_credentials');
const rpcFalla = (code: string, message = 'texto interno del servidor') => ({ error: { code, message, details: '', hint: '' } });
const borradores = () => Object.keys(localStorage).filter((k) => k.startsWith('elan:borrador:'));

beforeEach(() => {
  h.llamadas.length = 0;
  h.rpcArgs.length = 0;
  h.senales.length = 0;
  h.signIn.mockReset().mockResolvedValue({ data: { user: { id: USUARIO } }, error: null });
  h.rpc.mockReset().mockResolvedValue({ error: null });
  h.signOut.mockReset().mockResolvedValue({ error: null });
  h.getSession.mockReset().mockResolvedValue({ data: { session: null }, error: null });
  localStorage.clear();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

afterEach(() => {
  localStorage.clear();
});

describe('la palabra de confirmación', () => {
  it.each([
    ['BORRAR', true],
    ['borrar', true],
    ['  Borrar  ', true],
    ['\tbOrRaR\n', true],
    ['BORRAR!', false],
    ['BOR RAR', false],
    ['borra', false],
    ['', false],
    ['   ', false],
    ['BORRARR', false],
  ])('«%s» → %s', (escrito, valida) => {
    expect(confirmacionValida(escrito)).toBe(valida);
  });

  it('se normaliza con trim + mayúsculas, y lo que se manda a la base es SIEMPRE «BORRAR»', async () => {
    expect(normalizarConfirmacion('  borrar ')).toBe('BORRAR');
    expect(PALABRA_CONFIRMACION).toBe('BORRAR');
    await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(h.rpcArgs).toEqual([{ p_confirmacion: 'BORRAR' }]);
  });
});

describe('el orden: contraseña → base → limpieza local', () => {
  it('reautentica con el correo de la sesión y la contraseña, LUEGO llama a la base, LUEGO cierra la sesión solo en este equipo', async () => {
    const resultado = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(resultado).toEqual({ tipo: 'borrada' });
    expect(h.signIn).toHaveBeenCalledWith({ email: CORREO, password: CLAVE });
    expect(h.llamadas).toEqual(['signIn', 'rpc:borrar_mi_cuenta', 'signOut']);
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('la llamada a la base lleva un tiempo máximo (como toda escritura)', async () => {
    await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(h.senales).toHaveLength(1);
    expect(h.senales[0]).toBeInstanceOf(AbortSignal);
  });

  it('al salir bien se borran los borradores locales (de cualquiera) y no quedan claves del usuario', async () => {
    localStorage.setItem(BORRADOR, '{"v":1}');
    localStorage.setItem('otra-clave-que-no-es-un-borrador', 'x');
    expect(borradores()).toHaveLength(1);
    await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(borradores()).toEqual([]);
    expect(localStorage.getItem('otra-clave-que-no-es-un-borrador')).toBe('x'); // no toca lo que no es un borrador
  });

  it('si algo falla ANTES de borrar, los borradores se conservan y no se cierra la sesión', async () => {
    localStorage.setItem(BORRADOR, '{"v":1}');
    h.rpc.mockResolvedValueOnce(rpcFalla('PT500'));
    await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    h.signIn.mockResolvedValueOnce({ error: credencialesMal() });
    await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: 'x' });
    expect(borradores()).toEqual([BORRADOR]);
    expect(h.signOut).not.toHaveBeenCalled();
  });

  it('si la contraseña no sirve, NO se llama a la base (nada que borrar)', async () => {
    h.signIn.mockResolvedValue({ error: credencialesMal() });
    const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: 'mal' });
    expect(r).toEqual({ tipo: 'error', mensaje: CONTRASENA_INCORRECTA, incierto: false, definitivo: false, ofrecerCerrar: false });
    expect(h.llamadas).toEqual(['signIn']);
  });

  it('se borró pero este equipo no pudo cerrar la sesión: lo dice (sin botón para reintentar) en lugar de mentir', async () => {
    h.signOut.mockResolvedValue({ error: { message: 'storage roto' } });
    h.getSession.mockResolvedValue({ data: { session: { access_token: 't' } }, error: null });
    const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(r).toEqual({ tipo: 'borrada-sesion-abierta', mensaje: BORRADA_SESION_ABIERTA });
  });

  it('un signOut que devuelve error pero deja la sesión cerrada cuenta como cerrada', async () => {
    h.signOut.mockResolvedValue({ error: { message: 'no se pudo avisar al servidor' } });
    h.getSession.mockResolvedValue({ data: { session: null }, error: null });
    expect(await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE })).toEqual({ tipo: 'borrada' });
  });
});

describe('paso 1: volver a poner la contraseña', () => {
  it('contraseña incorrecta (invalid_credentials): «La contraseña no es correcta.»', () => {
    expect(CONTRASENA_INCORRECTA).toBe('La contraseña no es correcta.');
    expect(mensajeDeReautenticacion(credencialesMal())).toBe(CONTRASENA_INCORRECTA);
  });

  it('también la versión vieja de Auth, que no mandaba `code`', () => {
    expect(mensajeDeReautenticacion(new AuthApiError('Invalid login credentials', 400, undefined))).toBe(CONTRASENA_INCORRECTA);
  });

  it('tras un intento incierto, avisa que la cuenta pudo haberse borrado ya (y empieza con la frase de siempre)', async () => {
    expect(CONTRASENA_INCORRECTA_O_YA_BORRADA.startsWith(CONTRASENA_INCORRECTA)).toBe(true);
    h.signIn.mockResolvedValue({ error: credencialesMal() });
    const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: 'x', incierto: true });
    expect(r).toEqual({ tipo: 'error', mensaje: CONTRASENA_INCORRECTA_O_YA_BORRADA, incierto: true, definitivo: false, ofrecerCerrar: true });
  });

  it('sin señal (el navegador sin red): el mensaje de sin señal que ya usa la app', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    h.signIn.mockResolvedValue({ error: new AuthRetryableFetchError('Failed to fetch', 0) });
    const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(r).toMatchObject({ tipo: 'error', mensaje: NETWORK_ERROR_MESSAGE });
    expect(h.llamadas).toEqual(['signIn']);
  });

  it('error de red de fetch (AuthRetryableFetchError) con el navegador «en línea»: sin señal', async () => {
    h.signIn.mockResolvedValue({ error: new AuthRetryableFetchError('Failed to fetch', 0) });
    expect(await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE })).toMatchObject({ mensaje: NETWORK_ERROR_MESSAGE });
  });

  it('una excepción de red (fetch que tira) también es sin señal, y no se llama a la base', async () => {
    h.signIn.mockRejectedValue(new TypeError('Failed to fetch'));
    const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(r).toMatchObject({ tipo: 'error', mensaje: NETWORK_ERROR_MESSAGE, definitivo: false });
    expect(h.llamadas).toEqual(['signIn']);
  });

  it('demasiados intentos: el texto de siempre de la app, nunca el del servidor', async () => {
    h.signIn.mockResolvedValue({ error: new AuthApiError('Request rate limit reached: texto crudo', 429, 'over_request_rate_limit') });
    const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(r).toMatchObject({ tipo: 'error', mensaje: 'Hiciste muchos intentos. Espera unos minutos y prueba de nuevo.' });
    expect(JSON.stringify(r)).not.toContain('texto crudo');
  });
});

describe('paso 2: cada código de la base', () => {
  it.each([
    ['28000', SESSION_EXPIRED_MESSAGE, false],
    ['22023', PALABRA_MAL, false],
    ['PT403', FALTA_CONTRASENA_RECIENTE, false],
    ['PT409', OTROS_USUARIOS, true],
    ['PT500', NO_SE_PUDO_BORRAR, false],
  ])('%s → su texto en «tú»', async (code, mensaje, definitivo) => {
    h.rpc.mockResolvedValue(rpcFalla(code));
    const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(r).toEqual({ tipo: 'error', mensaje, incierto: false, definitivo, ofrecerCerrar: false });
    // Si no se borró, no se tocó nada local.
    expect(h.signOut).not.toHaveBeenCalled();
  });

  it('PT403 (falta contraseña reciente) se resuelve pidiendo la contraseña de nuevo: el texto lo dice', () => {
    expect(FALTA_CONTRASENA_RECIENTE).toBe('Por seguridad, necesitamos tu contraseña otra vez. Escríbela y toca el botón de nuevo.');
  });

  it('PT409 es el único que no tiene arreglo desde la app (bloquea el botón); PT500 sí se puede repetir', () => {
    expect(resultadoDeErrorDeBorrado({ code: 'PT409' })).toMatchObject({ definitivo: true });
    expect(resultadoDeErrorDeBorrado({ code: 'PT500' })).toMatchObject({ definitivo: false });
    expect(NO_SE_PUDO_BORRAR).toContain('no se borró nada');
  });

  it('nunca se muestra el texto crudo del servidor', async () => {
    for (const code of ['28000', '22023', 'PT403', 'PT409', 'PT500', '42501', 'PGRST202', '']) {
      h.rpc.mockResolvedValue(rpcFalla(code, 'TEXTO_CRUDO_DEL_SERVIDOR relation "miembros" violates'));
      const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
      expect(JSON.stringify(r), code).not.toContain('TEXTO_CRUDO');
    }
  });

  it('un error sin código que no es de red (la función no existe todavía, un permiso): texto genérico, y NO dice que no se sabe si se borró', async () => {
    for (const code of ['PGRST202', '42501']) {
      h.rpc.mockResolvedValue(rpcFalla(code));
      expect(await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE }), code).toMatchObject({
        mensaje: expect.not.stringContaining('No sabemos'),
        incierto: false,
      });
    }
    for (const code of ['PGRST202', '42501']) {
      expect(resultadoDeErrorDeBorrado({ message: 'algo raro', code })).toEqual({
        tipo: 'error',
        mensaje: GENERIC_ERROR_MESSAGE,
        incierto: false,
        definitivo: false,
        ofrecerCerrar: false,
      });
    }
  });
});

describe('red caída en el paso 2: no se sabe si se borró', () => {
  it('«Failed to fetch» (objeto plano de PostgREST): el mensaje de «no sabemos», se puede reintentar y NO se borra nada local', async () => {
    localStorage.setItem(BORRADOR, '{"v":1}');
    h.rpc.mockResolvedValue({ error: { message: 'TypeError: Failed to fetch', code: '', details: '', hint: '' } });
    const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(r).toEqual({ tipo: 'error', mensaje: NO_SABEMOS_SI_SE_BORRO, incierto: true, definitivo: false, ofrecerCerrar: false });
    expect(h.signOut).not.toHaveBeenCalled();
    expect(borradores()).toEqual([BORRADOR]);
  });

  it('el texto es exactamente el acordado', () => {
    expect(NO_SABEMOS_SI_SE_BORRO).toBe(
      'No sabemos si la cuenta se borró por un problema de conexión. Vuelve a intentarlo: si ya se borró, no vas a poder entrar con tu correo.',
    );
  });

  it('sin red según el navegador, un timeout, una excepción y un 502 de un gateway dan el mismo mensaje', async () => {
    const casos: Array<() => void> = [
      () => {
        Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
        h.rpc.mockResolvedValue(rpcFalla(''));
      },
      () => h.rpc.mockResolvedValue({ error: { message: 'TimeoutError: signal timed out', code: '' } }),
      () => h.rpc.mockRejectedValue(new TypeError('Failed to fetch')),
      () => h.rpc.mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' })),
      () => h.rpc.mockResolvedValue({ error: { message: 'Bad gateway', code: '', status: 502 } }),
    ];
    for (const preparar of casos) {
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
      preparar();
      const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
      expect(r).toMatchObject({ tipo: 'error', mensaje: NO_SABEMOS_SI_SE_BORRO, incierto: true });
    }
  });

  it('el reintento vuelve a pedir TODO desde el principio (contraseña otra vez) y, si sale bien, termina', async () => {
    h.rpc.mockResolvedValueOnce({ error: { message: 'TypeError: Failed to fetch', code: '' } });
    expect(await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE })).toMatchObject({ incierto: true });
    expect(await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE, incierto: true })).toEqual({ tipo: 'borrada' });
    expect(h.llamadas).toEqual(['signIn', 'rpc:borrar_mi_cuenta', 'signIn', 'rpc:borrar_mi_cuenta', 'signOut']);
  });

  it('el reintento de una cuenta que SÍ se había borrado: la contraseña ya no entra y el texto dice que puede ser eso', async () => {
    h.signIn.mockResolvedValue({ error: credencialesMal() });
    const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE, incierto: true });
    expect(r).toMatchObject({ tipo: 'error', mensaje: CONTRASENA_INCORRECTA_O_YA_BORRADA, incierto: true });
  });
});

describe('nunca tira', () => {
  it('ni siquiera si el cierre de sesión local tira (storage roto): lo dice', async () => {
    h.signOut.mockRejectedValue(new Error('storage'));
    h.getSession.mockRejectedValue(new Error('storage'));
    expect(await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE })).toMatchObject({ tipo: 'borrada-sesion-abierta' });
  });
});

describe('B1: tiene que ser la misma persona', () => {
  it('si el ingreso devuelve otro usuario NO se llama a la base: se cierra la sesión local y se avisa', async () => {
    h.signIn.mockResolvedValue({ data: { user: { id: 'otro-usuario' } }, error: null });
    const r = await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(r).toEqual({
      tipo: 'otra-cuenta',
      mensaje: 'Esa contraseña es de otra cuenta. Por seguridad cerramos la sesión: vuelve a entrar.',
      cerrada: true,
    });
    expect(h.llamadas).toEqual(['signIn', 'signOut']);
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('el aviso queda marcado ANTES del cierre (el SIGNED_OUT monta «Ingresar» antes de que la pantalla navegue)', async () => {
    const { avisoPendiente, limpiarAviso } = await import('@/features/auth/cuenta-borrada-en-transito');
    let visto: unknown = 'no se llamó';
    h.signOut.mockImplementation(async () => {
      visto = avisoPendiente();
      return { error: null };
    });
    await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE });
    expect(visto).toBe('cuenta-borrada');
    limpiarAviso();
  });

  it('con la sesión de otra cuenta que no se pudo cerrar: cerrada=false y el aviso no queda marcado', async () => {
    const { avisoPendiente } = await import('@/features/auth/cuenta-borrada-en-transito');
    h.signIn.mockResolvedValue({ data: { user: { id: 'otro-usuario' } }, error: null });
    h.signOut.mockResolvedValue({ error: { message: 'x' } });
    h.getSession.mockResolvedValue({ data: { session: { access_token: 't' } }, error: null });
    expect(await borrarMiCuenta({ usuarioId: USUARIO, correo: CORREO, password: CLAVE })).toMatchObject({ tipo: 'otra-cuenta', cerrada: false });
    expect(avisoPendiente()).toBeNull();
  });
});

describe('PT409: dos casos distintos', () => {
  it('con message «cobro_automatico_activo»: mensaje propio y NO definitivo (se cancela y se vuelve a intentar)', () => {
    const r = resultadoDeErrorDeBorrado({ code: 'PT409', message: 'cobro_automatico_activo', details: 'Tu suscripción con cobro automático sigue activa.' });
    expect(r).toMatchObject({ tipo: 'error', mensaje: COBRO_AUTOMATICO_ACTIVO, definitivo: false, incierto: false });
    expect(JSON.stringify(r)).not.toContain('cobro_automatico_activo');
    expect(JSON.stringify(r)).not.toContain('Tu suscripción con cobro automático sigue activa.'); // el texto de la base no se muestra
  });

  it('con cualquier otro message (o sin message): «otros usuarios», definitivo', () => {
    expect(resultadoDeErrorDeBorrado({ code: 'PT409', message: 'Esta cuenta tiene otros usuarios y no se puede borrar desde la app' })).toMatchObject({ mensaje: OTROS_USUARIOS, definitivo: true });
    expect(resultadoDeErrorDeBorrado({ code: 'PT409' })).toMatchObject({ mensaje: OTROS_USUARIOS, definitivo: true });
  });

  it('el mensaje propio explica qué hacer y no es el de «otros usuarios»', () => {
    expect(COBRO_AUTOMATICO_ACTIVO).not.toBe(OTROS_USUARIOS);
    expect(COBRO_AUTOMATICO_ACTIVO).toContain('Cancélalo primero');
  });
});
