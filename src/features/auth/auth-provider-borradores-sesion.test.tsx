import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// De qué depende la limpieza de borradores: lo que auth-js hace DE VERDAD cuando no hay señal, cuando el servidor rechaza el refresh
// token y cuando se cierra la sesión en otra pestaña. Cliente de Supabase real (con una red de mentira: no sale ningún pedido),
// AuthProvider real. Si al actualizar la librería cambia ese comportamiento, falla acá.
const h = vi.hoisted(() => ({ cliente: null as unknown }));

vi.mock('@/lib/supabase', () => ({
  get supabase() {
    return h.cliente;
  },
}));

import { AuthProvider } from './auth-provider';
import { useAuth } from './use-auth';
import type { AuthContextValue } from './auth-context';
import { claveDeBorrador } from '@/features/borrador/borrador-sobre';
import { queryClient } from '@/lib/query-client';

const uuid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const YO = uuid(1);
const MIO = claveDeBorrador(YO, 'gasto');
const CLAVE_DE_SESION = 'sb-prueba-auth-token';

const crudo = () =>
  JSON.stringify({
    v: 1,
    userId: YO,
    transportistaId: uuid(2),
    guardadoEn: Date.now() - 1000,
    id: uuid(3),
    pestana: uuid(4),
    clave: uuid(5),
    clavesPorCategoria: [],
    intentadas: [],
    datos: { origen: 'Ciudad Norte' },
  });

function guardarSesion(vence: 'vencida' | 'vigente') {
  const ahora = Math.floor(Date.now() / 1000);
  localStorage.setItem(
    CLAVE_DE_SESION,
    JSON.stringify({
      access_token: 'acceso-de-prueba',
      refresh_token: 'refresco-de-prueba',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: vence === 'vencida' ? ahora - 60 : ahora + 3600,
      user: { id: YO, aud: 'authenticated', email: 'persona@correo.test' },
    }),
  );
}

const sinSenal = () => Promise.reject(new TypeError('Failed to fetch'));
const rechazado = () =>
  Promise.resolve(
    new Response(JSON.stringify({ code: 'refresh_token_not_found', message: 'Invalid Refresh Token: Refresh Token Not Found' }), {
      status: 400,
      headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' },
    }),
  );

const clientes: SupabaseClient[] = [];
const eventos: string[] = [];

function crearCliente(red: () => Promise<Response>) {
  const cliente = createClient('https://prueba.invalid', 'sb_publishable_de_prueba', {
    auth: { storageKey: CLAVE_DE_SESION, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'implicit' },
    global: { fetch: vi.fn(red) as unknown as typeof fetch },
  });
  clientes.push(cliente);
  return cliente;
}

let root: Root | null = null;
const capturado: { auth: AuthContextValue | null } = { auth: null };

function Captura() {
  const auth = useAuth();
  useEffect(() => {
    capturado.auth = auth;
  });
  return null;
}

async function montar(red: () => Promise<Response>) {
  const cliente = crearCliente(red);
  cliente.auth.onAuthStateChange((evento, sesion) => void eventos.push(`${evento}:${sesion ? 'con' : 'sin'}`));
  h.cliente = cliente;
  root = createRoot(document.createElement('div'));
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={['/gastos']}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <Captura />
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return cliente;
}

