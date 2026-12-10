import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ signOut: vi.fn(), getSession: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { signOut: h.signOut, getSession: h.getSession } } }));

import { closeLocalSession } from './close-local-session';

const sesionViva = { access_token: 'x' };

beforeEach(() => {
  h.signOut.mockReset();
  h.signOut.mockResolvedValue({ error: null });
  h.getSession.mockReset();
  h.getSession.mockResolvedValue({ data: { session: null }, error: null });
});

describe('closeLocalSession', () => {
  it('cierra solo la sesión de este navegador (scope local)', async () => {
    await closeLocalSession();
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('si signOut sale bien, está cerrada y no hace falta mirar getSession', async () => {
    await expect(closeLocalSession()).resolves.toBe(true);
    expect(h.getSession).not.toHaveBeenCalled();
  });

  it('si signOut devuelve un error pero getSession confirma que no queda sesión, está cerrada', async () => {
    h.signOut.mockResolvedValue({ error: new Error('sin señal') });
    await expect(closeLocalSession()).resolves.toBe(true);
    expect(h.getSession).toHaveBeenCalledTimes(1);
  });

  it('si signOut devuelve un error y la sesión sigue viva, NO está cerrada (token vencido sin señal)', async () => {
    h.signOut.mockResolvedValue({ error: new Error('sin señal') });
    h.getSession.mockResolvedValue({ data: { session: sesionViva }, error: null });
    await expect(closeLocalSession()).resolves.toBe(false);
  });

  it('si signOut devuelve un error y getSession también, NO está cerrada', async () => {
    h.signOut.mockResolvedValue({ error: new Error('sin señal') });
    h.getSession.mockResolvedValue({ data: { session: null }, error: new Error('no se pudo refrescar') });
    await expect(closeLocalSession()).resolves.toBe(false);
  });

  it('si signOut tira, mira getSession; si getSession también tira, NO está cerrada (y no tira)', async () => {
    h.signOut.mockRejectedValue(new Error('storage roto'));
    h.getSession.mockRejectedValue(new Error('storage roto'));
    await expect(closeLocalSession()).resolves.toBe(false);
    expect(h.getSession).toHaveBeenCalledTimes(1);
  });

  it('si signOut tira pero getSession confirma que no queda sesión, está cerrada', async () => {
    h.signOut.mockRejectedValue(new Error('inesperado'));
    await expect(closeLocalSession()).resolves.toBe(true);
  });
});
