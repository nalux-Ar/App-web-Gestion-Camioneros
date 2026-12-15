import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// La carrera de «Borrar mi cuenta»: el cierre de la sesión local dispara SIGNED_OUT (como auth-js: ANTES de que `signOut` devuelva), el
// `AuthProvider` REAL pasa a «sin sesión», `RequireAuth` manda a «Ingresar» y recién DESPUÉS navega la pantalla. El aviso tiene que verse
// igual y la URL no puede quedar con `?volver=` apuntando a la pantalla de borrar. Guards, LoginPage y AuthProvider son los reales.
const h = vi.hoisted(() => ({
  listener: null as null | ((e: string, s: unknown) => void),
  sesion: null as unknown,
  signIn: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: h.sesion }, error: null }),
      onAuthStateChange: (cb: (e: string, s: unknown) => void) => {
        h.listener = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      signInWithPassword: (c: unknown) => h.signIn(c),
      signOut: async () => {
        h.sesion = null;
        h.listener?.('SIGNED_OUT', null); // el evento llega ANTES de que signOut devuelva
        return { error: null };
      },
    },
    rpc: (fn: string) => {
      // `mi_suscripcion`: la pantalla la lee para saber si hay que cancelar el cobro antes (acá, una cuenta en prueba, sin casilla).
      if (fn === 'mi_suscripcion') {
        const lectura = {
          abortSignal: () => lectura,
          then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
            Promise.resolve({ data: [suscripcionDeEjemplo('prueba')], error: null, status: 200 }).then(ok, ko),
        };
        return lectura;
      }
      return { abortSignal: () => h.rpc() };
    },
  },
}));

import { RequireAuth, RequireGuest } from '@/app/guards';
import { AuthProvider } from '@/features/auth/auth-provider';
import { LoginPage } from '@/features/auth/pages/login-page';
import { limpiarAviso } from '@/features/auth/cuenta-borrada-en-transito';
import { MemberContext, type MemberContextValue } from '@/features/member/member-context';
import { suscripcionDeEjemplo } from '@/features/suscripcion/suscripcion-simulacion';
import { BorrarCuentaPage } from './borrar-cuenta-page';

const miembro = {
  member: { rol: 'admin', tema: 'dark', colorAcento: '#F59E0B', transportistaId: 'tenant-a', transportistaNombre: 'Cuenta de prueba', camionActivoId: null, tourVersionVista: 1 },
  status: 'ready',
  error: null,
} as unknown as MemberContextValue;

const USUARIO = 'a0000000-0000-4000-8000-000000000001';
const sesion = { access_token: 't', user: { id: USUARIO, email: 'persona@ejemplo.com' } };

let root: Root;
let app: HTMLElement;

function Ubicacion() {
  const l = useLocation();
  return <div id="ubic" data-path={l.pathname} data-search={l.search} />;
}

async function settle() {
  for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}
async function escribir(el: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function montar(ruta: string) {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[ruta]}>
        <QueryClientProvider client={new QueryClient()}>
          <AuthProvider>
            <Ubicacion />
            <Routes>
              <Route path="/ingresar" element={<RequireGuest><LoginPage /></RequireGuest>} />
              <Route path="/configuracion/borrar-cuenta" element={<RequireAuth><MemberContext.Provider value={miembro}><BorrarCuentaPage /></MemberContext.Provider></RequireAuth>} />
              <Route path="/viajes" element={<RequireAuth><p>Viajes</p></RequireAuth>} />
            </Routes>
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  await settle();
}
const path = () => document.getElementById('ubic')!.dataset.path;
const search = () => document.getElementById('ubic')!.dataset.search;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.sesion = sesion;
  h.listener = null;
  h.signIn.mockReset().mockResolvedValue({ data: { user: { id: USUARIO } }, error: null });
  h.rpc.mockReset().mockResolvedValue({ error: null });
  localStorage.clear();
  limpiarAviso();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
});
afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
});

