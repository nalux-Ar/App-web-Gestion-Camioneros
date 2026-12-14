import { act, useMemo, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock de supabase: registra cada pedido y responde según la tabla. TODO lo demás (el router REAL con sus guards y sus
// pantallas con carga diferida, el layout, TanStack Query) es código REAL del proyecto.
type Op = { m: string; args: unknown[] };
type Call = { table: string; ops: Op[] };

const h = vi.hoisted(() => {
  const calls: Array<{ table: string; ops: Array<{ m: string; args: unknown[] }> }> = [];
  const state = { responder: null as null | ((call: { table: string; ops: Array<{ m: string; args: unknown[] }> }) => unknown) };
  function from(table: string, firstOp?: { m: string; args: unknown[] }) {
    const call = { table, ops: firstOp ? [firstOp] : ([] as Array<{ m: string; args: unknown[] }>) };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const builder: any = {};
    for (const m of ['select', 'update', 'insert', 'delete', 'eq', 'abortSignal', 'order', 'limit', 'gte', 'lt', 'is', 'maybeSingle', 'single']) {
      builder[m] = (...args: unknown[]) => {
        call.ops.push({ m, args });
        return builder;
      };
    }
    builder.then = (onF: (v: unknown) => unknown, onR: (e: unknown) => unknown) => {
      calls.push(call);
      return Promise.resolve()
        .then(() => state.responder?.(call))
        .then(onF, onR);
    };
    return builder;
  }
  // Las funciones de la base (las del Resumen) se registran como `rpc:<función>`.
  const rpc = (fn: string, args: unknown) => from(`rpc:${fn}`, { m: 'rpc', args: [args] });
  return { calls, state, from: (table: string) => from(table), rpc };
});

// El interruptor de «Reportar un problema» (`reportar-config.ts`) se lee al DIBUJAR (el header, la tarjeta de Configuración y la
// ruta), así que un getter sobre un estado que cada prueba fija alcanza para probar los dos valores con el router REAL y sin
// recargar módulos. Lo que se calcula al cargar un módulo (los pasos del recorrido y las frases de la ayuda) NO sigue a este
// interruptor: se prueba con sus funciones puras (`pasosDelTour`, `ayudaInicio`, `ayudaConfiguracion`). Por defecto, apagado.
const reportar = vi.hoisted(() => ({ visible: false }));

vi.mock('@/lib/supabase', () => ({ supabase: { from: h.from, rpc: h.rpc } }));

// La precarga en segundo plano no corre en estas pruebas (bajaría todas las pantallas fuera de turno): se prueba aparte
// (`precarga-pantallas.test.ts`) y acá solo se mira QUIÉN la arranca (el AppShell, no las pantallas de acceso).
const precarga = vi.hoisted(() => ({ iniciar: vi.fn() }));
vi.mock('@/app/precarga-pantallas', () => ({ iniciarPrecargaDePantallas: precarga.iniciar }));

// Una pantalla (Viajes) cuyo código «no baja» cuando `codigo.falla` está en true: el acceso al export tira dentro del
// `import()` real del router, igual que un archivo que no se pudo descargar.
const codigo = vi.hoisted(() => ({ falla: false }));
vi.mock('@/features/viajes/viajes-page', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/features/viajes/viajes-page')>();
  return {
    get ViajesPage() {
      if (codigo.falla) throw new Error('chunk no disponible');
      return real.ViajesPage;
    },
  };
});
vi.mock('@/features/reportar/reportar-config', () => ({
  get REPORTAR_VISIBLE() {
    return reportar.visible;
  },
}));

import { AppRouter } from '@/app/router';
import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import { pasosDelTour } from '@/features/ayuda/tour-pasos';
import { MemberProvider } from '@/features/member/member-provider';
import { queryClient } from '@/lib/query-client';

const ok = (data: unknown) => ({ data, error: null, status: 200 });

const VIAJE = 'b0000000-0000-4000-8000-000000000001';
const DEV = 'f0000000-0000-4000-8000-000000000001';
const CLIENTE = 'a0000000-0000-4000-8000-000000000001';
const CAMION = 'c0000000-0000-4000-8000-000000000001';
const MIEMBRO = {
  rol: 'admin',
  tema: 'dark',
  color_acento: '#F59E0B',
  transportista_id: 'tenant-a',
  camion_activo_id: null,
  transportistas: { nombre: 'Transportes A' },
};
const VISTA = {
  id: VIAJE,
  fecha: '2025-06-15',
  origen: 'Rosario',
  destino: 'Córdoba',
  km_inicial: null,
  km_final: null,
  km_recorridos: null,
  ingreso: null,
  observaciones: null,
  entregas: [],
};
const DETALLE_VIAJE = { ...VISTA, camion_id: null };

function installResponder() {
  h.state.responder = (call: Call) => {
    const has = (m: string) => call.ops.some((o) => o.m === m);
    if (call.table === 'miembros' && has('maybeSingle')) return ok(MIEMBRO);
    if (call.table === 'clientes') {
      // El detalle y la edición de un cliente lo piden por id; la lista (pantalla y selectores) es un arreglo.
      if (has('maybeSingle')) {
        return ok({ id: CLIENTE, nombre: 'Almacén Central', contacto_telefono: null, contacto_email: null, direccion: null });
      }
      return ok([]);
    }
    if (call.table === 'categorias_gasto') return ok([]);
    if (call.table === 'camiones') {
      if (has('maybeSingle')) return ok({ id: CAMION, patente: 'AB123CD', marca: 'Scania', modelo: null, anio: null, activa: true });
      return ok([]);
    }
    if (call.table === 'gastos') return ok([]);
    if (call.table === 'viajes') {
      // La pantalla de solo lectura y la de edición piden el viaje por id (con entregas embebidas).
      const select = String(call.ops.find((o) => o.m === 'select')?.args[0] ?? '');
      return has('maybeSingle') ? ok(select.includes('camion_id') ? DETALLE_VIAJE : VISTA) : ok([]);
    }
    if (call.table === 'devoluciones') {
      if (has('maybeSingle')) return ok({ id: DEV, viaje_id: VIAJE, cliente_id: 'a0000000-0000-4000-8000-000000000001', motivo: 'otro', descripcion: 'x' });
      return ok([]);
    }
    // Resumen: un mes sin movimientos.
    if (call.table === 'rpc:resumen_gastos') return ok([{ grupo: 'total', clave: null, nombre: null, activa: null, cantidad: 0, monto: 0 }]);
    if (call.table === 'rpc:resumen_mensual') {
      // `p_meses` filas, una por mes desde `p_mes_desde` (1 en la vista Mes, 12 en la vista Año).
      const args = call.ops[0]!.args[0] as { p_mes_desde: string; p_meses: number };
      const anio = Number(args.p_mes_desde.slice(0, 4));
      const mes0 = Number(args.p_mes_desde.slice(5, 7)) - 1;
      return ok(
        Array.from({ length: args.p_meses }, (_, i) => ({
          mes: `${anio + Math.floor((mes0 + i) / 12)}-${String(((mes0 + i) % 12) + 1).padStart(2, '0')}-01`,
          gastos_cantidad: 0,
          gastos_monto: 0,
          combustible_cargas: 0,
          combustible_litros: 0,
          combustible_monto: 0,
          viajes_cantidad: 0,
          viajes_km: 0,
          viajes_con_ingreso: 0,
          viajes_sin_ingreso: 0,
          viajes_ingreso: 0,
          resultado: null,
        })),
      );
    }
    if (call.table === 'rpc:resumen_combustible' || call.table === 'rpc:resumen_viajes') return ok([]);
    // Reportar un problema: solo INSERT (sin `.select()`), responde sin filas.
    if (call.table === 'reportes' && call.ops.some((o) => o.m === 'insert') && !call.ops.some((o) => o.m === 'select')) {
      return { data: null, error: null, status: 201 };
    }
    throw new Error(`pedido inesperado: ${call.table} ${call.ops.map((o) => o.m).join('.')}`);
  };
}

function AuthHarness({ children, conSesion }: { children: ReactNode; conSesion: boolean }) {
  const value = useMemo<AuthContextValue>(
    () => ({
      session: conSesion ? ({ access_token: 't' } as never) : null,
      user: conSesion ? ({ id: 'user-a', email: 'a@correo.test' } as never) : null,
      status: 'ready',
      signOut: async () => ({ ok: true }),
    }),
    [conSesion],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Deja a la vista en qué ruta quedó el router (para las redirecciones). */
function Ubicacion() {
  const location = useLocation();
  const tipo = useNavigationType();
  return <div id="ubicacion" data-pathname={location.pathname} data-search={location.search} data-tipo={tipo} />;
}

let root: Root;
let container: HTMLElement;
let errorSpy: ReturnType<typeof vi.spyOn>;

const h1 = () => document.querySelector('h1')?.textContent ?? '';
const ubicacion = () => {
  const el = document.getElementById('ubicacion');
  return { pathname: el?.dataset.pathname ?? '', search: el?.dataset.search ?? '', tipo: el?.dataset.tipo ?? '' };
};

async function settle(times = 4) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** Espera (con act) a que se cumpla algo: las pantallas se cargan con `lazy`, así que tardan más que un turno. */
async function until(condition: () => boolean, ms = 15_000) {
  const limit = Date.now() + ms;
  while (!condition() && Date.now() < limit) await settle(1);
}

async function mount(path: string, conSesion = true) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <AuthHarness conSesion={conSesion}>
          <MemberProvider>
            <MemoryRouter initialEntries={[path]}>
              <AppRouter />
              <Ubicacion />
            </MemoryRouter>
          </MemberProvider>
        </AuthHarness>
      </QueryClientProvider>,
    );
  });
  await settle(4);
}

