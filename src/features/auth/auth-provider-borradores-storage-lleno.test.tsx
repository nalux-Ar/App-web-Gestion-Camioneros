import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Arranque con el storage lleno: auth-js REAL no puede escribir, pasa a memoria y `getSession()` da null SIN error aunque la sesión
// sigue guardada. Va en un archivo aparte porque auth-js comprueba el storage una sola vez y recuerda la respuesta: por eso el storage
// ya está «lleno» antes de importar nada.
const h = vi.hoisted(() => {
  const guardar = Storage.prototype.setItem;
  const estado = { cliente: null as unknown, lleno: true, guardar };
  Storage.prototype.setItem = function (this: Storage, clave: string, valor: string) {
    if (estado.lleno) throw new DOMException('llena', 'QuotaExceededError');
    guardar.call(this, clave, valor);
  };
  return estado;
});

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
/** La que arma supabase-js para este host: el cliente se crea sin `storageKey`, como en `src/lib/supabase.ts`. */
const CLAVE_DE_SESION = 'sb-prueba-auth-token';

const borrador = () =>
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

const sesionGuardada = () =>
  JSON.stringify({
    access_token: 'acceso-de-prueba',
    refresh_token: 'refresco-de-prueba',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: YO, aud: 'authenticated', email: 'persona@correo.test' },
  });

/** Lo que ya estaba guardado de antes de que se llenara. */
function yaGuardado(entradas: Record<string, string>) {
  h.lleno = false;
  for (const [clave, valor] of Object.entries(entradas)) localStorage.setItem(clave, valor);
  h.lleno = true;
}

let root: Root | null = null;
let cliente: SupabaseClient;
const eventos: string[] = [];
const capturado: { auth: AuthContextValue | null } = { auth: null };

function Captura() {
  const auth = useAuth();
  useEffect(() => {
    capturado.auth = auth;
  });
  return null;
}

async function montar() {
  cliente = createClient('https://prueba.invalid', 'sb_publishable_de_prueba', {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'implicit' },
    global: { fetch: vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch },
  });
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
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  eventos.length = 0;
  capturado.auth = null;
  // auth-js avisa por consola que hay más de un cliente: ruido esperado acá.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  await cliente.auth.dispose();
  queryClient.clear();
  vi.restoreAllMocks();
});

afterAll(() => {
  Storage.prototype.setItem = h.guardar;
});

describe('auth-js real con el storage lleno', () => {
  it('getSession da null SIN error, la sesión sigue guardada y el borrador también', async () => {
    yaGuardado({ [CLAVE_DE_SESION]: sesionGuardada(), [MIO]: borrador() });
    await montar();

    expect(await cliente.auth.getSession()).toEqual({ data: { session: null }, error: null });
    expect(capturado.auth!.status).toBe('ready');
    expect(capturado.auth!.session).toBeNull();
    expect(eventos).toContain('INITIAL_SESSION:sin');
    expect(eventos.some((evento) => evento.startsWith('SIGNED_OUT'))).toBe(false);
    expect(localStorage.getItem(CLAVE_DE_SESION)).not.toBeNull();
    expect(localStorage.getItem(MIO)).not.toBeNull();
  });

  it('sin ninguna sesión guardada, el borrador se borra igual (borrar no necesita lugar)', async () => {
    yaGuardado({ [MIO]: borrador() });
    await montar();

    expect(capturado.auth!.status).toBe('ready');
    expect(localStorage.getItem(MIO)).toBeNull();
  });
});
