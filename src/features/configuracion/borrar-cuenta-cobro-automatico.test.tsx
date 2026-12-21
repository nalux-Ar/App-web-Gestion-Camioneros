import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FunctionsFetchError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// «Borrar mi cuenta» con el cobro automático (migración 023): la tarjeta «Primero cancela la suscripción» con el botón de cancelar, el
// borrado apagado hasta que la base confirme, el pago en curso y los dos PT409. Todo real salvo supabase. Datos inventados.
const h = vi.hoisted(() => ({
  signIn: vi.fn<(c: { email: string; password: string }) => Promise<{ data?: unknown; error: unknown }>>(),
  rpc: vi.fn<() => Promise<{ error: unknown }>>(),
  signOut: vi.fn<() => Promise<{ error: unknown }>>(),
  suscripcion: vi.fn<() => Promise<{ data?: unknown; error: unknown }>>(),
  invoke: vi.fn<(nombre: string, o: { body: unknown }) => Promise<{ data: unknown; error: unknown }>>(),
  borrados: [] as string[],
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithPassword: (c: { email: string; password: string }) => h.signIn(c),
      signOut: () => h.signOut(),
      getSession: async () => ({ data: { session: null }, error: null }),
    },
    functions: { invoke: (nombre: string, o: { body: unknown }) => h.invoke(nombre, o) },
    rpc: (fn: string) => {
      if (fn === 'mi_suscripcion') {
        const lectura = { abortSignal: () => lectura, then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => h.suscripcion().then(ok, ko) };
        return lectura;
      }
      h.borrados.push(fn);
      return { abortSignal: () => h.rpc() };
    },
  },
}));

import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import { limpiarAviso, limpiarSesionDeCuentaBorrada } from '@/features/auth/cuenta-borrada-en-transito';
import { MemberContext, type MemberContextValue } from '@/features/member/member-context';
import { SoloLecturaContext } from '@/features/suscripcion/solo-lectura';
import { suscripcionDeEjemplo } from '@/features/suscripcion/suscripcion-simulacion';
import type { MiSuscripcion } from '@/features/suscripcion/suscripcion-tipos';
import { COBRO_AUTOMATICO_ACTIVO, OTROS_USUARIOS } from './borrar-cuenta';
import { BorrarCuentaPage } from './borrar-cuenta-page';

const miembro = {
  member: { rol: 'admin', tema: 'dark', colorAcento: '#F59E0B', transportistaId: 'tenant-a', transportistaNombre: 'Cuenta de prueba', camionActivoId: null, tourVersionVista: 1 },
  status: 'ready',
  error: null,
} as unknown as MemberContextValue;

const CORREO = 'persona@ejemplo.com';
const CLAVE = 'una-clave-de-ejemplo';
const USUARIO = 'a0000000-0000-4000-8000-000000000001';

const APAGADO = { precio_mensual: null, puede_pagar_automatico: false, cobro_automatico: false, cobro_estado: null, intento_de_pago: false } as const;
const ACTIVO = { ...APAGADO, precio_mensual: 1234, cobro_automatico: true, cobro_estado: 'authorized' } as const;

let fila: MiSuscripcion;
const conFila = (cambios: Partial<MiSuscripcion>) => {
  fila = { ...suscripcionDeEjemplo('al_dia'), ...cambios };
};
const lecturas = () => h.suscripcion.mock.calls.length;

let root: Root;
let app: HTMLElement;
let queryClient: QueryClient;

function Ubicacion() {
  const location = useLocation();
  return <p data-testid="ubicacion">{location.pathname}</p>;
}

