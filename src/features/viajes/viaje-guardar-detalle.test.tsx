import { act, useMemo, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router';
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Después de guardar un viaje NUEVO se abre su detalle (el REAL): a dónde se navega y con qué, y cómo se comporta ese detalle llegando
// así. Mock de supabase; el resto es código real.
type Call = { target: string; ops: Array<{ m: string; args: unknown[] }> };

const h = vi.hoisted(() => {
  const calls: Array<{ target: string; ops: Array<{ m: string; args: unknown[] }> }> = [];
  const state = { responder: null as null | ((call: { target: string; ops: Array<{ m: string; args: unknown[] }> }) => unknown) };
  function builder(target: string, firstOp?: { m: string; args: unknown[] }) {
    const call = { target, ops: firstOp ? [firstOp] : ([] as Array<{ m: string; args: unknown[] }>) };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {};
    for (const m of ['select', 'update', 'insert', 'delete', 'eq', 'neq', 'is', 'not', 'abortSignal', 'order', 'limit', 'gte', 'lt', 'maybeSingle', 'single']) {
      b[m] = (...args: unknown[]) => {
        call.ops.push({ m, args });
        return b;
      };
    }
    b.then = (onF: (v: unknown) => unknown, onR: (e: unknown) => unknown) => {
      calls.push(call);
      return Promise.resolve()
        .then(() => state.responder?.(call))
        .then(onF, onR);
    };
    return b;
  }
  return {
    calls,
    state,
    from: (table: string) => builder(table),
    rpc: (fn: string, args: unknown) => builder(`rpc:${fn}`, { m: 'rpc', args: [args] }),
  };
});

vi.mock('@/lib/supabase', () => ({ supabase: { from: h.from, rpc: h.rpc } }));
// Los dos reales, espiados: la clave de idempotencia que se genera y las huellas de lo enviado que el formulario le pasa a `crearViaje`.
// Tras guardar bien el formulario se desmonta (o queda bloqueado), así que desde la pantalla no se ve si las soltó.
vi.mock('@/features/viajes/client-ref', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/features/viajes/client-ref')>();
  return { generateClientRef: vi.fn(real.generateClientRef) };
});
const huellas = vi.hoisted(() => [] as Array<Set<string>>);
vi.mock('@/features/viajes/viaje-save', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/features/viajes/viaje-save')>();
  return {
    ...real,
    crearViaje: (args: Parameters<typeof real.crearViaje>[0]) => {
      huellas.push(args.sent);
      return real.crearViaje(args);
    },
  };
});

import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import { MemberProvider } from '@/features/member/member-provider';
import { RequireMember } from '@/app/guards';
import { generateClientRef } from '@/features/viajes/client-ref';
import { ViajeDetallePage } from '@/features/viajes/viaje-detalle-page';
import { ViajeFormPage } from '@/features/viajes/viaje-form-page';
import { viajesKeys } from '@/features/viajes/viajes-keys';
import { queryClient } from '@/lib/query-client';

type Resp = { data: unknown; count?: number; error: { message: string; code: string } | null; status: number };
const ok = (data: unknown): Resp => ({ data, error: null, status: 200 });
const sinRed = (): Resp => ({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, status: 0 });

/** Con letras, para ver que la ruta se arma en minúsculas. */
const NUEVO_VIAJE_ID = 'b0000000-0000-4000-8000-00000000abcd';

const MIEMBRO = { rol: 'admin', tema: 'dark', color_acento: '#F59E0B', transportista_id: 'tenant-a', camion_activo_id: null, transportistas: { nombre: 'Empresa Ejemplo' } };

const VISTA = {
  id: NUEVO_VIAJE_ID,
  camion_id: null,
  fecha: '2026-09-10',
  origen: 'Ciudad Norte',
  destino: 'Puerto Sur',
  km_inicial: null,
  km_final: null,
  km_recorridos: null,
  ingreso: 1000,
  observaciones: null,
  entregas: [],
};

let respuestaDeCrear: () => Resp | Promise<Resp>;
let respuestaDeActualizar: () => Resp;
let respuestaDeVista: () => Resp;

function installResponder() {
  h.state.responder = (call: Call) => {
    const has = (m: string) => call.ops.some((o) => o.m === m);
    if (call.target === 'miembros' && has('maybeSingle')) return ok(MIEMBRO);
    if (call.target === 'camiones' || call.target === 'clientes' || call.target === 'categorias_gasto') return ok([]);
    if (call.target === 'gastos' || call.target === 'devoluciones') return ok([]);
    if (call.target === 'rpc:crear_viaje_con_entregas') return respuestaDeCrear();
    if (call.target === 'rpc:actualizar_viaje_con_entregas') return respuestaDeActualizar();
    if (call.target === 'viajes' && has('limit')) return ok([]);
    if (call.target === 'viajes' && has('maybeSingle')) return respuestaDeVista();
    throw new Error(`pedido inesperado: ${call.target} ${call.ops.map((o) => o.m).join('.')}`);
  };
}

