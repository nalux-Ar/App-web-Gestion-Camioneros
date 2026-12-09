import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

// `processAuthRedirect` es el único lugar que interpreta cómo vuelve la persona desde un correo de Supabase Auth. Dos formatos:
// `?token_hash=…&type=recovery` (se canjea con `verifyOtp`) y el fragmento `#access_token=…&refresh_token=…` o `#error=…`. Lo sensible
// se saca de la URL con `replaceState` ANTES de cualquier `await`, y NUNCA se escribe en la consola. Los valores de abajo son inventados.
const h = vi.hoisted(() => ({
  calls: [] as string[],
  initialize: vi.fn(),
  verifyOtp: vi.fn(),
  setSession: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { initialize: h.initialize, verifyOtp: h.verifyOtp, setSession: h.setSession } },
}));

import { isRecoveryPending } from './recovery-lock';
import { processAuthRedirect } from './process-auth-redirect';

const TOKEN = 'token-de-prueba-123';
const CAMINO = '/restablecer-contrasena';
const BASE = 'http://localhost:3000';

// Llama al `replaceState` ORIGINAL (el del prototipo), no al espía: preparar la URL no cuenta como una llamada del código que se prueba.
function irA(rutaYConsulta: string, estado: unknown = null) {
  Object.getPrototypeOf(window.history).replaceState.call(window.history, estado, '', rutaYConsulta);
}
const urlActual = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

let reemplazar: MockInstance<History['replaceState']>;
let consola: MockInstance[];

beforeEach(() => {
  h.calls.length = 0;
  h.initialize.mockReset();
  h.verifyOtp.mockReset();
  h.setSession.mockReset();
  h.initialize.mockImplementation(async () => {
    h.calls.push('initialize');
  });
  h.verifyOtp.mockImplementation(async () => {
    h.calls.push('verifyOtp');
    return { data: {}, error: null };
  });
  h.setSession.mockImplementation(async () => {
    h.calls.push('setSession');
    return { data: {}, error: null };
  });
  localStorage.clear();
  irA('/');
  reemplazar = vi.spyOn(window.history, 'replaceState');
  reemplazar.mockImplementation(function (this: History, ...args: Parameters<History['replaceState']>) {
    h.calls.push('replaceState');
    return Object.getPrototypeOf(window.history).replaceState.apply(this, args);
  });
  consola = (['log', 'info', 'warn', 'error', 'debug'] as const).map((metodo) => vi.spyOn(console, metodo).mockImplementation(() => {}));
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  irA('/');
});

const huboConsola = () => consola.some((espia) => espia.mock.calls.length > 0);

describe('processAuthRedirect: una URL común', () => {
  it('sin nada de auth: no toca la URL, no llama a Supabase y no marca nada', async () => {
    irA(`${CAMINO}?volver=%2Fgastos#seccion`);
    const resultado = await processAuthRedirect();
    expect(resultado).toEqual({ recoveryPending: false, hadError: false });
    expect(reemplazar).not.toHaveBeenCalled();
    expect(h.initialize).not.toHaveBeenCalled();
    expect(h.verifyOtp).not.toHaveBeenCalled();
    expect(h.setSession).not.toHaveBeenCalled();
    expect(urlActual()).toBe(`${CAMINO}?volver=%2Fgastos#seccion`);
    expect(isRecoveryPending()).toBe(false);
  });

  it('un `type=recovery` suelto, sin `token_hash`, no cuenta como enlace', async () => {
    irA(`${CAMINO}?type=recovery`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: false });
    expect(reemplazar).not.toHaveBeenCalled();
    expect(urlActual()).toBe(`${CAMINO}?type=recovery`);
  });

  it('un fragmento con solo `access_token` (sin `refresh_token`) no es un enlace de auth: no se toca', async () => {
    irA(`${CAMINO}#access_token=${TOKEN}`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: false });
    expect(reemplazar).not.toHaveBeenCalled();
    expect(h.setSession).not.toHaveBeenCalled();
  });
});