function Arbol({ soloLectura = false }: { soloLectura?: boolean }) {
  const auth: AuthContextValue = {
    session: { access_token: 't' } as never,
    user: { id: USUARIO, email: CORREO } as never,
    status: 'ready',
    signOut: async () => ({ ok: true }),
  };
  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={auth}>
        <MemberContext.Provider value={miembro}>
          <SoloLecturaContext.Provider value={soloLectura}>
            <MemoryRouter initialEntries={['/configuracion/borrar-cuenta']}>
              <Routes>
                <Route path="/configuracion/borrar-cuenta" element={<BorrarCuentaPage />} />
                <Route path="*" element={<Ubicacion />} />
              </Routes>
            </MemoryRouter>
          </SoloLecturaContext.Provider>
        </MemberContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

async function asentar() {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}
async function montar(props: { soloLectura?: boolean } = {}) {
  await act(async () => {
    root.render(<Arbol {...props} />);
  });
  await asentar();
}

const texto = () => (app.textContent ?? '').replace(/\u00a0/g, ' ');
const boton = (nombre: string | RegExp) =>
  [...app.querySelectorAll<HTMLButtonElement>('button')].find((b) => (typeof nombre === 'string' ? b.textContent?.trim() === nombre : nombre.test(b.textContent ?? '')));
const botonBorrar = () => [...app.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.type === 'submit') as HTMLButtonElement;
const campoPalabra = () => app.querySelector<HTMLInputElement>('input:not([autocomplete="current-password"]):not([type="checkbox"])')!;
const campoClave = () => app.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!;
const casilla = () => app.querySelector<HTMLInputElement>('input[type="checkbox"]');
const alertas = () => [...app.querySelectorAll('[role="alert"]')].map((a) => a.textContent ?? '');

async function escribir(el: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function llenar() {
  await escribir(campoPalabra(), 'BORRAR');
  await escribir(campoClave(), CLAVE);
}
async function tocar(el: HTMLElement | undefined | null) {
  if (!el) throw new Error('no se encontró el elemento');
  await act(async () => el.click());
  await asentar();
}
async function cancelarAca() {
  await tocar(boton('Cancelar la suscripción'));
  await tocar(boton('Sí, cancelar la suscripción'));
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.borrados.length = 0;
  h.signIn.mockReset().mockResolvedValue({ data: { user: { id: USUARIO } }, error: null });
  h.rpc.mockReset().mockResolvedValue({ error: null });
  h.signOut.mockReset().mockResolvedValue({ error: null });
  h.invoke.mockReset();
  conFila(APAGADO);
  h.suscripcion.mockReset().mockImplementation(async () => ({ data: [fila], error: null }));
  localStorage.clear();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  queryClient = new QueryClient();
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
});

afterEach(async () => {
  limpiarAviso();
  limpiarSesionDeCuentaBorrada();
  await act(async () => root.unmount());
  app.remove();
  queryClient.clear();
  localStorage.clear();
});

describe('con un cobro automático vivo', () => {
  it('la tarjeta «Primero cancela la suscripción» trae el botón de cancelar (no la casilla) y borrar queda apagado diciendo por qué', async () => {
    conFila(ACTIVO);
    await montar();
    expect(texto()).toContain('Primero cancela la suscripción');
    expect(texto()).toContain('Tienes un pago automático con Mercado Pago.');
    expect(boton('Cancelar la suscripción')).toBeDefined();
    expect(casilla()).toBeNull();
    await llenar();
    expect(botonBorrar().disabled).toBe(true);
    expect(texto()).toContain('El botón se activa cuando confirmemos que cancelaste el pago automático.');
    expect(botonBorrar().getAttribute('aria-describedby')).toBeTruthy();
    expect(h.borrados).toEqual([]);
  });

  it.each([['pending'], ['paused']] as const)('también con el cobro %s', async (estado) => {
    conFila({ ...ACTIVO, cobro_estado: estado });
    await montar();
    expect(boton('Cancelar la suscripción')).toBeDefined();
    expect(casilla()).toBeNull();
  });

  it('mientras haya un cobro vivo ofrece pedir la baja por correo (nadie queda encerrado si cancelar falla); ya cancelado, no', async () => {
    const enlaceBaja = () => [...app.querySelectorAll('a')].find((e) => e.textContent === 'pídenos la baja');
    conFila(ACTIVO);
    await montar();
    expect(texto()).toContain('¿No puedes cancelarlo desde aquí? Escríbenos y pídenos la baja.');
    expect(enlaceBaja()!.getAttribute('href')).toBe('/baja');
    h.invoke.mockImplementation(async () => {
      conFila(APAGADO);
      return { data: { cancelada: true }, error: null };
    });
    await cancelarAca();
    expect(texto()).toContain('Ya puedes borrar tu cuenta.');
    expect(texto()).not.toContain('¿No puedes cancelarlo desde aquí?');
  });

  it('funciona con la cuenta «solo para mirar»', async () => {
    conFila({ ...ACTIVO, situacion: 'solo_lectura' });
    await montar({ soloLectura: true });
    expect(boton('Cancelar la suscripción')!.disabled).toBe(false);
  });

  it('el cobro está apagado en la base (sin precio) pero hay un cobro vivo: igual se pide cancelarlo', async () => {
    conFila({ ...APAGADO, cobro_automatico: true, cobro_estado: 'authorized' });
    await montar();
    expect(boton('Cancelar la suscripción')).toBeDefined();
  });

  it('si se canceló ahí mismo y la base ya no tiene cobro vivo: lo cuenta, NO pide además la casilla y borrar se puede hacer', async () => {
    conFila(ACTIVO);
    h.invoke.mockImplementation(async () => {
      conFila(APAGADO);
      return { data: { cancelada: true }, error: null };
    });
    await montar();
    await llenar();
    expect(botonBorrar().disabled).toBe(true);
    await cancelarAca();
    expect(h.invoke.mock.calls.map(([, o]) => o.body)).toEqual([{ accion: 'cancelar' }]);
    expect(texto()).toContain('Listo: cancelaste la suscripción');
    expect(texto()).toContain('Ya puedes borrar tu cuenta.');
    expect(casilla()).toBeNull();
    expect(boton('Cancelar la suscripción')).toBeUndefined();
    expect(botonBorrar().disabled).toBe(false);
    expect(document.activeElement?.getAttribute('data-resultado-cancelacion')).toBe('cancelada');
    // Y borra.
    await tocar(botonBorrar());
    expect(h.borrados).toEqual(['borrar_mi_cuenta']);
  });

  it('{cancelada:false} (no había nada vivo) también habilita borrar, con su propio texto', async () => {
    conFila(ACTIVO);
    h.invoke.mockImplementation(async () => {
      conFila(APAGADO);
      return { data: { cancelada: false }, error: null };
    });
    await montar();
    await llenar();
    await cancelarAca();
    expect(texto()).toContain('No había ningún pago automático para cancelar');
    expect(botonBorrar().disabled).toBe(false);
  });

  it('el servidor dijo que canceló pero la base todavía dice «vivo»: borrar sigue apagado hasta que confirme; «Actualizar» lo pone al día', async () => {
    conFila(ACTIVO);
    h.invoke.mockResolvedValue({ data: { cancelada: true }, error: null });
    await montar();
    await llenar();
    await cancelarAca();
    expect(texto()).toContain('Estamos confirmando la cancelación.');
    expect(botonBorrar().disabled).toBe(true);
    expect(boton('Cancelar la suscripción')).toBeUndefined();
    const antes = lecturas();
    conFila(APAGADO);
    await tocar(boton('Actualizar'));
    expect(lecturas()).toBeGreaterThan(antes);
    expect(texto()).toContain('Ya puedes borrar tu cuenta.');
    expect(botonBorrar().disabled).toBe(false);
  });

  it('si cancelar falla (corte de red): «No sabemos si se canceló», borrar sigue apagado y se puede repetir', async () => {
    conFila(ACTIVO);
    h.invoke.mockResolvedValue({ data: null, error: new FunctionsFetchError(new TypeError('Failed to fetch')) });
    await montar();
    await llenar();
    await cancelarAca();
    expect(alertas()).toEqual(['No sabemos si se canceló: vuelve a intentarlo, no pasa nada si lo repites. Si sigue igual, pídenos la baja con el «Botón de baja».']);
    expect(texto()).not.toContain('Listo: cancelaste');
    expect(botonBorrar().disabled).toBe(true);
    expect(boton('Sí, cancelar la suscripción')!.disabled).toBe(false);
  });

  it('la lectura de la suscripción falla (sin saber): se vuelve a la casilla de siempre y nadie queda trabado', async () => {
    h.suscripcion.mockRejectedValue(new TypeError('Failed to fetch'));
    await montar();
    expect(casilla()).not.toBeNull();
    expect(boton('Cancelar la suscripción')).toBeUndefined();
  });
});

describe('un pago en curso (abrió Mercado Pago hace menos de 1 hora y todavía no hay noticias)', () => {
  it('avisa que hay que esperar la confirmación antes de borrar, con enlace a Suscripción, y NO bloquea', async () => {
    conFila({ ...APAGADO, precio_mensual: 1234, puede_pagar_automatico: true, intento_de_pago: true, situacion: 'prueba', estado: 'prueba' });
    await montar();
    expect(texto()).toContain('Puede haber un pago en curso');
    expect(texto()).toContain('Espera unos minutos antes de borrar tu cuenta');
    const enlace = [...app.querySelectorAll('a')].find((a) => a.textContent === 'Ver mi suscripción')!;
    expect(enlace.getAttribute('href')).toBe('/suscripcion');
    await llenar();
    expect(botonBorrar().disabled).toBe(false); // no se bloquea para siempre: la base manda
  });

  it('sin intento de pago, no aparece', async () => {
    conFila({ ...APAGADO, precio_mensual: 1234, puede_pagar_automatico: true });
    await montar();
    expect(texto()).not.toContain('Puede haber un pago en curso');
  });

  it('con un cobro vivo no aparece (ahí ya está el botón de cancelar)', async () => {
    conFila({ ...ACTIVO, intento_de_pago: true });
    await montar();
    expect(texto()).not.toContain('Puede haber un pago en curso');
  });
});

describe('los dos PT409 de la base', () => {
  const rpcFalla = (code: string, message: string) => ({ error: { code, message, details: '', hint: '' } });

  it('«cobro_automatico_activo»: mensaje propio, NO definitivo (se puede volver a intentar), y vuelve a pedir la suscripción', async () => {
    conFila({ ...APAGADO, estado: 'pagada' });
    await montar();
    await tocar(casilla());
    await llenar();
    const antes = lecturas();
    conFila(ACTIVO); // mientras tanto apareció un cobro
    h.rpc.mockResolvedValue(rpcFalla('PT409', 'cobro_automatico_activo'));
    await tocar(botonBorrar());
    expect(texto()).toContain(COBRO_AUTOMATICO_ACTIVO);
    expect(texto()).not.toContain(OTROS_USUARIOS);
    expect(campoPalabra().disabled).toBe(false); // no quedó bloqueada
    expect(lecturas()).toBeGreaterThan(antes);
    // La tarjeta ahora trae el botón de cancelar y borrar espera.
    expect(boton('Cancelar la suscripción')).toBeDefined();
    expect(botonBorrar().disabled).toBe(true);
  });

  it('«otros usuarios» (PT409 sin ese mensaje): definitivo, como antes', async () => {
    conFila({ ...APAGADO, estado: 'prueba' });
    await montar();
    await llenar();
    h.rpc.mockResolvedValue(rpcFalla('PT409', 'Esta cuenta tiene otros usuarios y no se puede borrar desde la app'));
    await tocar(botonBorrar());
    expect(texto()).toContain(OTROS_USUARIOS);
    expect(texto()).not.toContain(COBRO_AUTOMATICO_ACTIVO);
    expect(botonBorrar().disabled).toBe(true);
    expect(campoPalabra().disabled).toBe(true);
  });
});

describe('sin cobro automático: igual que hoy', () => {
  it('quien pagó alguna vez (estado «pagada», sin cobro vivo) sigue con la casilla «Ya cancelé…»', async () => {
    conFila({ ...APAGADO, estado: 'pagada' });
    await montar();
    expect(casilla()).not.toBeNull();
    expect(boton('Cancelar la suscripción')).toBeUndefined();
    await llenar();
    expect(botonBorrar().disabled).toBe(true);
    await tocar(casilla());
    expect(botonBorrar().disabled).toBe(false);
  });

  it('quien nunca pagó: sin casilla y sin tarjeta', async () => {
    conFila({ ...APAGADO, estado: 'prueba', situacion: 'prueba' });
    await montar();
    expect(casilla()).toBeNull();
    expect(texto()).not.toContain('Primero cancela la suscripción');
    expect(texto()).not.toContain('Puede haber un pago en curso');
  });
});
