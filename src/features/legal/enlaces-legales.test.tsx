import { act, useMemo, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Los enlaces legales a la vista en Ingresar, Crear cuenta, Configuración y Suscripción, con las pantallas REALES. Mock de supabase
// mínimo (lo que piden esas pantallas); lo demás es código del proyecto.
const h = vi.hoisted(() => {
  function builder(respuesta: () => unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {};
    for (const m of ['select', 'update', 'insert', 'delete', 'eq', 'abortSignal', 'order', 'limit', 'maybeSingle']) b[m] = () => b;
    b.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve().then(respuesta).then(ok, ko);
    return b;
  }
  const ok = (data: unknown) => ({ data, error: null, status: 200 });
  return {
    supabase: {
      auth: { signInWithPassword: () => Promise.resolve({ error: null }), signUp: () => Promise.resolve({ data: { session: null }, error: null }) },
      from: () => builder(() => ok([])),
      rpc: (fn: string) => builder(() => ok(fn === 'soy_admin_elan' ? false : [])),
    },
  };
});
vi.mock('@/lib/supabase', () => ({ supabase: h.supabase }));

import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import { LoginPage } from '@/features/auth/pages/login-page';
import { RegisterPage } from '@/features/auth/pages/register-page';
import { ConfiguracionPage } from '@/features/configuracion/configuracion-page';
import { MemberContext, type MemberContextValue } from '@/features/member/member-context';
import { SuscripcionPage } from '@/features/suscripcion/suscripcion-page';
import { SuscripcionProvider } from '@/features/suscripcion/suscripcion-provider';
import { queryClient } from '@/lib/query-client';

const miembro = {
  member: { rol: 'admin', tema: 'dark', colorAcento: '#F59E0B', transportistaId: 'tenant-a', transportistaNombre: 'Cuenta de prueba', camionActivoId: null, tourVersionVista: 1 },
  status: 'ready',
  error: null,
} as unknown as MemberContextValue;

function Contextos({ children }: { children: ReactNode }) {
  const auth = useMemo<AuthContextValue>(
    () => ({ session: { access_token: 't' } as never, user: { id: 'u1', email: 'cuenta@ejemplo.com' } as never, status: 'ready', signOut: async () => ({ ok: true }) }),
    [],
  );
  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={auth}>
        <MemberContext.Provider value={miembro}>
          <MemoryRouter>{children}</MemoryRouter>
        </MemberContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

let root: Root;
let app: HTMLElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  window.scrollTo = (() => {}) as never;
  queryClient.clear();
  localStorage.clear();
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
});

afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
});

async function montar(pantalla: ReactNode) {
  await act(async () => root.render(<Contextos>{pantalla}</Contextos>));
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}

const enlace = (href: string, texto?: string) =>
  [...app.querySelectorAll('a')].find((a) => a.getAttribute('href') === href && (texto === undefined || a.textContent?.trim() === texto));