const callsTo = (target: string) => h.calls.filter((c) => c.target === target);
const crearCalls = () => callsTo('rpc:crear_viaje_con_entregas');
const actualizarCalls = () => callsTo('rpc:actualizar_viaje_con_entregas');
const vistasPedidas = () => callsTo('viajes').filter((c) => c.ops.some((o) => o.m === 'maybeSingle'));

function AuthHarness({ children }: { children: ReactNode }) {
  const value = useMemo<AuthContextValue>(
    () => ({
      session: { access_token: 't' } as never,
      user: { id: 'user-a', email: 'a@correo.test' } as never,
      status: 'ready',
      signOut: async () => ({ ok: true }),
    }),
    [],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** En todas las rutas: dónde quedó el router, con qué estado y cómo llegó; y botones para irse o volver atrás. */
function Sonda() {
  const location = useLocation();
  const tipo = useNavigationType();
  const navigate = useNavigate();
  return (
    <>
      <div id="ubicacion" data-pathname={location.pathname} data-search={location.search} data-state={JSON.stringify(location.state)} data-tipo={tipo} />
      <button type="button" id="atras" onClick={() => navigate(-1)}>
        atrás
      </button>
      <Link id="ir-a-otra" to="/otra">
        otra pantalla
      </Link>
    </>
  );
}

let root: Root;
let container: HTMLElement;
let errorSpy: ReturnType<typeof vi.spyOn>;

async function settle(times = 4) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** Se llega al formulario desde la lista de otro mes (así «atrás» tiene a dónde ir). */
async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <AuthHarness>
          <MemberProvider>
            <MemoryRouter initialEntries={['/viajes?mes=2026-01', '/viajes/nuevo']} initialIndex={1}>
              <RequireMember>
                <Routes>
                  <Route path="/viajes/nuevo" element={<ViajeFormPage modo="nuevo" />} />
                  <Route path="/viajes/:id" element={<ViajeDetallePage />} />
                  <Route path="/viajes" element={<div id="lista-de-viajes" />} />
                  <Route path="*" element={<div id="otra-pantalla" />} />
                </Routes>
                <Sonda />
              </RequireMember>
            </MemoryRouter>
          </MemberProvider>
        </AuthHarness>
      </QueryClientProvider>,
    );
  });
  await settle(6);
}

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
const bodyText = () => document.body.textContent ?? '';
const h1 = () => document.querySelector('h1')?.textContent ?? '';
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')];
const buttonByText = (text: string) => buttons().find((b) => b.textContent?.trim() === text) ?? null;
const enlace = (texto: string) => [...document.querySelectorAll('a')].find((a) => a.textContent?.trim() === texto) ?? null;
const ubicacion = () => {
  const el = byId('ubicacion')!;
  return {
    pathname: el.dataset.pathname,
    search: el.dataset.search,
    state: JSON.parse(el.dataset.state ?? 'null') as unknown,
    tipo: el.dataset.tipo,
  };
};

