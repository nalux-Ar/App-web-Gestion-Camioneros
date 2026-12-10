import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El arranque de la app (`main.tsx`) corre al importarlo: cada prueba arma su escenario, importa el módulo de nuevo y espera
// a que monte <App/>. Interesa el cierre de una recuperación de contraseña ABANDONADA: el marcador solo se borra si la sesión
// quedó cerrada de verdad (mismo control que «Cancelar y volver a ingresar» en Restablecer).
const h = vi.hoisted(() => ({
  signOut: vi.fn(),
  getSession: vi.fn(),
  isRecoveryPending: vi.fn(),
  clearRecoveryPending: vi.fn(),
  processAuthRedirect: vi.fn(),
  applyTheme: vi.fn(),
  resetAccentColor: vi.fn(),
  clearCachedThemePreference: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { signOut: h.signOut, getSession: h.getSession } } }));
vi.mock('./lib/recovery-lock', () => ({ isRecoveryPending: h.isRecoveryPending, clearRecoveryPending: h.clearRecoveryPending }));
vi.mock('./lib/process-auth-redirect', () => ({ processAuthRedirect: h.processAuthRedirect }));
vi.mock('./lib/theme', () => ({
  DEFAULT_THEME: 'dark',
  applyTheme: h.applyTheme,
  applyAccentColor: vi.fn(),
  resetAccentColor: h.resetAccentColor,
}));
vi.mock('./lib/theme-cache', () => ({
  readCachedThemePreference: () => null,
  clearCachedThemePreference: h.clearCachedThemePreference,
}));
vi.mock('./App', () => ({ default: () => <p id="app-montada">App</p> }));
vi.mock('./index.css', () => ({}));

const sesionViva = { access_token: 'x' };

async function arrancar() {
  vi.resetModules();
  await act(async () => {
    await import('./main');
  });
  for (let i = 0; i < 20 && !document.querySelector('#app-montada'); i++) {
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  }
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '<div id="root"></div>';
  for (const fn of Object.values(h)) fn.mockReset();
  h.isRecoveryPending.mockReturnValue(true);
  h.processAuthRedirect.mockResolvedValue({ recoveryPending: false, hadError: false });
  h.signOut.mockResolvedValue({ error: null });
  h.getSession.mockResolvedValue({ data: { session: null }, error: null });
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('arranque: recuperación de contraseña abandonada', () => {
  it('si la sesión se cierra bien, borra el marcador y vuelve al tema por defecto', async () => {
    await arrancar();
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(h.clearRecoveryPending).toHaveBeenCalledTimes(1);
    expect(h.resetAccentColor).toHaveBeenCalledTimes(1);
    expect(h.applyTheme).toHaveBeenCalledWith('dark');
    expect(h.clearCachedThemePreference).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#app-montada')).not.toBeNull();
  });

  it('si signOut devuelve un error y la sesión SIGUE viva (token vencido sin señal), NO borra el marcador ni el tema, y la app arranca igual', async () => {
    h.signOut.mockResolvedValue({ error: new Error('sin señal') });
    h.getSession.mockResolvedValue({ data: { session: sesionViva }, error: null });
    await arrancar();
    expect(h.getSession).toHaveBeenCalledTimes(1);
    expect(h.clearRecoveryPending).not.toHaveBeenCalled();
    expect(h.resetAccentColor).not.toHaveBeenCalled();
    expect(h.clearCachedThemePreference).not.toHaveBeenCalled();
    expect(document.querySelector('#app-montada')).not.toBeNull();
  });

  it('si signOut devuelve un error pero getSession confirma que no queda sesión, borra el marcador', async () => {
    h.signOut.mockResolvedValue({ error: new Error('error del servidor') });
    await arrancar();
    expect(h.clearRecoveryPending).toHaveBeenCalledTimes(1);
  });

  it('si signOut y getSession tiran, NO borra el marcador y la app arranca igual', async () => {
    h.signOut.mockRejectedValue(new Error('storage roto'));
    h.getSession.mockRejectedValue(new Error('storage roto'));
    await arrancar();
    expect(h.clearRecoveryPending).not.toHaveBeenCalled();
    expect(document.querySelector('#app-montada')).not.toBeNull();
  });

  it('si borrar el marcador tira, la app arranca igual', async () => {
    h.clearRecoveryPending.mockImplementation(() => {
      throw new Error('storage roto');
    });
    await arrancar();
    expect(document.querySelector('#app-montada')).not.toBeNull();
  });

  it('si este arranque acaba de procesar un enlace de recuperación nuevo, no cierra nada', async () => {
    h.processAuthRedirect.mockResolvedValue({ recoveryPending: true, hadError: false });
    await arrancar();
    expect(h.signOut).not.toHaveBeenCalled();
    expect(h.clearRecoveryPending).not.toHaveBeenCalled();
    expect(document.querySelector('#app-montada')).not.toBeNull();
  });

  it('sin marcador pendiente, no cierra nada', async () => {
    h.isRecoveryPending.mockReturnValue(false);
    await arrancar();
    expect(h.signOut).not.toHaveBeenCalled();
    expect(h.clearRecoveryPending).not.toHaveBeenCalled();
  });

  it('si procesar el enlace tira, igual cierra la recuperación abandonada (falla cerrado) y la app arranca', async () => {
    h.processAuthRedirect.mockRejectedValue(new Error('inesperado'));
    await arrancar();
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(h.clearRecoveryPending).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#app-montada')).not.toBeNull();
  });
});
