import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthApiError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// La pantalla «Borrar mi cuenta» con todo lo real salvo supabase (auth + rpc, con espías): qué se explica, cuándo se enciende el botón, el
// orden, cada error, el doble toque y el final (sesión local cerrada, borradores y caché limpios, «Ingresar» con el aviso).
// Datos inventados.
const h = vi.hoisted(() => ({
  llamadas: [] as string[],
  signIn: vi.fn<(c: { email: string; password: string }) => Promise<{ data?: unknown; error: unknown }>>(),
  rpc: vi.fn<() => Promise<{ error: unknown }>>(),
  signOut: vi.fn<(o?: { scope?: string }) => Promise<{ error: unknown }>>(),
  getSession: vi.fn<() => Promise<{ data: { session: unknown }; error: unknown }>>(),
  // `mi_suscripcion` (lo que lee la pantalla para saber si hay que cancelar el cobro antes): no entra en `llamadas`.
  suscripcion: vi.fn<() => Promise<{ data?: unknown; error: unknown }>>(),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithPassword: (c: { email: string; password: string }) => {
        h.llamadas.push('signIn');
        return h.signIn(c);
      },
      signOut: (o?: { scope?: string }) => {
        h.llamadas.push('signOut');
        return h.signOut(o);
      },
      getSession: () => h.getSession(),
    },
    rpc: (fn: string) => {
      if (fn === 'mi_suscripcion') {
        const lectura = { abortSignal: () => lectura, then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => h.suscripcion().then(ok, ko) };
        return lectura;
      }
      h.llamadas.push(`rpc:${fn}`);
      return { abortSignal: () => h.rpc() };
    },
  },
}));

import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import { claveDeBorrador } from '@/features/borrador/borrador-sobre';
import {
  AVISO_OTRA_CUENTA,
  avisoPendiente,
  hayCuentaBorradaConSesionAbierta,
  limpiarAviso,
  limpiarSesionDeCuentaBorrada,
} from '@/features/auth/cuenta-borrada-en-transito';
import { MemberContext, type MemberContextValue } from '@/features/member/member-context';
import { SoloLecturaContext } from '@/features/suscripcion/solo-lectura';
import { suscripcionDeEjemplo } from '@/features/suscripcion/suscripcion-simulacion';
import {
  CONTRASENA_INCORRECTA,
  FALTA_CONTRASENA_RECIENTE,
  NO_SABEMOS_SI_SE_BORRO,
  NO_SE_PUDO_BORRAR,
  OTROS_USUARIOS,
} from './borrar-cuenta';
import { BorrarCuentaCard } from './borrar-cuenta-card';
import { BorrarCuentaPage } from './borrar-cuenta-page';

const miembro = {
  member: { rol: 'admin', tema: 'dark', colorAcento: '#F59E0B', transportistaId: 'tenant-a', transportistaNombre: 'Cuenta de prueba', camionActivoId: null, tourVersionVista: 1 },
  status: 'ready',
  error: null,
} as unknown as MemberContextValue;

const CORREO = 'persona@ejemplo.com';
const CLAVE = 'una-clave-de-ejemplo';
const USUARIO = 'a0000000-0000-4000-8000-000000000001';

let root: Root;
let app: HTMLElement;
let queryClient: QueryClient;
let errorSpy: ReturnType<typeof vi.spyOn>;

function Ubicacion() {
  const location = useLocation();
  return <p data-testid="ubicacion">{JSON.stringify({ pathname: location.pathname, state: location.state })}</p>;
}

