import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Cuándo se borran los borradores de formularios: solo ante un hecho confirmado. Mock de supabase.auth; el AuthProvider y la capa del
// borrador son los REALES. (Qué hace de verdad auth-js en cada caso: `auth-provider-borradores-sesion.test.tsx`.)
interface Resultado {
  session: unknown;
  error: unknown;
}

const h = vi.hoisted(() => ({
  getSession: { session: null, error: null } as { session: unknown; error: unknown },
  /** Si está, `getSession` espera a esta promesa (así un evento puede llegar antes). */
  espera: null as null | Promise<void>,
  getSessionTira: false,
  llamadas: 0,
  signOut: (() => Promise.resolve({ error: null })) as () => Promise<{ error: unknown }>,
  listener: null as null | ((event: string, session: unknown) => void),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => {
        h.llamadas += 1;
        return (h.espera ?? Promise.resolve()).then(() => {
          if (h.getSessionTira) throw new Error('storage');
          return { data: { session: h.getSession.session }, error: h.getSession.error };
        });
      },
      onAuthStateChange: (callback: (event: string, session: unknown) => void) => {
        h.listener = callback;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      signOut: () => h.signOut(),
    },
  },
}));

import { AuthProvider } from './auth-provider';
import { useAuth } from './use-auth';
import type { AuthContextValue } from './auth-context';
import { crearEscritorDeBorrador } from '@/features/borrador/borrador-escritor';
import { VIGENCIA_BORRADOR_MS, claveDeBorrador } from '@/features/borrador/borrador-sobre';
import { queryClient } from '@/lib/query-client';

const uuid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const YO = uuid(1);
const OTRA = uuid(8);
const MIO = claveDeBorrador(YO, 'gasto');
const AJENO = claveDeBorrador(OTRA, 'viaje');
const SIN_SENAL: Resultado = { session: null, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' } };

const sesion = (id: string) => ({ access_token: 't', user: { id, email: 'persona@correo.test' } });

const crudo = (userId: string, cambios: Record<string, unknown> = {}) =>
  JSON.stringify({
    v: 1,
    userId,
    transportistaId: uuid(2),
    guardadoEn: Date.now() - 1000,
    id: uuid(3),
    pestana: uuid(4),
    clave: uuid(5),
    clavesPorCategoria: [],
    intentadas: [],
    datos: { origen: 'Ciudad Norte' },
    ...cambios,
  });

function sembrar() {
  localStorage.setItem(MIO, crudo(YO));
  localStorage.setItem(AJENO, crudo(OTRA));
}

const borradores = () =>
  Object.keys(localStorage)
    .filter((clave) => clave.startsWith('elan:borrador:'))
    .sort();
const LOS_DOS = [MIO, AJENO].sort();

let root: Root;
let container: HTMLElement;
const capturado: { auth: AuthContextValue | null; navigate: NavigateFunction | null } = { auth: null, navigate: null };

function Captura() {
  const auth = useAuth();
  const navigate = useNavigate();
  useEffect(() => {
    capturado.auth = auth;
    capturado.navigate = navigate;
  });
  return null;
}

async function settle() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function montar() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/gastos']}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <Captura />
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  await settle();
}

async function emitir(evento: string, session: unknown) {
  await act(async () => h.listener?.(evento, session));
  await settle();
}

async function salir() {
  let resultado: unknown;
  await act(async () => {
    resultado = await capturado.auth!.signOut();
  });
  await settle();
  return resultado;
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.getSession = { session: sesion(YO), error: null };
  h.espera = null;
  h.getSessionTira = false;
  h.llamadas = 0;
  h.signOut = () => Promise.resolve({ error: null });
  h.listener = null;
  localStorage.clear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  queryClient.clear();
});