beforeEach(() => {
  codigo.falla = false;
  precarga.iniciar.mockClear();
  reportar.visible = false; // el estado por defecto; los bloques de Reportar lo fijan a propósito
  h.calls.length = 0;
  installResponder();
  localStorage.clear();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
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
});

describe('router: las rutas de devoluciones, anidadas bajo el viaje', () => {
  it('/viajes/<id>/devoluciones/nueva abre el formulario de una devolución nueva, dentro del layout de la app', async () => {
    await mount(`/viajes/${VIAJE}/devoluciones/nueva`);
    await until(() => h1() === 'Nueva devolución');
    expect(h1()).toBe('Nueva devolución');
    expect(document.querySelector('header')).not.toBeNull(); // el layout (AppShell) de la app logueada
    await until(() => document.querySelector('input[type="radio"][value="otro"]') !== null);
    expect(document.querySelector('input[type="radio"][value="otro"]')).not.toBeNull();
  });

  it('/viajes/<id>/devoluciones/<id>/editar abre la edición de esa devolución', async () => {
    await mount(`/viajes/${VIAJE}/devoluciones/${DEV}/editar`);
    await until(() => h1() === 'Editar devolución');
    expect(h1()).toBe('Editar devolución');
    await until(() => document.querySelector('textarea') !== null);
    expect(document.querySelector<HTMLTextAreaElement>('#devolucion-descripcion')!.value).toBe('x');
  });

  it('no chocan con las rutas de viajes: /viajes/<id> sigue siendo el detalle, /viajes/<id>/editar la edición y /viajes/nuevo el alta', async () => {
    await mount(`/viajes/${VIAJE}`);
    await until(() => h1().includes('Rosario'));
    expect(h1()).toContain('Rosario');
    expect(h1()).not.toContain('devolución');
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();

    await mount(`/viajes/${VIAJE}/editar`);
    await until(() => h1() === 'Editar viaje');
    expect(h1()).toBe('Editar viaje');
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();

    await mount('/viajes/nuevo');
    await until(() => h1() === 'Nuevo viaje');
    expect(h1()).toBe('Nuevo viaje');
  });

  it('rutas parecidas que no existen (/devoluciones, /devoluciones/editar, /devoluciones/nueva/x, /devoluciones/<id>) caen en la ruta desconocida: nada de devoluciones y ninguna consulta', async () => {
    for (const ruta of [
      `/viajes/${VIAJE}/devoluciones`,
      `/viajes/${VIAJE}/devoluciones/editar`,
      `/viajes/${VIAJE}/devoluciones/nueva/x`,
      `/viajes/${VIAJE}/devoluciones/${DEV}`,
      `/viajes/${VIAJE}/devoluciones/${DEV}/editar/x`,
      '/devoluciones',
      '/devoluciones/nueva',
    ]) {
      h.calls.length = 0;
      await mount(ruta);
      await until(() => h1().startsWith('Hola'));
      expect(h1(), ruta).toMatch(/^Hola/); // la ruta desconocida lleva a Inicio
      expect(h.calls.filter((c) => c.table === 'devoluciones'), ruta).toHaveLength(0);
      await act(async () => {
        root.unmount();
      });
      container.remove();
      queryClient.clear();
    }
  });

  it('no hay pantalla general ni ítem de menú de Devoluciones: solo se llega desde el detalle de un viaje', async () => {
    await mount('/');
    await until(() => h1().startsWith('Hola'));
    const nav = [...document.querySelectorAll('nav a')].map((a) => a.textContent?.trim());
    expect(nav.some((texto) => texto?.toLowerCase().includes('devolucion'))).toBe(false);
    expect([...document.querySelectorAll('a')].some((a) => (a.getAttribute('href') ?? '') === '/devoluciones')).toBe(false);
  });

  it('están detrás de la sesión: sin sesión no se pide NADA y no se muestra el formulario', async () => {
    await mount(`/viajes/${VIAJE}/devoluciones/nueva`, false);
    await settle(6);
    expect(h1()).not.toBe('Nueva devolución');
    expect(document.querySelector('input[type="radio"][value="otro"]')).toBeNull();
    expect(h.calls.filter((c) => c.table === 'devoluciones' || c.table === 'clientes' || c.table === 'viajes')).toHaveLength(0);
  });
});