describe('processAuthRedirect: enlace de recuperación (`?token_hash=…&type=recovery`)', () => {
  it('canjea con verifyOtp (después de `initialize`), marca la recuperación pendiente y avisa', async () => {
    irA(`${CAMINO}?token_hash=${TOKEN}&type=recovery`);
    const resultado = await processAuthRedirect();
    expect(resultado).toEqual({ recoveryPending: true, hadError: false });
    expect(h.verifyOtp).toHaveBeenCalledTimes(1);
    expect(h.verifyOtp).toHaveBeenCalledWith({ token_hash: TOKEN, type: 'recovery' });
    expect(h.calls.indexOf('initialize')).toBeLessThan(h.calls.indexOf('verifyOtp'));
    expect(isRecoveryPending()).toBe(true);
    expect(h.setSession).not.toHaveBeenCalled();
  });

  it('LIMPIA la URL con replaceState de forma síncrona, antes de cualquier `await` y antes de canjear', async () => {
    irA(`${CAMINO}?token_hash=${TOKEN}&type=recovery`);
    const pendiente = processAuthRedirect(); // sin await: solo corre lo síncrono
    expect(urlActual()).toBe(CAMINO); // ya limpia, sin esperar a Supabase
    expect(h.calls[0]).toBe('replaceState');
    expect(h.verifyOtp).not.toHaveBeenCalled(); // todavía no se canjeó
    await pendiente;
    expect(h.calls).toEqual(['replaceState', 'initialize', 'verifyOtp']);
  });

  it('usa replaceState (no pushState: no suma una entrada al historial) y conserva el `state` del historial', async () => {
    irA(`${CAMINO}?token_hash=${TOKEN}&type=recovery`, { marca: 'k1' });
    const empujar = vi.spyOn(window.history, 'pushState');
    const largo = window.history.length;
    await processAuthRedirect();
    expect(empujar).not.toHaveBeenCalled();
    expect(window.history.length).toBe(largo);
    expect(reemplazar).toHaveBeenCalledTimes(1);
    expect(reemplazar.mock.calls[0][0]).toEqual({ marca: 'k1' });
    expect(reemplazar.mock.calls[0][1]).toBe('');
    expect(reemplazar.mock.calls[0][2]).toBe(CAMINO);
  });

  it('conserva los demás parámetros del query y el ancla, y saca solo `token_hash` y `type`', async () => {
    irA(`${CAMINO}?volver=%2Fgastos&token_hash=${TOKEN}&x=1&type=recovery#ancla`);
    await processAuthRedirect();
    expect(urlActual()).toBe(`${CAMINO}?volver=%2Fgastos&x=1#ancla`);
    expect(urlActual()).not.toContain(TOKEN);
  });

  it('el enlace se puede canjear una vez: si verifyOtp devuelve error (vencido o ya usado) → hadError, sin marca, URL limpia', async () => {
    h.verifyOtp.mockResolvedValue({ data: {}, error: { message: 'Token has expired or is invalid', status: 403 } });
    irA(`${CAMINO}?token_hash=${TOKEN}&type=recovery`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: true });
    expect(isRecoveryPending()).toBe(false);
    expect(urlActual()).toBe(CAMINO);
  });

  it('si verifyOtp tira (sin red), no rompe: hadError y sin marca', async () => {
    h.verifyOtp.mockRejectedValue(new TypeError('Failed to fetch'));
    irA(`${CAMINO}?token_hash=${TOKEN}&type=recovery`);
    await expect(processAuthRedirect()).resolves.toEqual({ recoveryPending: false, hadError: true });
    expect(isRecoveryPending()).toBe(false);
  });

  it('si `initialize` tira, tampoco rompe el arranque y no llega a canjear', async () => {
    h.initialize.mockRejectedValue(new Error('boom'));
    irA(`${CAMINO}?token_hash=${TOKEN}&type=recovery`);
    await expect(processAuthRedirect()).resolves.toEqual({ recoveryPending: false, hadError: true });
    expect(h.verifyOtp).not.toHaveBeenCalled();
    expect(isRecoveryPending()).toBe(false);
  });

  it('la clave del query puede venir codificada (%74oken_hash): se canjea y se limpia igual', async () => {
    irA(`${CAMINO}?%74oken_hash=${TOKEN}&type=recovery`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: true, hadError: false });
    expect(h.verifyOtp).toHaveBeenCalledWith({ token_hash: TOKEN, type: 'recovery' });
    expect(urlActual()).toBe(CAMINO);
  });

  it('si replaceState falla igual se canjea (no se rompe el arranque por la barra de direcciones)', async () => {
    reemplazar.mockImplementation(() => {
      throw new DOMException('no', 'SecurityError');
    });
    irA(`${CAMINO}?token_hash=${TOKEN}&type=recovery`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: true, hadError: false });
    expect(h.verifyOtp).toHaveBeenCalledTimes(1);
  });

  it('un path que empieza con `//` se normaliza a `/` para que replaceState no lo tome como otro origen', async () => {
    irA(`${BASE}//restablecer?token_hash=${TOKEN}&type=recovery`);
    expect(window.location.pathname).toBe('//restablecer');
    await processAuthRedirect();
    expect(reemplazar.mock.calls[0][2]).toBe('/restablecer');
    expect(urlActual()).toBe('/restablecer');
  });
});

