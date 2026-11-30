import { act, useMemo, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter, Route, Routes, type InitialEntry } from 'react-router';
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// «Repetir un recorrido» dentro del formulario de viaje: cuándo se ve, qué completa, a dónde va el foco, que la lista no cambie bajo el
// dedo y que lo que se manda a la base sea lo de siempre. Mock de supabase; el resto es código real.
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

import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import { MemberProvider } from '@/features/member/member-provider';
import { RequireMember } from '@/app/guards';
import { RECIENTES_LIMIT } from '@/features/viajes/constants';
import { ViajeFormPage } from '@/features/viajes/viaje-form-page';
import { viajesKeys } from '@/features/viajes/viajes-keys';
import { queryClient } from '@/lib/query-client';

type Resp = { data: unknown; count?: number; error: { message: string; code: string } | null; status: number };
const ok = (data: unknown): Resp => ({ data, error: null, status: 200 });
const sinRed = (): Resp => ({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, status: 0 });

const HOY = '2026-11-25';
const CLIENTE_1 = 'a0000000-0000-4000-8000-000000000001';
const VIAJE_ID = 'b0000000-0000-4000-8000-000000000001';
const NUEVO_VIAJE_ID = 'b0000000-0000-4000-8000-0000000000ff';
const CAMION_1 = 'c0000000-0000-4000-8000-000000000001';
const CAMION_2 = 'c0000000-0000-4000-8000-000000000002';

const MIEMBRO = { rol: 'admin', tema: 'dark', color_acento: '#F59E0B', transportista_id: 'tenant-a', camion_activo_id: null, transportistas: { nombre: 'Empresa Ejemplo' } };
const camion = (id: string, patente: string) => ({ id, patente, marca: null, modelo: null, anio: null, activa: true });
const DOS_CAMIONES = [camion(CAMION_1, 'AA111AA'), camion(CAMION_2, 'BB222BB')];

let n = 0;
/** Un viaje como lo devuelve la consulta de los recientes. */
const reciente = (origen: string, destino: string) => {
  n += 1;
  return { id: `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`, fecha: '2026-11-01', origen, destino, camion_id: null };
};
const TRES = () => [reciente('Ciudad Norte', 'Puerto Sur'), reciente('Villa Ejemplo', 'Campo Modelo'), reciente('Puerto Sur', 'Ciudad Norte')];
const TEXTOS_DE_TRES = ['Ciudad Norte a Puerto Sur', 'Villa Ejemplo a Campo Modelo', 'Puerto Sur a Ciudad Norte'];

let camiones: unknown[] = [];
let respuestaDeRecientes: () => Resp | Promise<Resp>;
let respuestaDeCrear: () => Resp;

function installResponder() {
  h.state.responder = (call: Call) => {
    const has = (m: string) => call.ops.some((o) => o.m === m);
    if (call.target === 'miembros' && has('maybeSingle')) return ok(MIEMBRO);
    if (call.target === 'camiones') return ok(camiones);
    if (call.target === 'clientes') return ok([{ id: CLIENTE_1, nombre: 'Cliente Ejemplo' }]);
    if (call.target === 'rpc:crear_viaje_con_entregas') return respuestaDeCrear();
    if (call.target === 'rpc:actualizar_viaje_con_entregas') return ok(null);
    if (call.target === 'viajes' && has('limit')) return respuestaDeRecientes();
    if (call.target === 'viajes' && has('maybeSingle')) {
      return ok({
        id: VIAJE_ID,
        camion_id: null,
        fecha: '2026-10-01',
        origen: 'Paraje Ejemplo',
        destino: 'Puerto Sur',
        km_inicial: null,
        km_final: null,
        km_recorridos: null,
        ingreso: null,
        observaciones: null,
        entregas: [],
      });
    }
    throw new Error(`pedido inesperado: ${call.target} ${call.ops.map((o) => o.m).join('.')}`);
  };
}