/** Adelanta el reloj: sin señal, auth-js reintenta el refresh con esperas crecientes durante casi 30 s. */
const pasar = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** Hace un pedido que necesita que el reloj avance para responder. */
async function conReloj<T>(pedir: () => Promise<T>): Promise<T> {
  let respuesta: T | undefined;
  await act(async () => {
    const pedido = pedir();
    await vi.advanceTimersByTimeAsync(80_000);
    respuesta = await pedido;
  });
  return respuesta as T;
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  localStorage.clear();
  eventos.length = 0;
  // auth-js y el AuthProvider avisan por consola de la red caída y de que hay más de un cliente: ruido esperado acá.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  for (const cliente of clientes.splice(0)) await cliente.auth.dispose();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('auth-js real y los borradores', () => {
  it('sin señal con el token vencido: getSession da null CON error, la sesión sigue guardada y el borrador también', async () => {
    guardarSesion('vencida');
    localStorage.setItem(MIO, crudo());
    const cliente = await montar(sinSenal);
    await pasar(40_000);

    expect(capturado.auth!.status).toBe('ready');
    expect(capturado.auth!.session).toBeNull();
    const respuesta = await conReloj(() => cliente.auth.getSession());
    expect(respuesta.data.session).toBeNull();
    expect(respuesta.error?.name).toBe('AuthRetryableFetchError');
    expect(eventos).toContain('INITIAL_SESSION:sin');
    expect(eventos.some((evento) => evento.startsWith('SIGNED_OUT'))).toBe(false);
    expect(localStorage.getItem(CLAVE_DE_SESION)).not.toBeNull();
    expect(localStorage.getItem(MIO)).not.toBeNull();
  });

  it('«Cerrar sesión» sin señal y con el token vencido: falla, no cierra y no borra', async () => {
    guardarSesion('vencida');
    localStorage.setItem(MIO, crudo());
    await montar(sinSenal);
    await pasar(40_000);

    const resultado = await conReloj(() => capturado.auth!.signOut());
    expect(resultado).toMatchObject({ ok: false });
    expect(localStorage.getItem(CLAVE_DE_SESION)).not.toBeNull();
    expect(localStorage.getItem(MIO)).not.toBeNull();
  });

  it('refresh token rechazado: auth-js quita la sesión y el borrador se borra', async () => {
    guardarSesion('vencida');
    localStorage.setItem(MIO, crudo());
    await montar(rechazado);
    await pasar(5000);

    expect(capturado.auth!.status).toBe('ready');
    expect(localStorage.getItem(CLAVE_DE_SESION)).toBeNull();
    expect(localStorage.getItem(MIO)).toBeNull();
  });

  it('arranque sin ninguna sesión: null sin error, se borra', async () => {
    localStorage.setItem(MIO, crudo());
    await montar(sinSenal);
    await pasar(1000);
    expect(capturado.auth!.status).toBe('ready');
    expect(localStorage.getItem(MIO)).toBeNull();
  });

  it('«Cerrar sesión» sin señal con el token VIGENTE: auth-js igual la quita (SIGNED_OUT) y se borra', async () => {
    guardarSesion('vigente');
    localStorage.setItem(MIO, crudo());
    await montar(sinSenal);
    await pasar(1000);
    expect(localStorage.getItem(MIO)).not.toBeNull();

    const resultado = await conReloj(() => capturado.auth!.signOut());
    expect(resultado).toEqual({ ok: true });
    expect(eventos).toContain('SIGNED_OUT:sin');
    expect(localStorage.getItem(MIO)).toBeNull();
  });

  it('cierre desde OTRA pestaña: llega SIGNED_OUT y se borra', async () => {
    // Acá el aviso entre pestañas (BroadcastChannel) viaja de verdad: hace falta el reloj real.
    vi.useRealTimers();
    const esperar = () =>
      act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
    guardarSesion('vigente');
    localStorage.setItem(MIO, crudo());
    await montar(() => Promise.resolve(new Response(null, { status: 204 })));
    await esperar();
    expect(localStorage.getItem(MIO)).not.toBeNull();

    const otraPestana = crearCliente(() => Promise.resolve(new Response(null, { status: 204 })));
    await act(async () => {
      await otraPestana.auth.signOut();
    });
    await esperar();
    await esperar();
    expect(eventos).toContain('SIGNED_OUT:sin');
    expect(capturado.auth!.session).toBeNull();
    expect(localStorage.getItem(MIO)).toBeNull();
  });
});