describe('router: «Sumar gastos que ya cargué», anidada bajo el viaje', () => {
  async function desmontar() {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();
  }
  /** Las lecturas de los gastos sin viaje (`.is('viaje_id', null)`). */
  const lecturasDeSueltos = () => h.calls.filter((c) => c.table === 'gastos' && c.ops.some((o) => o.m === 'is'));

  it('/viajes/<id>/sumar-gastos abre la pantalla (carga diferida), dentro del layout, con el viaje y la lista de los gastos sin viaje', async () => {
    await mount(`/viajes/${VIAJE}/sumar-gastos`);
    await until(() => h1() === 'Sumar gastos que ya cargué');
    expect(h1()).toBe('Sumar gastos que ya cargué');
    expect(document.querySelector('header')).not.toBeNull(); // el layout (AppShell) de la app logueada
    await until(() => document.body.textContent?.includes('No tienes gastos sin viaje.') === true);
    expect(document.body.textContent).toContain('Rosario');
    expect(document.body.textContent).toContain('Córdoba');
    expect(lecturasDeSueltos()).toHaveLength(2); // una por cada lado de la fecha del viaje
    expect(lecturasDeSueltos().every((c) => c.ops.some((o) => o.m === 'is' && o.args[0] === 'viaje_id' && o.args[1] === null))).toBe(true);
  });

  it('no choca con las rutas de viajes: /viajes/<id> sigue siendo el detalle (y su botón lleva a la pantalla nueva) y /viajes/<id>/editar la edición', async () => {
    await mount(`/viajes/${VIAJE}`);
    await until(() => h1().includes('Rosario'));
    expect(h1()).toContain('Rosario');
    expect(h1()).not.toContain('Sumar');
    const boton = [...document.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.getAttribute('href') === `/viajes/${VIAJE}/sumar-gastos`);
    expect(boton).toBeDefined();
    await act(async () => {
      boton!.click();
    });
    await until(() => h1() === 'Sumar gastos que ya cargué');
    expect(ubicacion().pathname).toBe(`/viajes/${VIAJE}/sumar-gastos`);
    await desmontar();

    await mount(`/viajes/${VIAJE}/editar`);
    await until(() => h1() === 'Editar viaje');
    expect(h1()).toBe('Editar viaje');
  });

  it('el «Volver» de la pantalla lleva al detalle del viaje', async () => {
    await mount(`/viajes/${VIAJE}/sumar-gastos`);
    await until(() => h1() === 'Sumar gastos que ya cargué');
    const volver = document.querySelector<HTMLAnchorElement>('main a.min-h-12')!; // el primero de la pantalla (la barra lateral también tiene enlaces de 48 px)
    expect(volver.getAttribute('href')).toBe(`/viajes/${VIAJE}`);
    await act(async () => {
      volver.click();
    });
    await until(() => h1().includes('Rosario'));
    expect(ubicacion().pathname).toBe(`/viajes/${VIAJE}`);
  });

  it('un id que no es uuid: «Viaje no encontrado», sin pedir ningún gasto', async () => {
    await mount('/viajes/no-es-un-uuid/sumar-gastos');
    await until(() => document.body.textContent?.includes('Viaje no encontrado') === true);
    expect(h1()).toBe('Sumar gastos que ya cargué');
    expect(h.calls.filter((c) => c.table === 'gastos' || c.table === 'viajes')).toHaveLength(0);
  });

  it('rutas parecidas que no existen caen en la ruta desconocida (Inicio), sin pedir ningún gasto', async () => {
    for (const ruta of [`/viajes/${VIAJE}/sumar`, `/viajes/${VIAJE}/sumar-gastos/x`, '/viajes/sumar-gastos/x/y', '/sumar-gastos', `/sumar-gastos/${VIAJE}`]) {
      h.calls.length = 0;
      await mount(ruta);
      await until(() => h1().startsWith('Hola'));
      expect(h1(), ruta).toMatch(/^Hola/);
      expect(lecturasDeSueltos(), ruta).toHaveLength(0);
      await desmontar();
    }
  });

  it('está detrás de la sesión: sin sesión no se muestra ni se pide NADA', async () => {
    await mount(`/viajes/${VIAJE}/sumar-gastos`, false);
    await settle(6);
    expect(h1()).not.toBe('Sumar gastos que ya cargué');
    expect(h.calls.filter((c) => c.table === 'gastos' || c.table === 'viajes')).toHaveLength(0);
  });
});