const recientesCalls = () => h.calls.filter((c) => c.target === 'viajes' && c.ops.some((o) => o.m === 'limit'));
const crearCalls = () => h.calls.filter((c) => c.target === 'rpc:crear_viaje_con_entregas');
const rpcArgs = (call: Call) => call.ops.find((o) => o.m === 'rpc')!.args[0] as Record<string, unknown>;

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
                  <Route path="/antes" element={<Link to="/viajes/nuevo">Abrir el viaje nuevo</Link>} />
                  <Route path="/viajes/nuevo" element={<ViajeFormPage modo="nuevo" />} />
                  <Route path="/viajes/:id/editar" element={<ViajeFormPage modo="editar" />} />
                  <Route
                    path="/viajes/:id"
                    element={
                      <div id="detalle-del-viaje">
                        <Link to="/viajes/nuevo">Otro viaje</Link>
                      </div>
                    }
                  />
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

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
const bodyText = () => document.body.textContent ?? '';
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')];
const buttonByText = (text: string) => buttons().find((b) => b.textContent?.trim() === text) ?? null;
const enfocado = () => document.activeElement?.id ?? '';
const valor = (id: string) => byId<HTMLInputElement>(id)!.value;
const antes = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

/** El grupo «Repetir un recorrido» (por su nombre), o null si no se muestra. */
const grupo = () =>
  [...document.querySelectorAll('fieldset')].find((f) => f.querySelector(':scope > legend')?.textContent === 'Repetir un recorrido') ?? null;
const botonesDeRecorrido = () => [...(grupo()?.querySelectorAll('button') ?? [])];
/** Lo que oye el lector de pantalla: el texto sin lo que va con `aria-hidden`. */
const nombreAccesible = (el: Element) => {
  const copia = el.cloneNode(true) as Element;
  for (const oculto of copia.querySelectorAll('[aria-hidden="true"]')) oculto.remove();
  return (copia.textContent ?? '').replace(/\s+/g, ' ').trim();
};
const ofrecidos = () => botonesDeRecorrido().map(nombreAccesible);

async function click(el: HTMLElement | null | undefined) {
  if (!el) throw new Error('no se encontró el elemento a tocar');
  await act(async () => {
    el.click();
  });
  await settle(4);
}
async function typeText(el: HTMLInputElement | HTMLTextAreaElement | null, value: string) {
  if (!el) throw new Error('no se encontró el campo');
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const typeById = (id: string, value: string) => typeText(byId<HTMLInputElement>(id), value);
const guardar = async () => {
  await click(document.querySelector<HTMLButtonElement>('button[type="submit"]'));
  await settle(4);
};
const refrescar = async () => {
  await act(async () => {
    await queryClient.refetchQueries({ queryKey: viajesKeys.recientes('tenant-a') });
  });
  await settle(4);
};
/** Deja en la caché unos recientes de antes, ya marcados como viejos (como tras guardar un viaje). */
async function cacheVieja(viajes: unknown[]) {
  queryClient.setQueryData(viajesKeys.recientes('tenant-a'), viajes);
  await queryClient.invalidateQueries({ queryKey: viajesKeys.recientes('tenant-a'), refetchType: 'none' });
}
/** Una respuesta que se resuelve cuando la prueba quiere. */
function respuestaPendiente() {
  let resolver: (r: Resp) => void = () => {};
  const promesa = new Promise<Resp>((resolve) => {
    resolver = resolve;
  });
  const responder = async (r: Resp) => {
    await act(async () => {
      resolver(r);
    });
    await settle(6);
  };
  return { promesa, responder };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 25, 12, 0, 0));
  h.calls.length = 0;
  camiones = [];
  respuestaDeRecientes = () => ok(TRES());
  respuestaDeCrear = () => ok([{ viaje_id: NUEVO_VIAJE_ID, creado: true }]);
  installResponder();
  localStorage.clear();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  onlineManager.setOnline(true);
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
  onlineManager.setOnline(true);
  expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0]))).toEqual([]);
  errorSpy.mockRestore();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// Qué se muestra y dónde