describe('borradores al arrancar', () => {
  it('con sesión: se conservan los propios y se borran los ajenos', async () => {
    sembrar();
    await montar();
    expect(borradores()).toEqual([MIO]);
  });

  it('SIN SEÑAL (sin sesión y CON error): no se borra nada', async () => {
    sembrar();
    h.getSession = SIN_SENAL;
    await montar();
    expect(borradores()).toEqual(LOS_DOS);
    expect(capturado.auth!.status).toBe('ready');
    // El INITIAL_SESSION vacío que acompaña a ese error tampoco.
    await emitir('INITIAL_SESSION', null);
    expect(borradores()).toEqual(LOS_DOS);
    // Cuando vuelve la señal, siguen los propios.
    await emitir('TOKEN_REFRESHED', sesion(YO));
    expect(borradores()).toEqual([MIO]);
  });

  it('el INITIAL_SESSION vacío que llega ANTES que getSession no borra', async () => {
    sembrar();
    let soltar: () => void = () => {};
    h.espera = new Promise<void>((r) => (soltar = r));
    h.getSession = SIN_SENAL;
    await montar();
    await emitir('INITIAL_SESSION', null);
    expect(borradores()).toEqual(LOS_DOS);
    await act(async () => soltar());
    await settle();
    expect(borradores()).toEqual(LOS_DOS);
  });

  it('sin sesión y SIN error: se borran todos', async () => {
    sembrar();
    localStorage.setItem('elan:pref-tema', 'x');
    h.getSession = { session: null, error: null };
    await montar();
    expect(borradores()).toEqual([]);
    expect(localStorage.getItem('elan:pref-tema')).toBe('x');
  });

  it('sin sesión y SIN error pero con la sesión guardada (storage lleno: auth-js en memoria): no se borra nada', async () => {
    sembrar();
    localStorage.setItem('sb-proyecto-auth-token', '{}');
    h.getSession = { session: null, error: null };
    await montar();
    expect(capturado.auth!.status).toBe('ready');
    expect(borradores()).toEqual(LOS_DOS);
    // El INITIAL_SESSION vacío que lo acompaña tampoco.
    await emitir('INITIAL_SESSION', null);
    expect(borradores()).toEqual(LOS_DOS);
    // Si después entra alguien, los ajenos se van igual.
    await emitir('SIGNED_IN', sesion(YO));
    expect(borradores()).toEqual([MIO]);
  });

  it('sin sesión, SIN error y con solo claves auxiliares de auth: se borran todos', async () => {
    sembrar();
    localStorage.setItem('sb-proyecto-auth-token-code-verifier', 'x');
    h.getSession = { session: null, error: null };
    await montar();
    expect(borradores()).toEqual([]);
  });

  it('con la sesión guardada, SIGNED_OUT sigue borrando todo', async () => {
    sembrar();
    localStorage.setItem('sb-proyecto-auth-token', '{}');
    h.getSession = { session: null, error: null };
    await montar();
    await emitir('SIGNED_OUT', null);
    expect(borradores()).toEqual([]);
  });

  it('si ya se vio entrar a alguien antes de que responda getSession, su respuesta vacía no borra', async () => {
    sembrar();
    let soltar: () => void = () => {};
    h.espera = new Promise<void>((r) => (soltar = r));
    h.getSession = { session: null, error: null };
    await montar();
    await emitir('SIGNED_IN', sesion(YO));
    await act(async () => soltar());
    await settle();
    expect(borradores()).toEqual([MIO]);
  });

  it('mientras getSession no responde no se borra nada de nadie', async () => {
    sembrar();
    h.espera = new Promise<void>(() => {});
    await montar();
    expect(borradores()).toEqual(LOS_DOS);
  });

  it('se barren los vencidos e inservibles aunque no haya señal', async () => {
    localStorage.setItem(MIO, crudo(YO));
    localStorage.setItem(AJENO, crudo(OTRA, { guardadoEn: Date.now() - VIGENCIA_BORRADOR_MS }));
    localStorage.setItem('elan:borrador:v0:viejo', 'x');
    h.getSession = SIN_SENAL;
    await montar();
    expect(borradores()).toEqual([MIO]);
  });

  it('un cambio de pantalla vuelve a pedir la sesión: eso NO es el arranque', async () => {
    sembrar();
    h.getSession = SIN_SENAL;
    await montar();
    const antes = h.llamadas;
    h.getSession = { session: null, error: null };
    await act(async () => void capturado.navigate!('/viajes'));
    await settle();
    expect(h.llamadas).toBeGreaterThan(antes);
    expect(borradores()).toEqual(LOS_DOS);
  });

  it('el barrido es solo del arranque (no en cada cambio de pantalla)', async () => {
    await montar();
    localStorage.setItem(MIO, '{');
    await act(async () => void capturado.navigate!('/viajes'));
    await settle();
    expect(localStorage.getItem(MIO)).toBe('{');
  });
});

