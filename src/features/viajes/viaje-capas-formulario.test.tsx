import { act, useMemo, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, type InitialEntry } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El formulario de viaje «por capas»: el orden en pantalla, la fecha plegada, los pliegues de km, nota y problemas de cada entrega, las
// dos formas de anotar los km, el foco al primer error de arriba hacia abajo y que lo que se manda a la base sea lo de siempre. Mock de
// supabase; el resto es código real.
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
// El texto real, espiado: cada fila de entrega lo pide cada vez que se dibuja, así se ve cuáles se repintan.
vi.mock('@/features/viajes/viaje-pliegue', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/features/viajes/viaje-pliegue')>();
  return { ...real, nombreDeAgregarProblema: vi.fn(real.nombreDeAgregarProblema) };
});

import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import { MemberProvider } from '@/features/member/member-provider';
import { RequireMember } from '@/app/guards';
import { ViajeFormPage } from '@/features/viajes/viaje-form-page';
import { nombreDeAgregarProblema } from '@/features/viajes/viaje-pliegue';
import { queryClient } from '@/lib/query-client';

type Resp = { data: unknown; count?: number; error: { message: string; code: string; details?: string; hint?: string } | null; status: number };
const ok = (data: unknown): Resp => ({ data, error: null, status: 200 });
const sinRed = (): Resp => ({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, status: 0 });

const HOY = '2026-11-25';
const CLIENTE_1 = 'a0000000-0000-4000-8000-000000000001';
const CLIENTE_2 = 'a0000000-0000-4000-8000-000000000002';
const CLIENTE_NUEVO = 'a0000000-0000-4000-8000-0000000000aa';
const VIAJE_ID = 'b0000000-0000-4000-8000-000000000001';
const NUEVO_VIAJE_ID = 'b0000000-0000-4000-8000-0000000000ff';
const CAMION_1 = 'c0000000-0000-4000-8000-000000000001';
const CAMION_2 = 'c0000000-0000-4000-8000-000000000002';
const ENTREGA_1 = 'd0000000-0000-4000-8000-000000000001';
const ENTREGA_2 = 'd0000000-0000-4000-8000-000000000002';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const MIEMBRO = { rol: 'admin', tema: 'dark', color_acento: '#F59E0B', transportista_id: 'tenant-a', camion_activo_id: null, transportistas: { nombre: 'Empresa Ejemplo' } };
const camion = (id: string, patente: string) => ({ id, patente, marca: null, modelo: null, anio: null, activa: true });
const DOS_CAMIONES = [camion(CAMION_1, 'AA111AA'), camion(CAMION_2, 'BB222BB')];

const detalleViaje = (over: Record<string, unknown> = {}) => ({
  id: VIAJE_ID,
  camion_id: null,
  fecha: '2026-10-01',
  origen: 'Ciudad Norte',
  destino: 'Puerto Sur',
  km_inicial: null,
  km_final: null,
  km_recorridos: null,
  ingreso: null,
  observaciones: null,
  entregas: [],
  ...over,
});
const entregaGuardada = (id: string, cliente: string, incidencias: string | null, n: number) => ({
  id,
  cliente_id: cliente,
  incidencias,
  created_at: `2026-10-01T10:00:00.00${n}Z`,
});

let camiones: unknown[] = [];
let clientes: Array<{ id: string; nombre: string }> = [];
let respuestaDeClientes: () => Resp;
let detalle: () => Resp;
/** Cuántos gastos del viaje tienen otro camión (el conteo previo a guardar una edición que cambia el camión). */
let gastosAMover = 0;

function installResponder() {
  h.state.responder = (call: Call) => {
    const has = (m: string) => call.ops.some((o) => o.m === m);
    if (call.target === 'miembros' && has('maybeSingle')) return ok(MIEMBRO);
    if (call.target === 'camiones') return ok(camiones);
    if (call.target === 'clientes') {
      if (has('insert')) {
        const nombre = (call.ops.find((o) => o.m === 'insert')!.args[0] as { nombre: string }).nombre;
        const nuevo = { id: CLIENTE_NUEVO, nombre };
        clientes = [...clientes, nuevo];
        return ok(nuevo);
      }
      return respuestaDeClientes();
    }
    if (call.target === 'rpc:crear_viaje_con_entregas') return ok([{ viaje_id: NUEVO_VIAJE_ID, creado: true }]);
    if (call.target === 'rpc:actualizar_viaje_con_entregas') return ok(null);
    // Los viajes recientes (los pide un viaje nuevo): sin ninguno, así no aparece «Repetir un recorrido».
    if (call.target === 'viajes' && has('limit')) return ok([]);
    if (call.target === 'viajes' && has('maybeSingle')) return detalle();
    if (call.target === 'gastos' && has('neq')) return { data: null, count: gastosAMover, error: null, status: 200 };
    throw new Error(`pedido inesperado: ${call.target} ${call.ops.map((o) => o.m).join('.')}`);
  };
}

const callsTo = (target: string) => h.calls.filter((c) => c.target === target);
const rpcArgs = (call: Call) => call.ops.find((o) => o.m === 'rpc')!.args[0] as Record<string, unknown>;
const crearCalls = () => callsTo('rpc:crear_viaje_con_entregas');
const actualizarCalls = () => callsTo('rpc:actualizar_viaje_con_entregas');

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