function Arbol({ soloLectura = false, email = CORREO }: { soloLectura?: boolean; email?: string | null }) {
  const auth: AuthContextValue = {
    session: { access_token: 't' } as never,
    user: { id: USUARIO, email } as never,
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

async function montar(props: { soloLectura?: boolean; email?: string | null } = {}) {
  await act(async () => {
    root.render(<Arbol {...props} />);
  });
  await asentar(); // llega la lectura de la suscripción
}

async function asentar() {
  for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}

const texto = () => app.textContent ?? '';
const campoPalabra = () => app.querySelector<HTMLInputElement>('input:not([autocomplete="current-password"]):not([type="checkbox"])')!;
const campoClave = () => app.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!;
const botonBorrar = () => [...app.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.type === 'submit') as HTMLButtonElement;
const botonCerrarAqui = () => [...app.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Cerrar sesión en este equipo');
const alerta = () => app.querySelector('[role="alert"]');
const ubicacion = () => JSON.parse(app.querySelector('[data-testid="ubicacion"]')!.textContent!) as { pathname: string; state: unknown };

async function escribir(el: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function llenar(palabra = 'BORRAR', clave = CLAVE) {
  await escribir(campoPalabra(), palabra);
  await escribir(campoClave(), clave);
}
async function tocarBorrar() {
  await act(async () => {
    botonBorrar().click();
  });
  await asentar();
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.llamadas.length = 0;
  h.signIn.mockReset().mockResolvedValue({ data: { user: { id: USUARIO } }, error: null });
  h.rpc.mockReset().mockResolvedValue({ error: null });
  h.signOut.mockReset().mockResolvedValue({ error: null });
  h.getSession.mockReset().mockResolvedValue({ data: { session: null }, error: null });
  // Por defecto, una cuenta que nunca pagó (prueba): sin casilla. Las pruebas del cobro lo cambian.
  h.suscripcion.mockReset().mockResolvedValue({ data: [suscripcionDeEjemplo('prueba')], error: null });
  localStorage.clear();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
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
  expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0]))).toEqual([]);
  errorSpy.mockRestore();
});