// ---------------------------------------------------------------------------
describe('«Repetir un recorrido»: lo que se ve en un viaje nuevo', () => {
  it('un grupo con ese título visible y un botón por recorrido, del más nuevo al más viejo', async () => {
    await mount();
    expect(grupo()).not.toBeNull();
    const titulo = grupo()!.querySelector('legend')!;
    expect(titulo.textContent).toBe('Repetir un recorrido');
    expect(titulo.className).not.toContain('sr-only');
    expect(titulo.className).toContain('text-base');
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
  });

  it('pide UNA sola vez los recientes, con la consulta de siempre (fecha y creación descendentes, con su tope)', async () => {
    await mount();
    expect(recientesCalls()).toHaveLength(1);
    const ops = recientesCalls()[0]!.ops;
    expect(ops.find((o) => o.m === 'limit')!.args).toEqual([RECIENTES_LIMIT]);
    expect(ops.filter((o) => o.m === 'order').map((o) => o.args)).toEqual([
      ['fecha', { ascending: false }],
      ['created_at', { ascending: false }],
    ]);
  });

  it('como máximo 3, sin repetir recorridos (sin distinguir mayúsculas, acentos ni espacios) y sin los incompletos', async () => {
    respuestaDeRecientes = () =>
      ok([
        reciente('', 'Puerto Sur'),
        reciente('Ciudad Norte', 'Puerto Sur'),
        reciente('  ciudad   NÓRTE ', 'puerto sur'),
        reciente('Villa Ejemplo', '   '),
        reciente('Villa Ejemplo', 'Campo Modelo'),
        reciente('Puerto Sur', 'Ciudad Norte'),
        reciente('Paraje Ejemplo', 'Campo Modelo'),
      ]);
    await mount();
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
  });

  it('va DEBAJO de Destino y antes del camión y de «Lo que cobraste» (así no mueve el campo en el que se escribe)', async () => {
    camiones = DOS_CAMIONES;
    await mount();
    const orden = [byId('viaje-origen')!, byId('viaje-destino')!, grupo()!, byId('viaje-camion-0')!, byId('viaje-ingreso')!];
    for (let i = 0; i < orden.length - 1; i++) expect(antes(orden[i]!, orden[i + 1]!), `posición ${i}`).toBe(true);
    // Está fuera de la grilla de origen y destino (en pantalla ancha esos dos van lado a lado).
    expect(grupo()!.contains(byId('viaje-destino'))).toBe(false);
    expect(byId('viaje-destino')!.closest('.grid')!.contains(grupo())).toBe(false);
  });

  it('cada botón: no envía el formulario, de contorno, a todo el ancho, de 48 px o más, con letra de 16 px', async () => {
    await mount();
    for (const boton of botonesDeRecorrido()) {
      const clases = boton.className.split(/\s+/);
      expect(boton.type).toBe('button');
      expect(clases).toEqual(expect.arrayContaining(['border', 'border-input', 'bg-background', 'w-full', 'min-h-12', 'h-auto', 'text-base']));
      expect(clases).not.toContain('h-12');
    }
  });

  it('un nombre larguísimo parte en renglones: sin truncar, sin tope de líneas y sin anchos en px', async () => {
    const largo = 'Paraje'.repeat(30);
    respuestaDeRecientes = () => ok([reciente(largo, `${largo} del Sur`)]);
    await mount();
    const boton = botonesDeRecorrido()[0]!;
    expect(boton.className).toContain('whitespace-normal');
    expect(boton.className).not.toContain('whitespace-nowrap');
    // Todo el texto en un solo hijo del botón (que es flex), y ese hijo puede achicarse y cortar una palabra larga.
    expect(boton.childNodes).toHaveLength(1);
    const texto = boton.firstElementChild!;
    expect(texto.className).toContain('min-w-0');
    expect(texto.className).toContain('[overflow-wrap:anywhere]');
    expect(grupo()!.className).toContain('min-w-0');
    for (const el of [grupo()!, ...grupo()!.querySelectorAll('*')]) {
      expect(el.getAttribute('class') ?? '').not.toMatch(/truncate|line-clamp|text-ellipsis|\[\d+px\]/);
      expect(el.getAttribute('style')).toBeNull();
    }
    expect(texto.textContent).toContain(`${largo} del Sur`); // entero
  });

  it('se lee «Origen → Destino»: la flecha no la oye el lector de pantalla, que en su lugar oye «a»; sin aria-label', async () => {
    await mount();
    const boton = botonesDeRecorrido()[0]!;
    expect(boton.getAttribute('aria-label')).toBeNull();
    expect(boton.getAttribute('aria-labelledby')).toBeNull();
    const flecha = boton.querySelector('[aria-hidden="true"]')!;
    expect(flecha.textContent).toBe('→');
    const soloLector = boton.querySelector('.sr-only')!;
    expect(soloLector.textContent).toBe(' a ');
    expect(soloLector.closest('[aria-hidden="true"]')).toBeNull();
    expect(nombreAccesible(boton)).toBe('Ciudad Norte a Puerto Sur');
    // A la vista: sin lo que es solo para el lector.
    const visible = boton.cloneNode(true) as Element;
    visible.querySelector('.sr-only')!.remove();
    expect(visible.textContent!.replace(/\s+/g, ' ').trim()).toBe('Ciudad Norte → Puerto Sur');
  });
});