describe('borradores durante la sesión', () => {
  it('SIGNED_OUT (cierre en otra pestaña, sesión revocada): se borran todos', async () => {
    await montar();
    sembrar();
    await emitir('SIGNED_OUT', null);
    expect(borradores()).toEqual([]);
  });

  it.each(['INITIAL_SESSION', 'TOKEN_REFRESHED', 'USER_UPDATED', 'SIGNED_IN'])(
    'una sesión vacía con otro evento (%s) no borra',
    async (evento) => {
      await montar();
      sembrar();
      await emitir(evento, null);
      expect(borradores()).toEqual(LOS_DOS);
    },
  );

  it.each(['SIGNED_IN', 'TOKEN_REFRESHED', 'USER_UPDATED', 'PASSWORD_RECOVERY', 'INITIAL_SESSION'])(
    '%s con la misma persona: quedan los suyos y se van los ajenos',
    async (evento) => {
      await montar();
      sembrar();
      await emitir(evento, sesion(YO));
      expect(borradores()).toEqual([MIO]);
    },
  );

  it('entra OTRA persona: se borran los de la anterior y quedan los de la nueva', async () => {
    await montar();
    sembrar();
    await emitir('SIGNED_IN', sesion(OTRA));
    expect(borradores()).toEqual([AJENO]);
  });

  it('volver a ver a la misma persona no cierra el borrador que se está escribiendo', async () => {
    await montar();
    const escritor = crearEscritorDeBorrador({
      definicion: { tipo: 'viaje', leerDatos: (dato) => dato as object },
      userId: YO,
      transportistaId: uuid(2),
      leerContenido: () => ({ hayAlgo: true, claves: { unica: uuid(5), porCategoria: new Map() }, datos: {} }),
    });
    escritor.guardarLuego();
    await emitir('SIGNED_IN', sesion(YO));
    await emitir('TOKEN_REFRESHED', sesion(YO));
    await act(async () => void capturado.navigate!('/viajes'));
    await settle();
    escritor.flush();
    expect(escritor.estado()).toBe('activo');
    expect(localStorage.getItem(claveDeBorrador(YO, 'viaje'))).not.toBeNull();
    // Y al salir de verdad, ese escritor ya no puede recrearlo.
    await emitir('SIGNED_OUT', null);
    escritor.guardarLuego();
    escritor.flush();
    expect(borradores()).toEqual([]);
  });
});

describe('borradores y «Cerrar sesión»', () => {
  it('cierre logrado: se borran todos, aunque el evento no llegue', async () => {
    await montar();
    sembrar();
    expect(await salir()).toEqual({ ok: true });
    expect(borradores()).toEqual([]);
  });

  it('cierre fallido con la sesión viva: no se borra', async () => {
    await montar();
    sembrar();
    h.signOut = () => Promise.resolve({ error: new Error('sin señal') });
    expect(await salir()).toMatchObject({ ok: false });
    expect(borradores()).toEqual(LOS_DOS);
  });

  it('cierre fallido y sin poder saber qué quedó (getSession con error): no se borra', async () => {
    await montar();
    sembrar();
    h.signOut = () => Promise.resolve({ error: new Error('sin señal') });
    h.getSession = SIN_SENAL;
    expect(await salir()).toMatchObject({ ok: false });
    expect(borradores()).toEqual(LOS_DOS);
  });

  it('signOut y getSession tiran: no se borra', async () => {
    await montar();
    sembrar();
    h.signOut = () => Promise.reject(new Error('roto'));
    h.getSessionTira = true;
    expect(await salir()).toMatchObject({ ok: false });
    expect(borradores()).toEqual(LOS_DOS);
  });

  it('dio error pero la sesión ya no está: es un cierre, se borran', async () => {
    await montar();
    sembrar();
    h.signOut = () => Promise.resolve({ error: new Error('el servidor no respondió') });
    h.getSession = { session: null, error: null };
    expect(await salir()).toEqual({ ok: true });
    expect(borradores()).toEqual([]);
  });
});

// «Borrar mi cuenta» vuelve a pedir la contraseña con `signInWithPassword`: Auth emite un SIGNED_IN de la MISMA persona con un token
// nuevo (y, con la pantalla de borrar abierta, también la sesión nueva llega a `AuthProvider`). Eso NO es entrar con otra cuenta:
// no se borran sus borradores, no se vacía la caché de datos y la sesión pasa a ser la nueva sin desmontar nada.
describe('reautenticar (SIGNED_IN de la misma persona con un token nuevo)', () => {
  it('no borra sus borradores, no vacía la caché de datos y la sesión se renueva; lo ajeno sí se va como siempre', async () => {
    await montar();
    sembrar();
    queryClient.setQueryData(['tenant', 'cuenta-a', 'gastos'], [{ id: 'g1' }]);
    const antes = capturado.auth!.session;
    await emitir('SIGNED_IN', { access_token: 'token-nuevo', user: { id: YO, email: 'persona@correo.test' } });
    expect(borradores()).toEqual([MIO]);
    expect(queryClient.getQueryData(['tenant', 'cuenta-a', 'gastos'])).toEqual([{ id: 'g1' }]);
    expect(capturado.auth!.session).not.toBe(antes);
    expect((capturado.auth!.session as { access_token: string }).access_token).toBe('token-nuevo');
    expect(capturado.auth!.status).toBe('ready');
  });

  it('y el SIGNED_OUT que sigue al borrar la cuenta SÍ limpia todo (borradores y caché)', async () => {
    await montar();
    sembrar();
    queryClient.setQueryData(['tenant', 'cuenta-a', 'gastos'], [{ id: 'g1' }]);
    await emitir('SIGNED_IN', { access_token: 'token-nuevo', user: { id: YO, email: 'persona@correo.test' } });
    await emitir('SIGNED_OUT', null);
    expect(borradores()).toEqual([]);
    expect(queryClient.getQueryData(['tenant', 'cuenta-a', 'gastos'])).toBeUndefined();
  });
});
