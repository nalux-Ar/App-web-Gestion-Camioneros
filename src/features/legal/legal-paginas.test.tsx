import { act, useMemo, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Las rutas legales con el router REAL (guards y carga diferida incluidos): se abren sin sesión y con sesión. Solo datos inventados.
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

import { AppRouter } from '@/app/router';
import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import { MemberContext, type MemberContextValue } from '@/features/member/member-context';

const RESPONSABLE = 'Transportes Ejemplo';
const CORREO = 'contacto@ejemplo.com';

function Auth({ children, conSesion }: { children: ReactNode; conSesion: boolean }) {
  const value = useMemo<AuthContextValue>(
    () => ({
      session: conSesion ? ({ access_token: 't' } as never) : null,
      user: conSesion ? ({ id: 'u1', email: 'cuenta@ejemplo.com' } as never) : null,
      status: 'ready',
      signOut: async () => ({ ok: true }),
    }),
    [conSesion],
  );
  // El miembro «cargando»: alcanza para que, al volver a Inicio, la app logueada muestre su loader en vez de tirar.
  const miembro = { member: null, status: 'loading', error: null } as unknown as MemberContextValue;
  return (
    <AuthContext.Provider value={value}>
      <MemberContext.Provider value={miembro}>{children}</MemberContext.Provider>
    </AuthContext.Provider>
  );
}

function Ubicacion() {
  return <div id="ubicacion" data-pathname={useLocation().pathname} />;
}

let root: Root;
let container: HTMLElement;

const pathname = () => document.getElementById('ubicacion')?.dataset.pathname ?? '';
const h1 = () => document.querySelector('h1')?.textContent ?? '';
const texto = () => container.textContent ?? '';

async function settle(times = 4) {
  for (let i = 0; i < times; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}
async function until(condition: () => boolean, ms = 15_000) {
  const limit = Date.now() + ms;
  while (!condition() && Date.now() < limit) await settle(1);
}

async function abrir(ruta: string, conSesion: boolean, entradas: string[] = [ruta]) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <Auth conSesion={conSesion}>
        <MemoryRouter initialEntries={entradas} initialIndex={entradas.length - 1}>
          <AppRouter />
          <Ubicacion />
        </MemoryRouter>
      </Auth>,
    );
  });
  await until(() => h1() !== '');
}