async function click(el: HTMLElement | null | undefined) {
  if (!el) throw new Error('no se encontró el elemento a tocar');
  await act(async () => {
    el.click();
  });
  await settle(4);
}
async function typeById(id: string, value: string) {
  const el = byId<HTMLInputElement>(id);
  if (!el) throw new Error(`no se encontró ${id}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const guardar = async () => {
  await click(document.querySelector<HTMLButtonElement>('button[type="submit"]'));
  await settle(4);
};
/** Llena lo mínimo con una fecha de otro mes (septiembre de 2026). */
async function llenar(fecha = '2026-09-10') {
  await click(buttons().find((b) => b.getAttribute('aria-label') === 'Cambiar la fecha'));
  await typeById('viaje-fecha', fecha);
  await typeById('viaje-origen', 'Ciudad Norte');
  await typeById('viaje-destino', 'Puerto Sur');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 25, 12, 0, 0));
  h.calls.length = 0;
  huellas.length = 0;
  vi.mocked(generateClientRef).mockClear();
  respuestaDeCrear = () => ok([{ viaje_id: NUEVO_VIAJE_ID, creado: true }]);
  respuestaDeActualizar = () => ok(null);
  respuestaDeVista = () => ok(VISTA);
  installResponder();
  localStorage.clear();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  onlineManager.setOnline(true);
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollTo = (() => {}) as never;
  Element.prototype.scrollIntoView = (() => {}) as never;
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  queryClient.clear();
  expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0]))).toEqual([]);
  errorSpy.mockRestore();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// A dónde se navega
// ---------------------------------------------------------------------------
describe('guardar un viaje NUEVO abre su detalle', () => {
  it('reemplazando al formulario, solo con el aviso y el «volver» a la lista del mes del viaje', async () => {
    await mount();
    await llenar();
    await guardar();
    expect(ubicacion()).toStrictEqual({
      pathname: `/viajes/${NUEVO_VIAJE_ID}`,
      search: '',
      state: { aviso: 'viaje-guardado', volver: '?mes=2026-09' },
      tipo: 'REPLACE',
    });
  });

  it('un viaje de este mes: «volver» vacío (la lista de siempre)', async () => {
    await mount();
    await llenar('2026-11-20');
    await guardar();
    expect(ubicacion().state).toStrictEqual({ aviso: 'viaje-guardado', volver: '' });
    expect(enlace('Volver a Viajes')!.getAttribute('href')).toBe('/viajes');
  });

  it('«atrás» no vuelve al formulario: va a donde se estaba antes', async () => {
    await mount();
    await llenar();
    await guardar();
    await click(byId('atras'));
    expect(ubicacion()).toMatchObject({ pathname: '/viajes', search: '?mes=2026-01' });
    expect(byId('viaje-origen')).toBeNull();
  });

  it('el id que devuelve la base en mayúsculas va en minúsculas en la ruta', async () => {
    respuestaDeCrear = () => ok([{ viaje_id: NUEVO_VIAJE_ID.toUpperCase(), creado: true }]);
    await mount();
    await llenar();
    await guardar();
    expect(ubicacion().pathname).toBe(`/viajes/${NUEVO_VIAJE_ID}`);
  });

  it('ya estaba guardado (se había perdido la respuesta): también abre ese detalle', async () => {
    let intento = 0;
    respuestaDeCrear = () => {
      intento += 1;
      return intento === 1 ? sinRed() : ok([{ viaje_id: NUEVO_VIAJE_ID, creado: false }]);
    };
    await mount();
    await llenar();
    await guardar();
    expect(ubicacion().pathname).toBe('/viajes/nuevo'); // falló: se queda
    await guardar();
    expect(actualizarCalls()).toHaveLength(0);
    expect(ubicacion()).toMatchObject({ pathname: `/viajes/${NUEVO_VIAJE_ID}`, state: { aviso: 'viaje-guardado', volver: '?mes=2026-09' } });
  });

  it('ya estaba guardado y se cambió la fecha antes de reintentar: actualiza y abre el detalle, con el mes NUEVO', async () => {
    let intento = 0;
    respuestaDeCrear = () => {
      intento += 1;
      return intento === 1 ? sinRed() : ok([{ viaje_id: NUEVO_VIAJE_ID, creado: false }]);
    };
    await mount();
    await llenar();
    await guardar();
    await typeById('viaje-fecha', '2026-08-05');
    await guardar();
    expect(actualizarCalls()).toHaveLength(1);
    expect(ubicacion()).toMatchObject({ pathname: `/viajes/${NUEVO_VIAJE_ID}`, state: { aviso: 'viaje-guardado', volver: '?mes=2026-08' } });
  });

  it('si la actualización del que ya estaba guardado falla, se queda en el formulario', async () => {
    let intento = 0;
    respuestaDeCrear = () => {
      intento += 1;
      return intento === 1 ? sinRed() : ok([{ viaje_id: NUEVO_VIAJE_ID, creado: false }]);
    };
    await mount();
    await llenar();
    await guardar();
    await typeById('viaje-destino', 'Campo Modelo');
    respuestaDeActualizar = () => sinRed();
    await guardar();
    expect(actualizarCalls()).toHaveLength(1);
    expect(ubicacion().pathname).toBe('/viajes/nuevo');
    expect(byId<HTMLInputElement>('viaje-destino')!.value).toBe('Campo Modelo');
  });

  it.each([
    'no-es-un-uuid',
    '',
    '../gastos',
    '//sitio.ejemplo',
    'https://sitio.ejemplo/x',
    `${NUEVO_VIAJE_ID}/editar`,
    `${NUEVO_VIAJE_ID}?x=1`,
    ` ${NUEVO_VIAJE_ID}`,
  ])('si el id que vuelve no es un uuid (%j), va a la lista del mes con «guardado», sin romper', async (raro) => {
    respuestaDeCrear = () => ok([{ viaje_id: raro, creado: true }]);
    await mount();
    await llenar();
    await guardar();
    expect(ubicacion()).toStrictEqual({ pathname: '/viajes', search: '?mes=2026-09', state: { aviso: 'guardado' }, tipo: 'REPLACE' });
    expect(byId('lista-de-viajes')).not.toBeNull();
    expect(vistasPedidas()).toHaveLength(0);
  });

  it('la clave y las huellas del alta se conservan si falla y se sueltan recién al guardar bien', async () => {
    let intento = 0;
    respuestaDeCrear = () => {
      intento += 1;
      return intento === 1 ? sinRed() : ok([{ viaje_id: NUEVO_VIAJE_ID, creado: true }]);
    };
    await mount();
    await llenar();
    expect(generateClientRef).toHaveBeenCalledTimes(1); // una al abrir
    await guardar();
    expect(generateClientRef).toHaveBeenCalledTimes(1);
    expect(huellas[0]!.size).toBe(1);
    await guardar();
    const refs = crearCalls().map((c) => (c.ops.find((o) => o.m === 'rpc')!.args[0] as { p_client_ref: string }).p_client_ref);
    expect(refs[1]).toBe(refs[0]); // el reintento fue con la misma clave
    expect(huellas[1]).toBe(huellas[0]);
    expect(huellas[0]!.size).toBe(0);
    expect(generateClientRef).toHaveBeenCalledTimes(2);
  });

  it('si la persona se fue de la pantalla mientras guardaba, no se la arrastra a ningún lado', async () => {
    let resolver: (r: Resp) => void = () => {};
    respuestaDeCrear = () =>
      new Promise<Resp>((resolve) => {
        resolver = resolve;
      });
    await mount();
    const lista = viajesKeys.list('tenant-a', '2026-09-01', '2026-10-01');
    await llenar();
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    await click(byId('ir-a-otra'));
    expect(ubicacion().pathname).toBe('/otra');
    queryClient.setQueryData(lista, { items: [], truncado: false });

    await act(async () => {
      resolver(ok([{ viaje_id: NUEVO_VIAJE_ID, creado: true }]));
    });
    await settle(6);
    expect(ubicacion()).toMatchObject({ pathname: '/otra', tipo: 'PUSH' });
    expect(byId('otra-pantalla')).not.toBeNull();
    expect(vistasPedidas()).toHaveLength(0);
    // La lista igual quedó marcada vieja.
    expect(queryClient.getQueryState(lista)?.isInvalidated).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// El detalle, llegando así
// ---------------------------------------------------------------------------
describe('el detalle del viaje recién guardado', () => {
  it('avisa «Viaje guardado.», muestra el viaje, vuelve a la lista de su mes y deja anotarle un gasto', async () => {
    await mount();
    await llenar();
    await guardar();
    expect(document.querySelector('[role="status"]')!.textContent).toContain('Viaje guardado.');
    expect(h1()).toContain('Ciudad Norte');
    expect(h1()).toContain('Puerto Sur');
    expect(vistasPedidas()).toHaveLength(1);
    expect(vistasPedidas()[0]!.ops.find((o) => o.m === 'eq')!.args).toEqual(['id', NUEVO_VIAJE_ID]);
    expect(enlace('Volver a Viajes')!.getAttribute('href')).toBe('/viajes?mes=2026-09');
    expect(document.querySelector(`a[href="/gastos/nuevo?viaje=${NUEVO_VIAJE_ID}"]`)).not.toBeNull();
    await click(enlace('Volver a Viajes'));
    expect(ubicacion()).toMatchObject({ pathname: '/viajes', search: '?mes=2026-09' });
  });

  it('si el viaje no carga por mala señal: el aviso, «Reintentar» y «Volver» siguen; no dice que no se guardó; al reintentar carga', async () => {
    respuestaDeVista = () => sinRed();
    await mount();
    await llenar();
    await guardar();
    expect(bodyText()).toContain('Viaje guardado.');
    expect(bodyText()).toContain('No hay señal');
    expect(bodyText()).not.toMatch(/NO se guardó|no se guardó|Viaje no encontrado/);
    expect(buttonByText('Reintentar')).not.toBeNull();
    expect(enlace('Volver a Viajes')!.getAttribute('href')).toBe('/viajes?mes=2026-09');
    // Cerrar el aviso no pierde el mes de la lista.
    await click(buttons().find((b) => b.getAttribute('aria-label') === 'Cerrar aviso'));
    expect(bodyText()).not.toContain('Viaje guardado.');
    expect(enlace('Volver a Viajes')!.getAttribute('href')).toBe('/viajes?mes=2026-09');

    respuestaDeVista = () => ok(VISTA);
    await click(buttonByText('Reintentar'));
    expect(h1()).toContain('Ciudad Norte');
    expect(crearCalls()).toHaveLength(1); // reintentar la carga no vuelve a crear
  });
});