describe('Ingresar: los 3 enlaces al pie, sin entrar', () => {
  it('están los tres, con su texto y su ruta, y no está el de arrepentimiento', async () => {
    await montar(<LoginPage />);
    const nav = app.querySelector('nav[aria-label="Información legal"]')!;
    expect([...nav.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Privacidad', '/privacidad'],
      ['Términos', '/terminos'],
      ['Botón de baja', '/baja'],
    ]);
  });

  it('cada enlace tiene 44 px de alto como mínimo, se parte en renglones (flex-wrap) y no usa colores fijos', async () => {
    await montar(<LoginPage />);
    const nav = app.querySelector('nav[aria-label="Información legal"]')!;
    expect(nav.querySelector('ul')!.className).toContain('flex-wrap');
    for (const a of nav.querySelectorAll('a')) {
      expect(a.className.split(/\s+/)).toContain('min-h-11');
      expect(a.className).not.toMatch(/#|\[rgb|\b(text|bg|border)-(white|black|gray|slate|zinc|neutral|stone|red|amber|yellow)-/);
    }
  });

  it('no se tocó el resto de Ingresar: sigue el botón de ingresar y el enlace a recuperar la contraseña', async () => {
    await montar(<LoginPage />);
    expect(enlace('/recuperar-contrasena')).toBeDefined();
    expect(app.querySelector('button[type="submit"]')?.textContent).toContain('Ingresar');
  });
});

describe('Crear cuenta: la frase de aceptación arriba del botón', () => {
  it('dice la frase con los dos enlaces y va ANTES del botón de crear', async () => {
    await montar(<RegisterPage />);
    const frase = [...app.querySelectorAll('p')].find((p) => p.textContent?.startsWith('Al crear tu cuenta aceptas los'))!;
    expect(frase.textContent).toBe('Al crear tu cuenta aceptas los Términos de uso y la Política de privacidad.');
    expect(frase.querySelector('a[href="/terminos"]')?.textContent).toBe('Términos de uso');
    expect(frase.querySelector('a[href="/privacidad"]')?.textContent).toBe('Política de privacidad');
    const boton = app.querySelector('button[type="submit"]')!;
    expect(frase.compareDocumentPosition(boton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const a of frase.querySelectorAll('a')) expect(a.className.split(/\s+/)).toContain('min-h-11');
  });
});

describe('Configuración: la tarjeta «Privacidad y términos»', () => {
  it('tiene los 3 enlaces', async () => {
    await montar(<ConfiguracionPage />);
    const tarjeta = [...app.querySelectorAll('[data-slot="card"]')].find((c) => c.querySelector('[data-slot="card-title"]')?.textContent === 'Privacidad y términos')!;
    expect([...tarjeta.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Privacidad', '/privacidad'],
      ['Términos', '/terminos'],
      ['Botón de baja', '/baja'],
    ]);
  });
});

describe('Suscripción: debajo del botón de pago', () => {
  it('Términos y baja, después del botón de pago', async () => {
    await montar(
      <SuscripcionProvider>
        <SuscripcionPage />
      </SuscripcionProvider>,
    );
    const nav = app.querySelector('nav[aria-label="Términos y baja"]')!;
    expect([...nav.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Términos', '/terminos'],
      ['Botón de baja', '/baja'],
    ]);
    const pagar = [...app.querySelectorAll('button, a')].find((e) => e.textContent?.includes('Pagar con Mercado Pago'))!;
    expect(pagar.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('dice que no se devuelve el dinero en la misma tarjeta del botón de pago', async () => {
    await montar(
      <SuscripcionProvider>
        <SuscripcionPage />
      </SuscripcionProvider>,
    );
    const pagar = [...app.querySelectorAll('button, a')].find((e) => e.textContent?.includes('Pagar con Mercado Pago'))!;
    const tarjeta = pagar.closest('[data-slot="card"]')!;
    expect(tarjeta.textContent).toContain(
      'Una vez pagada la suscripción, no se devuelve el dinero. Para eso está la prueba gratis de 30 días: para que veas si Elan te sirve antes de pagar.',
    );
  });

  it('con la cuenta «solo para mirar» los enlaces siguen activos (son de lectura)', async () => {
    h.supabase.rpc = (fn: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = { abortSignal: () => b };
      const data = fn === 'mi_suscripcion' ? [{ situacion: 'solo_lectura', estado: 'prueba', dias_restantes: 0, dias_gracia_restantes: 0, vence_el: null }] : false;
      b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data, error: null, status: 200 }).then(ok);
      return b;
    };
    await montar(
      <SuscripcionProvider>
        <SuscripcionPage />
      </SuscripcionProvider>,
    );
    for (const href of ['/terminos', '/baja']) {
      const a = enlace(href)!;
      expect(a).toBeDefined();
      expect(a.getAttribute('aria-disabled')).toBeNull();
      expect(a.hasAttribute('disabled')).toBe(false);
    }
  });
});