let root: Root;
let container: HTMLElement;
let errorSpy: ReturnType<typeof vi.spyOn>;
/** Los elementos a los que se les pidió quedar centrados en la pantalla (`scrollIntoView`). */
let centrados: string[] = [];

async function settle(times = 4) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

const EDITAR = `/viajes/${VIAJE_ID}/editar`;

async function mount(entry: InitialEntry = '/viajes/nuevo') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <AuthHarness>
          <MemberProvider>
            <MemoryRouter initialEntries={[entry]}>
              <RequireMember>
                <Routes>
                  <Route path="/viajes/nuevo" element={<ViajeFormPage modo="nuevo" />} />
                  <Route path="/viajes/:id/editar" element={<ViajeFormPage modo="editar" />} />
                  <Route path="/viajes/:id" element={<div id="detalle-del-viaje" />} />
                  <Route path="/viajes" element={<div id="lista-de-viajes" />} />
                </Routes>
              </RequireMember>
            </MemoryRouter>
          </MemberProvider>
        </AuthHarness>
      </QueryClientProvider>,
    );
  });
  await settle(6);
}
const editar = async (over: Record<string, unknown> = {}) => {
  detalle = () => ok(detalleViaje(over));
  await mount(EDITAR);
};

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
const bodyText = () => document.body.textContent ?? '';
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')];
const buttonByText = (text: string) => buttons().find((b) => b.textContent?.trim() === text) ?? null;
const labelOf = (id: string) => document.querySelector<HTMLLabelElement>(`label[for="${id}"]`);
const enfocado = () => document.activeElement?.id ?? '';
const antes = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const selects = () => [...document.querySelectorAll<HTMLSelectElement>('select[id^="entrega-"][id$="-cliente"]')];
/** La clave local de la fila `i` (sale del id de su selector de cliente). */
const claveDeFila = (i: number) => selects()[i]!.id.replace(/^entrega-/, '').replace(/-cliente$/, '');
const problema = (i: number) => byId<HTMLTextAreaElement>(`entrega-${claveDeFila(i)}-incidencias`);
const regionDelProblema = (i: number) => byId(`entrega-${claveDeFila(i)}-problema`)!;
const botonProblema = (i: number) => buttons().find((b) => b.getAttribute('aria-controls') === `entrega-${claveDeFila(i)}-problema`) ?? null;
const campoFecha = () => byId<HTMLInputElement>('viaje-fecha');
const filaFecha = () => byId('viaje-fecha-linea');
const botonCambiarFecha = () => buttons().find((b) => b.getAttribute('aria-label') === 'Cambiar la fecha') ?? null;
const nota = () => byId<HTMLTextAreaElement>('viaje-observaciones');
const regionKm = () => byId('viaje-km-pliegue')!;
const regionNota = () => byId('viaje-nota-pliegue')!;
const camposDeKm = () => ['viaje-km-inicial', 'viaje-km-final', 'viaje-km-recorridos'].filter((id) => byId(id) !== null);