// ---------------------------------------------------------------------------
// Solo con Origen y Destino vacíos
// ---------------------------------------------------------------------------
describe('«Repetir un recorrido»: solo mientras Origen y Destino están los dos vacíos', () => {
  it.each(['viaje-origen', 'viaje-destino'])('escribir en %s lo oculta, sin mover ni soltar el campo; al borrarlo vuelve', async (id) => {
    await mount();
    const campo = byId<HTMLInputElement>(id)!;
    await act(async () => campo.focus());
    await typeById(id, 'C');
    expect(grupo()).toBeNull();
    expect(byId(id)).toBe(campo); // el mismo elemento: no se volvió a montar
    expect(document.activeElement).toBe(campo);
    await typeById(id, '');
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
    expect(document.activeElement).toBe(campo);
  });

  it('solo espacios cuentan como vacío', async () => {
    await mount();
    await typeById('viaje-origen', '   ');
    await typeById('viaje-destino', ' ');
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
  });

  it('con los dos escritos y borrando uno solo, sigue oculto; vuelve al borrar los dos', async () => {
    await mount();
    await typeById('viaje-origen', 'Villa Ejemplo');
    await typeById('viaje-destino', 'Campo Modelo');
    await typeById('viaje-origen', '');
    expect(grupo()).toBeNull();
    await typeById('viaje-origen', 'Villa Ejemplo');
    await typeById('viaje-destino', '');
    expect(grupo()).toBeNull();
    await typeById('viaje-origen', '');
    expect(grupo()).not.toBeNull();
  });

  it('completar otros campos no lo oculta', async () => {
    await mount();
    await typeById('viaje-ingreso', '1000');
    await click(buttonByText('Agregar entrega'));
    expect(grupo()).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Tocar un recorrido
// ---------------------------------------------------------------------------
describe('«Repetir un recorrido»: al tocar uno', () => {
  it('completa origen y destino, el bloque desaparece y el foco pasa a «Lo que cobraste» (centrado); no guarda nada', async () => {
    await mount();
    await click(botonesDeRecorrido()[1]);
    expect(valor('viaje-origen')).toBe('Villa Ejemplo');
    expect(valor('viaje-destino')).toBe('Campo Modelo');
    expect(grupo()).toBeNull();
    expect(enfocado()).toBe('viaje-ingreso');
    expect(centrados).toEqual(['viaje-ingreso']);
    expect(crearCalls()).toHaveLength(0);
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull(); // tampoco valida el formulario
  });

  it('completa SOLO origen y destino: camión, cobro, km, nota, entregas y fecha quedan como estaban', async () => {
    camiones = DOS_CAMIONES;
    await mount();
    await click(byId('viaje-camion-1'));
    await typeById('viaje-ingreso', '2500');
    await click(buttonByText('Agregar entrega'));
    await click(buttonByText('Agregar kilómetros'));
    await typeById('viaje-km-recorridos', '300');
    await click(buttonByText('Agregar nota'));
    await typeText(byId<HTMLTextAreaElement>('viaje-observaciones'), 'Nota de prueba');

    await click(botonesDeRecorrido()[0]);

    expect(valor('viaje-origen')).toBe('Ciudad Norte');
    expect(valor('viaje-destino')).toBe('Puerto Sur');
    expect(byId<HTMLInputElement>('viaje-camion-1')!.checked).toBe(true);
    expect(valor('viaje-ingreso')).toBe('2500');
    expect(valor('viaje-km-recorridos')).toBe('300');
    expect(byId<HTMLTextAreaElement>('viaje-observaciones')!.value).toBe('Nota de prueba');
    expect(document.querySelectorAll('select[id^="entrega-"]')).toHaveLength(1);
    expect(byId('viaje-fecha-linea')!.textContent).toBe('Fecha: hoy');
  });

  it('en un viaje recién abierto no elige camión, no pone cobro ni abre nada', async () => {
    camiones = DOS_CAMIONES;
    await mount();
    await click(botonesDeRecorrido()[0]);
    expect([...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].some((r) => r.checked)).toBe(false);
    expect(valor('viaje-ingreso')).toBe('');
    expect(byId('viaje-km-recorridos')).toBeNull();
    expect(byId('viaje-observaciones')).toBeNull();
    expect(document.querySelectorAll('select[id^="entrega-"]')).toHaveLength(0);
  });

  it('descarta los errores de origen y destino, y solo esos', async () => {
    camiones = DOS_CAMIONES;
    await mount();
    await typeById('viaje-ingreso', '10,555');
    await guardar();
    expect(byId('viaje-origen-error')!.textContent).not.toBe('');
    expect(byId('viaje-destino-error')!.textContent).not.toBe('');
    const errorDelIngreso = byId('viaje-ingreso-error')!.textContent;
    expect(errorDelIngreso).not.toBe('');

    await click(botonesDeRecorrido()[0]);

    for (const id of ['viaje-origen', 'viaje-destino']) {
      expect(byId(`${id}-error`)!.textContent, id).toBe('');
      expect(byId(id)!.getAttribute('aria-invalid'), id).toBeNull();
    }
    expect(byId('viaje-ingreso-error')!.textContent).toBe(errorDelIngreso);
    expect(byId('viaje-camion-error')!.textContent).not.toBe('');
    expect(enfocado()).toBe('viaje-ingreso');
  });

  it('con algo ya en el foco, igual lo lleva a «Lo que cobraste»; borrar los dos campos trae el bloque y se puede elegir otro', async () => {
    await mount();
    await click(botonesDeRecorrido()[0]);
    await typeById('viaje-origen', '');
    await typeById('viaje-destino', '');
    await act(async () => byId('viaje-origen')!.focus());
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
    await click(botonesDeRecorrido()[2]);
    expect(valor('viaje-origen')).toBe('Puerto Sur');
    expect(valor('viaje-destino')).toBe('Ciudad Norte');
    expect(enfocado()).toBe('viaje-ingreso');
  });

  it('completa la grafía del viaje más reciente, sin los espacios de los costados', async () => {
    respuestaDeRecientes = () => ok([reciente('  Villa ejemplo ', ' CAMPO Modelo  '), reciente('Villa Ejemplo', 'Campo Modelo')]);
    await mount();
    await click(botonesDeRecorrido()[0]);
    expect(valor('viaje-origen')).toBe('Villa ejemplo');
    expect(valor('viaje-destino')).toBe('CAMPO Modelo');
  });

  it('lo que se manda a la base es lo mismo que escribiéndolo a mano', async () => {
    await mount();
    await click(botonesDeRecorrido()[0]);
    await typeById('viaje-ingreso', '1000');
    await guardar();
    const tocado = rpcArgs(crearCalls()[0]!);
    expect(tocado).toStrictEqual({
      p_client_ref: tocado.p_client_ref,
      p_fecha: HOY,
      p_origen: 'Ciudad Norte',
      p_destino: 'Puerto Sur',
      p_camion_id: null,
      p_km_inicial: null,
      p_km_final: null,
      p_km_recorridos: null,
      p_observaciones: null,
      p_ingreso: 1000,
      p_entregas: [],
    });

    await act(async () => root.unmount());
    container.remove();
    queryClient.clear();
    h.calls.length = 0;
    await mount();
    await typeById('viaje-origen', 'Ciudad Norte');
    await typeById('viaje-destino', 'Puerto Sur');
    await typeById('viaje-ingreso', '1000');
    await guardar();
    const escrito = rpcArgs(crearCalls()[0]!);
    expect({ ...escrito, p_client_ref: null }).toStrictEqual({ ...tocado, p_client_ref: null });
  });
});

// ---------------------------------------------------------------------------
// Sin datos
// ---------------------------------------------------------------------------
describe('«Repetir un recorrido»: sin nada para ofrecer no se muestra nada ni se traba nada', () => {
  /** Ni el grupo, ni un mensaje, ni un esqueleto: después de Origen y Destino viene directo lo de siempre (sin camiones, el cobro). */
  const expectNada = () => {
    expect(grupo()).toBeNull();
    expect(bodyText()).not.toMatch(/recorrido|No pudimos|Sin conexión|Reintentar/i);
    expect(document.querySelector('.animate-pulse')).toBeNull();
    const despuesDeLosLugares = byId('viaje-destino')!.closest('.grid')!.nextElementSibling!;
    expect(despuesDeLosLugares.contains(byId('viaje-ingreso'))).toBe(true);
  };
  const guardaIgual = async () => {
    await typeById('viaje-origen', 'Ciudad Norte');
    await typeById('viaje-destino', 'Puerto Sur');
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    expect(byId('detalle-del-viaje')).not.toBeNull();
  };

  it('sin viajes', async () => {
    respuestaDeRecientes = () => ok([]);
    await mount();
    expectNada();
    await guardaIgual();
  });

  it('solo viajes incompletos', async () => {
    respuestaDeRecientes = () => ok([reciente('', 'Puerto Sur')]);
    await mount();
    expectNada();
    expect(document.querySelector('fieldset')).toBeNull();
  });

  it('cargando', async () => {
    respuestaDeRecientes = () => new Promise<Resp>(() => {});
    await mount();
    expectNada();
    await guardaIgual();
  });

  it('con error', async () => {
    respuestaDeRecientes = () => sinRed();
    await mount();
    expectNada();
    await guardaIgual();
  });

  it('con error y, al volver a pedirlos, llegan: recién ahí aparecen', async () => {
    respuestaDeRecientes = () => sinRed();
    await mount();
    expectNada();
    respuestaDeRecientes = () => ok(TRES());
    await refrescar();
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
  });

  it('si llegan cuando ya se está escribiendo, no aparecen; al borrar lo escrito, sí', async () => {
    const { promesa, responder } = respuestaPendiente();
    respuestaDeRecientes = () => promesa;
    await mount();
    const origen = byId<HTMLInputElement>('viaje-origen')!;
    await act(async () => origen.focus());
    await typeById('viaje-origen', 'Vi');
    await responder(ok(TRES()));
    expect(grupo()).toBeNull();
    expect(document.activeElement).toBe(origen);
    await typeById('viaje-origen', '');
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
  });

  it('si llegan con el foco en Origen (todavía vacío), aparecen sin soltar el campo', async () => {
    const { promesa, responder } = respuestaPendiente();
    respuestaDeRecientes = () => promesa;
    await mount();
    const origen = byId<HTMLInputElement>('viaje-origen')!;
    await act(async () => origen.focus());
    await responder(ok(TRES()));
    expect(grupo()).not.toBeNull();
    expect(document.activeElement).toBe(origen);
    expect(centrados).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// La lista no cambia bajo el dedo
// ---------------------------------------------------------------------------
describe('«Repetir un recorrido»: la lista queda fija mientras vive el formulario', () => {
  const OTROS = () => [reciente('Paraje Ejemplo', 'Campo Modelo')];
  const VIEJOS = () => [reciente('Camino Viejo', 'Puerto Sur')];

  it('un refresco posterior con otros viajes no la cambia', async () => {
    await mount();
    respuestaDeRecientes = () => ok(OTROS());
    await refrescar();
    expect(recientesCalls()).toHaveLength(2); // el refresco ocurrió
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
  });

  it('tampoco desaparece mientras se refresca, ni si ese refresco falla', async () => {
    await mount();
    const { promesa, responder } = respuestaPendiente();
    respuestaDeRecientes = () => promesa;
    await act(async () => {
      void queryClient.refetchQueries({ queryKey: viajesKeys.recientes('tenant-a') });
    });
    await settle(4);
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
    await responder(sinRed());
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
  });

  it('cambiada la lista mientras estaba oculta, al volver es la misma', async () => {
    await mount();
    await typeById('viaje-origen', 'V');
    respuestaDeRecientes = () => ok(OTROS());
    await refrescar();
    await typeById('viaje-origen', '');
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
  });

  it('un guardado que falla marca viejos los recientes y los vuelve a pedir: la lista no cambia', async () => {
    await mount();
    await click(botonesDeRecorrido()[0]);
    respuestaDeCrear = () => sinRed();
    respuestaDeRecientes = () => ok(OTROS());
    await guardar();
    expect(recientesCalls()).toHaveLength(2);
    await typeById('viaje-origen', '');
    await typeById('viaje-destino', '');
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
  });

  it('si lo primero que llega es una lista vacía, queda así', async () => {
    respuestaDeRecientes = () => ok([]);
    await mount();
    respuestaDeRecientes = () => ok(TRES());
    await refrescar();
    expect(recientesCalls()).toHaveLength(2);
    expect(grupo()).toBeNull();
  });

  it('con caché vieja que se está refrescando: ni la muestra ni la fija; muestra lo nuevo', async () => {
    await cacheVieja(VIEJOS());
    const { promesa, responder } = respuestaPendiente();
    respuestaDeRecientes = () => promesa;
    await mount();
    expect(recientesCalls()).toHaveLength(1);
    expect(grupo()).toBeNull();
    expect(bodyText()).not.toContain('Camino Viejo');
    await responder(ok(TRES()));
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
  });

  it('al abrir otro viaje nuevo justo después de guardar uno: no muestra la lista de antes mientras se refresca; después, con el nuevo', async () => {
    await mount();
    await typeById('viaje-origen', 'Paraje Ejemplo');
    await typeById('viaje-destino', 'Campo Modelo');
    // El guardado marca viejos los recientes y los vuelve a pedir: ese pedido queda en el aire.
    const primero = respuestaPendiente();
    respuestaDeRecientes = () => primero.promesa;
    await guardar();
    expect(byId('detalle-del-viaje')).not.toBeNull();

    const segundo = respuestaPendiente();
    respuestaDeRecientes = () => segundo.promesa;
    await click([...document.querySelectorAll('a')].find((a) => a.textContent === 'Otro viaje'));
    expect(byId('viaje-origen')).not.toBeNull();
    expect(grupo()).toBeNull();
    await segundo.responder(ok([reciente('Paraje Ejemplo', 'Campo Modelo'), ...TRES()]));
    expect(ofrecidos()).toEqual(['Paraje Ejemplo a Campo Modelo', ...TEXTOS_DE_TRES.slice(0, 2)]);
  });

  it('con caché vieja y el refresco que falla, valen los datos viejos', async () => {
    await cacheVieja(VIEJOS());
    respuestaDeRecientes = () => sinRed();
    await mount();
    expect(recientesCalls()).toHaveLength(1);
    expect(ofrecidos()).toEqual(['Camino Viejo a Puerto Sur']);
    expect(bodyText()).not.toMatch(/No pudimos|Reintentar/);
  });

  it('con caché fresca (recién pedida) se muestra de entrada, sin volver a pedirla', async () => {
    queryClient.setQueryData(viajesKeys.recientes('tenant-a'), VIEJOS());
    await mount();
    expect(recientesCalls()).toHaveLength(0);
    expect(ofrecidos()).toEqual(['Camino Viejo a Puerto Sur']);
  });

  it('sin señal con caché vieja: el refresco queda en pausa y no se muestra; al volver la señal llega lo nuevo', async () => {
    await mount('/antes');
    await cacheVieja(VIEJOS());
    await act(async () => onlineManager.setOnline(false));
    await click(document.querySelector<HTMLAnchorElement>('a[href="/viajes/nuevo"]'));
    expect(byId('viaje-origen')).not.toBeNull();
    expect(recientesCalls()).toHaveLength(0);
    expect(grupo()).toBeNull();
    await act(async () => onlineManager.setOnline(true));
    await settle(6);
    expect(ofrecidos()).toEqual(TEXTOS_DE_TRES);
  });
});

// ---------------------------------------------------------------------------
// Al editar no existe
// ---------------------------------------------------------------------------
describe('«Repetir un recorrido»: al editar un viaje no existe', () => {
  const EDITAR = `/viajes/${VIAJE_ID}/editar`;

  it('no se pide la consulta ni se muestra, tampoco vaciando origen y destino', async () => {
    await mount(EDITAR);
    expect(valor('viaje-origen')).toBe('Paraje Ejemplo');
    await typeById('viaje-origen', '');
    await typeById('viaje-destino', '');
    await settle(4);
    expect(grupo()).toBeNull();
    expect(recientesCalls()).toHaveLength(0);
  });

  it('ni siquiera con los recientes ya en la caché', async () => {
    queryClient.setQueryData(viajesKeys.recientes('tenant-a'), TRES());
    await mount(EDITAR);
    await typeById('viaje-origen', '');
    await typeById('viaje-destino', '');
    expect(grupo()).toBeNull();
    expect(bodyText()).not.toContain('Repetir un recorrido');
    expect(recientesCalls()).toHaveLength(0);
  });
});