describe('processAuthRedirect: un `type` que no es `recovery`', () => {
  it.each(['signup', 'magiclink', 'invite', 'email_change', 'RECOVERY', 'Recovery', ''])(
    '`type=%s`: NO canjea, pero saca el `token_hash` de la URL y avisa del error',
    async (tipo) => {
      irA(`${CAMINO}?token_hash=${TOKEN}&type=${tipo}`);
      expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: true });
      expect(h.verifyOtp).not.toHaveBeenCalled();
      expect(h.initialize).not.toHaveBeenCalled();
      expect(isRecoveryPending()).toBe(false);
      expect(urlActual()).toBe(CAMINO);
    },
  );

  it('sin `type`: no canjea y limpia', async () => {
    irA(`${CAMINO}?token_hash=${TOKEN}`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: true });
    expect(h.verifyOtp).not.toHaveBeenCalled();
    expect(urlActual()).toBe(CAMINO);
  });

  it('`token_hash` vacío con `type=recovery`: no canjea y limpia', async () => {
    irA(`${CAMINO}?token_hash=&type=recovery`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: true });
    expect(h.verifyOtp).not.toHaveBeenCalled();
    expect(urlActual()).toBe(CAMINO);
  });

  it('la clave en mayúsculas (TOKEN_HASH) no se canjea (no es la canónica) pero tampoco queda visible en la URL', async () => {
    irA(`${CAMINO}?TOKEN_HASH=${TOKEN}&type=recovery`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: true });
    expect(h.verifyOtp).not.toHaveBeenCalled();
    expect(urlActual()).toBe(CAMINO);
  });
});

describe('processAuthRedirect: fragmento (`#access_token=…`, formato viejo)', () => {
  it('de recuperación: setSession con los dos tokens, marca la recuperación pendiente y limpia el fragmento ANTES de canjear', async () => {
    irA(`${CAMINO}#access_token=acceso-de-prueba&refresh_token=renovar-de-prueba&type=recovery`);
    const pendiente = processAuthRedirect();
    expect(urlActual()).toBe(CAMINO); // sin `#…`, ya limpio antes del primer `await`
    expect(h.calls[0]).toBe('replaceState');
    expect(h.setSession).toHaveBeenCalledTimes(1); // setSession se llama de forma síncrona, pero DESPUÉS de limpiar
    expect(h.calls).toEqual(['replaceState', 'setSession']);
    expect(await pendiente).toEqual({ recoveryPending: true, hadError: false });
    expect(h.setSession).toHaveBeenCalledWith({ access_token: 'acceso-de-prueba', refresh_token: 'renovar-de-prueba' });
    expect(isRecoveryPending()).toBe(true);
    expect(h.initialize).not.toHaveBeenCalled(); // setSession ya espera la inicialización por dentro
    expect(h.verifyOtp).not.toHaveBeenCalled();
  });

  it('de otro tipo (signup, magiclink…): abre la sesión normal, sin marcar recuperación', async () => {
    irA(`${CAMINO}#access_token=acceso-de-prueba&refresh_token=renovar-de-prueba&type=signup`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: false });
    expect(h.setSession).toHaveBeenCalledTimes(1);
    expect(isRecoveryPending()).toBe(false);
    expect(urlActual()).toBe(CAMINO);
  });

  it('sin `type`: también sesión normal, sin marca', async () => {
    irA(`${CAMINO}#access_token=acceso-de-prueba&refresh_token=renovar-de-prueba`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: false });
    expect(isRecoveryPending()).toBe(false);
  });

  it('con error en el fragmento (`#error=…&error_code=otp_expired`): hadError, NO llama a setSession, limpia la URL', async () => {
    irA(`${CAMINO}#error=access_denied&error_code=otp_expired&error_description=Texto+crudo+del+servidor`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: true });
    expect(h.setSession).not.toHaveBeenCalled();
    expect(isRecoveryPending()).toBe(false);
    expect(urlActual()).toBe(CAMINO);
  });

  it('con solo `error_code` (sin `error`) también cuenta como error', async () => {
    irA(`${CAMINO}#error_code=otp_expired`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: true });
    expect(urlActual()).toBe(CAMINO);
  });

  it('si setSession devuelve error: hadError y sin marca', async () => {
    h.setSession.mockResolvedValue({ data: {}, error: { message: 'invalid' } });
    irA(`${CAMINO}#access_token=acceso-de-prueba&refresh_token=renovar-de-prueba&type=recovery`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: false, hadError: true });
    expect(isRecoveryPending()).toBe(false);
  });

  it('si setSession tira: hadError, no rompe', async () => {
    h.setSession.mockRejectedValue(new Error('boom'));
    irA(`${CAMINO}#access_token=acceso-de-prueba&refresh_token=renovar-de-prueba&type=recovery`);
    await expect(processAuthRedirect()).resolves.toEqual({ recoveryPending: false, hadError: true });
    expect(isRecoveryPending()).toBe(false);
  });

  it('conserva el query (sin token_hash) al limpiar el fragmento', async () => {
    irA(`${CAMINO}?volver=%2Fgastos#access_token=acceso-de-prueba&refresh_token=renovar-de-prueba&type=recovery`);
    await processAuthRedirect();
    expect(urlActual()).toBe(`${CAMINO}?volver=%2Fgastos`);
  });
});