describe('router: «Quitar gastos del viaje», anidada bajo el viaje', () => {
  async function desmontar() {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();
  }
  /** Las lecturas de los gastos de un viaje (`.eq('viaje_id', …)`): lo que pide la pantalla. */
  const lecturasDelViaje = () => h.calls.filter((c) => c.table === 'gastos' && c.ops.some((o) => o.m === 'eq' && o.args[0] === 'viaje_id'));
  /** Un gasto en el viaje: el detalle ofrece «Quitar gastos del viaje» solo si hay alguno. */
  function hayUnGasto() {
    const base = h.state.responder!;
    h.state.responder = (call: Call) => {
      if (call.table === 'gastos') {
        return ok([{ id: 'e0000000-0000-4000-8000-000000000001', categoria_id: '210b4f00-fdb4-499b-bf15-79ebe2aaf3c3', fecha: '2025-06-15', monto: 100, descripcion: 'peaje norte', litros: null, camion_id: null, created_at: '2025-06-15T12:00:00Z' }]);
      }
      return base(call);
    };
  }

  it('/viajes/<id>/quitar-gastos abre la pantalla (carga diferida), dentro del layout, con el viaje y la lista de los gastos de ESE viaje', async () => {
    await mount(`/viajes/${VIAJE}/quitar-gastos`);
    await until(() => h1() === 'Quitar gastos del viaje');
    expect(h1()).toBe('Quitar gastos del viaje');
    expect(document.querySelector('header')).not.toBeNull(); // el layout (AppShell) de la app logueada
    await until(() => document.body.textContent?.includes('Este viaje no tiene gastos.') === true);
    expect(document.body.textContent).toContain('Rosario');
    expect(document.body.textContent).toContain('Córdoba');
    expect(lecturasDelViaje()).toHaveLength(1);
    expect(lecturasDelViaje()[0]!.ops.find((o) => o.m === 'eq' && o.args[0] === 'viaje_id')!.args[1]).toBe(VIAJE);
  });

  it('con un gasto en el viaje, la pantalla lo ofrece con su casilla y el botón de quitar apagado', async () => {
    hayUnGasto();
    await mount(`/viajes/${VIAJE}/quitar-gastos`);
    await until(() => document.querySelector('input[type="checkbox"]') !== null);
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect([...document.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Quitar gastos del viaje' && b.disabled)).toBe(true);
  });

  it('no choca con las rutas de viajes: /viajes/<id> sigue siendo el detalle (y su botón, con un gasto, lleva a la pantalla nueva) y /viajes/<id>/editar y /sumar-gastos las suyas', async () => {
    hayUnGasto();
    await mount(`/viajes/${VIAJE}`);
    await until(() => h1().includes('Rosario'));
    expect(h1()).toContain('Rosario');
    expect(h1()).not.toContain('Quitar');
    await until(() => [...document.querySelectorAll<HTMLAnchorElement>('a')].some((a) => a.getAttribute('href') === `/viajes/${VIAJE}/quitar-gastos`));
    const boton = [...document.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.getAttribute('href') === `/viajes/${VIAJE}/quitar-gastos`);
    expect(boton).toBeDefined();
    await act(async () => {
      boton!.click();
    });
    await until(() => h1() === 'Quitar gastos del viaje');
    expect(ubicacion().pathname).toBe(`/viajes/${VIAJE}/quitar-gastos`);
    await desmontar();

    await mount(`/viajes/${VIAJE}/sumar-gastos`);
    await until(() => h1() === 'Sumar gastos que ya cargué');
    expect(h1()).toBe('Sumar gastos que ya cargué');
    await desmontar();

    await mount(`/viajes/${VIAJE}/editar`);
    await until(() => h1() === 'Editar viaje');
    expect(h1()).toBe('Editar viaje');
  });

  it('el «Volver» de la pantalla lleva al detalle del viaje', async () => {
    await mount(`/viajes/${VIAJE}/quitar-gastos`);
    await until(() => h1() === 'Quitar gastos del viaje');
    const volver = document.querySelector<HTMLAnchorElement>('main a.min-h-12')!; // el primero de la pantalla (la barra lateral también tiene enlaces de 48 px)
    expect(volver.getAttribute('href')).toBe(`/viajes/${VIAJE}`);
    await act(async () => {
      volver.click();
    });
    await until(() => h1().includes('Rosario'));
    expect(ubicacion().pathname).toBe(`/viajes/${VIAJE}`);
  });

  it('un id que no es uuid: «Viaje no encontrado», sin pedir ningún gasto', async () => {
    await mount('/viajes/no-es-un-uuid/quitar-gastos');
    await until(() => document.body.textContent?.includes('Viaje no encontrado') === true);
    expect(h1()).toBe('Quitar gastos del viaje');
    expect(h.calls.filter((c) => c.table === 'gastos' || c.table === 'viajes')).toHaveLength(0);
  });

  it('rutas parecidas que no existen caen en la ruta desconocida (Inicio), sin pedir ningún gasto', async () => {
    for (const ruta of [`/viajes/${VIAJE}/quitar`, `/viajes/${VIAJE}/quitar-gastos/x`, '/viajes/quitar-gastos/x/y', '/quitar-gastos', `/quitar-gastos/${VIAJE}`]) {
      h.calls.length = 0;
      await mount(ruta);
      await until(() => h1().startsWith('Hola'));
      expect(h1(), ruta).toMatch(/^Hola/);
      expect(lecturasDelViaje(), ruta).toHaveLength(0);
      await desmontar();
    }
  });

  it('está detrás de la sesión: sin sesión no se muestra ni se pide NADA', async () => {
    await mount(`/viajes/${VIAJE}/quitar-gastos`, false);
    await settle(6);
    expect(h1()).not.toBe('Quitar gastos del viaje');
    expect(h.calls.filter((c) => c.table === 'gastos' || c.table === 'viajes')).toHaveLength(0);
  });
});

describe('router: «Sumar varios a un viaje», desde la lista de Gastos', () => {
  async function desmontar() {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();
  }
  /** La lista del mes: un gasto sin viaje (para que la lista de Gastos ofrezca el botón) y otro dentro de un viaje. */
  function hayGastosDelMes() {
    const base = h.state.responder!;
    h.state.responder = (call: Call) => {
      if (call.table === 'gastos') {
        return ok([
          { id: 'e0000000-0000-4000-8000-000000000001', categoria_id: '210b4f00-fdb4-499b-bf15-79ebe2aaf3c3', fecha: '2025-06-15', monto: 100, descripcion: 'peaje norte', litros: null, camion_id: null, created_at: '2025-06-15T12:00:00Z', viaje_id: null, viajes: null },
          { id: 'e0000000-0000-4000-8000-000000000002', categoria_id: '210b4f00-fdb4-499b-bf15-79ebe2aaf3c3', fecha: '2025-06-14', monto: 50, descripcion: 'lavado', litros: null, camion_id: null, created_at: '2025-06-14T12:00:00Z', viaje_id: VIAJE, viajes: { origen: 'Rosario', destino: 'Córdoba' } },
        ]);
      }
      return base(call);
    };
  }

  it('/gastos/sumar-a-viaje abre la pantalla (carga diferida), dentro del layout, y ofrece solo los gastos SIN viaje del mes', async () => {
    hayGastosDelMes();
    await mount('/gastos/sumar-a-viaje?mes=2025-06');
    await until(() => h1() === 'Sumar gastos a un viaje');
    expect(h1()).toBe('Sumar gastos a un viaje');
    expect(document.querySelector('header')).not.toBeNull(); // el layout (AppShell) de la app logueada
    await until(() => document.querySelector('input[type="checkbox"]') !== null);
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(1); // el del viaje no se ofrece
    expect(document.body.textContent).toContain('peaje norte');
    expect(document.body.textContent).not.toContain('lavado');
  });

  it('no choca con las rutas de gastos: /gastos sigue siendo la lista (y su botón lleva a la pantalla nueva con el mismo filtro), /gastos/nuevo el alta y /gastos/<id>/editar la edición', async () => {
    hayGastosDelMes();
    await mount('/gastos?mes=2025-06');
    await until(() => [...document.querySelectorAll<HTMLAnchorElement>('a')].some((a) => a.getAttribute('href') === '/gastos/sumar-a-viaje?mes=2025-06'));
    expect(h1()).toBe('Gastos');
    const boton = [...document.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.getAttribute('href') === '/gastos/sumar-a-viaje?mes=2025-06')!;
    expect(boton.textContent?.trim()).toBe('Sumar varios a un viaje');
    await act(async () => {
      boton.click();
    });
    await until(() => h1() === 'Sumar gastos a un viaje');
    expect(ubicacion().pathname).toBe('/gastos/sumar-a-viaje');
    expect(ubicacion().search).toBe('?mes=2025-06');
    await desmontar();

    await mount('/gastos/nuevo');
    await until(() => h1() === 'Nuevo gasto');
    expect(h1()).toBe('Nuevo gasto');
    await desmontar();

    await mount(`/gastos/${VIAJE}/editar`);
    await until(() => h1() === 'Editar gasto' || document.body.textContent?.includes('no encontrado') === true);
    expect(h1()).not.toBe('Sumar gastos a un viaje');
  });

  it('el «Volver» de arriba lleva a la lista de Gastos con el mismo mes', async () => {
    hayGastosDelMes();
    await mount('/gastos/sumar-a-viaje?mes=2025-06');
    await until(() => h1() === 'Sumar gastos a un viaje');
    const volver = document.querySelector<HTMLAnchorElement>('main a.min-h-12')!;
    expect(volver.getAttribute('href')).toBe('/gastos?mes=2025-06');
    await act(async () => {
      volver.click();
    });
    await until(() => h1() === 'Gastos');
    expect(ubicacion().pathname).toBe('/gastos');
    expect(ubicacion().search).toBe('?mes=2025-06');
  });

  it('rutas parecidas que no existen caen en la ruta desconocida (Inicio)', async () => {
    for (const ruta of ['/gastos/sumar-a-viaje/x', `/gastos/${VIAJE}/sumar-a-viaje`, '/sumar-a-viaje', '/gastos/sumar']) {
      await mount(ruta);
      await until(() => h1().startsWith('Hola') || h1() !== '');
      expect(h1(), ruta).not.toBe('Sumar gastos a un viaje');
      await desmontar();
    }
  });

  it('está detrás de la sesión: sin sesión no se muestra ni se pide NADA', async () => {
    await mount('/gastos/sumar-a-viaje', false);
    await settle(6);
    expect(h1()).not.toBe('Sumar gastos a un viaje');
    expect(h.calls.filter((c) => c.table === 'gastos' || c.table === 'viajes')).toHaveLength(0);
  });
});

describe('router: las rutas de Clientes', () => {
  async function desmontar() {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();
  }

  it('/clientes ya no es "próximamente": es la lista de clientes, dentro del layout de la app', async () => {
    await mount('/clientes');
    await until(() => h1() === 'Clientes' && document.querySelector('a[href="/clientes/nuevo"]') !== null);
    expect(h1()).toBe('Clientes');
    expect(document.querySelector('header')).not.toBeNull();
    expect(document.querySelector('a[href="/clientes/nuevo"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('Próximamente');
  });

  it('/clientes/nuevo es el alta (el literal gana sobre /clientes/:id) y no consulta ningún cliente por id', async () => {
    await mount('/clientes/nuevo');
    await until(() => h1() === 'Nuevo cliente');
    expect(h1()).toBe('Nuevo cliente');
    await until(() => document.querySelector('#cliente-nombre') !== null);
    expect(h.calls.filter((c) => c.table === 'clientes' && c.ops.some((o) => o.m === 'maybeSingle'))).toHaveLength(0);
  });

  it('/clientes/<id> es el detalle y /clientes/<id>/editar la edición', async () => {
    await mount(`/clientes/${CLIENTE}`);
    await until(() => h1() === 'Almacén Central');
    expect(h1()).toBe('Almacén Central');
    await desmontar();

    await mount(`/clientes/${CLIENTE}/editar`);
    await until(() => h1() === 'Editar cliente');
    expect(h1()).toBe('Editar cliente');
    await until(() => document.querySelector('#cliente-nombre') !== null);
    expect(document.querySelector<HTMLInputElement>('#cliente-nombre')!.value).toBe('Almacén Central');
  });

  it('rutas parecidas que no existen caen en la ruta desconocida (Inicio), sin consultar clientes', async () => {
    for (const ruta of [`/clientes/${CLIENTE}/editar/x`, `/clientes/${CLIENTE}/viajes`, '/clientes/nuevo/x', '/cliente']) {
      h.calls.length = 0;
      await mount(ruta);
      await until(() => h1().startsWith('Hola'));
      expect(h1(), ruta).toMatch(/^Hola/);
      expect(h.calls.filter((c) => c.table === 'clientes'), ruta).toHaveLength(0);
      await desmontar();
    }
  });

  it('la barra de navegación sigue igual: "Clientes" lleva a /clientes', async () => {
    await mount('/');
    await until(() => h1().startsWith('Hola'));
    const enNav = [...document.querySelectorAll<HTMLAnchorElement>('nav a')].filter((a) => a.getAttribute('href') === '/clientes');
    expect(enNav.length).toBeGreaterThan(0);
    expect(enNav[0]!.textContent).toContain('Clientes');
  });

  it('Inicio con la app entera: los objetivos del recorrido (`nav`, `camion`, `ayuda-inicio`) existen en la pantalla real, y «Clientes» ya no está en el cuerpo de Inicio', async () => {
    await mount('/');
    await until(() => h1().startsWith('Hola'));
    await until(() => document.querySelector('[data-ayuda="camion"]') !== null);
    for (const paso of pasosDelTour(false)) {
      if (paso.objetivo !== null) expect(document.querySelector(`[data-ayuda="${paso.objetivo}"]`), paso.id).not.toBeNull();
    }
    // El objetivo `nav` en la app entera: el <nav> de abajo y la LISTA (<ul>) de la barra lateral (no su <nav>, que se estira).
    expect([...document.querySelectorAll('[data-ayuda="nav"]')].map((el) => el.tagName).sort()).toEqual(['NAV', 'UL']);
    expect(document.querySelector('ul[data-ayuda="nav"]')!.closest('nav')!.hasAttribute('data-ayuda')).toBe(false);
    // Lo de adentro de <main> (sin las barras): los 4 accesos al final, y ninguno lleva a Clientes.
    const hrefs = [...document.querySelectorAll('main a')].map((a) => a.getAttribute('href'));
    expect(hrefs.slice(-4)).toEqual(['/gastos/nuevo', '/viajes/nuevo', '/viajes', '/resumen']);
    expect(hrefs).not.toContain('/clientes');
  });

  it('están detrás de la sesión: sin sesión no se pide NADA', async () => {
    await mount(`/clientes/${CLIENTE}`, false);
    await settle(6);
    expect(h1()).not.toBe('Almacén Central');
    expect(h.calls.filter((c) => c.table === 'clientes')).toHaveLength(0);
  });
});

describe('router: las rutas de Camiones (fuera de la barra de abajo)', () => {
  async function desmontar() {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();
  }
  const lecturasDeUnCamion = () => h.calls.filter((c) => c.table === 'camiones' && c.ops.some((o) => o.m === 'maybeSingle'));

  it('/camiones es la lista de camiones, dentro del layout, con el volver a Configuración', async () => {
    await mount('/camiones');
    await until(() => h1() === 'Camiones' && document.querySelector('a[href="/configuracion"]') !== null);
    expect(h1()).toBe('Camiones');
    expect(document.querySelector('header')).not.toBeNull();
    expect(document.querySelector('a[href="/camiones/nuevo"]')).not.toBeNull();
  });

  it('/camiones/nuevo es el alta (el literal gana sobre /camiones/:id/editar) y no lee ningún camión por id', async () => {
    await mount('/camiones/nuevo');
    await until(() => document.querySelector('#camion-patente') !== null);
    expect(h1()).toBe('Nuevo camión');
    expect(lecturasDeUnCamion()).toHaveLength(0);
  });

  it('/camiones/<id>/editar es la edición, con los datos de ese camión', async () => {
    await mount(`/camiones/${CAMION}/editar`);
    await until(() => document.querySelector('#camion-patente') !== null);
    expect(h1()).toBe('Editar camión');
    expect(document.querySelector<HTMLInputElement>('#camion-patente')!.value).toBe('AB123CD');
    expect(document.querySelector<HTMLInputElement>('#camion-marca')!.value).toBe('Scania');
  });

  it('rutas parecidas que no existen caen en la ruta desconocida (Inicio), sin leer ningún camión', async () => {
    for (const ruta of [`/camiones/${CAMION}`, `/camiones/${CAMION}/editar/x`, '/camiones/nuevo/x', '/camion', `/camiones/${CAMION}/archivar`]) {
      h.calls.length = 0;
      await mount(ruta);
      await until(() => h1().startsWith('Hola'));
      expect(h1(), ruta).toMatch(/^Hola/);
      expect(lecturasDeUnCamion(), ruta).toHaveLength(0);
      await desmontar();
    }
  });

  it('la barra de navegación NO tiene Camiones; se llega desde Configuración', async () => {
    await mount('/configuracion');
    await until(() => document.querySelector('a[href="/camiones"]') !== null);
    expect([...document.querySelectorAll('nav a')].some((a) => a.getAttribute('href')?.startsWith('/camiones'))).toBe(false);
    const enlace = document.querySelector<HTMLAnchorElement>('a[href="/camiones"]')!;
    expect(enlace.textContent).toContain('Ver camiones');
    expect(enlace.closest('nav')).toBeNull();
  });

  it('Inicio, sin ningún camión (administrador): la tarjeta "Agrega tu camión" lleva al alta', async () => {
    await mount('/');
    await until(() => document.querySelector('a[href="/camiones/nuevo"]') !== null);
    expect(document.body.textContent).toContain('Agrega tu camión');
    expect(document.querySelector('a[href="/camiones/nuevo"]')!.textContent).toContain('Agregar camión');
  });

  it('están detrás de la sesión: sin sesión no se pide NADA', async () => {
    await mount(`/camiones/${CAMION}/editar`, false);
    await settle(6);
    expect(h1()).not.toBe('Editar camión');
    expect(h.calls.filter((c) => c.table === 'camiones')).toHaveLength(0);
  });
});

describe('router: el Resumen (antes "Reportes")', () => {
  async function desmontar() {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();
  }
  const mesMostrado = () => document.querySelector('[role="group"][aria-label="Mes"] p')?.textContent ?? '';
  const pedidosDelResumen = () => h.calls.filter((c) => c.table.startsWith('rpc:resumen_'));

  it('/resumen es la pantalla Resumen (ya no "próximamente"), dentro del layout, y pide los datos del mes', async () => {
    await mount('/resumen');
    await until(() => h1() === 'Resumen' && mesMostrado() !== '');
    expect(h1()).toBe('Resumen');
    expect(document.querySelector('header')).not.toBeNull();
    expect(document.body.textContent).not.toContain('Próximamente');
    await until(() => pedidosDelResumen().length >= 5);
    expect(new Set(pedidosDelResumen().map((c) => c.table))).toEqual(
      new Set(['rpc:resumen_gastos', 'rpc:resumen_mensual', 'rpc:resumen_combustible', 'rpc:resumen_viajes']),
    );
  });

  it('/reportes redirige a /resumen REEMPLAZANDO la entrada del historial (sin búsqueda: queda sin búsqueda)', async () => {
    await mount('/reportes');
    await until(() => h1() === 'Resumen');
    expect(ubicacion()).toEqual({ pathname: '/resumen', search: '', tipo: 'REPLACE' });
  });

  it('/reportes?mes=… conserva la búsqueda: el Resumen abre en ese mes', async () => {
    await mount('/reportes?mes=2025-03');
    await until(() => h1() === 'Resumen' && mesMostrado() !== '');
    expect(ubicacion()).toEqual({ pathname: '/resumen', search: '?mes=2025-03', tipo: 'REPLACE' });
    expect(mesMostrado()).toBe('marzo 2025');
    await until(() => pedidosDelResumen().length > 0);
    expect(pedidosDelResumen().filter((c) => c.table === 'rpc:resumen_mensual').map((c) => c.ops[0]!.args[0])).toContainEqual({
      p_mes_desde: '2025-03-01',
      p_meses: 1,
    });
  });

  it('/reportes conserva la búsqueda completa, tal cual (la pantalla valida lo que entienda): ?vista=anio abre la vista Año', async () => {
    await mount('/reportes?vista=anio&anio=2025&otro=1');
    await until(() => h1() === 'Resumen' && document.querySelector('[role="group"][aria-label="Año"]') !== null);
    expect(ubicacion()).toEqual({ pathname: '/resumen', search: '?vista=anio&anio=2025&otro=1', tipo: 'REPLACE' });
    expect(document.querySelector('[role="group"][aria-label="Año"] p')!.textContent).toBe('2025');
    await until(() => pedidosDelResumen().some((c) => c.table === 'rpc:resumen_mensual'));
    expect(pedidosDelResumen().filter((c) => c.table === 'rpc:resumen_mensual').map((c) => c.ops[0]!.args[0])).toEqual([
      { p_mes_desde: '2025-01-01', p_meses: 12 },
    ]);
    expect(pedidosDelResumen().filter((c) => c.table === 'rpc:resumen_viajes')).toHaveLength(0);
  });

  it('rutas parecidas que no existen caen en la ruta desconocida (Inicio), sin pedir el resumen', async () => {
    for (const ruta of ['/reportes/x', '/resumen/x', '/resumenes']) {
      h.calls.length = 0;
      await mount(ruta);
      await until(() => h1().startsWith('Hola'));
      expect(h1(), ruta).toMatch(/^Hola/);
      expect(pedidosDelResumen(), ruta).toHaveLength(0);
      await desmontar();
    }
  });

  it('la barra de navegación tiene "Resumen" (a /resumen) en lugar de "Reportes"', async () => {
    await mount('/');
    await until(() => h1().startsWith('Hola'));
    const enNav = [...document.querySelectorAll<HTMLAnchorElement>('nav a')].filter((a) => a.getAttribute('href') === '/resumen');
    expect(enNav.length).toBeGreaterThan(0);
    for (const enlace of enNav) expect(enlace.textContent).toContain('Resumen');
    expect([...document.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/reportes')).toBe(false);
    expect([...document.querySelectorAll('nav')].some((nav) => nav.textContent?.includes('Reportes'))).toBe(false);
  });

  it('está detrás de la sesión: sin sesión no se pide NADA (ni por /resumen ni por /reportes)', async () => {
    await mount('/resumen', false);
    await settle(6);
    expect(h1()).not.toBe('Resumen');
    expect(pedidosDelResumen()).toHaveLength(0);
    await desmontar();
    await mount('/reportes?mes=2025-03', false);
    await settle(6);
    expect(pedidosDelResumen()).toHaveLength(0);
  });
});

describe('router: Reportar un problema APAGADO (el estado por defecto: la función está oculta, no eliminada)', () => {
  // `reportar.visible` ya está en `false` (el `beforeEach` de más arriba).
  async function desmontar() {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();
  }
  const pedidosDeReportes = () => h.calls.filter((c) => c.table === 'reportes');
  const accionesDelHeader = () => [...document.querySelector('header')!.querySelectorAll('a, button')].map((el) => el.getAttribute('aria-label'));

  it('/reportar lleva a Inicio REEMPLAZANDO la entrada del historial: no muestra la pantalla ni pide nada de `reportes`', async () => {
    await mount('/reportar');
    await until(() => h1().startsWith('Hola'));
    expect(h1()).toMatch(/^Hola/);
    expect(ubicacion()).toEqual({ pathname: '/', search: '', tipo: 'REPLACE' });
    expect(document.getElementById('reporte-mensaje')).toBeNull();
    expect(pedidosDeReportes()).toHaveLength(0);
  });

  it('/reportar con búsqueda o con barra final también lleva a Inicio, sin arrastrar la búsqueda', async () => {
    for (const ruta of ['/reportar?mensaje=hola', '/reportar/']) {
      await mount(ruta);
      await until(() => h1().startsWith('Hola'));
      expect(h1(), ruta).toMatch(/^Hola/);
      expect(ubicacion(), ruta).toEqual({ pathname: '/', search: '', tipo: 'REPLACE' });
      expect(document.getElementById('reporte-mensaje'), ruta).toBeNull();
      await desmontar();
    }
  });

  it('el header NO tiene el atajo: solo Configuración, sin enlace a /reportar ni `data-ayuda="reportar"`', async () => {
    await mount('/');
    await until(() => h1().startsWith('Hola'));
    expect(accionesDelHeader()).toEqual(['Suscripción', 'Configuración']);
    expect(document.querySelector('a[href="/reportar"]')).toBeNull();
    expect(document.querySelector('[data-ayuda="reportar"]')).toBeNull();
  });

  it('Configuración NO tiene la tarjeta de Reportar ni su enlace, y el resto de la pantalla sigue completo', async () => {
    await mount('/configuracion');
    await until(() => h1() === 'Configuración' && document.querySelector('a[href="/camiones"]') !== null);
    // La pantalla ya dibujó entera (la tarjeta de Camiones es de las últimas): lo que falta, falta de verdad.
    expect(h1()).toBe('Configuración');
    expect(document.querySelector('a[href="/camiones"]')).not.toBeNull();
    expect(document.querySelector('a[href="/reportar"]')).toBeNull();
    expect(document.querySelector('main')!.textContent).not.toContain('Reportar un problema');
  });
});

describe('router: Reportar un problema ENCENDIDO (con el interruptor en `true`)', () => {
  beforeEach(() => {
    reportar.visible = true;
  });

  async function desmontar() {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();
  }
  const pedidosDeReportes = () => h.calls.filter((c) => c.table === 'reportes');
  const atajo = () => document.querySelector<HTMLAnchorElement>('header a[aria-label="Reportar un problema"]');
  async function tocar(el: HTMLElement | null | undefined) {
    if (!el) throw new Error('no se encontró el elemento a tocar');
    await act(async () => {
      el.click();
    });
    await settle(2);
  }
  async function escribirReporte(valor: string) {
    const campo = document.getElementById('reporte-mensaje') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(campo, valor);
      campo.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  const botonEnviar = () => [...document.querySelectorAll<HTMLButtonElement>('button[type="submit"]')].find((b) => b.textContent === 'Enviar reporte');

  it('/reportar es la pantalla (carga diferida), dentro del layout, y no lee nada de `reportes`', async () => {
    await mount('/reportar');
    await until(() => h1() === 'Reportar un problema');
    expect(h1()).toBe('Reportar un problema');
    expect(document.querySelector('header')).not.toBeNull();
    expect(document.getElementById('reporte-mensaje')).not.toBeNull();
    expect(pedidosDeReportes()).toHaveLength(0);
  });

  it('está detrás de la sesión: sin sesión no se muestra ni se pide nada', async () => {
    await mount('/reportar', false);
    await settle(6);
    expect(h1()).not.toBe('Reportar un problema');
    expect(document.getElementById('reporte-mensaje')).toBeNull();
    expect(pedidosDeReportes()).toHaveLength(0);
  });

  it('rutas parecidas que no existen caen en Inicio', async () => {
    for (const ruta of ['/reportar/x', '/reportar/nuevo', '/reporte']) {
      await mount(ruta);
      await until(() => h1().startsWith('Hola'));
      expect(h1(), ruta).toMatch(/^Hola/);
      await desmontar();
    }
  });

  it('el atajo del header: ícono con nombre accesible, 48 px, visible también en escritorio, y lleva a /reportar', async () => {
    await mount('/');
    await until(() => h1().startsWith('Hola'));
    const enlace = atajo()!;
    expect(enlace.getAttribute('href')).toBe('/reportar');
    expect(enlace.className).toContain('h-12');
    expect(enlace.className).toContain('w-12');
    expect(enlace.className).not.toContain('hidden');
    expect(enlace.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect([...enlace.closest('header')!.querySelectorAll('a, button')].map((el) => el.getAttribute('aria-label'))).toEqual([
      'Reportar un problema',
      'Suscripción',
      'Configuración',
    ]);
    await tocar(enlace);
    await until(() => h1() === 'Reportar un problema');
    expect(ubicacion().pathname).toBe('/reportar');
  });

  it('la tarjeta de Configuración lleva a /reportar', async () => {
    await mount('/configuracion');
    await until(() => [...document.querySelectorAll('a')].some((a) => a.textContent?.includes('Reportar un problema')));
    const enlace = [...document.querySelectorAll<HTMLAnchorElement>('main a')].find((a) => a.textContent?.includes('Reportar un problema'))!;
    expect(enlace.getAttribute('href')).toBe('/reportar');
    expect(enlace.closest('header')).toBeNull();
    await tocar(enlace);
    await until(() => h1() === 'Reportar un problema');
    expect(ubicacion().pathname).toBe('/reportar');
  });

  it('desde el atajo: el reporte lleva la pantalla donde se estaba', async () => {
    await mount('/gastos?mes=2025-03');
    await until(() => h1() === 'Gastos');
    await tocar(atajo());
    await until(() => document.getElementById('reporte-mensaje') !== null);
    await escribirReporte('No me deja guardar');
    await tocar(botonEnviar());
    await until(() => pedidosDeReportes().length > 0 && document.body.textContent!.includes('Gracias, lo recibimos'));
    const insert = pedidosDeReportes()[0]!.ops.find((o) => o.m === 'insert')!.args[0] as Record<string, unknown>;
    expect(insert.pantalla).toBe('/gastos'); // al servidor, solo el nombre de la pantalla
    expect(pedidosDeReportes()[0]!.ops.map((o) => o.m)).toEqual(['insert', 'abortSignal']);
    const volver = [...document.querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.textContent === 'Volver')!;
    expect(volver.getAttribute('href')).toBe('/gastos?mes=2025-03');
  });

  it('desde la tarjeta de Configuración: la pantalla es la de ANTES de Configuración (Configuración no cuenta)', async () => {
    await mount('/clientes');
    await until(() => h1() === 'Viajes');
    await tocar(document.querySelector<HTMLAnchorElement>('header a[aria-label="Configuración"]'));
    await until(() => [...document.querySelectorAll('main a')].some((a) => a.textContent?.includes('Reportar un problema')));
    await tocar([...document.querySelectorAll<HTMLAnchorElement>('main a')].find((a) => a.textContent?.includes('Reportar un problema')));
    await until(() => document.getElementById('reporte-mensaje') !== null);
    await escribirReporte('Algo raro en clientes');
    await tocar(botonEnviar());
    await until(() => pedidosDeReportes().length > 0);
    expect((pedidosDeReportes()[0]!.ops.find((o) => o.m === 'insert')!.args[0] as Record<string, unknown>).pantalla).toBe('/clientes');
  });
});

describe('router: moverse sin señal', () => {
  const alerta = () => document.querySelector('[role="alert"]');
  const boton = (texto: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === texto);

  it('dentro de la app (con sesión y miembro) el AppShell arranca la precarga, una vez por montaje', async () => {
    await mount('/');
    await until(() => h1().startsWith('Hola'));
    expect(precarga.iniciar).toHaveBeenCalledTimes(1);
  });

  it('en las pantallas de acceso (Ingresar) NO se arranca la precarga', async () => {
    await mount('/ingresar', false);
    await until(() => document.querySelector('form') !== null);
    expect(precarga.iniciar).not.toHaveBeenCalled();
  });

  it('con sesión pero sin miembro (Bienvenida) tampoco', async () => {
    h.state.responder = (call) => (call.table === 'miembros' ? ok(null) : ok([]));
    await mount('/');
    await settle(6);
    expect(precarga.iniciar).not.toHaveBeenCalled();
  });

  // OJO: usa Viajes porque ninguna otra prueba de este archivo la abrió antes (la carga bien hecha queda guardada para todo el archivo).
  it('si el código de una pantalla no baja (sin señal), el aviso sale DENTRO del layout: encabezado y menú a la vista, y «Reintentar» la abre sin recargar', async () => {
    await mount('/');
    await until(() => h1().startsWith('Hola'));
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    codigo.falla = true;
    await act(async () => {
      document.querySelector<HTMLAnchorElement>('nav a[href="/viajes"]')!.click();
    });
    await until(() => alerta() !== null);
    expect(alerta()!.textContent).toContain('No hay señal. Esta pantalla no se pudo abrir. Cuando vuelva la señal, toca «Reintentar».');
    expect(document.querySelector('header')).not.toBeNull();
    expect(document.querySelectorAll('nav a').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain('Algo salió mal');
    codigo.falla = false;
    await act(async () => {
      boton('Reintentar')!.click();
    });
    await until(() => h1() === 'Viajes');
    expect(h1()).toBe('Viajes');
    expect(alerta()).toBeNull();
    errorSpy.mockClear(); // React anota en la consola el error que atrapó el límite: esperado en esta prueba
  });
});