describe('borrar la cuenta con el AuthProvider real: el SIGNED_OUT se adelanta a la navegación', () => {
  it('termina en /ingresar SIN ?volver=, con «Tu cuenta se borró.» a la vista', async () => {
    await montar('/configuracion/borrar-cuenta');
    expect(path()).toBe('/configuracion/borrar-cuenta');
    await escribir(app.querySelector<HTMLInputElement>('input:not([autocomplete="current-password"])')!, 'borrar');
    await escribir(app.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!, 'una-clave-de-ejemplo');
    await act(async () => {
      app.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });
    await settle();
    expect(path()).toBe('/ingresar');
    expect(search()).toBe('');
    expect(app.querySelector('[role="status"]')!.textContent).toBe('Tu cuenta se borró.');
  });

  it('con otra contraseña de otra cuenta: «Ingresar» con el aviso de la otra cuenta y la base nunca se llama', async () => {
    h.signIn.mockResolvedValue({ data: { user: { id: 'otro-usuario' } }, error: null });
    await montar('/configuracion/borrar-cuenta');
    await escribir(app.querySelector<HTMLInputElement>('input:not([autocomplete="current-password"])')!, 'BORRAR');
    await escribir(app.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!, 'clave-de-otra');
    await act(async () => {
      app.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });
    await settle();
    expect(path()).toBe('/ingresar');
    expect(search()).toBe('');
    expect(app.querySelector('[role="status"]')!.textContent).toBe('Esa contraseña es de otra cuenta. Por seguridad cerramos la sesión: vuelve a entrar.');
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it('el aviso se muestra UNA vez: al volver a montar «Ingresar» ya no está', async () => {
    await montar('/configuracion/borrar-cuenta');
    await escribir(app.querySelector<HTMLInputElement>('input:not([autocomplete="current-password"])')!, 'BORRAR');
    await escribir(app.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!, 'x');
    await act(async () => {
      app.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });
    await settle();
    await act(async () => root.unmount());
    root = createRoot(app);
    await montar('/ingresar');
    expect(app.querySelector('[role="status"]')).toBeNull();
  });
});

describe('RequireAuth y el ?volver=', () => {
  it('sin sesión en la pantalla de borrar: a /ingresar sin ?volver=', async () => {
    h.sesion = null;
    await montar('/configuracion/borrar-cuenta');
    expect(path()).toBe('/ingresar');
    expect(search()).toBe('');
  });

  it('en cualquier otra pantalla sigue recordando a dónde se quería ir', async () => {
    h.sesion = null;
    await montar('/viajes');
    expect(path()).toBe('/ingresar');
    expect(search()).toBe('?volver=%2Fviajes');
  });
});

describe('B2: una cuenta borrada con la sesión abierta no cae en «Bienvenida»', () => {
  it('con el flag puesto, RequireMember muestra el mensaje y el botón de cerrar aunque el miembro ya no exista', async () => {
    const { marcarSesionDeCuentaBorrada, limpiarSesionDeCuentaBorrada } = await import('@/features/auth/cuenta-borrada-en-transito');
    const { RequireMember } = await import('@/app/guards');
    const { MemberContext } = await import('@/features/member/member-context');
    marcarSesionDeCuentaBorrada();
    try {
      const miembro = { member: null, status: 'no-member', error: null, refetch: async () => {} } as never;
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/configuracion/borrar-cuenta']}>
            <QueryClientProvider client={new QueryClient()}>
              <MemberContext.Provider value={miembro}>
                <Ubicacion />
                <Routes>
                  <Route path="/configuracion/borrar-cuenta" element={<RequireMember><p>app</p></RequireMember>} />
                  <Route path="/bienvenida" element={<p>bienvenida</p>} />
                </Routes>
              </MemberContext.Provider>
            </QueryClientProvider>
          </MemoryRouter>,
        );
      });
      await settle();
      expect(path()).toBe('/configuracion/borrar-cuenta');
      expect(app.textContent).not.toContain('bienvenida');
      expect(app.textContent).toContain('Tu cuenta se borró, pero no pudimos cerrar la sesión');
      expect([...app.querySelectorAll('button')].some((b) => b.textContent?.includes('Cerrar sesión en este equipo'))).toBe(true);
    } finally {
      limpiarSesionDeCuentaBorrada();
    }
  });

  it('sin el flag, un miembro inexistente sigue yendo a «Bienvenida» como siempre', async () => {
    const { RequireMember } = await import('@/app/guards');
    const { MemberContext } = await import('@/features/member/member-context');
    const miembro = { member: null, status: 'no-member', error: null, refetch: async () => {} } as never;
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/configuracion/borrar-cuenta']}>
          <MemberContext.Provider value={miembro}>
            <Ubicacion />
            <Routes>
              <Route path="/configuracion/borrar-cuenta" element={<RequireMember><p>app</p></RequireMember>} />
              <Route path="/bienvenida" element={<p>bienvenida</p>} />
            </Routes>
          </MemberContext.Provider>
        </MemoryRouter>,
      );
    });
    await settle();
    expect(path()).toBe('/bienvenida');
  });
});