function configurar(responsable: string, correo: string) {
  vi.stubEnv('VITE_LEGAL_RESPONSABLE', responsable);
  vi.stubEnv('VITE_LEGAL_CORREO', correo);
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  window.scrollTo = (() => {}) as never;
  localStorage.clear();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const RUTAS: Array<[string, string]> = [
  ['/privacidad', 'Política de privacidad'],
  ['/terminos', 'Términos de uso'],
  ['/arrepentimiento', 'Botón de arrepentimiento'],
  ['/baja', 'Botón de baja'],
];

describe('las cuatro rutas legales abren con y sin sesión (y no redirigen)', () => {
  for (const conSesion of [false, true]) {
    it.each(RUTAS)(`${conSesion ? 'con' : 'sin'} sesión: %s`, async (ruta, titulo) => {
      configurar(RESPONSABLE, CORREO);
      await abrir(ruta, conSesion);
      expect(h1()).toBe(titulo);
      expect(pathname()).toBe(ruta);
      // Marco propio y simple: ni el menú ni la barra de la app logueada.
      expect(document.querySelector('nav')).toBeNull();
      expect(container.querySelector('img[alt="Elan"]')).not.toBeNull();
    });
  }
});

describe('Política de privacidad y Términos', () => {
  it('con datos configurados: los marcadores se reemplazan y no queda ninguno sin resolver', async () => {
    configurar(RESPONSABLE, CORREO);
    await abrir('/privacidad', false);
    expect(texto()).toContain(`Elan es un servicio de ${RESPONSABLE}.`);
    expect(texto()).toContain(CORREO);
    expect(texto()).toContain('Última actualización: 14 de diciembre de 2026');
    expect(texto()).not.toMatch(/\{(RESPONSABLE|CORREO)\}/);
    expect(texto()).not.toContain('**');
  });

  it('sin datos: «el equipo de Elan» y el aviso de correo no disponible', async () => {
    configurar('', '');
    await abrir('/privacidad', false);
    expect(texto()).toContain('Elan es un servicio de el equipo de Elan.');
    expect(texto()).toContain('(correo de contacto no disponible todavía)');
    expect(texto()).not.toMatch(/\{(RESPONSABLE|CORREO)\}/);
  });

  it('Términos: el enlace de Defensa del Consumidor es externo, en otra pestaña y con noopener noreferrer', async () => {
    configurar(RESPONSABLE, CORREO);
    await abrir('/terminos', false);
    expect(texto()).toContain(`Puedes reclamar ante ${CORREO}`);
    const externo = [...container.querySelectorAll('a')].find((a) => a.getAttribute('href')?.startsWith('https://www.argentina.gob.ar/'))!;
    expect(externo.getAttribute('target')).toBe('_blank');
    expect(externo.getAttribute('rel')).toBe('noopener noreferrer');
  });
});

describe('«Botón de arrepentimiento» y «Botón de baja»', () => {
  it.each([
    ['/arrepentimiento', 'Bot%C3%B3n%20de%20arrepentimiento'],
    ['/baja', 'Bot%C3%B3n%20de%20baja'],
  ])('%s con correo y sin sesión: mailto al correo con asunto y cuerpo codificados', async (ruta, asuntoCodificado) => {
    configurar(RESPONSABLE, CORREO);
    await abrir(ruta, false);
    const enviar = [...container.querySelectorAll('a')].find((a) => a.textContent?.includes('Enviar pedido por correo'))!;
    const href = enviar.getAttribute('href')!;
    expect(href.startsWith(`mailto:${CORREO}?subject=${asuntoCodificado}&body=`)).toBe(true);
    const cuerpo = decodeURIComponent(href.split('&body=')[1]!);
    expect(cuerpo).toContain('Correo de mi cuenta en Elan:');
    expect(cuerpo).toContain('Nombre:');
    expect(cuerpo).toContain('Motivo (opcional):');
    expect(cuerpo).not.toContain('cuenta@ejemplo.com');
    expect(texto()).toContain(CORREO);
    expect(texto()).toContain('Te respondemos dentro de las 24 horas con el código de tu pedido.');
    expect([...container.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/terminos')).toBe(true);
  });

  it('con sesión: el cuerpo trae el correo de la cuenta', async () => {
    configurar(RESPONSABLE, CORREO);
    await abrir('/baja', true);
    const enviar = [...container.querySelectorAll('a')].find((a) => a.textContent?.includes('Enviar pedido por correo'))!;
    expect(decodeURIComponent(enviar.getAttribute('href')!.split('&body=')[1]!)).toContain('Correo de mi cuenta en Elan: cuenta@ejemplo.com');
  });

  it.each(['/arrepentimiento', '/baja'])('%s sin correo: el botón queda desactivado y lo dice (no hay mailto)', async (ruta) => {
    configurar(RESPONSABLE, '');
    await abrir(ruta, false);
    const enviar = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Enviar pedido por correo'))!;
    expect(enviar.disabled).toBe(true);
    expect(container.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(texto()).toContain('El correo de contacto todavía no está disponible.');
    expect(texto()).toContain('(correo de contacto no disponible todavía)');
    const copiar = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Copiar correo'))!;
    expect(copiar.disabled).toBe(true);
  });

  it('«Copiar correo»: copia al portapapeles y avisa', async () => {
    configurar(RESPONSABLE, CORREO);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await abrir('/baja', false);
    const copiar = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Copiar correo'))!;
    await act(async () => copiar.click());
    expect(writeText).toHaveBeenCalledWith(CORREO);
    expect(texto()).toContain('Correo copiado.');
  });

  it.each([
    ['el portapapeles rechaza', { writeText: vi.fn().mockRejectedValue(new Error('negado')) }],
    ['no hay portapapeles', undefined],
  ])('«Copiar correo» cuando %s: no se rompe y dice «No se pudo copiar. Escríbelo a mano.»', async (_, clipboard) => {
    configurar(RESPONSABLE, CORREO);
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
    await abrir('/arrepentimiento', false);
    const copiar = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Copiar correo'))!;
    await act(async () => copiar.click());
    expect(texto()).toContain('No se pudo copiar. Escríbelo a mano.');
    expect(h1()).toBe('Botón de arrepentimiento');
  });
});

describe('«Volver»', () => {
  const volver = () => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Volver'))!;

  it('con pantalla anterior: vuelve atrás', async () => {
    configurar(RESPONSABLE, CORREO);
    await abrir('/terminos', false, ['/ingresar', '/terminos']);
    await act(async () => volver().click());
    expect(pathname()).toBe('/ingresar');
  });

  it('sin historial y sin sesión: va a /ingresar', async () => {
    await abrir('/terminos', false);
    await act(async () => volver().click());
    await until(() => pathname() === '/ingresar');
    expect(pathname()).toBe('/ingresar');
  });

  it('sin historial y con sesión: va a /', async () => {
    await abrir('/terminos', true);
    await act(async () => volver().click());
    await settle();
    expect(pathname()).toBe('/');
  });
});