async function click(el: HTMLElement | null | undefined) {
  if (!el) throw new Error('no se encontró el elemento a tocar');
  await act(async () => {
    el.click();
  });
  await settle(4);
}
async function typeText(el: HTMLInputElement | HTMLTextAreaElement | null | undefined, value: string) {
  if (!el) throw new Error('no se encontró el campo');
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const typeById = (id: string, value: string) => typeText(byId<HTMLInputElement>(id), value);
/** Pone el foco en otro lado (dentro de `act`: al salir de un campo numérico se actualiza su estado). */
const enfocar = (id: string) => act(async () => byId(id)!.focus());
async function selectValue(el: HTMLSelectElement | undefined, value: string) {
  if (!el) throw new Error('no se encontró el selector');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const guardar = async () => {
  await click(buttonByText('Guardar viaje') ?? document.querySelector<HTMLButtonElement>('button[type="submit"]'));
  await settle(4);
};
const llenarLoMinimo = async () => {
  await typeById('viaje-origen', 'Ciudad Norte');
  await typeById('viaje-destino', 'Puerto Sur');
};
const agregarEntrega = () => click(buttonByText('Agregar entrega'));
const abrirKm = () => click(buttonByText('Agregar kilómetros'));
const abrirNota = () => click(buttonByText('Agregar nota'));
const aTablero = () => click(buttonByText('Anotar los del tablero'));
const aTotal = () => click(buttonByText('Anotar solo el total'));
/** El reloj de hoy (solo `Date`): para provocar un error de fecha sin tocar el campo. */
function ponerHoy(dia: string) {
  const [anio, mes, d] = dia.split('-').map(Number);
  vi.setSystemTime(new Date(anio!, mes! - 1, d, 12, 0, 0));
}

/** Lo que se ve del formulario, de arriba hacia abajo: rótulos, leyendas, título de sección, fila de la fecha y botones. */
function enPantalla(): string[] {
  const formulario = document.querySelector('form')!;
  return [...formulario.querySelectorAll('legend, label, h2, h3, button, #viaje-fecha-linea')]
    .filter((el) => !el.closest('[hidden]'))
    .filter((el) => el.tagName !== 'LABEL' || !el.closest('fieldset'))
    .map((el) => (el.textContent ?? '').replace(/\s*\(opcional\)/, '').trim());
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  ponerHoy(HOY);
  h.calls.length = 0;
  camiones = [];
  clientes = [
    { id: CLIENTE_1, nombre: 'Cliente Ejemplo' },
    { id: CLIENTE_2, nombre: 'Otro Cliente Ejemplo' },
  ];
  respuestaDeClientes = () => ok(clientes);
  detalle = () => ok(null);
  gastosAMover = 0;
  installResponder();
  localStorage.clear();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollTo = (() => {}) as never;
  centrados = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    centrados.push(this.id);
  } as never;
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
// El orden en pantalla
// ---------------------------------------------------------------------------
describe('el orden en pantalla: fecha, origen, destino, camión, lo que cobraste, entregas, kilómetros, nota y guardar', () => {
  it('viaje nuevo: todo lo opcional plegado, en ese orden', async () => {
    await mount();
    expect(enPantalla()).toEqual([
      'Fecha: hoy',
      'Cambiar',
      'Origen',
      'Destino',
      'Lo que cobraste',
      'Entregas',
      'Agregar entrega',
      'Agregar kilómetros',
      'Agregar nota',
      'Guardar viaje',
    ]);
  });

  it('con todo desplegado (y una entrega) sigue el mismo orden', async () => {
    camiones = DOS_CAMIONES;
    await mount();
    await click(botonCambiarFecha());
    await agregarEntrega();
    await click(botonProblema(0));
    await abrirKm();
    await abrirNota();
    expect(enPantalla()).toEqual([
      'Fecha',
      'Origen',
      'Destino',
      'Camión',
      'Lo que cobraste',
      'Entregas',
      'Entrega 1',
      'Quitar',
      'Cliente',
      'Nuevo cliente',
      'Problemas o novedades',
      'Agregar entrega',
      'Km del viaje',
      'Anotar los del tablero',
      'Nota',
      'Guardar viaje',
    ]);
    const orden = [
      campoFecha(),
      byId('viaje-origen'),
      byId('viaje-destino'),
      byId('viaje-camion-0'),
      byId('viaje-ingreso'),
      byId('viaje-entregas'),
      selects()[0],
      problema(0),
      buttonByText('Agregar entrega'),
      byId('viaje-km-recorridos'),
      nota(),
      buttonByText('Guardar viaje'),
    ];
    expect(orden.every(Boolean)).toBe(true);
    for (let i = 0; i < orden.length - 1; i++) expect(antes(orden[i]!, orden[i + 1]!), `posición ${i}`).toBe(true);
  });

  it('el aviso de cambio de camión va después de la nota y antes de guardar', async () => {
    camiones = DOS_CAMIONES;
    detalle = () => ok(detalleViaje({ camion_id: CAMION_1 }));
    gastosAMover = 2;
    await mount(EDITAR);
    await click(buttons().find((b) => b.getAttribute('aria-label') === 'Cambiar el camión'));
    await click(byId('viaje-camion-1'));
    const aviso = [...document.querySelectorAll('form p[aria-live="polite"]')].find((p) => /gasto/.test(p.textContent ?? ''))!;
    expect(aviso).toBeTruthy();
    expect(antes(buttonByText('Agregar nota')!, aviso)).toBe(true);
    expect(antes(aviso, document.querySelector('button[type="submit"]')!)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// La fecha plegada
// ---------------------------------------------------------------------------
describe('la fecha plegada', () => {
  it('«Fecha: hoy» y «Cambiar» (48 px, nombre accesible «Cambiar la fecha»), sin el campo', async () => {
    await mount();
    expect(filaFecha()!.textContent).toBe('Fecha: hoy');
    expect(campoFecha()).toBeNull();
    expect(labelOf('viaje-fecha')).toBeNull();
    const boton = botonCambiarFecha()!;
    expect(boton.textContent).toBe('Cambiar');
    expect(boton.type).toBe('button');
    expect(boton.className).toContain('h-12');
  });

  it('«Cambiar» abre el campo de siempre (hoy, 2000-01-01 a hoy) y le pasa el foco', async () => {
    await mount();
    await click(botonCambiarFecha());
    expect(filaFecha()).toBeNull();
    expect(botonCambiarFecha()).toBeNull();
    expect(labelOf('viaje-fecha')!.textContent).toBe('Fecha');
    expect(campoFecha()!.value).toBe(HOY);
    expect(campoFecha()!.min).toBe('2000-01-01');
    expect(campoFecha()!.max).toBe(HOY);
    expect(campoFecha()!.getAttribute('aria-required')).toBe('true');
    expect(enfocado()).toBe('viaje-fecha');
    expect(centrados).toContain('viaje-fecha');
  });

  it('abierto queda abierto, aunque se cambie la fecha y se vuelva a hoy', async () => {
    await mount();
    await click(botonCambiarFecha());
    await typeById('viaje-fecha', '2026-11-20');
    await typeById('viaje-fecha', HOY);
    expect(campoFecha()).not.toBeNull();
    expect(filaFecha()).toBeNull();
  });

  it('sin tocar la fecha se manda la de hoy', async () => {
    await mount();
    await llenarLoMinimo();
    await guardar();
    expect(rpcArgs(crearCalls()[0]!).p_fecha).toBe(HOY);
  });

  it('un error de la fecha abre el campo en el mismo render (el foco llega a él) y queda abierto al corregirlo', async () => {
    await mount();
    await llenarLoMinimo();
    ponerHoy('2026-11-01'); // la fecha plegada pasa a ser posterior a hoy
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(filaFecha()).toBeNull();
    expect(campoFecha()!.getAttribute('aria-invalid')).toBe('true');
    expect(byId('viaje-fecha-error')!.textContent).not.toBe('');
    expect(enfocado()).toBe('viaje-fecha');
    await typeById('viaje-fecha', '2026-10-31');
    expect(byId('viaje-fecha-error')!.textContent).toBe('');
    expect(campoFecha()).not.toBeNull();
  });

  it('al editar: la fecha corta si es de este año, con el año si es de otro', async () => {
    await editar({ fecha: '2026-10-01' });
    expect(filaFecha()!.textContent).toBe('Fecha: 1 oct');
    await act(async () => root.unmount());
    container.remove();
    queryClient.clear();
    await editar({ fecha: '2025-06-15' });
    expect(filaFecha()!.textContent).toBe('Fecha: 15 jun 2025');
  });

  it('una fecha que no se entiende arranca con el campo abierto', async () => {
    await editar({ fecha: 'infinity' });
    expect(filaFecha()).toBeNull();
    expect(campoFecha()).not.toBeNull();
    // Arranca abierta sin que nadie haya pedido el foco.
    expect(enfocado()).not.toBe('viaje-fecha');
  });
});

// ---------------------------------------------------------------------------
// «Agregar kilómetros»
// ---------------------------------------------------------------------------
describe('«Agregar kilómetros»', () => {
  it('de entrada es solo un botón a todo el ancho (≥ 48 px, letra ≥ 16 px) que apunta a una región vacía y oculta', async () => {
    await mount();
    const boton = buttonByText('Agregar kilómetros')!;
    expect(boton.type).toBe('button');
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(boton.getAttribute('aria-controls')).toBe('viaje-km-pliegue');
    expect(boton.hasAttribute('aria-label')).toBe(false); // el nombre accesible es lo que se ve
    for (const clase of ['w-full', 'min-h-12', 'text-base', 'border', 'whitespace-normal']) expect(boton.classList.contains(clase), clase).toBe(true);
    expect(boton.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(regionKm().hidden).toBe(true);
    expect(regionKm().childElementCount).toBe(0);
    expect(camposDeKm()).toEqual([]);
    expect(bodyText()).not.toContain('Kilometraje');
    expect(document.querySelector('form input[type="radio"]')).toBeNull(); // ya no hay grupo de dos opciones
  });

  it('al abrirlo: UN solo campo, «Km del viaje», con su ayuda, el botón «Anotar los del tablero» y el foco en el campo', async () => {
    await mount();
    await abrirKm();
    expect(regionKm().hidden).toBe(false);
    expect(buttonByText('Agregar kilómetros')).toBeNull();
    expect(camposDeKm()).toEqual(['viaje-km-recorridos']);
    expect(labelOf('viaje-km-recorridos')!.textContent).toBe('Km del viaje (opcional)');
    expect(byId('viaje-km-recorridos-hint')!.textContent).toBe('Los km que hiciste en el viaje, en total.');
    expect(byId('viaje-km-recorridos')!.getAttribute('aria-describedby')).toContain('viaje-km-recorridos-hint');
    expect(byId<HTMLInputElement>('viaje-km-recorridos')!.inputMode).toBe('decimal');
    const otro = buttonByText('Anotar los del tablero')!;
    expect(otro.type).toBe('button');
    expect(otro.classList.contains('min-h-12')).toBe(true);
    expect(antes(byId('viaje-km-recorridos')!, otro)).toBe(true);
    expect(regionKm().contains(otro)).toBe(true);
    expect(enfocado()).toBe('viaje-km-recorridos');
    expect(centrados).toContain('viaje-km-recorridos');
  });

  it('«Anotar los del tablero»: km inicial y final con la ayuda del tablero (describe al grupo), el foco en el inicial y «Anotar solo el total»', async () => {
    await mount();
    await abrirKm();
    await aTablero();
    expect(camposDeKm()).toEqual(['viaje-km-inicial', 'viaje-km-final']);
    expect(labelOf('viaje-km-inicial')!.textContent).toBe('Km inicial (opcional)');
    expect(labelOf('viaje-km-final')!.textContent).toBe('Km final (opcional)');
    const grupo = byId('viaje-km-inicial')!.closest('fieldset')!;
    expect(grupo.contains(byId('viaje-km-final'))).toBe(true);
    expect(grupo.querySelector('legend')!.textContent).toBe('Km del tablero');
    expect(grupo.querySelector('legend')!.className).toContain('sr-only');
    expect(grupo.className).toContain('min-w-0');
    expect(byId(grupo.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Los km del tablero al salir y al llegar. Si el viaje sigue en curso, anota solo el de salida.',
    );
    expect(buttonByText('Anotar los del tablero')).toBeNull();
    expect(antes(byId('viaje-km-final')!, buttonByText('Anotar solo el total')!)).toBe(true);
    expect(enfocado()).toBe('viaje-km-inicial');
  });

  it('«Anotar solo el total» vuelve al campo único, con el foco en él', async () => {
    await mount();
    await abrirKm();
    await aTablero();
    await aTotal();
    expect(camposDeKm()).toEqual(['viaje-km-recorridos']);
    expect(enfocado()).toBe('viaje-km-recorridos');
  });

  it('lo tipeado en cada forma se conserva al cambiar, y solo se manda la que está a la vista', async () => {
    await mount();
    await llenarLoMinimo();
    await abrirKm();
    await typeById('viaje-km-recorridos', '10,25'); // dos decimales: sería un error, pero quedará oculto
    await aTablero();
    await typeById('viaje-km-inicial', '100');
    await typeById('viaje-km-final', '250');
    await aTotal();
    expect(byId<HTMLInputElement>('viaje-km-recorridos')!.value).toBe('10,25');
    await aTablero();
    expect(byId<HTMLInputElement>('viaje-km-inicial')!.value).toBe('100');
    expect(byId<HTMLInputElement>('viaje-km-final')!.value).toBe('250');
    await guardar();
    const args = rpcArgs(crearCalls()[0]!);
    expect([args.p_km_inicial, args.p_km_final, args.p_km_recorridos]).toEqual([100, 250, null]);
  });

  it('abierto queda abierto aunque se borre lo escrito en las dos formas', async () => {
    await mount();
    await abrirKm();
    await typeById('viaje-km-recorridos', '5');
    await typeById('viaje-km-recorridos', '');
    expect(regionKm().hidden).toBe(false);
    await aTablero();
    await aTotal();
    expect(camposDeKm()).toEqual(['viaje-km-recorridos']);
    expect(buttonByText('Agregar kilómetros')).toBeNull();
  });

  it('un error de km se ve, con el foco en su campo, queda abierto al corregirlo y cambiar de forma lo limpia', async () => {
    await mount();
    await llenarLoMinimo();
    await abrirKm();
    await typeById('viaje-km-recorridos', '10,25');
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(byId('viaje-km-recorridos-error')!.textContent).toBe('Usa hasta 1 decimal.');
    expect(enfocado()).toBe('viaje-km-recorridos');
    await aTablero();
    await aTotal();
    expect(byId('viaje-km-recorridos-error')!.textContent).toBe('');
    await typeById('viaje-km-recorridos', '');
    expect(regionKm().hidden).toBe(false);
  });

  it.each([
    ['con recorridos', { km_recorridos: 640 }, ['viaje-km-recorridos']],
    ['con recorridos en 0', { km_recorridos: 0 }, ['viaje-km-recorridos']],
    ['con km inicial', { km_inicial: 100 }, ['viaje-km-inicial', 'viaje-km-final']],
    ['con km inicial en 0', { km_inicial: 0 }, ['viaje-km-inicial', 'viaje-km-final']],
    ['con inicial y final', { km_inicial: 100, km_final: 250 }, ['viaje-km-inicial', 'viaje-km-final']],
  ])('al editar un viaje %s se ve abierto desde el principio, en su forma, sin robar el foco', async (_nombre, km, campos) => {
    await editar(km);
    expect(regionKm().hidden).toBe(false);
    expect(buttonByText('Agregar kilómetros')).toBeNull();
    expect(camposDeKm()).toEqual(campos);
    expect(campos).not.toContain(enfocado());
  });

  it('al editar un viaje sin km queda plegado, y al abrirlo es «Km del viaje»', async () => {
    await editar();
    expect(regionKm().hidden).toBe(true);
    await abrirKm();
    expect(camposDeKm()).toEqual(['viaje-km-recorridos']);
    expect(enfocado()).toBe('viaje-km-recorridos');
  });

  it('plegar la nota y los km no se afectan entre sí', async () => {
    await mount();
    await abrirKm();
    expect(regionNota().hidden).toBe(true);
    expect(buttonByText('Agregar nota')).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// «Agregar nota»
// ---------------------------------------------------------------------------
describe('«Agregar nota»', () => {
  it('de entrada es solo un botón que apunta a una región vacía y oculta', async () => {
    await mount();
    const boton = buttonByText('Agregar nota')!;
    expect(boton.type).toBe('button');
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(boton.getAttribute('aria-controls')).toBe('viaje-nota-pliegue');
    expect(boton.hasAttribute('aria-label')).toBe(false);
    for (const clase of ['w-full', 'min-h-12', 'text-base', 'border']) expect(boton.classList.contains(clase), clase).toBe(true);
    expect(boton.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(regionNota().hidden).toBe(true);
    expect(regionNota().childElementCount).toBe(0);
    expect(nota()).toBeNull();
  });

  it('al abrirlo: el campo «Nota» (opcional) con el foco; ninguna «Observaciones» en la pantalla', async () => {
    await mount();
    await abrirNota();
    expect(regionNota().hidden).toBe(false);
    expect(buttonByText('Agregar nota')).toBeNull();
    expect(labelOf('viaje-observaciones')!.textContent).toBe('Nota (opcional)');
    expect(enfocado()).toBe('viaje-observaciones');
    expect(bodyText()).not.toMatch(/observaci/i);
    expect(regionKm().hidden).toBe(true);
  });

  it('abierto queda abierto aunque se borre', async () => {
    await mount();
    await abrirNota();
    await typeText(nota(), 'algo');
    await typeText(nota(), '');
    expect(nota()).not.toBeNull();
    expect(buttonByText('Agregar nota')).toBeNull();
  });

  it('contador, mensajes («acórtala», «La nota…») y foco en la nota ante el error de largo', async () => {
    await mount();
    await llenarLoMinimo();
    await abrirNota();
    await typeText(nota(), 'x'.repeat(1800));
    expect(byId('viaje-observaciones-hint')!.textContent).toBe('1800 de 2000 caracteres');
    await typeText(nota(), 'x'.repeat(2001));
    expect(byId('viaje-observaciones-hint')!.textContent).toBe('Más de 2000 caracteres: acórtala.');
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(byId('viaje-observaciones-error')!.textContent).toBe('La nota puede tener hasta 2000 caracteres.');
    expect(enfocado()).toBe('viaje-observaciones');
  });

  it('al editar un viaje con nota se ve abierta; si la nota son solo espacios, plegada (y se manda vacía, como siempre)', async () => {
    await editar({ observaciones: 'Nota de prueba' });
    expect(nota()!.value).toBe('Nota de prueba');
    expect(buttonByText('Agregar nota')).toBeNull();
    expect(enfocado()).not.toBe('viaje-observaciones');
    await act(async () => root.unmount());
    container.remove();
    queryClient.clear();
    await editar({ observaciones: '   ' });
    expect(nota()).toBeNull();
    await guardar();
    expect(rpcArgs(actualizarCalls()[0]!).p_observaciones).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// «Agregar un problema» (por entrega)
// ---------------------------------------------------------------------------
describe('«Agregar un problema» en cada entrega', () => {
  it('una entrega nueva: solo el botón (nombre que dice cuál es y empieza por el texto visible) y su región oculta; el foco va al cliente', async () => {
    await mount();
    await agregarEntrega();
    await agregarEntrega();
    expect(enfocado()).toBe(selects()[1]!.id);
    for (const [i, nombre] of [
      [0, 'Agregar un problema en la entrega 1'],
      [1, 'Agregar un problema en la entrega 2'],
    ] as const) {
      const boton = botonProblema(i)!;
      expect(boton.textContent).toBe('Agregar un problema');
      expect(boton.getAttribute('aria-label')).toBe(nombre);
      expect(nombre.startsWith(boton.textContent!)).toBe(true);
      expect(boton.type).toBe('button');
      expect(boton.getAttribute('aria-expanded')).toBe('false');
      for (const clase of ['w-full', 'min-h-12', 'text-base', 'border']) expect(boton.classList.contains(clase), clase).toBe(true);
      expect(regionDelProblema(i).hidden).toBe(true);
      expect(regionDelProblema(i).childElementCount).toBe(0);
      expect(problema(i)).toBeNull();
      expect(boton.closest('[role="group"]')).toBe(selects()[i]!.closest('[role="group"]'));
    }
    expect(bodyText()).not.toContain('Problemas o novedades');
  });

  it('al abrirlo: el campo con el foco (centrado), solo en ESA entrega', async () => {
    await mount();
    await agregarEntrega();
    await agregarEntrega();
    await click(botonProblema(1));
    expect(problema(1)).not.toBeNull();
    expect(labelOf(problema(1)!.id)!.textContent).toBe('Problemas o novedades (opcional)');
    expect(regionDelProblema(1).hidden).toBe(false);
    expect(botonProblema(1)).toBeNull();
    expect(enfocado()).toBe(problema(1)!.id);
    expect(centrados).toContain(problema(1)!.id);
    expect(problema(0)).toBeNull();
    expect(botonProblema(0)).not.toBeNull();
  });

  it('abierto queda abierto aunque se borre el texto', async () => {
    await mount();
    await agregarEntrega();
    await click(botonProblema(0));
    await typeText(problema(0), 'algo');
    await typeText(problema(0), '');
    expect(problema(0)).not.toBeNull();
    expect(botonProblema(0)).toBeNull();
  });

  it('al editar: abierta la entrega que ya tiene texto, plegada la que no', async () => {
    await editar({
      entregas: [entregaGuardada(ENTREGA_1, CLIENTE_1, 'Caja golpeada', 1), entregaGuardada(ENTREGA_2, CLIENTE_2, null, 2)],
    });
    expect(problema(0)!.value).toBe('Caja golpeada');
    expect(botonProblema(0)).toBeNull();
    expect(problema(1)).toBeNull();
    expect(botonProblema(1)!.getAttribute('aria-label')).toBe('Agregar un problema en la entrega 2');
    expect(enfocado()).toBe('');
  });

  it('quitar una entrega: la que queda conserva lo abierto y su texto, el nombre se renumera y el foco va a «Agregar entrega»', async () => {
    await mount();
    await agregarEntrega();
    await agregarEntrega();
    await agregarEntrega();
    await click(botonProblema(1));
    await typeText(problema(1), 'Faltó una caja');
    const clave = claveDeFila(1);
    await click(buttons().find((b) => b.getAttribute('aria-label') === 'Quitar entrega 1'));
    expect(enfocado()).toBe('viaje-entregas-agregar');
    expect(claveDeFila(0)).toBe(clave);
    expect(problema(0)!.value).toBe('Faltó una caja');
    expect(problema(1)).toBeNull();
    expect(botonProblema(1)!.getAttribute('aria-label')).toBe('Agregar un problema en la entrega 2');
  });

  it('quitar una fila abierta no abre a su vecina', async () => {
    await mount();
    await agregarEntrega();
    await agregarEntrega();
    await click(botonProblema(0));
    await click(buttons().find((b) => b.getAttribute('aria-label') === 'Quitar entrega 1'));
    expect(problema(0)).toBeNull();
    expect(botonProblema(0)!.getAttribute('aria-label')).toBe('Agregar un problema en la entrega 1');
  });

  it('«Nuevo cliente»: cancelar devuelve el foco a su botón y crear lo deja elegido, sin tocar el pliegue del problema', async () => {
    await mount();
    await agregarEntrega();
    await agregarEntrega();
    await click(botonProblema(1));
    await typeText(problema(1), 'Texto que queda');
    const nuevoDeFila = (i: number) =>
      [...selects()[i]!.closest('[role="group"]')!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Nuevo cliente')!;

    await click(nuevoDeFila(0));
    await click(buttonByText('Cancelar'));
    expect(document.activeElement).toBe(nuevoDeFila(0));
    expect(botonProblema(0)).not.toBeNull();

    await click(nuevoDeFila(1));
    await typeText(document.querySelector<HTMLInputElement>('input[id$="-cliente-nuevo-nombre"]'), 'Cliente Inventado');
    await click(buttonByText('Crear cliente'));
    expect(selects()[1]!.value).toBe(CLIENTE_NUEVO);
    expect(document.activeElement).toBe(selects()[1]);
    expect(problema(1)!.value).toBe('Texto que queda');
    expect(problema(0)).toBeNull();
  });

  it('abrir el problema, ir a «Nuevo cliente» y volver a abrir otro: el foco siempre va a lo que se acaba de pedir', async () => {
    await mount();
    await agregarEntrega();
    await click(botonProblema(0));
    expect(enfocado()).toBe(problema(0)!.id);
    await click(buttonByText('Nuevo cliente'));
    await click(buttonByText('Cancelar'));
    expect(document.activeElement).toBe(buttonByText('Nuevo cliente'));
    await agregarEntrega();
    expect(enfocado()).toBe(selects()[1]!.id);
    await click(botonProblema(1));
    expect(enfocado()).toBe(problema(1)!.id);
  });

  it('abrir y escribir el problema de una entrega no repinta las demás filas', async () => {
    await mount();
    await agregarEntrega();
    await agregarEntrega();
    await agregarEntrega();
    const dibujadas = vi.mocked(nombreDeAgregarProblema);
    dibujadas.mockClear();
    await click(botonProblema(1));
    await typeText(problema(1), 'a');
    await typeText(problema(1), 'ab');
    await selectValue(selects()[1], CLIENTE_1);
    const filas = new Set(dibujadas.mock.calls.map(([numero]) => numero));
    expect([...filas]).toEqual([2]); // solo la entrega 2
  });

  it('un error de largo en el problema lleva el foco a ese campo', async () => {
    await mount();
    await llenarLoMinimo();
    await agregarEntrega();
    await selectValue(selects()[0], CLIENTE_1);
    await click(botonProblema(0));
    await typeText(problema(0), 'x'.repeat(2001));
    await enfocar('viaje-origen'); // para ver que el guardado MUEVE el foco
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(enfocado()).toBe(problema(0)!.id);
  });
});

// ---------------------------------------------------------------------------
// El foco al primer error, en el orden visual
// ---------------------------------------------------------------------------
describe('el foco va al primer error de arriba hacia abajo', () => {
  it('fecha, origen, destino, camión, lo que cobraste, entrega, km inicial, km final y nota, en ese orden', async () => {
    camiones = DOS_CAMIONES;
    await mount();
    await typeById('viaje-ingreso', '10,555');
    await agregarEntrega();
    await click(botonProblema(0));
    await typeText(problema(0), 'x'.repeat(2001));
    await abrirKm();
    await aTablero();
    await typeById('viaje-km-final', '100');
    await abrirNota();
    await typeText(nota(), 'x'.repeat(2001));
    ponerHoy('2026-11-01');

    const esperar = async (id: string) => {
      await enfocar('viaje-entregas-agregar'); // para ver que el guardado MUEVE el foco
      await guardar();
      expect(enfocado(), id).toBe(id);
    };
    await esperar('viaje-fecha');
    await typeById('viaje-fecha', '2026-11-01');
    await esperar('viaje-origen');
    await typeById('viaje-origen', 'Ciudad Norte');
    await esperar('viaje-destino');
    await typeById('viaje-destino', 'Puerto Sur');
    await esperar('viaje-camion-0');
    await click(byId('viaje-camion-0'));
    await esperar('viaje-ingreso');
    await typeById('viaje-ingreso', '1000');
    await esperar(selects()[0]!.id);
    await selectValue(selects()[0], CLIENTE_1);
    await esperar(problema(0)!.id);
    await typeText(problema(0), '');
    await esperar('viaje-km-inicial');
    await typeById('viaje-km-inicial', '200');
    await esperar('viaje-km-final'); // el final (100) es menor que el inicial
    await typeById('viaje-km-final', '300');
    await esperar('viaje-observaciones');
    await typeText(nota(), '');
    expect(crearCalls()).toHaveLength(0);
    await guardar();
    expect(crearCalls()).toHaveLength(1);
  });

  it('la sección de entregas (lista de clientes sin cargar) va antes que los km y la nota', async () => {
    respuestaDeClientes = () => sinRed();
    await mount();
    await llenarLoMinimo();
    await agregarEntrega();
    await abrirKm();
    await typeById('viaje-km-recorridos', '10,25');
    await guardar();
    expect(enfocado()).toBe('viaje-entregas');
    expect(byId('viaje-km-recorridos-error')!.textContent).not.toBe('');
  });

  it('un error de lo que cobraste va antes que uno de los km (que ahora están al final)', async () => {
    await mount();
    await llenarLoMinimo();
    await abrirKm();
    await typeById('viaje-km-recorridos', '10,25');
    await typeById('viaje-ingreso', '10,555');
    await guardar();
    expect(enfocado()).toBe('viaje-ingreso');
  });
});

// ---------------------------------------------------------------------------
// Lo que se manda a la base: lo de siempre
// ---------------------------------------------------------------------------
describe('lo que se manda al guardar es lo de siempre con los mismos datos', () => {
  it('alta con todo (km del tablero)', async () => {
    camiones = DOS_CAMIONES;
    await mount();
    await click(botonCambiarFecha());
    await typeById('viaje-fecha', '2026-11-20');
    await typeById('viaje-origen', '  ciudad norte ');
    await typeById('viaje-destino', ' PUERTO sur  ');
    await click(byId('viaje-camion-1'));
    await typeById('viaje-ingreso', '2500,5');
    await agregarEntrega();
    await agregarEntrega();
    await selectValue(selects()[0], CLIENTE_2);
    await selectValue(selects()[1], CLIENTE_1);
    await click(botonProblema(1));
    await typeText(problema(1), '  Caja golpeada  ');
    await abrirKm();
    await typeById('viaje-km-recorridos', '999');
    await aTablero();
    await typeById('viaje-km-inicial', '1.200');
    await typeById('viaje-km-final', '1850,5');
    await abrirNota();
    await typeText(nota(), '  Nota de prueba\nsegunda línea  ');
    await guardar();

    expect(crearCalls()).toHaveLength(1);
    const args = rpcArgs(crearCalls()[0]!);
    expect(args.p_client_ref).toMatch(UUID);
    expect(args).toStrictEqual({
      p_client_ref: args.p_client_ref,
      p_fecha: '2026-11-20',
      p_origen: 'ciudad norte', // lo tipeado no se pone en mayúscula por código
      p_destino: 'PUERTO sur',
      p_camion_id: CAMION_2,
      p_km_inicial: 1200,
      p_km_final: 1850.5,
      p_km_recorridos: null,
      p_observaciones: 'Nota de prueba\nsegunda línea',
      p_ingreso: 2500.5,
      p_entregas: [
        { cliente_id: CLIENTE_2, incidencias: null },
        { cliente_id: CLIENTE_1, incidencias: 'Caja golpeada' },
      ],
    });
  });

  it('alta con lo mínimo y todo plegado', async () => {
    await mount();
    await llenarLoMinimo();
    await guardar();
    const args = rpcArgs(crearCalls()[0]!);
    expect(args).toStrictEqual({
      p_client_ref: args.p_client_ref,
      p_fecha: HOY,
      p_origen: 'Ciudad Norte',
      p_destino: 'Puerto Sur',
      p_camion_id: null,
      p_km_inicial: null,
      p_km_final: null,
      p_km_recorridos: null,
      p_observaciones: null,
      p_ingreso: null,
      p_entregas: [],
    });
  });

  it('alta con el total de km', async () => {
    await mount();
    await llenarLoMinimo();
    await abrirKm();
    await typeById('viaje-km-recorridos', '650,5');
    await guardar();
    const args = rpcArgs(crearCalls()[0]!);
    expect([args.p_km_inicial, args.p_km_final, args.p_km_recorridos]).toEqual([null, null, 650.5]);
  });

  it.each([
    ['con km del tablero', { km_inicial: 100, km_final: 250, km_recorridos: null }],
    ['con el total', { km_inicial: null, km_final: null, km_recorridos: 640.5 }],
    ['en curso (solo el de salida)', { km_inicial: 100, km_final: null, km_recorridos: null }],
    ['sin km', { km_inicial: null, km_final: null, km_recorridos: null }],
  ])('editar un viaje %s y guardar sin tocar nada manda exactamente lo guardado', async (_nombre, km) => {
    await editar({
      ...km,
      ingreso: 1000,
      observaciones: 'Nota de prueba',
      entregas: [entregaGuardada(ENTREGA_1, CLIENTE_1, 'Caja golpeada', 1), entregaGuardada(ENTREGA_2, CLIENTE_2, null, 2)],
    });
    await guardar();
    expect(rpcArgs(actualizarCalls()[0]!)).toStrictEqual({
      p_viaje_id: VIAJE_ID,
      p_fecha: '2026-10-01',
      p_origen: 'Ciudad Norte',
      p_destino: 'Puerto Sur',
      p_camion_id: null,
      p_km_inicial: km.km_inicial,
      p_km_final: km.km_final,
      p_km_recorridos: km.km_recorridos,
      p_observaciones: 'Nota de prueba',
      p_ingreso: 1000,
      p_entregas: [
        { id: ENTREGA_1, cliente_id: CLIENTE_1, incidencias: 'Caja golpeada' },
        { id: ENTREGA_2, cliente_id: CLIENTE_2, incidencias: null },
      ],
    });
  });
});

// ---------------------------------------------------------------------------
// Mayúscula inicial
// ---------------------------------------------------------------------------
describe('el teclado del celular pone mayúscula inicial en los nombres', () => {
  it('origen, destino y el nombre del «Nuevo cliente» en línea; los números no', async () => {
    await mount();
    await agregarEntrega();
    await click(buttonByText('Nuevo cliente'));
    const nombre = document.querySelector<HTMLInputElement>('input[id$="-cliente-nuevo-nombre"]')!;
    for (const campo of [byId('viaje-origen')!, byId('viaje-destino')!, nombre]) {
      expect(campo.getAttribute('autocapitalize'), campo.id).toBe('words');
    }
    expect(byId('viaje-ingreso')!.getAttribute('autocapitalize')).toBe('none');
    await typeText(nombre, 'cliente en minúscula');
    expect(nombre.value).toBe('cliente en minúscula');
  });
});