describe('processAuthRedirect: si vienen los dos, gana `token_hash`', () => {
  it('canjea el `token_hash`, descarta el fragmento SIN usarlo y limpia los dos de la URL', async () => {
    irA(`${CAMINO}?token_hash=${TOKEN}&type=recovery#access_token=acceso-de-prueba&refresh_token=renovar-de-prueba&type=signup`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: true, hadError: false });
    expect(h.verifyOtp).toHaveBeenCalledWith({ token_hash: TOKEN, type: 'recovery' });
    expect(h.setSession).not.toHaveBeenCalled();
    expect(urlActual()).toBe(CAMINO);
    expect(reemplazar).toHaveBeenCalledTimes(1);
  });

  it('si el `token_hash` no es de recuperación y hay fragmento: limpia los dos, no canjea el hash y usa el fragmento', async () => {
    irA(`${CAMINO}?token_hash=${TOKEN}&type=signup#access_token=acceso-de-prueba&refresh_token=renovar-de-prueba&type=recovery`);
    expect(await processAuthRedirect()).toEqual({ recoveryPending: true, hadError: false });
    expect(h.verifyOtp).not.toHaveBeenCalled();
    expect(h.setSession).toHaveBeenCalledTimes(1);
    expect(urlActual()).toBe(CAMINO);
  });
});

describe('processAuthRedirect: nada sensible a la consola', () => {
  it.each([
    ['canje de recuperación', `${CAMINO}?token_hash=${TOKEN}&type=recovery`, 'ok'],
    ['recuperación vencida', `${CAMINO}?token_hash=${TOKEN}&type=recovery`, 'error'],
    ['fragmento con tokens', `${CAMINO}#access_token=acceso-de-prueba&refresh_token=renovar-de-prueba&type=recovery`, 'ok'],
    ['fragmento con error', `${CAMINO}#error=access_denied&error_code=otp_expired&error_description=Texto+crudo`, 'ok'],
    ['excepción inesperada', `${CAMINO}?token_hash=${TOKEN}&type=recovery`, 'tira'],
  ])('%s: no escribe nada en console.*', async (_nombre, ruta, modo) => {
    if (modo === 'error') h.verifyOtp.mockResolvedValue({ data: {}, error: { message: `Error con ${TOKEN}` } });
    if (modo === 'tira') h.verifyOtp.mockRejectedValue(new Error(`Falló con ${TOKEN}`));
    irA(ruta);
    await processAuthRedirect();
    expect(huboConsola()).toBe(false);
  });
});