describe('qué explica la pantalla', () => {
  it('título, «Volver» a Configuración y los avisos en palabras simples, de «tú»', async () => {
    await montar();
    expect(app.querySelector('h1')!.textContent).toBe('Borrar mi cuenta');
    const volver = [...app.querySelectorAll('a')].find((a) => a.textContent?.includes('Volver'))!;
    expect(volver.getAttribute('href')).toBe('/configuracion');
    expect(volver.textContent).toContain('Volver');
    expect(texto()).toContain('Esto no se puede deshacer');
    expect(texto()).toContain('Se borran para siempre tus viajes, gastos, clientes, camiones, entregas y devoluciones, y tu usuario.');
    expect(texto()).toContain('no se puede deshacer');
    expect(texto()).toContain('Si más adelante creas una cuenta con este mismo correo, no tendrás otra prueba gratis.');
    expect(texto()).toContain('el pago no se devuelve al borrar la cuenta');
    expect(texto()).not.toMatch(/\b(tenés|podés|escribí|tocá|vos)\b/i);
  });

  it('manda al «Botón de arrepentimiento» (/arrepentimiento) para pedir la devolución', async () => {
    await montar();
    const enlace = [...app.querySelectorAll('a')].find((a) => a.textContent === 'Botón de arrepentimiento')!;
    expect(enlace.getAttribute('href')).toBe('/arrepentimiento');
    expect(enlace.className).toContain('min-h-12'); // 48 px
  });

  it('tiene los dos campos con su etiqueta, y la contraseña con el botón «Ver contraseña»', async () => {
    await montar();
    const etiquetas = [...app.querySelectorAll('label')].map((l) => l.textContent);
    expect(etiquetas).toEqual(['Escribe BORRAR para confirmar', 'Tu contraseña']);
    expect(campoClave().type).toBe('password');
    const ver = app.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
    expect(ver.textContent).toBe('Ver contraseña');
    await act(async () => ver.click());
    expect(campoClave().type).toBe('text');
    expect(app.querySelector<HTMLButtonElement>('button[aria-pressed]')!.textContent).toBe('Ocultar contraseña');
  });

  it('usa solo colores del tema (variables CSS): nada de colores fijos', async () => {
    await montar();
    for (const el of app.querySelectorAll('*')) {
      expect(el.className?.toString() ?? '', el.tagName).not.toMatch(/\b(?:bg|text|border|ring|fill|stroke)-(?:red|rose|orange|amber|yellow|green|black|white|gray|slate|zinc|neutral|\[#)/);
      expect(el.getAttribute('style') ?? '').not.toMatch(/#[0-9a-f]{3,8}|rgb\(/i);
    }
    expect(botonBorrar().className).toContain('bg-destructive');
  });

  it('el botón grande se llama «Borrar mi cuenta para siempre», es de 56 px y destructivo', async () => {
    await montar();
    expect(botonBorrar().textContent?.trim()).toBe('Borrar mi cuenta para siempre');
    expect(botonBorrar().className).toContain('h-14');
    expect(botonBorrar().className).toContain('w-full');
  });
});

describe('cuándo se enciende el botón', () => {
  it('apagado al principio y con uno solo de los dos campos', async () => {
    await montar();
    expect(botonBorrar().disabled).toBe(true);
    await escribir(campoPalabra(), 'BORRAR');
    expect(botonBorrar().disabled).toBe(true); // falta la contraseña
    await escribir(campoPalabra(), '');
    await escribir(campoClave(), CLAVE);
    expect(botonBorrar().disabled).toBe(true); // falta la palabra
  });

  it('encendido con la palabra y la contraseña', async () => {
    await montar();
    await llenar();
    expect(botonBorrar().disabled).toBe(false);
  });

  it.each(['borrar', '  Borrar ', 'bOrRaR'])('acepta «%s» (mayúsculas o minúsculas y espacios alrededor)', async (palabra) => {
    await montar();
    await llenar(palabra);
    expect(botonBorrar().disabled).toBe(false);
  });

  it.each(['BORRA', 'BORRARR', 'BOR RAR', 'eliminar', ' '])('no acepta «%s»', async (palabra) => {
    await montar();
    await llenar(palabra);
    expect(botonBorrar().disabled).toBe(true);
  });

  it('un envío con el botón apagado (Enter en un campo) no llama a nada', async () => {
    await montar();
    await escribir(campoClave(), CLAVE);
    await act(async () => {
      app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await asentar();
    expect(h.llamadas).toEqual([]);
  });

  it('sin correo en la sesión no se puede borrar (no se inventa uno) y lo dice', async () => {
    await montar({ email: null });
    await llenar();
    expect(botonBorrar().disabled).toBe(true);
    expect(alerta()!.textContent).toContain('No pudimos ver el correo de tu cuenta');
  });
});

describe('borrar: el orden y el final', () => {
  it('con «borrar» escrito en minúsculas manda «BORRAR»; reautentica con el correo de la sesión y DESPUÉS borra; cierra la sesión local', async () => {
    await montar();
    await llenar('  borrar ');
    await tocarBorrar();
    expect(h.signIn).toHaveBeenCalledWith({ email: CORREO, password: CLAVE });
    expect(h.llamadas).toEqual(['signIn', 'rpc:borrar_mi_cuenta', 'signOut']);
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('al salir bien: limpia los borradores y la caché y lleva a /ingresar con el aviso en el state', async () => {
    localStorage.setItem(claveDeBorrador(USUARIO, 'gasto'), '{"v":1}');
    queryClient.setQueryData(['tenant', 'cuenta-a', 'viajes'], [{ id: 1 }]);
    await montar();
    await llenar();
    await tocarBorrar();
    expect(Object.keys(localStorage).filter((k) => k.startsWith('elan:borrador:'))).toEqual([]);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(ubicacion()).toEqual({ pathname: '/ingresar', state: { cuentaBorrada: true } });
  });

  it('la contraseña no queda ni en la URL ni en el state ni en el almacenamiento', async () => {
    await montar();
    await llenar();
    await tocarBorrar();
    expect(JSON.stringify(ubicacion())).not.toContain(CLAVE);
    expect(JSON.stringify({ ...localStorage })).not.toContain(CLAVE);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(CLAVE);
  });

  it('mientras trabaja: botón ocupado (aria-busy en el formulario), campos apagados, y un doble toque llama UNA sola vez', async () => {
    let soltar!: () => void;
    h.signIn.mockImplementation(() => new Promise((resolve) => (soltar = () => resolve({ data: { user: { id: USUARIO } }, error: null }))));
    await montar();
    await llenar();
    const boton = botonBorrar();
    await act(async () => {
      boton.click();
      boton.click();
    });
    expect(h.signIn).toHaveBeenCalledTimes(1);
    expect(boton.disabled).toBe(true);
    expect(boton.textContent).toContain('Borrando tu cuenta…');
    expect(app.querySelector('form')!.getAttribute('aria-busy')).toBe('true');
    expect(campoPalabra().disabled).toBe(true);
    expect(campoClave().disabled).toBe(true);
    expect(app.querySelector('[role="status"]')!.textContent).toBe('Borrando tu cuenta…');
    await act(async () => {
      app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(h.signIn).toHaveBeenCalledTimes(1);
    await act(async () => soltar());
    await asentar();
    expect(h.llamadas.filter((l) => l === 'rpc:borrar_mi_cuenta')).toHaveLength(1);
  });

  it('después de borrar queda bloqueado (la pantalla se va sola): no se puede mandar otra vez', async () => {
    await montar();
    await llenar();
    await tocarBorrar();
    expect(h.llamadas.filter((l) => l === 'signIn')).toHaveLength(1);
  });
});

describe('borrar: si algo falla', () => {
  it('contraseña incorrecta: «La contraseña no es correcta.», no se llama a la base y se puede corregir y volver a probar', async () => {
    h.signIn.mockResolvedValueOnce({ error: new AuthApiError('Invalid login credentials', 400, 'invalid_credentials') });
    await montar();
    await llenar('BORRAR', 'mala');
    await tocarBorrar();
    expect(alerta()!.textContent).toBe(CONTRASENA_INCORRECTA);
    expect(h.llamadas).toEqual(['signIn']);
    expect(campoPalabra().value).toBe('BORRAR'); // no se pierde lo escrito
    expect(campoClave().value).toBe('mala');
    expect(botonBorrar().disabled).toBe(false);
    await escribir(campoClave(), CLAVE);
    await tocarBorrar();
    expect(h.llamadas).toEqual(['signIn', 'signIn', 'rpc:borrar_mi_cuenta', 'signOut']);
    expect(ubicacion().pathname).toBe('/ingresar');
  });

  it('sin señal al reautenticar: el mensaje de sin señal que ya usa la app', async () => {
    h.signIn.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await montar();
    await llenar();
    await tocarBorrar();
    expect(alerta()!.textContent).toBe('No hay señal. Revisa la conexión y prueba de nuevo.');
    expect(h.llamadas).toEqual(['signIn']);
    expect(botonBorrar().disabled).toBe(false);
  });

  it.each([
    ['PT403', FALTA_CONTRASENA_RECIENTE],
    ['PT500', NO_SE_PUDO_BORRAR],
    ['22023', 'Escribe la palabra BORRAR para confirmar.'],
    ['28000', 'Por seguridad, ingresa de nuevo.'],
  ])('%s: su texto, sin cerrar la sesión, y se puede reintentar', async (code, mensaje) => {
    h.rpc.mockResolvedValueOnce({ error: { code, message: 'texto del servidor' } });
    await montar();
    await llenar();
    await tocarBorrar();
    expect(alerta()!.textContent).toBe(mensaje);
    expect(h.signOut).not.toHaveBeenCalled();
    expect(app.querySelector('[data-testid="ubicacion"]')).toBeNull(); // sigue en la pantalla
    if (code === 'PT403' || code === '28000') {
      expect(campoClave().value).toBe('');
      expect(botonBorrar().disabled).toBe(true);
      await escribir(campoClave(), CLAVE);
    }
    expect(botonBorrar().disabled).toBe(false);
    expect(texto()).not.toContain('texto del servidor');
    await tocarBorrar();
    expect(ubicacion().pathname).toBe('/ingresar'); // el reintento (con la base ya andando) termina
  });

  it('PT409 (la cuenta tiene otros usuarios): lo dice y NO deja reintentar (botón y campos apagados, contraseña borrada)', async () => {
    h.rpc.mockResolvedValue({ error: { code: 'PT409', message: 'x' } });
    await montar();
    await llenar();
    await tocarBorrar();
    expect(alerta()!.textContent).toBe(OTROS_USUARIOS);
    expect(botonBorrar().disabled).toBe(true);
    expect(campoPalabra().disabled).toBe(true);
    expect(campoClave().value).toBe('');
    expect(h.llamadas.filter((l) => l === 'rpc:borrar_mi_cuenta')).toHaveLength(1);
  });

  it('red caída en la llamada a la base: «No sabemos si la cuenta se borró…», se puede reintentar y NO se limpia nada', async () => {
    localStorage.setItem(claveDeBorrador(USUARIO, 'gasto'), '{"v":1}');
    h.rpc.mockResolvedValueOnce({ error: { message: 'TypeError: Failed to fetch', code: '' } });
    await montar();
    await llenar();
    await tocarBorrar();
    expect(alerta()!.textContent).toBe(NO_SABEMOS_SI_SE_BORRO);
    expect(h.signOut).not.toHaveBeenCalled();
    expect(Object.keys(localStorage).filter((k) => k.startsWith('elan:borrador:'))).toHaveLength(1);
    expect(botonBorrar().disabled).toBe(false);
    expect(campoClave().value).toBe(CLAVE);
    // Reintento: ahora sí.
    await tocarBorrar();
    expect(ubicacion()).toEqual({ pathname: '/ingresar', state: { cuentaBorrada: true } });
  });

  it('tras «no sabemos», si al reintentar la contraseña ya no entra, el texto dice que puede ser porque la cuenta ya se borró', async () => {
    h.rpc.mockResolvedValueOnce({ error: { message: 'TypeError: Failed to fetch', code: '' } });
    await montar();
    await llenar();
    await tocarBorrar();
    h.signIn.mockResolvedValueOnce({ error: new AuthApiError('Invalid login credentials', 400, 'invalid_credentials') });
    await tocarBorrar();
    expect(alerta()!.textContent).toBe('La contraseña no es correcta. Si la cuenta ya se borró, no vas a poder entrar con tu correo.');
    // B2: la sesión sigue abierta con un usuario que probablemente ya no existe: solo se ofrece cerrarla (y sin aviso de «cuenta borrada»).
    expect(botonBorrar()).toBeUndefined();
    expect(botonCerrarAqui()).toBeDefined();
    await act(async () => botonCerrarAqui()!.click());
    await asentar();
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(ubicacion()).toEqual({ pathname: '/ingresar', state: null });
    expect(avisoPendiente()).toBeNull();
  });

  it('B3: con PT403 la contraseña tipeada se borra del campo (hay que escribirla de nuevo)', async () => {
    h.rpc.mockResolvedValueOnce({ error: { code: 'PT403', message: 'x' } });
    await montar();
    await llenar();
    await tocarBorrar();
    expect(campoClave().value).toBe('');
    expect(campoPalabra().value).toBe('BORRAR');
  });

  it('B3: con 28000 también', async () => {
    h.rpc.mockResolvedValueOnce({ error: { code: '28000', message: 'x' } });
    await montar();
    await llenar();
    await tocarBorrar();
    expect(campoClave().value).toBe('');
  });

  it('B1: si el ingreso devuelve OTRO usuario NO se llama a la base, se cierra la sesión local y se va a «Ingresar» con el aviso', async () => {
    h.signIn.mockResolvedValueOnce({ data: { user: { id: 'otro-usuario' } }, error: null });
    await montar();
    await llenar();
    await tocarBorrar();
    expect(h.llamadas).toEqual(['signIn', 'signOut']);
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(ubicacion().pathname).toBe('/ingresar');
    expect(avisoPendiente()).toBe('otra-cuenta');
    expect(AVISO_OTRA_CUENTA).toBe('Esa contraseña es de otra cuenta. Por seguridad cerramos la sesión: vuelve a entrar.');
  });

  it('B1: sin usuario en la respuesta del ingreso tampoco se llama a la base', async () => {
    h.signIn.mockResolvedValueOnce({ data: {}, error: null });
    await montar();
    await llenar();
    await tocarBorrar();
    expect(h.llamadas).not.toContain('rpc:borrar_mi_cuenta');
  });

  it('B1: si además no se puede cerrar la sesión de esa otra cuenta, lo dice con el botón de cerrar', async () => {
    h.signIn.mockResolvedValueOnce({ data: { user: { id: 'otro-usuario' } }, error: null });
    h.signOut.mockResolvedValue({ error: { message: 'storage' } });
    h.getSession.mockResolvedValue({ data: { session: { access_token: 't' } }, error: null });
    await montar();
    await llenar();
    await tocarBorrar();
    expect(h.llamadas).not.toContain('rpc:borrar_mi_cuenta');
    expect(alerta()!.textContent).toContain('Esa contraseña es de otra cuenta');
    expect(botonCerrarAqui()).toBeDefined();
    expect(avisoPendiente()).toBeNull();
  });


  it('se borró pero no se pudo cerrar la sesión de este equipo: lo dice y queda bloqueado', async () => {
    h.signOut.mockResolvedValue({ error: { message: 'storage' } });
    h.getSession.mockResolvedValue({ data: { session: { access_token: 't' } }, error: null });
    await montar();
    await llenar();
    await tocarBorrar();
    expect(alerta()!.textContent).toContain('Tu cuenta se borró, pero no pudimos cerrar la sesión en este equipo');
    expect(botonBorrar()).toBeUndefined(); // ya no hay nada que borrar
    expect(app.querySelector('[data-testid="ubicacion"]')).toBeNull();
    expect(hayCuentaBorradaConSesionAbierta()).toBe(true); // RequireMember no la manda a «Bienvenida»
    expect(avisoPendiente()).toBeNull();
    // El botón: cierra la sesión solo en este equipo y lleva a «Ingresar» con «Tu cuenta se borró.».
    h.signOut.mockResolvedValue({ error: null });
    await act(async () => botonCerrarAqui()!.click());
    await asentar();
    expect(ubicacion()).toEqual({ pathname: '/ingresar', state: { cuentaBorrada: true } });
    expect(hayCuentaBorradaConSesionAbierta()).toBe(false);
    expect(avisoPendiente()).toBe('cuenta-borrada');
  });

  it('si el botón de cerrar tampoco puede, lo dice y se puede volver a tocar (sin doble envío)', async () => {
    h.signOut.mockResolvedValue({ error: { message: 'storage' } });
    h.getSession.mockResolvedValue({ data: { session: { access_token: 't' } }, error: null });
    await montar();
    await llenar();
    await tocarBorrar();
    await act(async () => botonCerrarAqui()!.click());
    await asentar();
    expect(app.textContent).toContain('No pudimos cerrar la sesión. Cierra esta pestaña');
    expect(botonCerrarAqui()!.disabled).toBe(false);
  });

  it('el error se anuncia (role=alert) y se limpia al volver a intentar', async () => {
    h.rpc.mockResolvedValueOnce({ error: { code: 'PT500', message: 'x' } });
    await montar();
    await llenar();
    await tocarBorrar();
    expect(alerta()).not.toBeNull();
    h.rpc.mockImplementationOnce(() => new Promise(() => {})); // se queda trabajando
    await act(async () => {
      botonBorrar().click();
    });
    expect(alerta()).toBeNull();
  });
});

describe('«solo para mirar»: borrar la cuenta sigue andando', () => {
  it('con la cuenta en solo lectura el botón se enciende y borra (la pantalla no mira `useSoloLectura`)', async () => {
    await montar({ soloLectura: true });
    expect(app.textContent).not.toContain('Solo para mirar');
    await llenar();
    expect(botonBorrar().disabled).toBe(false);
    await tocarBorrar();
    expect(h.llamadas).toEqual(['signIn', 'rpc:borrar_mi_cuenta', 'signOut']);
    expect(ubicacion().pathname).toBe('/ingresar');
  });

  it('la tarjeta de Configuración tampoco se apaga: sigue siendo un enlace activo a la pantalla', async () => {
    await act(async () => {
      root.render(
        <SoloLecturaContext.Provider value={true}>
          <MemoryRouter>
            <BorrarCuentaCard />
          </MemoryRouter>
        </SoloLecturaContext.Provider>,
      );
    });
    const enlace = app.querySelector('a')!;
    expect(enlace.getAttribute('href')).toBe('/configuracion/borrar-cuenta');
    expect(app.querySelector('button:disabled')).toBeNull();
  });
});

describe('la tarjeta «Borrar mi cuenta» (zona de peligro)', () => {
  async function montarTarjeta() {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <BorrarCuentaCard />
        </MemoryRouter>,
      );
    });
  }

  it('dice qué hace, lleva a /configuracion/borrar-cuenta con un botón de 56 px, y no borra nada por sí sola', async () => {
    await montarTarjeta();
    expect(app.querySelector('[data-slot="card-title"]')!.textContent).toBe('Borrar mi cuenta');
    expect(texto()).toContain('Borra tu cuenta y todo lo que cargaste. No se puede deshacer.');
    const enlace = app.querySelector('a')!;
    expect(enlace.getAttribute('href')).toBe('/configuracion/borrar-cuenta');
    expect(enlace.textContent?.trim()).toBe('Borrar mi cuenta');
    expect(enlace.className).toContain('h-14');
    expect(h.llamadas).toEqual([]);
  });

  it('estilo de zona de peligro con las variables del tema para lo destructivo (nada de colores fijos)', async () => {
    await montarTarjeta();
    const tarjeta = app.querySelector('[data-slot="card"]')!;
    expect(tarjeta.className).toContain('border-destructive');
    expect(app.querySelector('[data-slot="card-title"]')!.className).toContain('text-destructive-text');
    const todo = [...app.querySelectorAll('*')].map((e) => e.className?.toString() ?? '').join(' ');
    expect(todo).not.toMatch(/\b(?:bg|text|border)-(?:red|rose|orange|amber|\[#)/);
  });
});

// ---------------------------------------------------------------------------
// Cancelar el cobro de Mercado Pago ANTES de borrar la cuenta
// ---------------------------------------------------------------------------
describe('antes de borrar: cancelar la suscripción', () => {
  const casilla = () => app.querySelector<HTMLInputElement>('input[type="checkbox"]');
  const tarjetaCobro = () => [...app.querySelectorAll('[role="region"]')].find((r) => r.textContent?.includes('Primero cancela la suscripción'));
  const enviarFormulario = async () => {
    await act(async () => {
      app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await asentar();
  };
  const pagada = (situacion: 'al_dia' | 'solo_lectura' = 'al_dia') => ({ data: [suscripcionDeEjemplo(situacion)], error: null });

  it('cuenta que pagó: la tarjeta va ARRIBA de «Esto no se puede deshacer», con el texto, el enlace a la baja y la casilla', async () => {
    h.suscripcion.mockResolvedValue(pagada());
    await montar();
    const tarjeta = tarjetaCobro()!;
    expect(tarjeta).toBeDefined();
    expect(tarjeta.textContent).toContain('Si tu pago es automático, borrar tu cuenta de Elan no frena el cobro: Mercado Pago te va a seguir cobrando todos los meses hasta que canceles.');
    expect(tarjeta.textContent).toContain('Entra a tu cuenta de Mercado Pago, busca tus suscripciones y cancela la de Elan. Si no puedes, pídenos la baja y espera nuestra respuesta antes de borrar la cuenta.');
    const enlace = [...tarjeta.querySelectorAll('a')].find((a) => a.textContent === 'pídenos la baja')!;
    expect(enlace.getAttribute('href')).toBe('/baja');
    expect(enlace.className).toContain('min-h-12');
    expect(casilla()).not.toBeNull();
    expect(casilla()!.checked).toBe(false);
    expect(tarjeta.querySelector('label')!.textContent).toBe('Ya cancelé la suscripción, o no tengo un cobro automático.');
    expect(tarjeta.querySelector('label')!.className).toContain('min-h-12');
    // Orden en la página: primero la tarjeta, después «Esto no se puede deshacer».
    const html = app.innerHTML;
    expect(html.indexOf('Primero cancela la suscripción')).toBeGreaterThan(-1);
    expect(html.indexOf('Primero cancela la suscripción')).toBeLessThan(html.indexOf('Esto no se puede deshacer'));
  });

  it('también si ya venció (solo para mirar): pagó alguna vez', async () => {
    h.suscripcion.mockResolvedValue(pagada('solo_lectura'));
    await montar();
    expect(tarjetaCobro()).toBeDefined();
    expect(casilla()).not.toBeNull();
  });

  it('sin marcar la casilla el botón queda apagado (con la palabra y la contraseña puestas) y debajo dice qué falta', async () => {
    h.suscripcion.mockResolvedValue(pagada());
    await montar();
    await llenar();
    expect(botonBorrar().disabled).toBe(true);
    const falta = app.querySelector('#' + CSS.escape(botonBorrar().getAttribute('aria-describedby') ?? 'x'));
    expect(falta?.textContent).toBe('Marca la casilla de arriba para poder borrar tu cuenta.');
    expect(casilla()!.getAttribute('aria-describedby')).toBe(botonBorrar().getAttribute('aria-describedby'));
  });

  it('enviar el formulario con Enter sin la casilla NO manda nada (el guard no es solo el disabled)', async () => {
    h.suscripcion.mockResolvedValue(pagada());
    await montar();
    await llenar();
    await enviarFormulario();
    expect(h.llamadas).toEqual([]);
  });

  it('con la casilla marcada el botón se enciende, la línea desaparece y sí borra', async () => {
    h.suscripcion.mockResolvedValue(pagada());
    await montar();
    await llenar();
    await act(async () => {
      casilla()!.click();
    });
    expect(casilla()!.checked).toBe(true);
    expect(botonBorrar().disabled).toBe(false);
    expect(app.textContent).not.toContain('Marca la casilla de arriba');
    await tocarBorrar();
    expect(h.llamadas).toEqual(['signIn', 'rpc:borrar_mi_cuenta', 'signOut']);
  });

  it('cuenta que nunca pagó (prueba): sin tarjeta ni casilla, y un renglón más en la lista con el enlace a la baja', async () => {
    await montar();
    expect(tarjetaCobro()).toBeUndefined();
    expect(casilla()).toBeNull();
    const renglon = [...app.querySelectorAll('li')].find((li) => li.textContent?.includes('Si ya pagaste con Mercado Pago'))!;
    expect(renglon.textContent).toContain('Si ya pagaste con Mercado Pago, cancela primero la suscripción: borrar la cuenta no frena el cobro.');
    expect(renglon.querySelector('a')!.getAttribute('href')).toBe('/baja');
    await llenar();
    expect(botonBorrar().disabled).toBe(false);
    await tocarBorrar();
    expect(h.llamadas).toContain('rpc:borrar_mi_cuenta');
  });

  it('si no se pudo leer la suscripción: la tarjeta con la casilla (no se deja pasar sin preguntar ni se traba)', async () => {
    h.suscripcion.mockResolvedValue({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' } });
    await montar();
    expect(tarjetaCobro()).toBeDefined();
    expect(casilla()).not.toBeNull();
    await llenar();
    expect(botonBorrar().disabled).toBe(true);
    await act(async () => {
      casilla()!.click();
    });
    expect(botonBorrar().disabled).toBe(false);
  });

  it('si la base no devuelve nada (0 filas): también «no se sabe», con la casilla', async () => {
    h.suscripcion.mockResolvedValue({ data: [], error: null });
    await montar();
    expect(casilla()).not.toBeNull();
  });

  it('mientras se lee: el botón apagado y SIN tarjeta (para que no parpadee); no queda trabado si la lectura nunca contesta', async () => {
    vi.useFakeTimers();
    try {
      h.suscripcion.mockReturnValue(new Promise(() => {}));
      await act(async () => {
        root.render(<Arbol />);
      });
      await escribir(campoPalabra(), 'BORRAR');
      await escribir(campoClave(), CLAVE);
      expect(tarjetaCobro()).toBeUndefined();
      expect(app.textContent).not.toContain('Si ya pagaste con Mercado Pago');
      expect(botonBorrar().disabled).toBe(true);
      expect(app.textContent).toContain('Estamos viendo tu suscripción…');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(botonBorrar().disabled).toBe(true); // todavía esperando
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8000);
      });
      // Se cansó de esperar: «no se sabe» -> la tarjeta con la casilla.
      expect(casilla()).not.toBeNull();
      expect(app.textContent).not.toContain('Estamos viendo tu suscripción…');
    } finally {
      vi.useRealTimers();
    }
  });
});
