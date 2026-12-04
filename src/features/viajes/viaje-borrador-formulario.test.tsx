import { Fragment, StrictMode, act, useMemo, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter, Route, Routes, useLocation, type InitialEntry } from 'react-router';
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El borrador de «Nuevo viaje» de punta a punta: la pantalla real, los hooks reales, el escritor real y `localStorage`. Solo Supabase es
// de mentira: una «base» en memoria que guarda los viajes con su `client_ref` (una clave repetida contesta `creado = false`, como la
// función real) y contesta la consulta por claves. Sirve para simular la respuesta perdida, el pedido que nunca llega y la señal caída.
// Todos los datos son inventados.
type Op = { m: string; args: unknown[] };
type Call = { target: string; ops: Op[] };

const h = vi.hoisted(() => {
  const calls: Array<{ target: string; ops: Array<{ m: string; args: unknown[] }> }> = [];
  const state = { responder: null as null | ((call: { target: string; ops: Array<{ m: string; args: unknown[] }> }) => unknown) };
  function builder(target: string, firstOp?: { m: string; args: unknown[] }) {
    const call = { target, ops: firstOp ? [firstOp] : ([] as Array<{ m: string; args: unknown[] }>) };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {};
    for (const m of ['select', 'update', 'insert', 'delete', 'eq', 'neq', 'is', 'in', 'not', 'abortSignal', 'order', 'limit', 'gte', 'lt', 'maybeSingle', 'single']) {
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

import { RequireMember } from '@/app/guards';
import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import { borrarTodosLosBorradores } from '@/features/borrador/borrador-limpieza';
import { DEMORA_GUARDADO_MS, crearEscritorDeBorrador } from '@/features/borrador/borrador-escritor';
import { VIGENCIA_BORRADOR_MS, claveDeBorrador, type Borrador } from '@/features/borrador/borrador-sobre';
import { camionesKeys } from '@/features/camiones/camiones-keys';
import { clientesKeys } from '@/features/clientes/clientes-keys';
import { MemberProvider } from '@/features/member/member-provider';
import type { BorradorEnElViaje } from '@/features/viajes/use-borrador-del-viaje';
import { BORRADOR_DE_VIAJE, type DatosDelBorradorDeViaje } from '@/features/viajes/viaje-borrador';
import * as textos from '@/features/viajes/viaje-borrador-textos';
import { ViajeFormPage } from '@/features/viajes/viaje-form-page';
import { ViajeFormulario } from '@/features/viajes/viaje-formulario';
import type { ViajeDetalle } from '@/features/viajes/viajes-api';
import { NETWORK_SAVE_ERROR_MESSAGE } from '@/lib/data-errors';
import { todayLocal } from '@/lib/dates';
import { queryClient } from '@/lib/query-client';

// ---------------------------------------------------------------------------
// Datos inventados
// ---------------------------------------------------------------------------

const uuid = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const USUARIO = uuid(1);
const CUENTA = uuid(2);
const CLIENTE_1 = uuid(11);
const CLIENTE_2 = uuid(12);
const CLIENTE_3 = uuid(13);
const CLIENTES_BASE = [
  { id: CLIENTE_1, nombre: 'Cliente Uno' },
  { id: CLIENTE_2, nombre: 'Cliente Dos' },
  { id: CLIENTE_3, nombre: 'Cliente Tres' },
];
type CamionFalso = { id: string; patente: string; marca: null; modelo: null; anio: null; activa: boolean };
const camion = (n: number, patente: string, activa = true): CamionFalso => ({ id: uuid(n), patente, marca: null, modelo: null, anio: null, activa });
const CAMION_A = camion(21, 'AA000AA');
const CAMION_B = camion(22, 'BB000BB');
const CAMION_C = camion(23, 'CC000CC');
type ViajeFalso = { id: string; fecha: string; origen: string; destino: string; camion_id: string | null };
const RECIENTE_1: ViajeFalso = { id: uuid(31), fecha: '2026-11-20', origen: 'Villa Este', destino: 'Monte Oeste', camion_id: null };
const VIAJE_EXISTENTE = uuid(41);

// ---------------------------------------------------------------------------
// La base de mentira
// ---------------------------------------------------------------------------

type Fila = { id: string; client_ref: string; fecha: string; origen?: unknown; destino?: unknown; ingreso?: unknown; camion_id?: unknown; entregas?: unknown };
type Resp = { data: unknown; error: { message: string; code: string; details?: string; hint?: string } | null; status: number };
const ok = (data: unknown): Resp => ({ data, error: null, status: 200 });
const sinRed = (): Resp => ({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, status: 0 });
const falloDelServidor = (): Resp => ({ data: null, error: { code: '42501', message: 'permission denied for table viajes', details: '', hint: '' }, status: 403 });
/** La función de la base no inserta nada: uno de los clientes no existe (23503, sin nombrar ningún constraint, como la función real). */
const clienteInexistente = (): Resp => ({ data: null, error: { code: '23503', message: 'insert or update violates foreign key constraint', details: '', hint: '' }, status: 409 });

const base = {
  filas: [] as Fila[],
  clientes: CLIENTES_BASE as Array<{ id: string; nombre: string }>,
  camiones: [] as CamionFalso[],
  activo: null as string | null,
  recientes: [] as ViajeFalso[],
  /** Cómo responde cada alta, en orden; sin más, se guarda bien. */
  inserts: [] as Array<'bien' | 'respuesta-perdida' | 'nunca-llego' | 'ya-existia' | 'espera' | 'espera-y-falla' | 'cliente-inexistente'>,
  /** Mientras esté, la consulta por claves falla de red. */
  consultaCaida: false,
  /** Mientras esté, la consulta por claves contesta un error del servidor (con un texto que NO tiene que verse). */
  consultaConError: false,
  /** Cómo responde cada consulta por claves, en orden; sin más, al momento. «espera» la deja colgada hasta `soltarConsulta()`. */
  consultas: [] as Array<'bien' | 'espera'>,
  soltarConsulta: null as null | (() => void),
  clientesCaidos: false,
  /** Mientras esté, la lista de clientes queda colgada hasta `soltarClientes()`. */
  clientesEnEspera: false,
  pendientesDeClientes: [] as Array<() => void>,
  /** Lo que se ve en `localStorage` en el momento en que llega cada alta. */
  borradorAlInsertar: [] as Array<string | null>,
  soltar: null as null | (() => void),
};

const clave = () => claveDeBorrador(USUARIO, 'viaje');
const guardado = () => localStorage.getItem(clave());
const guardadoSiSePuede = () => {
  try {
    return guardado();
  } catch {
    return null;
  }
};
type Sobre = {
  id: string;
  guardadoEn: number;
  pestana: string;
  clave: string;
  clavesPorCategoria: Array<[string, string]>;
  intentadas: string[];
  datos: DatosDelBorradorDeViaje;
};
const sobre = () => JSON.parse(guardado()!) as Sobre;

function responder(call: Call): unknown {
  const op = (m: string) => call.ops.find((o) => o.m === m);
  if (call.target === 'miembros') {
    return ok({ rol: 'admin', tema: 'dark', color_acento: '#F59E0B', transportista_id: CUENTA, camion_activo_id: base.activo, transportistas: { nombre: 'Transportes Ejemplo' } });
  }
  if (call.target === 'camiones') return ok(base.camiones);
  if (call.target === 'clientes') {
    if (base.clientesCaidos) return sinRed();
    if (base.clientesEnEspera) {
      return new Promise((resolve) => {
        base.pendientesDeClientes.push(() => resolve(ok(base.clientes)));
      });
    }
    return ok(base.clientes);
  }
  if (call.target === 'viajes') {
    if (op('in')) {
      const [columna, refs] = op('in')!.args as [string, string[]];
      expect(columna).toBe('client_ref');
      const contestar = () => {
        if (base.consultaCaida) return sinRed();
        if (base.consultaConError) return falloDelServidor();
        return ok(base.filas.filter((fila) => refs.includes(fila.client_ref)).map((fila) => ({ id: fila.id, fecha: fila.fecha })));
      };
      if (base.consultas.shift() === 'espera') {
        return new Promise((resolve) => {
          base.soltarConsulta = () => resolve(contestar());
        });
      }
      return contestar();
    }
    if (op('limit')) return ok(base.recientes);
    return ok(null);
  }
  if (call.target === 'rpc:crear_viaje_con_entregas') {
    const args = call.ops[0]!.args[0] as Record<string, unknown>;
    base.borradorAlInsertar.push(guardadoSiSePuede());
    const como = base.inserts.shift() ?? 'bien';
    if (como === 'nunca-llego') return sinRed();
    if (como === 'cliente-inexistente') return clienteInexistente();
    const guardar = (): Resp => {
      const existente = base.filas.find((fila) => fila.client_ref === args.p_client_ref);
      if (existente) return ok([{ viaje_id: existente.id, creado: false }]);
      if (como === 'ya-existia') return ok([{ viaje_id: VIAJE_EXISTENTE, creado: false }]);
      const id = uuid(1000 + base.filas.length);
      base.filas.push({
        id,
        client_ref: args.p_client_ref as string,
        fecha: args.p_fecha as string,
        origen: args.p_origen,
        destino: args.p_destino,
        ingreso: args.p_ingreso,
        camion_id: args.p_camion_id,
        entregas: args.p_entregas,
      });
      return ok([{ viaje_id: id, creado: true }]);
    };
    if (como === 'espera') {
      return new Promise((resolve) => {
        base.soltar = () => resolve(guardar());
      });
    }
    if (como === 'espera-y-falla') {
      return new Promise((resolve) => {
        base.soltar = () => resolve(sinRed());
      });
    }
    const respuesta = guardar();
    return como === 'respuesta-perdida' ? sinRed() : respuesta;
  }
  if (call.target === 'rpc:actualizar_viaje_con_entregas') return ok(null);
  throw new Error(`pedido inesperado: ${call.target} ${call.ops.map((o) => o.m).join('.')}`);
}

const callsTo = (target: string) => h.calls.filter((c) => c.target === target);
const crearCalls = () => callsTo('rpc:crear_viaje_con_entregas');
const actualizarCalls = () => callsTo('rpc:actualizar_viaje_con_entregas');
const consultas = () => callsTo('viajes').filter((c) => c.ops.some((o) => o.m === 'in'));
const refsConsultadas = (call: Call) => call.ops.find((o) => o.m === 'in')!.args[1] as string[];
const rpcArgs = (call: Call) => call.ops.find((o) => o.m === 'rpc')!.args[0] as Record<string, unknown>;

// ---------------------------------------------------------------------------
// La pantalla
// ---------------------------------------------------------------------------

function AuthHarness({ children }: { children: ReactNode }) {
  const value = useMemo<AuthContextValue>(
    () => ({
      session: { access_token: 't' } as never,
      user: { id: USUARIO, email: 'persona@correo.test' } as never,
      status: 'ready',
      signOut: async () => ({ ok: true }),
    }),
    [],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function ListaProbe() {
  const location = useLocation();
  const state = (location.state as { aviso?: string } | null) ?? {};
  return (
    <div id="lista" data-aviso={state.aviso ?? ''} data-search={location.search}>
      lista
    </div>
  );
}
function DetalleProbe() {
  const location = useLocation();
  const state = (location.state as { aviso?: string; volver?: string } | null) ?? {};
  return (
    <div id="detalle" data-path={location.pathname} data-aviso={state.aviso ?? ''} data-volver={state.volver ?? ''}>
      detalle
    </div>
  );
}

let root: Root | null = null;
let container: HTMLElement | null = null;
let errorSpy: ReturnType<typeof vi.spyOn>;
let logSpies: Array<ReturnType<typeof vi.spyOn>> = [];

async function settle(veces = 6) {
  for (let i = 0; i < veces; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** La ruta de una pantalla puesta a mano (`abrir(RUTA_DE_PRUEBA, { pantalla })`): para mostrar un componente con props que la app real no le pasa. */
const RUTA_DE_PRUEBA = '/pantalla-de-prueba';

async function abrir(entry: InitialEntry = '/viajes/nuevo', { estricto = false, pantalla = null as ReactNode } = {}) {
  const Modo = estricto ? StrictMode : Fragment;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <Modo>
        <QueryClientProvider client={queryClient}>
          <AuthHarness>
            <MemberProvider>
              <MemoryRouter initialEntries={[entry]}>
                <Link id="irse" to="/otra" aria-label="irse" />
                <Link id="volver-a-nuevo" to="/viajes/nuevo" aria-label="volver" />
                <RequireMember>
                  <Routes>
                    <Route path="/viajes/nuevo" element={<ViajeFormPage modo="nuevo" />} />
                    <Route path="/viajes/:id/editar" element={<ViajeFormPage modo="editar" />} />
                    <Route path="/viajes/:id" element={<DetalleProbe />} />
                    <Route path="/viajes" element={<ListaProbe />} />
                    <Route path="/otra" element={<div id="otra">otra</div>} />
                    {pantalla === null ? null : <Route path={RUTA_DE_PRUEBA} element={pantalla} />}
                  </Routes>
                </RequireMember>
              </MemoryRouter>
            </MemberProvider>
          </AuthHarness>
        </QueryClientProvider>
      </Modo>,
    );
  });
  await settle(10);
}

/** «Cerrar la app»: se desmonta todo y se vacía la caché; `localStorage` queda. */
async function cerrarLaApp() {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  root = null;
  container = null;
  queryClient.clear();
  h.calls.length = 0;
}

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
const texto = () => document.body.textContent ?? '';
const botones = () => [...document.querySelectorAll<HTMLButtonElement>('button')];
const boton = (rotulo: string) => botones().find((b) => b.textContent?.trim() === rotulo);
const titulo = () => document.querySelector('section h2')?.textContent ?? '';
const aviso = () => byId('viaje-recuperado')?.textContent ?? '';
/** ¿Está la pregunta de «Tienes un viaje sin guardar»? (el título de la sección de Entregas del formulario no cuenta). */
const haySinGuardar = () => boton('Seguir') !== undefined;
const origen = () => byId<HTMLInputElement>('viaje-origen')!;
const destino = () => byId<HTMLInputElement>('viaje-destino')!;
const ingreso = () => byId<HTMLInputElement>('viaje-ingreso')!;
const selectsDeClientes = () => [...document.querySelectorAll<HTMLSelectElement>('select[id^="entrega-"][id$="-cliente"]')];
const incidencias = () => [...document.querySelectorAll<HTMLTextAreaElement>('textarea[id^="entrega-"][id$="-incidencias"]')];
const botonDeGuardar = () => botones().find((b) => b.type === 'submit' && /^(Guardar|Guardando)/.test((b.textContent ?? '').trim()));
/** Los textos con dinero usan el espacio que no corta línea. */
const plata = (valor: string) => valor.replace(' ', ' ');

async function click(el: HTMLElement | null | undefined) {
  if (!el) throw new Error('no se encontró el elemento a tocar');
  await act(async () => {
    el.click();
  });
  await settle();
}
async function escribir(el: HTMLInputElement | HTMLTextAreaElement | null, valor: string) {
  if (!el) throw new Error('no se encontró el campo');
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function elegirEnLista(el: HTMLSelectElement | null, valor: string) {
  if (!el) throw new Error('no se encontró la lista');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, valor);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}
const guardar = async () => {
  await click(botonDeGuardar());
};
const reintentar = () => click(boton('Reintentar'));
/** El celular guarda lo pendiente cuando la página se va. */
async function ocultar() {
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'));
  });
}
async function agregarEntrega() {
  await click(byId('viaje-entregas-agregar'));
}
/** Un viaje mínimo listo para guardar. */
async function unViaje(de = 'Ciudad Norte', a = 'Puerto Sur') {
  await escribir(origen(), de);
  await escribir(destino(), a);
}
/** Un viaje con una entrega a un cliente. */
async function unViajeConEntrega(clienteId = CLIENTE_1) {
  await unViaje();
  await agregarEntrega();
  await elegirEnLista(selectsDeClientes()[0]!, clienteId);
}

/** Un borrador puesto a mano (con el escritor real), como lo habría dejado otra vez de la app. */
function dejarBorrador(
  datos: Partial<DatosDelBorradorDeViaje> = {},
  { intentadas = [], unica = uuid(900) }: { intentadas?: string[]; unica?: string } = {},
) {
  const completos: DatosDelBorradorDeViaje = {
    fecha: todayLocal(),
    eligioFecha: false,
    origen: 'Ciudad Norte',
    destino: 'Puerto Sur',
    camionId: '',
    ingreso: '',
    kmModo: 'recorridos',
    kmInicial: '',
    kmFinal: '',
    kmRecorridos: '',
    observaciones: '',
    entregas: [],
    ...datos,
  };
  const escritor = crearEscritorDeBorrador({
    definicion: BORRADOR_DE_VIAJE,
    userId: USUARIO,
    transportistaId: CUENTA,
    leerContenido: () => ({ hayAlgo: true, claves: { unica, porCategoria: new Map() }, datos: completos }),
  });
  if (intentadas.length > 0) expect(escritor.antesDeEnviar(intentadas)).toBe('anotado');
  else {
    escritor.guardarLuego();
    escritor.flush();
  }
  expect(guardado()).not.toBeNull();
}
/** El borrador de una entrega a un cliente, listo para guardar. */
const dejarConEntrega = (extra: Partial<DatosDelBorradorDeViaje> = {}, claves: Parameters<typeof dejarBorrador>[1] = {}) =>
  dejarBorrador({ entregas: [{ clienteId: CLIENTE_1, incidencias: '' }], ...extra }, claves);
/** Otra ventana toma lo guardado. */
function otraVentana() {
  let tomado: Borrador<DatosDelBorradorDeViaje> | null = null;
  const escritor = crearEscritorDeBorrador({
    definicion: BORRADOR_DE_VIAJE,
    userId: USUARIO,
    transportistaId: CUENTA,
    leerContenido: () => (tomado ? { hayAlgo: true, claves: tomado.claves, datos: tomado.datos } : null),
  });
  tomado = escritor.tomar(sobre().id);
  expect(tomado).not.toBeNull();
  return escritor;
}
async function soltar(que: 'soltar' | 'soltarConsulta') {
  expect(base[que]).not.toBeNull();
  await act(async () => base[que]!());
  await settle();
}
async function soltarClientes() {
  base.clientesEnEspera = false;
  await act(async () => {
    for (const soltarUno of base.pendientesDeClientes.splice(0)) soltarUno();
  });
  await settle();
}
/** El envío forzado (Enter en un campo): no depende de que el botón esté apagado. */
async function forzarEnvio() {
  await act(async () => {
    document.querySelector('form')!.requestSubmit();
  });
  await settle();
}

beforeEach(() => {
  h.calls.length = 0;
  h.state.responder = responder as never;
  Object.assign(base, {
    filas: [],
    clientes: CLIENTES_BASE,
    camiones: [],
    activo: null,
    recientes: [],
    inserts: [],
    consultaCaida: false,
    consultaConError: false,
    consultas: [],
    soltarConsulta: null,
    clientesCaidos: false,
    clientesEnEspera: false,
    pendientesDeClientes: [],
    borradorAlInsertar: [],
    soltar: null,
  });
  localStorage.clear();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  logSpies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'info'), vi.spyOn(console, 'debug')];
  for (const espia of logSpies) espia.mockImplementation(() => {});
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollTo = (() => {}) as never;
  Element.prototype.scrollIntoView = (() => {}) as never;
});

afterEach(async () => {
  await cerrarLaApp();
  vi.restoreAllMocks();
});
afterEach(() => {
  expect(errorSpy.mock.calls.map((c: unknown[]) => String(c[0]))).toEqual([]);
  // Ni un registro con contenido: la app no escribe nada de lo anotado en la consola.
  for (const espia of logSpies) expect(espia.mock.calls).toEqual([]);
});

// ---------------------------------------------------------------------------
// Escribir
// ---------------------------------------------------------------------------

describe('qué se guarda y cuándo', () => {
  it('abrir y no tocar nada no guarda nada, tampoco con el camión precompletado', async () => {
    base.camiones = [CAMION_A, CAMION_B];
    base.activo = CAMION_B.id;
    await abrir();
    expect(byId('viaje-camion-linea')!.textContent).toContain('BB 000 BB');
    await ocultar();
    expect(guardado()).toBeNull();
    await cerrarLaApp();
    expect(guardado()).toBeNull();
  });

  it('se guarda lo escrito, solo con las claves permitidas: sin etiquetas, nombres, patentes ni el estado de navegación', async () => {
    base.camiones = [CAMION_A, CAMION_B];
    base.activo = CAMION_B.id;
    await abrir({ pathname: '/viajes/nuevo', state: { volver: '?mes=2026-03', desdeViaje: { id: uuid(77) } } });
    await unViajeConEntrega();
    await escribir(ingreso(), '150000');
    await click(botones().find((b) => b.textContent?.includes('Agregar kilómetros')));
    await escribir(byId<HTMLInputElement>('viaje-km-recorridos'), '450');
    await click(botones().find((b) => b.textContent?.includes('Agregar nota')));
    await escribir(byId<HTMLTextAreaElement>('viaje-observaciones'), 'Llovió todo el camino');
    await ocultar();
    const crudo = guardado()!;
    expect(Object.keys(JSON.parse(crudo)).sort()).toEqual(
      ['v', 'userId', 'transportistaId', 'guardadoEn', 'id', 'pestana', 'clave', 'clavesPorCategoria', 'intentadas', 'datos'].sort(),
    );
    const { datos, intentadas, clavesPorCategoria } = sobre();
    expect(Object.keys(datos)).toEqual([
      'fecha', 'eligioFecha', 'origen', 'destino', 'camionId', 'ingreso', 'kmModo', 'kmInicial', 'kmFinal', 'kmRecorridos', 'observaciones', 'entregas',
    ]);
    expect(Object.keys(datos.entregas[0]!)).toEqual(['clienteId', 'incidencias']);
    expect(datos).toMatchObject({
      origen: 'Ciudad Norte',
      destino: 'Puerto Sur',
      camionId: CAMION_B.id,
      kmModo: 'recorridos',
      kmRecorridos: '450',
      observaciones: 'Llovió todo el camino',
      eligioFecha: false,
      entregas: [{ clienteId: CLIENTE_1, incidencias: '' }],
    });
    expect(intentadas).toEqual([]);
    expect(clavesPorCategoria).toEqual([]);
    for (const prohibido of ['BB000BB', 'BB 000 BB', 'Cliente Uno', 'volver', 'desdeViaje', 'persona@correo.test', 'Transportes Ejemplo', '2026-03']) {
      expect(crudo).not.toContain(prohibido);
    }
  });

  it('un solo camión activo (se asigna solo): se guarda el que se ve', async () => {
    base.camiones = [CAMION_A];
    await abrir();
    await unViaje();
    await ocultar();
    expect(sobre().datos.camionId).toBe(CAMION_A.id);
  });

  it('se guarda diferido (no en cada tecla) y de todos modos al irse la página', async () => {
    await abrir();
    await escribir(origen(), 'Ciudad Norte');
    expect(guardado()).toBeNull();
    await act(async () => {
      await new Promise((r) => setTimeout(r, DEMORA_GUARDADO_MS + 80));
    });
    expect(sobre().datos.origen).toBe('Ciudad Norte');
    await escribir(destino(), 'Puerto Sur');
    await ocultar();
    expect(sobre().datos.destino).toBe('Puerto Sur');
  });

  it('la clave que se anota es la misma que después se manda', async () => {
    await abrir();
    await unViaje();
    await ocultar();
    const claveGuardada = sobre().clave;
    expect(claveGuardada).toMatch(/^[0-9a-f-]{36}$/);
    await guardar();
    expect(rpcArgs(crearCalls()[0]!).p_client_ref).toBe(claveGuardada);
  });

  it('antes de mandar, lo guardado ya dice qué clave se intenta; al guardar bien se borra y se abre el viaje', async () => {
    await abrir();
    await unViaje();
    await guardar();
    const alMandar = JSON.parse(base.borradorAlInsertar[0]!) as Sobre;
    expect(alMandar.intentadas).toEqual([rpcArgs(crearCalls()[0]!).p_client_ref]);
    expect(alMandar.intentadas).toEqual([alMandar.clave]);
    expect(byId('detalle')!.dataset.aviso).toBe('viaje-guardado');
    expect(byId('detalle')!.dataset.path).toBe(`/viajes/${base.filas[0]!.id}`);
    expect(guardado()).toBeNull();
    // Un viaje nuevo no consulta antes de mandar.
    expect(consultas()).toHaveLength(0);
  });

  it('cambiar la fecha cuenta como escrito; volver a la que venía puesta, no', async () => {
    await abrir();
    await click(botones().find((b) => b.getAttribute('aria-label') === 'Cambiar la fecha'));
    await escribir(byId<HTMLInputElement>('viaje-fecha'), '2026-01-02');
    await ocultar();
    expect(sobre().datos).toMatchObject({ fecha: '2026-01-02', eligioFecha: true });
    await escribir(byId<HTMLInputElement>('viaje-fecha'), todayLocal());
    await ocultar();
    expect(guardado()).toBeNull();
  });

  it('una fecha borrada se guarda vacía (y el borrador se puede volver a leer)', async () => {
    await abrir();
    await click(botones().find((b) => b.getAttribute('aria-label') === 'Cambiar la fecha'));
    await escribir(byId<HTMLInputElement>('viaje-fecha'), '');
    await ocultar();
    expect(sobre().datos.fecha).toBe('');
    await cerrarLaApp();
    await abrir();
    expect(titulo()).toContain('Tienes un viaje sin guardar');
    expect(texto()).toContain('sin fecha');
  });

  it('agregar una entrega cuenta como escrito aunque no tenga cliente; quitarla otra vez, no', async () => {
    await abrir();
    await agregarEntrega();
    await ocultar();
    expect(sobre().datos.entregas).toEqual([{ clienteId: '', incidencias: '' }]);
    await click(botones().find((b) => b.getAttribute('aria-label') === 'Quitar entrega 1'));
    await ocultar();
    expect(guardado()).toBeNull();
  });

  it('cambiar la forma de anotar los kilómetros sin anotar nada no cuenta', async () => {
    await abrir();
    await click(botones().find((b) => b.textContent?.includes('Agregar kilómetros')));
    await click(botones().find((b) => b.textContent?.includes('Anotar los del tablero')));
    await ocultar();
    expect(guardado()).toBeNull();
  });

  it('un cliente que se está creando en línea no se guarda: solo sus ids, nunca el nombre escrito', async () => {
    await abrir();
    await agregarEntrega();
    await click(botones().find((b) => b.textContent?.includes('Nuevo cliente')));
    await escribir(document.querySelector<HTMLInputElement>('input[id$="-cliente-nuevo-nombre"]'), 'Transportes Inventados');
    await ocultar();
    expect(guardado()).not.toContain('Transportes Inventados');
    expect(sobre().datos.entregas).toEqual([{ clienteId: '', incidencias: '' }]);
  });

  it('salir enseguida (antes del guardado diferido) lo conserva', async () => {
    await abrir();
    await escribir(origen(), 'Ciudad Norte');
    await click(byId('irse'));
    expect(byId('otra')).not.toBeNull();
    expect(sobre().datos.origen).toBe('Ciudad Norte');
  });

  it('la clave recuperada se instala antes que cualquier guardado: lo que se escribe después sale con ella', async () => {
    dejarConEntrega({}, { unica: uuid(910) });
    await abrir();
    await click(boton('Seguir'));
    await escribir(origen(), 'Otro Origen');
    await ocultar();
    expect(sobre().clave).toBe(uuid(910));
    expect(sobre().datos.origen).toBe('Otro Origen');
  });
});

// ---------------------------------------------------------------------------
// La pregunta
// ---------------------------------------------------------------------------

describe('la pregunta al abrir con algo sin guardar', () => {
  it('reemplaza al formulario, dice cuándo, resume lo anotado sin nombres de clientes y toma el foco', async () => {
    dejarBorrador({
      origen: 'Ciudad Norte',
      destino: 'Puerto Sur',
      ingreso: '1.500',
      fecha: '2026-02-05',
      eligioFecha: true,
      entregas: [
        { clienteId: CLIENTE_1, incidencias: 'Faltó una caja' },
        { clienteId: CLIENTE_2, incidencias: '' },
      ],
    });
    await abrir();
    const hora = new Date(sobre().guardadoEn);
    const esperada = `${String(hora.getHours()).padStart(2, '0')}:${String(hora.getMinutes()).padStart(2, '0')}`;
    expect(titulo()).toBe(`Tienes un viaje sin guardar (de hoy a las ${esperada})`);
    expect(document.activeElement).toBe(document.querySelector('section h2'));
    const lineas = [...document.querySelectorAll('li')].map((li) => li.textContent);
    expect(lineas).toEqual([
      'Recorrido: Ciudad Norte → Puerto Sur',
      `Fecha: ${lineas[1]!.slice('Fecha: '.length)}`,
      `Lo que cobraste: ${plata('$ 1.500')}`,
      'Entregas: 2',
    ]);
    expect(lineas[1]).toContain('5 feb');
    expect(texto()).not.toContain('Cliente Uno');
    expect(texto()).not.toContain('Faltó una caja');
    expect(document.querySelector('form')).toBeNull();
    expect(boton('Seguir')!.className).toContain('min-h-14');
    expect(boton('Descartar')!.className).toContain('min-h-14');
  });

  it('mientras se decide no se escribe, y salir sin elegir lo deja igual', async () => {
    dejarConEntrega();
    const antes = guardado();
    await abrir();
    await ocultar();
    await click(byId('irse'));
    expect(guardado()).toBe(antes);
    await click(byId('volver-a-nuevo'));
    expect(titulo()).toContain('Tienes un viaje sin guardar');
    expect(crearCalls()).toHaveLength(0);
  });

  it('«Seguir» restaura todo, con el foco en el aviso, y abrir y salir sin cambios no renueva la hora', async () => {
    base.camiones = [CAMION_A, CAMION_B];
    base.activo = CAMION_A.id;
    dejarBorrador(
      {
        fecha: '2026-01-02',
        eligioFecha: true,
        origen: 'Ciudad Norte',
        destino: 'Puerto Sur',
        camionId: CAMION_B.id,
        ingreso: '150000',
        kmModo: 'inicial-final',
        kmInicial: '1000',
        kmFinal: '1450',
        observaciones: 'Llovió todo el camino',
        entregas: [
          { clienteId: CLIENTE_2, incidencias: 'Faltó una caja' },
          { clienteId: '', incidencias: '' },
          { clienteId: CLIENTE_2, incidencias: '' },
        ],
      },
      { unica: uuid(902) },
    );
    const antes = sobre();
    await abrir();
    await click(boton('Seguir'));
    expect(document.activeElement?.id).toBe('viaje-recuperado');
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(origen().value).toBe('Ciudad Norte');
    expect(destino().value).toBe('Puerto Sur');
    expect(ingreso().value).toBe('150000');
    expect(byId('viaje-fecha-linea')!.textContent).toContain('2 ene');
    // Lo recuperado se ve desplegado: el camión que se veía (no el activo), los km del tablero y la nota.
    expect(byId('viaje-camion-linea')!.textContent).toContain('BB 000 BB');
    expect(byId<HTMLInputElement>('viaje-km-inicial')!.value).toBe('1000');
    expect(byId<HTMLInputElement>('viaje-km-final')!.value).toBe('1450');
    expect(byId<HTMLTextAreaElement>('viaje-observaciones')!.value).toBe('Llovió todo el camino');
    // Las entregas, con el mismo cliente dos veces, la del medio sin cliente y lo escrito en problemas.
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_2, '', CLIENTE_2]);
    expect(incidencias().map((t) => t.value)).toEqual(['Faltó una caja']);
    expect(sobre().pestana).not.toBe(antes.pestana);
    await click(byId('irse'));
    const despues = sobre();
    expect(despues.guardadoEn).toBe(antes.guardadoEn);
    expect(despues.id).toBe(antes.id);
    expect(despues.clave).toBe(uuid(902));
  });

  it('lo que se sigue escribiendo se guarda con la clave recuperada', async () => {
    dejarConEntrega({}, { unica: uuid(903) });
    const antes = sobre();
    await abrir();
    await click(boton('Seguir'));
    await escribir(ingreso(), '900');
    await ocultar();
    expect(sobre().datos.ingreso).toBe('900');
    expect(sobre().clave).toBe(antes.clave);
  });

  it('«Seguir» usa lo que está guardado AHORA, no lo que se mostró', async () => {
    dejarConEntrega();
    await abrir();
    const cambiado = { ...sobre() };
    cambiado.datos.origen = 'Origen Cambiado';
    localStorage.setItem(clave(), JSON.stringify(cambiado));
    await click(boton('Seguir'));
    expect(origen().value).toBe('Origen Cambiado');
  });

  it('«Descartar» sin intentos borra en el acto y muestra el formulario vacío, con el foco en el origen', async () => {
    dejarConEntrega();
    await abrir();
    await click(boton('Descartar'));
    expect(guardado()).toBeNull();
    expect(origen().value).toBe('');
    expect(document.activeElement).toBe(origen());
    // El mismo escritor sigue guardando lo nuevo.
    await unViaje('Villa Este', 'Monte Oeste');
    await ocultar();
    expect(sobre().datos.origen).toBe('Villa Este');
  });

  it('«Descartar» con intentos avisa y pide confirmar; cancelar conserva y devuelve el foco', async () => {
    dejarConEntrega({}, { intentadas: [uuid(900)] });
    const antes = guardado();
    await abrir();
    await click(boton('Descartar'));
    expect(texto()).toContain('Puede que ya se haya guardado; descartar no lo borra. Revisa la lista.');
    expect(document.activeElement).toBe(boton('Cancelar'));
    const alaLista = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Ver mis viajes');
    expect(alaLista!.getAttribute('href')).toMatch(/^\/viajes/);
    expect(guardado()).toBe(antes);
    await click(boton('Cancelar'));
    expect(document.activeElement).toBe(boton('Descartar'));
    expect(guardado()).toBe(antes);
    await click(boton('Descartar'));
    await click(boton('Sí, descartar'));
    expect(guardado()).toBeNull();
    expect(document.querySelector('form')).not.toBeNull();
    expect(crearCalls()).toHaveLength(0);
  });

  it('«Descartar» avisa también si el intento se anotó después de mostrar la pregunta', async () => {
    dejarConEntrega();
    await abrir();
    expect(otraVentana().antesDeEnviar([uuid(900)])).toBe('anotado');
    await click(boton('Descartar'));
    expect(texto()).toContain(textos.AVISO_AL_DESCARTAR);
    expect(guardado()).not.toBeNull();
  });

  it('si ya no está al tocar «Seguir», lo dice y «Continuar» deja un formulario que guarda', async () => {
    dejarConEntrega();
    await abrir();
    localStorage.removeItem(clave());
    await click(boton('Seguir'));
    expect(titulo()).toBe('Ese viaje sin guardar ya no está');
    expect(document.activeElement).toBe(document.querySelector('section h2'));
    await click(boton('Continuar'));
    await unViaje('Villa Este', 'Monte Oeste');
    await ocultar();
    expect(sobre().datos.origen).toBe('Villa Este');
    await guardar();
    expect(byId('detalle')).not.toBeNull();
  });

  it('si no se puede tomar (no deja escribir), no queda trabada: reintentar o descartar', async () => {
    dejarConEntrega();
    await abrir();
    const original = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === clave()) throw new DOMException('lleno', 'QuotaExceededError');
      original.call(this, k, v);
    });
    await click(boton('Seguir'));
    expect(titulo()).toBe('No pudimos abrir ese viaje');
    await click(boton('Volver a intentar'));
    expect(titulo()).toContain('Tienes un viaje sin guardar');
    await click(boton('Descartar'));
    expect(document.querySelector('form')).not.toBeNull();
    expect(guardado()).toBeNull();
  });

  it('lo que pasó de las 48 horas ya no se pregunta ni se usa', async () => {
    dejarConEntrega();
    const vencido = { ...sobre(), guardadoEn: Date.now() - VIGENCIA_BORRADOR_MS - 60_000 };
    localStorage.setItem(clave(), JSON.stringify(vencido));
    await abrir();
    expect(haySinGuardar()).toBe(false);
    expect(document.querySelector('form')).not.toBeNull();
    expect(origen().value).toBe('');
  });

  it('un texto ilegible, de otro tipo o con datos rotos se ignora: el formulario abre normal', async () => {
    for (const roto of [
      '{no es json',
      JSON.stringify({ ...sobreDeEjemplo(), datos: { ...sobreDeEjemplo().datos, entregas: 'x' } }),
      JSON.stringify({ ...sobreDeEjemplo(), datos: { ...sobreDeEjemplo().datos, kmModo: 'tablero' } }),
      JSON.stringify({ ...sobreDeEjemplo(), datos: { ...sobreDeEjemplo().datos, camionId: 'AA000AA' } }),
      JSON.stringify({ ...sobreDeEjemplo(), v: 99 }),
    ]) {
      localStorage.setItem(clave(), roto);
      await abrir();
      expect(haySinGuardar(), roto).toBe(false);
      expect(document.querySelector('form'), roto).not.toBeNull();
      await cerrarLaApp();
    }
  });

  it('lo guardado por OTRO usuario o de OTRA cuenta no se muestra ni se toma', async () => {
    dejarConEntrega();
    const propio = sobre();
    localStorage.removeItem(clave());
    // Otra cuenta (mismo usuario): el sobre dice otro `transportistaId`.
    localStorage.setItem(clave(), JSON.stringify({ ...propio, transportistaId: uuid(3) }));
    await abrir();
    expect(haySinGuardar()).toBe(false);
    expect(document.querySelector('form')).not.toBeNull();
    await cerrarLaApp();
    // Otro usuario: el sobre dice otro `userId` (aunque esté bajo la clave de este).
    localStorage.setItem(clave(), JSON.stringify({ ...propio, userId: uuid(4) }));
    await abrir();
    expect(haySinGuardar()).toBe(false);
    expect(document.querySelector('form')).not.toBeNull();
  });
});

/** Un sobre válido para romperlo a mano. */
function sobreDeEjemplo(): Sobre & { v: number; userId: string; transportistaId: string } {
  dejarConEntrega();
  const valido = sobre() as Sobre & { v: number; userId: string; transportistaId: string };
  localStorage.removeItem(clave());
  return valido;
}

// ---------------------------------------------------------------------------
// No duplicar ni pisar
// ---------------------------------------------------------------------------

describe('un viaje recuperado nunca duplica ni pisa', () => {
  it('respuesta perdida → se cierra la app → Seguir → Guardar = «Ya estaba guardado», sin duplicar ni actualizar', async () => {
    base.inserts = ['respuesta-perdida'];
    await abrir();
    await unViajeConEntrega();
    await guardar();
    expect(texto()).toContain('No hay señal');
    expect(base.filas).toHaveLength(1);
    const ref = base.filas[0]!.client_ref;
    await cerrarLaApp();

    await abrir();
    await click(boton('Seguir'));
    await escribir(origen(), 'Origen Cambiado'); // lo cambia: NO tiene que pisar lo guardado
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Viajes.');
    expect(document.activeElement).toBe(document.querySelector('section h2'));
    expect(texto()).toContain('Puede tener los datos de un intento anterior.');
    expect(texto()).toContain('Recorrido: Origen Cambiado → Puerto Sur');
    expect(refsConsultadas(consultas()[0]!)).toContain(ref);
    expect(consultas()[0]!.ops.map((o) => o.m)).toEqual(['select', 'in', 'abortSignal']);
    expect(crearCalls()).toHaveLength(0);
    expect(actualizarCalls()).toHaveLength(0);
    expect(base.filas).toHaveLength(1);
    expect(base.filas[0]!.origen).toBe('Ciudad Norte');
    expect(byId('detalle')).toBeNull();
    // El borrador sigue hasta que la persona lo reconoce.
    expect(guardado()).not.toBeNull();
    await click(boton('Entendido'));
    expect(guardado()).toBeNull();
    expect(byId('lista')!.dataset.aviso).toBe('');
  });

  it('«Ya estaba guardado» muestra lo anotado desde la memoria (sin nombres de clientes) y su enlace lleva al mes del viaje encontrado', async () => {
    dejarConEntrega({ fecha: '2026-03-10', eligioFecha: true, ingreso: '2500' }, { intentadas: [uuid(900)] });
    base.filas = [{ id: VIAJE_EXISTENTE, client_ref: uuid(900), fecha: '2026-02-05' }];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    const lineas = [...document.querySelectorAll('li')].map((li) => li.textContent);
    expect(lineas).toEqual([
      'Recorrido: Ciudad Norte → Puerto Sur',
      lineas[1],
      `Lo que cobraste: ${plata('$ 2.500')}`,
      'Entregas: 1',
    ]);
    expect(texto()).not.toContain('Cliente Uno');
    const enlace = document.querySelector<HTMLAnchorElement>('a[href^="/viajes?"]')!;
    expect(enlace.getAttribute('href')).toBe('/viajes?mes=2026-02');
    expect(enlace.textContent).toBe('Ver mis viajes');
    await click(enlace);
    expect(byId('lista')!.dataset.search).toBe('?mes=2026-02');
    // Salir sin «Entendido» conserva lo anotado.
    expect(guardado()).not.toBeNull();
  });

  it('el primer «ya estaba» conserva el borrador con sus claves: al volver se avisa otra vez, hasta «Entendido»', async () => {
    dejarConEntrega({}, { intentadas: [uuid(900)] });
    base.filas = [{ id: VIAJE_EXISTENTE, client_ref: uuid(900), fecha: todayLocal() }];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Viajes.');
    const antes = guardado();
    await click(byId('irse'));
    expect(guardado()).toBe(antes);
    await click(byId('volver-a-nuevo'));
    expect(titulo()).toContain('Tienes un viaje sin guardar');
    await click(boton('Seguir'));
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Viajes.');
    expect(crearCalls()).toHaveLength(0);
    await click(boton('Entendido'));
    expect(guardado()).toBeNull();
  });

  it('pedido que nunca llegó → cierra → Seguir → Guardar: se guarda una sola vez, con la misma clave', async () => {
    base.inserts = ['nunca-llego'];
    await abrir();
    await unViajeConEntrega();
    await guardar();
    const ref = rpcArgs(crearCalls()[0]!).p_client_ref;
    expect(base.filas).toHaveLength(0);
    await cerrarLaApp();

    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(crearCalls()).toHaveLength(1);
    expect(base.filas.map((f) => f.client_ref)).toEqual([ref]);
    expect(byId('detalle')!.dataset.aviso).toBe('viaje-guardado');
    expect(guardado()).toBeNull();
  });

  it('sin intentos anotados IGUAL se consulta (otra ventana pudo mandar con esa clave)', async () => {
    dejarConEntrega({}, { unica: uuid(900) });
    base.filas = [{ id: VIAJE_EXISTENTE, client_ref: uuid(900), fecha: todayLocal() }];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(refsConsultadas(consultas()[0]!)).toEqual([uuid(900)]);
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Viajes.');
    expect(crearCalls()).toHaveLength(0);
  });

  it('también se consulta por las claves ya intentadas que ya no son la de ahora', async () => {
    dejarConEntrega({}, { unica: uuid(901), intentadas: [uuid(955)] });
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect([...refsConsultadas(consultas()[0]!)].sort()).toEqual([uuid(901), uuid(955)].sort());
  });

  it('sin señal en la consulta NO se envía: mensaje con «Reintentar», lo escrito queda, y después se guarda', async () => {
    dejarConEntrega({}, { intentadas: [uuid(900)] });
    base.consultaCaida = true;
    await abrir();
    await click(boton('Seguir'));
    await escribir(origen(), 'Origen Cambiado');
    await guardar();
    expect(texto()).toContain('No hay señal. No pudimos revisar si ya estaba guardado, así que no se envió.');
    expect(crearCalls()).toHaveLength(0);
    expect(origen().value).toBe('Origen Cambiado');
    expect(guardado()).not.toBeNull();
    base.consultaCaida = false;
    await reintentar();
    expect(consultas()).toHaveLength(2);
    expect(crearCalls()).toHaveLength(1);
    expect(rpcArgs(crearCalls()[0]!).p_origen).toBe('Origen Cambiado');
    expect(guardado()).toBeNull();
  });

  it('sin señal en la consulta tampoco se envía un recuperado sin intentos, y no queda como intento', async () => {
    dejarConEntrega();
    base.consultaCaida = true;
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(sobre().intentadas).toEqual([]);
    expect(texto()).not.toContain('Empezar de nuevo');
  });

  it('un error del servidor al consultar no muestra su texto: solo que no se envió', async () => {
    dejarConEntrega();
    base.consultaConError = true;
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(texto()).toContain('así que no se envió');
    expect(texto()).not.toContain('permission denied');
    expect(texto()).not.toContain('viajes');
  });

  it('el alta contesta «ya existe» (la consulta no lo vio): «Ya estaba guardado», sin UPDATE y sin éxito silencioso', async () => {
    dejarConEntrega();
    base.inserts = ['ya-existia'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Viajes.');
    expect(actualizarCalls()).toHaveLength(0);
    expect(byId('detalle')).toBeNull();
    expect(guardado()).not.toBeNull();
    await click(boton('Entendido'));
    expect(guardado()).toBeNull();
  });

  it('recuperado, falla, cambia datos y reintenta: nunca UPDATE', async () => {
    dejarConEntrega();
    base.inserts = ['respuesta-perdida'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await escribir(origen(), 'Origen Cambiado');
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Viajes.');
    expect(crearCalls()).toHaveLength(1);
    expect(actualizarCalls()).toHaveLength(0);
    expect(base.filas).toHaveLength(1);
  });

  it('recuperado, falla, la consulta no ve nada pero el alta dice «ya existe»: sigue sin UPDATE', async () => {
    dejarConEntrega();
    base.inserts = ['nunca-llego', 'ya-existia'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await escribir(origen(), 'Origen Cambiado');
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Viajes.');
    expect(actualizarCalls()).toHaveLength(0);
  });

  it('un viaje NUEVO (no recuperado) sigue como siempre: sin consulta, y un reintento tras respuesta perdida no duplica y es un éxito', async () => {
    base.inserts = ['respuesta-perdida'];
    await abrir();
    await unViajeConEntrega();
    await guardar();
    expect(texto()).toContain('No hay señal');
    await reintentar();
    expect(consultas()).toHaveLength(0);
    expect(base.filas).toHaveLength(1);
    expect(byId('detalle')!.dataset.aviso).toBe('viaje-guardado');
    expect(actualizarCalls()).toHaveLength(0);
    expect(guardado()).toBeNull();
  });

  it('un viaje NUEVO que cambia datos entre intentos sigue actualizando el ya guardado, como antes', async () => {
    base.inserts = ['respuesta-perdida'];
    await abrir();
    await unViajeConEntrega();
    await guardar();
    await escribir(origen(), 'Origen Cambiado');
    await reintentar();
    expect(actualizarCalls()).toHaveLength(1);
    expect(rpcArgs(actualizarCalls()[0]!).p_origen).toBe('Origen Cambiado');
    expect(byId('detalle')!.dataset.aviso).toBe('viaje-guardado');
  });

  it('lo que se manda de un recuperado es exactamente lo que se ve: clientes, camión, km y nota; nunca el id del tenant', async () => {
    base.camiones = [CAMION_A, CAMION_B];
    dejarBorrador({
      fecha: '2026-01-02',
      eligioFecha: true,
      camionId: CAMION_B.id,
      ingreso: '150000',
      kmModo: 'inicial-final',
      kmInicial: '1000',
      kmFinal: '1450',
      observaciones: 'Llovió',
      entregas: [
        { clienteId: CLIENTE_2, incidencias: 'Faltó una caja' },
        { clienteId: CLIENTE_3, incidencias: '' },
      ],
    });
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    const args = rpcArgs(crearCalls()[0]!);
    expect(args).toMatchObject({
      p_fecha: '2026-01-02',
      p_origen: 'Ciudad Norte',
      p_destino: 'Puerto Sur',
      p_camion_id: CAMION_B.id,
      p_ingreso: 150000,
      p_km_inicial: 1000,
      p_km_final: 1450,
      p_km_recorridos: null,
      p_observaciones: 'Llovió',
      p_client_ref: uuid(900),
      p_entregas: [
        { cliente_id: CLIENTE_2, incidencias: 'Faltó una caja' },
        { cliente_id: CLIENTE_3, incidencias: null },
      ],
    });
    expect(JSON.stringify(crearCalls())).not.toContain('transportista_id');
    expect(JSON.stringify(crearCalls())).not.toContain(CUENTA);
    expect(byId('detalle')!.dataset.volver).toBe('?mes=2026-01');
  });
});

// ---------------------------------------------------------------------------
// Otra ventana, desaparecido, cerrado
// ---------------------------------------------------------------------------

describe('si el borrador deja de ser de esta ventana, desde acá no se envía', () => {
  it('lo tomó otra ventana: no se envía, lo dice y «Volver a abrir» vuelve a preguntar', async () => {
    await abrir();
    await unViaje();
    await ocultar();
    otraVentana();
    await guardar();
    expect(titulo()).toBe('Este viaje se abrió en otra ventana');
    expect(crearCalls()).toHaveLength(0);
    await click(boton('Volver a abrir'));
    expect(titulo()).toContain('Tienes un viaje sin guardar');
    await click(boton('Seguir'));
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    expect(guardado()).toBeNull();
  });

  it('un recuperado que otra ventana vuelve a tomar tampoco se envía', async () => {
    dejarConEntrega();
    await abrir();
    await click(boton('Seguir'));
    otraVentana();
    await guardar();
    expect(titulo()).toBe('Este viaje se abrió en otra ventana');
    expect(crearCalls()).toHaveLength(0);
  });

  it('desapareció y está guardado (se guardó en otra parte): «Ya estaba guardado»', async () => {
    await abrir();
    await unViaje();
    await ocultar();
    base.filas = [{ id: VIAJE_EXISTENTE, client_ref: sobre().clave, fecha: todayLocal() }];
    localStorage.removeItem(clave());
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Viajes.');
    expect(crearCalls()).toHaveLength(0);
  });

  it('desapareció y no está guardado: no se envía y pide volver a abrir', async () => {
    await abrir();
    await unViaje();
    await ocultar();
    localStorage.removeItem(clave());
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(titulo()).toBe('Este viaje sin guardar ya no está');
    expect(crearCalls()).toHaveLength(0);
    await click(boton('Volver a abrir'));
    expect(origen().value).toBe('');
  });

  it('desapareció y no se puede consultar: mensaje con «Reintentar», sin enviar', async () => {
    await abrir();
    await unViaje();
    await ocultar();
    localStorage.removeItem(clave());
    base.consultaCaida = true;
    await guardar();
    expect(texto()).toContain('No hay señal. No pudimos revisar si ya estaba guardado');
    base.consultaCaida = false;
    await reintentar();
    expect(titulo()).toBe('Este viaje sin guardar ya no está');
    expect(crearCalls()).toHaveLength(0);
  });

  it('un recuperado cuyo borrador desapareció consulta una sola vez y no envía', async () => {
    dejarConEntrega();
    await abrir();
    await click(boton('Seguir'));
    localStorage.removeItem(clave());
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(titulo()).toBe('Este viaje sin guardar ya no está');
    expect(crearCalls()).toHaveLength(0);
  });

  it('tras una limpieza (cierre de sesión en otra pestaña) no se envía', async () => {
    await abrir();
    await unViaje();
    await ocultar();
    borrarTodosLosBorradores();
    await guardar();
    expect(titulo()).toBe('Aquí ya no se puede guardar');
    expect(crearCalls()).toHaveLength(0);
    await click(boton('Volver a abrir'));
    expect(document.querySelector('form')).not.toBeNull();
  });

  it('si el lugar lo ocupa el borrador de otra ventana, este viaje nuevo se guarda y no toca el ajeno', async () => {
    await abrir();
    dejarConEntrega();
    const ajeno = guardado();
    await unViaje('Villa Este', 'Monte Oeste');
    await ocultar();
    expect(guardado()).toBe(ajeno);
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    expect(byId('detalle')).not.toBeNull();
    expect(guardado()).toBe(ajeno);
  });

  it('la salida «se abrió en otra ventana» pide revisar la lista antes de anotarlo de nuevo y lleva a ella', async () => {
    await abrir();
    await unViaje();
    await ocultar();
    otraVentana();
    await guardar();
    expect(texto()).toContain('Antes de anotarlo de nuevo, revisa la lista de Viajes.');
    const enlace = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Ver mis viajes')!;
    expect(enlace.getAttribute('href')).toBe('/viajes');
    await click(enlace);
    expect(byId('lista')).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Irse mientras guarda
// ---------------------------------------------------------------------------

describe('el éxito borra el borrador aunque la persona se haya ido', () => {
  it('un viaje nuevo', async () => {
    base.inserts = ['espera'];
    await abrir();
    await unViaje();
    await guardar();
    await click(byId('irse'));
    expect(guardado()).not.toBeNull();
    await act(async () => base.soltar!());
    await settle();
    expect(guardado()).toBeNull();
    expect(byId('otra')).not.toBeNull();
    expect(byId('detalle')).toBeNull();
  });

  it('un recuperado', async () => {
    dejarConEntrega();
    base.inserts = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await click(byId('irse'));
    await act(async () => base.soltar!());
    await settle();
    expect(guardado()).toBeNull();
    expect(byId('detalle')).toBeNull();
    expect(base.filas).toHaveLength(1);
  });

  it('un «ya existe» de un recuperado con la persona ya afuera NO borra el borrador', async () => {
    dejarConEntrega();
    base.inserts = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await click(byId('irse'));
    base.filas = [{ id: VIAJE_EXISTENTE, client_ref: uuid(900), fecha: todayLocal() }];
    await act(async () => base.soltar!());
    await settle();
    expect(guardado()).not.toBeNull();
    expect(byId('otra')).not.toBeNull();
  });

  it('irse mientras consulta y encontrar lo guardado CONSERVA el borrador, sin cartel ni navegación', async () => {
    dejarConEntrega();
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await click(byId('irse'));
    base.filas = [{ id: VIAJE_EXISTENTE, client_ref: uuid(900), fecha: todayLocal() }];
    await soltar('soltarConsulta');
    expect(guardado()).not.toBeNull();
    expect(crearCalls()).toHaveLength(0);
    expect(byId('otra')).not.toBeNull();
    expect(titulo()).toBe('');
  });

  it('irse mientras consulta y no encontrar nada: el envío sigue en segundo plano y, si sale bien, borra el borrador', async () => {
    dejarConEntrega();
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await click(byId('irse'));
    await soltar('soltarConsulta');
    expect(crearCalls()).toHaveLength(1);
    expect(base.filas).toHaveLength(1);
    expect(guardado()).toBeNull();
    expect(byId('detalle')).toBeNull();
    expect(byId('otra')).not.toBeNull();
  });

  it('un doble toque consulta y manda una sola vez', async () => {
    dejarConEntrega();
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await forzarEnvio();
    await soltar('soltarConsulta');
    expect(consultas()).toHaveLength(1);
    expect(crearCalls()).toHaveLength(1);
    expect(base.filas).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Referencias que ya no existen
// ---------------------------------------------------------------------------

describe('lo que ya no existe', () => {
  const sinCliente2 = () => CLIENTES_BASE.filter((c) => c.id !== CLIENTE_2);
  const conDosEntregas = [
    { clienteId: CLIENTE_1, incidencias: '' },
    { clienteId: CLIENTE_2, incidencias: 'Se rompió una caja' },
  ];

  it('sin intentos: el cliente que ya no existe se quita al confirmar, se avisa por número (sin nombre) y se conserva lo escrito', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    base.clientes = sinCliente2();
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toContain(textos.clienteQuitado(2));
    expect(aviso()).not.toContain('Cliente Dos');
    expect(aviso()).not.toContain(textos.NO_SE_ENVIO_REVISA);
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, '']);
    expect(incidencias().map((t) => t.value)).toEqual(['Se rompió una caja']);
    await ocultar();
    expect(sobre().datos.entregas).toEqual([
      { clienteId: CLIENTE_1, incidencias: '' },
      { clienteId: '', incidencias: 'Se rompió una caja' },
    ]);
  });

  it('el aviso se da una sola vez; sin cliente la entrega no valida, y al elegir otro se guarda lo que se ve', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    base.clientes = sinCliente2();
    await abrir();
    await click(boton('Seguir'));
    expect(aviso().split(textos.clienteQuitado(2))).toHaveLength(2);
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(texto()).toContain('Elige un cliente.');
    await elegirEnLista(selectsDeClientes()[1]!, CLIENTE_3);
    await guardar();
    expect(rpcArgs(crearCalls()[0]!).p_entregas).toEqual([
      { cliente_id: CLIENTE_1, incidencias: null },
      { cliente_id: CLIENTE_3, incidencias: 'Se rompió una caja' },
    ]);
    expect(guardado()).toBeNull();
  });

  it('con intentos no se toca nada antes de consultar; al guardar consulta, quita, avisa y NO manda («Todavía no se envió…»)', async () => {
    dejarBorrador({ entregas: conDosEntregas }, { intentadas: [uuid(900)] });
    base.clientes = sinCliente2();
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(consultas()).toHaveLength(0);
    // El foco estaba en otro campo (no en el aviso): al quitar algo vuelve al aviso, que es lo que hay que leer.
    origen().focus();
    expect(document.activeElement).toBe(origen());
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(crearCalls()).toHaveLength(0);
    expect(aviso()).toContain(textos.clienteQuitado(2));
    expect(aviso()).toContain(textos.NO_SE_ENVIO_REVISA);
    expect(document.activeElement?.id).toBe('viaje-recuperado');
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, '']);
    // Elige otro cliente y guarda: sale con la misma clave del borrador.
    await elegirEnLista(selectsDeClientes()[1]!, CLIENTE_3);
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    expect(rpcArgs(crearCalls()[0]!).p_client_ref).toBe(uuid(900));
    expect(guardado()).toBeNull();
  });

  it('con intentos y datos que no validan, primero consulta: si ya está, lo dice', async () => {
    dejarBorrador({ origen: '' }, { intentadas: [uuid(900)] });
    base.filas = [{ id: VIAJE_EXISTENTE, client_ref: uuid(900), fecha: todayLocal() }];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Viajes.');
  });

  it('con intentos, datos que no validan y nada guardado: muestra el error y no manda', async () => {
    dejarBorrador({ origen: '' }, { intentadas: [uuid(900)] });
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(crearCalls()).toHaveLength(0);
    expect(origen().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(origen());
    expect(botonDeGuardar()!.disabled).toBe(false);
  });

  it('sin intentos y datos que no validan: muestra el error sin consultar', async () => {
    dejarBorrador({ origen: '' });
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(consultas()).toHaveLength(0);
    expect(document.activeElement).toBe(origen());
  });

  it('con la lista de clientes todavía cargando no se quita nada: se ve «Cliente sin revisar» y guardar dice qué falta, sin enviar', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    base.clientesEnEspera = true;
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    const select = selectsDeClientes()[1]!;
    expect(select.value).toBe(CLIENTE_2);
    expect(select.selectedOptions[0]!.textContent).toBe(textos.CLIENTE_SIN_REVISAR_OPCION);
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(texto()).toContain('Todavía no se pudo traer la lista de clientes');
    // Llega la lista: el cliente existe, se ve su nombre y se manda ese mismo.
    await soltarClientes();
    expect(selectsDeClientes()[1]!.selectedOptions[0]!.textContent).toBe('Cliente Dos');
    await guardar();
    expect(rpcArgs(crearCalls()[0]!).p_entregas).toEqual([
      { cliente_id: CLIENTE_1, incidencias: null },
      { cliente_id: CLIENTE_2, incidencias: 'Se rompió una caja' },
    ]);
  });

  it('con la lista de clientes caída no se quita nada ni se manda a medias; al reintentar y llegar, se sigue', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    base.clientesCaidos = true;
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(selectsDeClientes()[0]!.selectedOptions[0]!.textContent).toBe(textos.CLIENTE_SIN_REVISAR_OPCION);
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    await ocultar();
    expect(sobre().datos.entregas.map((e) => e.clienteId)).toEqual([CLIENTE_1, CLIENTE_2]);
    base.clientesCaidos = false;
    await click(botones().find((b) => b.textContent?.trim() === 'Reintentar'));
    expect(selectsDeClientes()[0]!.selectedOptions[0]!.textContent).toBe('Cliente Uno');
    await guardar();
    expect(crearCalls()).toHaveLength(1);
  });

  it('con la lista de clientes CORTADA (más del tope) la ausencia no prueba nada: no se quita y guardar pide elegirlo de nuevo, sin enviar', async () => {
    const muchos = Array.from({ length: 501 }, (_, i) => ({ id: uuid(5000 + i), nombre: `Cliente ${String(i).padStart(3, '0')}` }));
    base.clientes = muchos;
    dejarBorrador({ entregas: [{ clienteId: CLIENTE_2, incidencias: 'Se rompió una caja' }] });
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(selectsDeClientes()[0]!.selectedOptions[0]!.textContent).toBe(textos.CLIENTE_SIN_REVISAR_OPCION);
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(texto()).toContain(textos.CLIENTE_SIN_REVISAR_ERROR);
    await ocultar();
    expect(sobre().datos.entregas).toEqual([{ clienteId: CLIENTE_2, incidencias: 'Se rompió una caja' }]);
  });

  it('un cliente que la persona ya cambió por otro no se revisa', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    base.clientes = sinCliente2();
    base.clientesEnEspera = true;
    await abrir();
    await click(boton('Seguir'));
    await soltarClientes();
    // Ya se quitó el 2 (no existe). Ahora elige uno y no se vuelve a avisar de él.
    await elegirEnLista(selectsDeClientes()[1]!, CLIENTE_3);
    expect(aviso().split(textos.clienteQuitado(2))).toHaveLength(2);
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, CLIENTE_3]);
  });

  it('el camión recuperado que ya no está (ni con otro igual): se quita, se avisa y no se manda a ciegas', async () => {
    base.camiones = [CAMION_A, CAMION_C];
    dejarBorrador({ camionId: CAMION_B.id });
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toContain(textos.CAMION_QUE_YA_NO_ESTA);
    await ocultar();
    expect(sobre().datos.camionId).toBe('');
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(texto()).toContain('Elige el camión');
    await click(document.querySelector<HTMLInputElement>('input[type="radio"][id^="viaje-camion-"]'));
    await guardar();
    expect(rpcArgs(crearCalls()[0]!).p_camion_id).toBe(CAMION_A.id);
  });

  it('el camión archivado también se quita; el que sigue activo no', async () => {
    base.camiones = [CAMION_A, { ...CAMION_B, activa: false }, CAMION_C];
    dejarBorrador({ camionId: CAMION_B.id });
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toContain(textos.CAMION_QUE_YA_NO_ESTA);
    await cerrarLaApp();
    localStorage.clear();
    base.camiones = [CAMION_A, CAMION_C];
    dejarBorrador({ camionId: CAMION_C.id });
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(document.querySelector<HTMLInputElement>('input[type="radio"][id^="viaje-camion-"]:checked')!.closest('label')!.textContent).toContain('CC 000 CC');
  });

  it('con intentos, el camión que no está tampoco se toca hasta consultar', async () => {
    base.camiones = [CAMION_A, CAMION_C];
    dejarBorrador({ camionId: CAMION_B.id }, { intentadas: [uuid(900)] });
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(crearCalls()).toHaveLength(0);
    expect(aviso()).toContain(textos.CAMION_QUE_YA_NO_ESTA);
    expect(aviso()).toContain(textos.NO_SE_ENVIO_REVISA);
  });

  it('con un solo camión que no es el recuperado se avisa y se muestra el camión que se manda', async () => {
    base.camiones = [CAMION_A];
    dejarBorrador({ camionId: CAMION_B.id });
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toContain(textos.CAMION_QUE_YA_NO_ESTA);
    expect(byId('viaje-camion-linea')!.textContent).toContain('AA 000 AA');
    await guardar();
    expect(rpcArgs(crearCalls()[0]!).p_camion_id).toBe(CAMION_A.id);
  });
});

// ---------------------------------------------------------------------------
// Editar y sin storage
// ---------------------------------------------------------------------------

describe('editar nunca toca el borrador', () => {
  it('con algo sin guardar, editar no pregunta, no lo lee, no escribe y no lo borra', async () => {
    dejarConEntrega();
    const antes = guardado();
    const viaje = uuid(60);
    h.state.responder = ((call: Call) => {
      if (call.target === 'viajes' && call.ops.some((o) => o.m === 'maybeSingle')) {
        return ok({
          id: viaje, camion_id: null, fecha: '2026-03-04', origen: 'Villa Este', destino: 'Monte Oeste', km_inicial: null, km_final: null,
          km_recorridos: null, ingreso: null, observaciones: null, entregas: [],
        });
      }
      return responder(call);
    }) as never;
    const leer = vi.spyOn(Storage.prototype, 'getItem');
    const escribirStorage = vi.spyOn(Storage.prototype, 'setItem');
    const borrar = vi.spyOn(Storage.prototype, 'removeItem');
    await abrir(`/viajes/${viaje}/editar`);
    expect(texto()).not.toContain('sin guardar');
    expect(origen().value).toBe('Villa Este');
    await escribir(origen(), 'Origen Cambiado');
    await ocultar();
    await guardar();
    expect(actualizarCalls()).toHaveLength(1);
    for (const espia of [leer, escribirStorage, borrar]) {
      expect(espia.mock.calls.filter(([k]) => String(k).startsWith('elan:borrador:'))).toEqual([]);
    }
    expect(guardado()).toBe(antes);
    expect(consultas()).toHaveLength(0);
    expect(crearCalls()).toHaveLength(0);
  });
});

// Aunque la pantalla de «Editar viaje» nunca le pasa un borrador al formulario, la regla es que editar NO lee, escribe ni borra el del alta:
// acá se le pasa uno (con un escritor espía) para comprobar que el formulario mismo lo ignora.
describe('editar ignora el borrador aunque se le pase uno al formulario', () => {
  const VIAJE_PARA_EDITAR: ViajeDetalle = {
    id: uuid(60),
    camion_id: null,
    fecha: '2026-03-04',
    origen: 'Villa Este',
    destino: 'Monte Oeste',
    km_inicial: null,
    km_final: null,
    km_recorridos: null,
    ingreso: null,
    observaciones: null,
    entregas: [{ id: uuid(61), cliente_id: CLIENTE_1, incidencias: null, created_at: '2026-03-04T10:00:00Z' }],
  };

  /** Un borrador que, si se usara, se NOTARÍA: otro origen, otro destino, otro cliente, «perdido» y con un intento. */
  function conEspias() {
    const espias = {
      registrar: vi.fn(),
      guardarLuego: vi.fn(),
      flush: vi.fn(),
      antesDeEnviar: vi.fn(() => 'anotado' as const),
      tomar: vi.fn(() => null),
      exito: vi.fn(),
      descartar: vi.fn(),
      empezarDeNuevo: vi.fn(),
      estado: vi.fn(() => 'activo' as const),
      intentadas: vi.fn((): readonly string[] => []),
      hayBorradorGuardado: vi.fn(() => true),
      alResolver: vi.fn(),
      onReabrir: vi.fn(),
    };
    const borrador: BorradorEnElViaje = {
      escritor: {
        guardarLuego: espias.guardarLuego,
        flush: espias.flush,
        antesDeEnviar: espias.antesDeEnviar,
        tomar: espias.tomar,
        exito: espias.exito,
        descartar: espias.descartar,
        empezarDeNuevo: espias.empezarDeNuevo,
        estado: espias.estado,
        intentadas: espias.intentadas,
      },
      registrar: espias.registrar,
      recuperado: {
        id: uuid(70),
        guardadoEn: Date.now(),
        claves: { unica: uuid(900), porCategoria: new Map() },
        intentadas: [uuid(900)],
        datos: {
          fecha: '2026-02-01',
          eligioFecha: true,
          origen: 'Origen Del Borrador',
          destino: 'Destino Del Borrador',
          camionId: '',
          ingreso: '999',
          kmModo: 'recorridos',
          kmInicial: '',
          kmFinal: '',
          kmRecorridos: '',
          observaciones: '',
          entregas: [{ clienteId: CLIENTE_3, incidencias: 'Problema del borrador' }],
        },
      },
      enfocarAlAbrir: true,
      hayBorradorGuardado: espias.hayBorradorGuardado,
      alResolver: espias.alResolver,
      perdido: true,
      onReabrir: espias.onReabrir,
    };
    return { espias, borrador };
  }

  async function abrirEdicionConBorrador() {
    const { espias, borrador } = conEspias();
    await abrir(RUTA_DE_PRUEBA, { pantalla: <ViajeFormulario viaje={VIAJE_PARA_EDITAR} volver="" borrador={borrador} /> });
    return espias;
  }

  it('no se ve nada del borrador: ni «Recuperamos tu viaje…», ni el aviso de otra ventana, y los campos son los del viaje', async () => {
    await abrirEdicionConBorrador();
    expect(origen().value).toBe('Villa Este');
    expect(destino().value).toBe('Monte Oeste');
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1]);
    expect(incidencias()).toHaveLength(0);
    expect(byId('viaje-recuperado')).toBeNull();
    expect(texto()).not.toContain(textos.VIAJE_RECUPERADO);
    expect(texto()).not.toContain(textos.CAMBIO_EN_OTRA_VENTANA);
    expect(boton('Volver a abrir')).toBeUndefined();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    // Nada recibió el foco «porque se abrió desde un borrador» (`enfocarAlAbrir`), y no hay un `fieldset` que apague los campos.
    expect(document.activeElement).toBe(document.body);
    expect(document.querySelector('fieldset')).toBeNull();
  });

  it('escribir y guardar no llama a NADA del borrador; el guardado es el de siempre, con lo que se ve, y los campos no se apagan', async () => {
    const espias = await abrirEdicionConBorrador();
    // El guardado queda en vuelo para ver la pantalla mientras guarda.
    h.state.responder = ((call: Call) => {
      if (call.target === 'rpc:actualizar_viaje_con_entregas') {
        return new Promise((resolve) => {
          base.soltar = () => resolve(ok(null));
        });
      }
      return responder(call);
    }) as never;
    await escribir(origen(), 'Origen Cambiado');
    await escribir(ingreso(), '1200');
    // Pasa de sobra el tiempo del guardado diferido y la página se oculta: si hubiera borrador, ya habría escrito.
    await act(async () => {
      await new Promise((r) => setTimeout(r, DEMORA_GUARDADO_MS + 50));
    });
    await ocultar();
    await guardar();
    expect(actualizarCalls()).toHaveLength(1);
    expect(document.querySelector('fieldset')).toBeNull();
    expect(origen().disabled).toBe(false);
    expect(origen().value).toBe('Origen Cambiado');
    await soltar('soltar');
    expect(byId('lista')).not.toBeNull();
    const args = rpcArgs(actualizarCalls()[0]!);
    expect(args.p_viaje_id).toBe(VIAJE_PARA_EDITAR.id);
    expect(args.p_origen).toBe('Origen Cambiado');
    expect(args.p_destino).toBe('Monte Oeste');
    expect((args.p_entregas as Array<{ cliente_id: string }>).map((e) => e.cliente_id)).toEqual([CLIENTE_1]);
    expect(crearCalls()).toHaveLength(0);
    expect(consultas()).toHaveLength(0);
    // Ni una llamada al escritor ni al formulario del borrador (nombrados, para que un fallo diga cuál).
    for (const [nombre, espia] of Object.entries(espias)) expect(espia.mock.calls, nombre).toEqual([]);
    expect(guardado()).toBeNull();
  });
});

// Sin señal, TanStack deja la recarga en `fetchStatus: 'paused'`: no está «cargando» (`isFetching` es falso), no dio error y los datos son la
// lista que quedó en memoria (`isFetchedAfterMount` es falso). Esa lista vieja NO prueba que un cliente o un camión del borrador ya no
// exista: no se quita nada hasta que una recarga la confirme.
describe('sin señal, con una lista vieja en memoria y la recarga en pausa', () => {
  const sinCliente2 = () => CLIENTES_BASE.filter((c) => c.id !== CLIENTE_2);
  const conDosEntregas = [
    { clienteId: CLIENTE_1, incidencias: '' },
    { clienteId: CLIENTE_2, incidencias: 'Se rompió una caja' },
  ];

  afterEach(() => {
    onlineManager.setOnline(true);
  });

  async function sinSenal() {
    await act(async () => {
      onlineManager.setOnline(false);
    });
  }
  async function conSenal() {
    await act(async () => {
      onlineManager.setOnline(true);
    });
    await settle(10);
  }

  /**
   * Abre la pregunta, deja en memoria lo que una pantalla anterior habría dejado (las listas de clientes y camiones), se queda sin señal y
   * recién ahí toca «Seguir»: el formulario muestra lo de memoria y lo que pide al abrir queda en pausa (nunca llega a la base).
   */
  async function seguirSinSenal({ clientes, camiones = [] }: { clientes: Array<{ id: string; nombre: string }>; camiones?: CamionFalso[] }) {
    await abrir();
    expect(haySinGuardar()).toBe(true);
    queryClient.setQueryData(clientesKeys.list(CUENTA), { items: clientes, truncado: false });
    queryClient.setQueryData(camionesKeys.list(CUENTA), { items: camiones, truncado: false });
    await sinSenal();
    h.calls.length = 0;
    await click(boton('Seguir'));
    await settle(10);
    // La recarga está de verdad en pausa: no hubo ningún pedido de clientes ni de camiones.
    expect(callsTo('clientes')).toEqual([]);
    expect(callsTo('camiones')).toEqual([]);
  }

  it('clientes: con la lista vieja SIN ese cliente no se quita ni se avisa; se ve «Cliente sin revisar» y «Guardar» no manda', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    await seguirSinSenal({ clientes: sinCliente2() });
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, CLIENTE_2]);
    expect(selectsDeClientes()[0]!.selectedOptions[0]!.textContent).toBe('Cliente Uno');
    expect(selectsDeClientes()[1]!.selectedOptions[0]!.textContent).toBe(textos.CLIENTE_SIN_REVISAR_OPCION);
    expect(incidencias().map((t) => t.value)).toEqual(['Se rompió una caja']);
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(consultas()).toHaveLength(0);
    expect(texto()).toContain(textos.CLIENTE_SIN_REVISAR_ERROR);
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    // Nada de lo escrito cambió, tampoco en lo guardado: el borrador sigue con los dos clientes.
    await ocultar();
    expect(sobre().datos.entregas).toEqual(conDosEntregas);
  });

  it('clientes: al volver la señal, la recarga que llega confirma; si el cliente de verdad no está, se quita con el aviso de siempre', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    base.clientes = sinCliente2();
    await seguirSinSenal({ clientes: sinCliente2() });
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, CLIENTE_2]);
    await conSenal();
    expect(callsTo('clientes').length).toBeGreaterThan(0);
    expect(aviso()).toContain(textos.clienteQuitado(2));
    expect(aviso()).not.toContain(textos.NO_SE_ENVIO_REVISA);
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, '']);
    expect(incidencias().map((t) => t.value)).toEqual(['Se rompió una caja']);
  });

  it('clientes: al volver la señal, si la lista vieja era la equivocada (el cliente existe) se queda, se ve su nombre y guardar manda ese mismo', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    base.clientes = CLIENTES_BASE;
    await seguirSinSenal({ clientes: sinCliente2() });
    expect(selectsDeClientes()[1]!.selectedOptions[0]!.textContent).toBe(textos.CLIENTE_SIN_REVISAR_OPCION);
    await conSenal();
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, CLIENTE_2]);
    expect(selectsDeClientes()[1]!.selectedOptions[0]!.textContent).toBe('Cliente Dos');
    await guardar();
    expect(rpcArgs(crearCalls()[0]!).p_entregas).toEqual([
      { cliente_id: CLIENTE_1, incidencias: null },
      { cliente_id: CLIENTE_2, incidencias: 'Se rompió una caja' },
    ]);
  });

  it('camiones: con la lista vieja SIN el camión del borrador no se quita ni se avisa; al volver la señal, si el camión sigue, queda elegido', async () => {
    base.camiones = [CAMION_A, CAMION_B, CAMION_C];
    dejarBorrador({ camionId: CAMION_B.id });
    await seguirSinSenal({ clientes: CLIENTES_BASE, camiones: [CAMION_A, CAMION_C] });
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(aviso()).not.toContain(textos.CAMION_QUE_YA_NO_ESTA);
    // Lo guardado sigue con ese camión (si el formulario lo hubiera quitado, el borrador habría cambiado).
    await ocultar();
    expect(sobre().datos.camionId).toBe(CAMION_B.id);
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    await conSenal();
    expect(callsTo('camiones').length).toBeGreaterThan(0);
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(document.querySelector<HTMLInputElement>('input[type="radio"][id^="viaje-camion-"]:checked')!.closest('label')!.textContent).toContain('BB 000 BB');
    await guardar();
    expect(rpcArgs(crearCalls()[0]!).p_camion_id).toBe(CAMION_B.id);
  });

  it('camiones: al volver la señal, si el camión de verdad ya no está, se quita con el aviso de siempre', async () => {
    base.camiones = [CAMION_A, CAMION_C];
    dejarBorrador({ camionId: CAMION_B.id });
    await seguirSinSenal({ clientes: CLIENTES_BASE, camiones: [CAMION_A, CAMION_C] });
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    await conSenal();
    expect(aviso()).toContain(textos.CAMION_QUE_YA_NO_ESTA);
    expect(document.querySelector('input[type="radio"][id^="viaje-camion-"]:checked')).toBeNull();
  });
});

// Un viaje recuperado vuelve a pedir la lista de clientes al abrir. Mientras esa recarga no llegó, la lista de memoria puede tener a un cliente
// que ya no existe: no se manda nada (la base lo rechazaría, pero el intento quedaría marcado y habría que pedir una confirmación de más).
describe('un recuperado no envía mientras todavía revisa sus clientes', () => {
  const REVISANDO = textos.REVISANDO_CLIENTES;
  const sinCliente2 = () => CLIENTES_BASE.filter((c) => c.id !== CLIENTE_2);
  const conDosEntregas = [
    { clienteId: CLIENTE_1, incidencias: '' },
    { clienteId: CLIENTE_2, incidencias: 'Se rompió una caja' },
  ];

  /** La lista de memoria TIENE al cliente del borrador (por eso no se ve «sin revisar»), pero la que se pide al abrir queda en vuelo. */
  async function seguirConLaRecargaEnVuelo() {
    await abrir();
    expect(haySinGuardar()).toBe(true);
    queryClient.setQueryData(clientesKeys.list(CUENTA), { items: CLIENTES_BASE, truncado: false });
    base.clientesEnEspera = true;
    await click(boton('Seguir'));
    // La recarga está de verdad en vuelo, y lo que se ve es lo de memoria (sin «Cliente sin revisar»).
    expect(base.pendientesDeClientes).toHaveLength(1);
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
  }

  it('con la recarga en vuelo, «Guardar» no manda, lo dice, libera el botón y no cuenta como intento', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    await seguirConLaRecargaEnVuelo();
    expect(selectsDeClientes()[1]!.selectedOptions[0]!.textContent).toBe('Cliente Dos');
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(consultas()).toHaveLength(1);
    expect(texto()).toContain(REVISANDO);
    expect(botonDeGuardar()!.disabled).toBe(false);
    expect(origen().disabled).toBe(false);
    expect(boton('Reintentar')).toBeDefined();
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    // No se anotó ningún intento: el borrador sigue sin claves intentadas (descartar no pide una confirmación de más).
    await ocultar();
    expect(sobre().intentadas).toEqual([]);
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, CLIENTE_2]);
    await soltarClientes();
  });

  it('cuando la recarga termina y el cliente sigue ahí, el siguiente «Guardar» manda', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    await seguirConLaRecargaEnVuelo();
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    await soltarClientes();
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    expect(rpcArgs(crearCalls()[0]!).p_entregas).toEqual([
      { cliente_id: CLIENTE_1, incidencias: null },
      { cliente_id: CLIENTE_2, incidencias: 'Se rompió una caja' },
    ]);
    expect(rpcArgs(crearCalls()[0]!).p_client_ref).toBe(uuid(900));
  });

  it('«Reintentar» (el botón del aviso) también manda una vez que terminó de revisar', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    await seguirConLaRecargaEnVuelo();
    await guardar();
    expect(texto()).toContain(REVISANDO);
    await soltarClientes();
    await reintentar();
    expect(crearCalls()).toHaveLength(1);
  });

  it('cuando termina y el cliente ya no está, se quita con el aviso y no se manda', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    base.clientes = sinCliente2();
    await seguirConLaRecargaEnVuelo();
    await guardar();
    expect(texto()).toContain(REVISANDO);
    await soltarClientes();
    expect(aviso()).toContain(textos.clienteQuitado(2));
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, '']);
    expect(incidencias().map((t) => t.value)).toEqual(['Se rompió una caja']);
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(texto()).toContain('Elige un cliente.');
  });

  it('si la recarga termina MIENTRAS se consulta y el cliente ya no está: se quita, se avisa que no se envió y no se manda', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    base.clientes = sinCliente2();
    base.consultas = ['espera'];
    await seguirConLaRecargaEnVuelo();
    await guardar();
    expect(botonDeGuardar()!.textContent).toContain('Guardando');
    await soltarClientes();
    await soltar('soltarConsulta');
    expect(crearCalls()).toHaveLength(0);
    expect(aviso()).toContain(textos.clienteQuitado(2));
    expect(aviso()).toContain(textos.NO_SE_ENVIO_REVISA);
    expect(texto()).not.toContain(REVISANDO);
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, '']);
  });

  it('si la recarga termina MIENTRAS se consulta y el cliente sigue: se manda enseguida, sin pedir otro toque (se mira lo último que se dibujó)', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    base.consultas = ['espera'];
    await seguirConLaRecargaEnVuelo();
    await guardar();
    await soltarClientes();
    await soltar('soltarConsulta');
    expect(texto()).not.toContain(REVISANDO);
    expect(crearCalls()).toHaveLength(1);
    expect(rpcArgs(crearCalls()[0]!).p_entregas).toEqual([
      { cliente_id: CLIENTE_1, incidencias: null },
      { cliente_id: CLIENTE_2, incidencias: 'Se rompió una caja' },
    ]);
  });

  it('sin entregas con un cliente del borrador, no se frena aunque la lista se esté pidiendo', async () => {
    dejarBorrador({ entregas: [] });
    await seguirConLaRecargaEnVuelo();
    await guardar();
    expect(texto()).not.toContain(REVISANDO);
    expect(crearCalls()).toHaveLength(1);
    await soltarClientes();
  });

  it('una entrega cuyo cliente la persona ya cambió por otro no hay que esperarla', async () => {
    dejarBorrador({ entregas: [{ clienteId: CLIENTE_2, incidencias: '' }] });
    await seguirConLaRecargaEnVuelo();
    await elegirEnLista(selectsDeClientes()[0]!, CLIENTE_3);
    await guardar();
    expect(texto()).not.toContain(REVISANDO);
    expect(crearCalls()).toHaveLength(1);
    expect((rpcArgs(crearCalls()[0]!).p_entregas as Array<{ cliente_id: string }>).map((e) => e.cliente_id)).toEqual([CLIENTE_3]);
    await soltarClientes();
  });

  it('lo que no valida se muestra como siempre (con su error y su foco), aunque todavía se esté revisando; «Revisando» es solo para lo que ya se iba a enviar', async () => {
    dejarBorrador({ origen: '', entregas: [{ clienteId: CLIENTE_2, incidencias: '' }] }, { intentadas: [uuid(900)] });
    await seguirConLaRecargaEnVuelo();
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(texto()).not.toContain(REVISANDO);
    expect(origen().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(origen());
    await soltarClientes();
  });

  it('una entrega sin cliente (todavía sin elegir) tampoco se espera: valida como siempre', async () => {
    dejarBorrador({ entregas: [{ clienteId: '', incidencias: '' }] });
    await seguirConLaRecargaEnVuelo();
    await guardar();
    expect(texto()).not.toContain(REVISANDO);
    expect(crearCalls()).toHaveLength(0);
    expect(texto()).toContain('Elige un cliente.');
    await soltarClientes();
  });

  it('un viaje NUEVO (no recuperado) con la lista de clientes pidiéndose de nuevo no se frena', async () => {
    await abrir();
    await unViajeConEntrega(CLIENTE_1);
    base.clientesEnEspera = true;
    // Sin esperar la respuesta: la recarga queda en vuelo hasta que se la suelta.
    await act(async () => {
      void queryClient.invalidateQueries({ queryKey: clientesKeys.list(CUENTA), refetchType: 'active' });
    });
    await settle();
    expect(base.pendientesDeClientes).toHaveLength(1);
    await guardar();
    expect(texto()).not.toContain(REVISANDO);
    expect(consultas()).toHaveLength(0);
    expect(crearCalls()).toHaveLength(1);
    await soltarClientes();
  });

  describe('y si la recarga está en PAUSA (sin señal para la lista)', () => {
    afterEach(() => {
      onlineManager.setOnline(true);
    });

    it('tampoco manda: en pausa no hay recarga que confirme nada; al volver la señal y llegar la lista, el siguiente «Guardar» manda', async () => {
      dejarBorrador({ entregas: conDosEntregas });
      await abrir();
      queryClient.setQueryData(clientesKeys.list(CUENTA), { items: CLIENTES_BASE, truncado: false });
      queryClient.setQueryData(camionesKeys.list(CUENTA), { items: [], truncado: false });
      await act(async () => {
        onlineManager.setOnline(false);
      });
      h.calls.length = 0;
      await click(boton('Seguir'));
      await guardar();
      // La lista está en pausa (nunca salió el pedido) y lo que se manda se frena, aunque la consulta por la clave sí salga.
      expect(callsTo('clientes')).toEqual([]);
      expect(crearCalls()).toHaveLength(0);
      expect(texto()).toContain(REVISANDO);
      await act(async () => {
        onlineManager.setOnline(true);
      });
      await settle(10);
      expect(callsTo('clientes').length).toBeGreaterThan(0);
      await guardar();
      expect(crearCalls()).toHaveLength(1);
    });
  });
});

// Un recuperado cuya recarga de clientes FALLÓ sigue con la lista vieja en memoria, y con datos en memoria no se ve ningún aviso de la carga ni hay
// botón para volver a pedirla. Si de esa lista salió un cliente que ya no existe, el guardado falla (la base lo rechaza antes de insertar nada,
// con 23503). La lista se vuelve a pedir SOLA en ese momento: `useCrearViaje` marca vieja la de clientes cuando el error es de referencia
// (`invalidarTrasGuardar`, `use-viaje-mutations.ts`) y, como el formulario la tiene activa, se pide de nuevo; el siguiente «Guardar» ya la
// tiene confirmada. Estas pruebas fijan eso (y que no hay ningún otro pedido de más); si se saca esa invalidación, el problema vuelve.
describe('un recuperado cuya recarga de clientes falló y sigue con la lista vieja', () => {
  const FK = 'Alguno de los clientes ya no existe: actualiza la lista y elígelo de nuevo.';
  const sinCliente2 = () => CLIENTES_BASE.filter((c) => c.id !== CLIENTE_2);
  const conDosEntregas = [
    { clienteId: CLIENTE_1, incidencias: '' },
    { clienteId: CLIENTE_2, incidencias: 'Se rompió una caja' },
  ];
  const estadoDeLaLista = () => queryClient.getQueryState(clientesKeys.list(CUENTA))?.status;

  /** La lista de memoria TIENE al cliente del borrador y la recarga que se pide al abrir falla (de red): se sigue con esa lista, sin aviso. */
  async function seguirConLaRecargaFallida() {
    await abrir();
    expect(haySinGuardar()).toBe(true);
    queryClient.setQueryData(clientesKeys.list(CUENTA), { items: CLIENTES_BASE, truncado: false });
    base.clientesCaidos = true;
    await click(boton('Seguir'));
    await settle(10);
    expect(callsTo('clientes').length).toBeGreaterThan(0);
    expect(estadoDeLaLista()).toBe('error');
    expect(texto()).not.toContain('No pudimos cargar los clientes');
    expect(selectsDeClientes()[1]!.selectedOptions[0]!.textContent).toBe('Cliente Dos');
  }

  it('el primer «Guardar» manda y falla (un cliente ya no existe), se pide la lista de nuevo y el segundo «Guardar» consulta, quita el cliente, avisa y NO manda', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    await seguirConLaRecargaFallida();
    // Ahora hay señal, y la lista de verdad ya no tiene a ese cliente.
    base.clientesCaidos = false;
    base.clientes = sinCliente2();
    base.inserts = ['cliente-inexistente'];
    const pedidos = callsTo('clientes').length;
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    expect(texto()).toContain(FK);
    expect(callsTo('clientes')).toHaveLength(pedidos + 1);
    await settle(10);
    expect(estadoDeLaLista()).toBe('success');
    // Ya hubo un intento: aunque la lista ya está confirmada, no se quita nada antes de consultar.
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(consultas()).toHaveLength(1);
    await guardar();
    expect(consultas()).toHaveLength(2);
    expect(crearCalls()).toHaveLength(1);
    expect(aviso()).toContain(textos.clienteQuitado(2));
    expect(aviso()).toContain(textos.NO_SE_ENVIO_REVISA);
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, '']);
    expect(incidencias().map((t) => t.value)).toEqual(['Se rompió una caja']);
    // Ese toque no falló: no pidió la lista otra vez.
    expect(callsTo('clientes')).toHaveLength(pedidos + 1);
    // Elige otro cliente y guarda: sale con la misma clave del borrador.
    await elegirEnLista(selectsDeClientes()[1]!, CLIENTE_3);
    await guardar();
    expect(crearCalls()).toHaveLength(2);
    expect(rpcArgs(crearCalls()[1]!).p_client_ref).toBe(uuid(900));
    expect(guardado()).toBeNull();
  });

  it('mientras esa recarga está en vuelo, «Guardar» no manda («revisando»); al llegar, el siguiente consulta, quita y no manda', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    await seguirConLaRecargaFallida();
    base.clientesCaidos = false;
    base.clientes = sinCliente2();
    base.clientesEnEspera = true;
    base.inserts = ['cliente-inexistente'];
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    expect(base.pendientesDeClientes).toHaveLength(1);
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    expect(texto()).toContain(textos.REVISANDO_CLIENTES);
    await soltarClientes();
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    expect(aviso()).toContain(textos.clienteQuitado(2));
    expect(aviso()).toContain(textos.NO_SE_ENVIO_REVISA);
  });

  it('si la recarga vuelve a fallar no hay bucle: se pide una sola vez por «Guardar» fallido y nada más', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    await seguirConLaRecargaFallida();
    base.inserts = ['cliente-inexistente', 'cliente-inexistente'];
    const pedidos = callsTo('clientes').length;
    await guardar();
    await settle(20);
    expect(crearCalls()).toHaveLength(1);
    expect(callsTo('clientes')).toHaveLength(pedidos + 1);
    expect(estadoDeLaLista()).toBe('error');
    await guardar();
    await settle(20);
    expect(crearCalls()).toHaveLength(2);
    expect(callsTo('clientes')).toHaveLength(pedidos + 2);
    await settle(20);
    expect(callsTo('clientes')).toHaveLength(pedidos + 2);
  });

  it('un guardado que falla con la lista SIN error (el fallo fue otro, de red) no pide la lista', async () => {
    dejarBorrador({ entregas: conDosEntregas });
    await abrir();
    await click(boton('Seguir'));
    expect(estadoDeLaLista()).toBe('success');
    base.inserts = ['nunca-llego'];
    const pedidos = callsTo('clientes').length;
    await guardar();
    await settle(10);
    expect(crearCalls()).toHaveLength(1);
    expect(texto()).toContain(NETWORK_SAVE_ERROR_MESSAGE);
    expect(callsTo('clientes')).toHaveLength(pedidos);
  });

  it('un viaje NUEVO con la lista en error (con datos viejos) tampoco la pide cuando falla el guardado', async () => {
    // Datos viejos (más de 30 s) y una recarga que falla: queda en error con la lista a la vista.
    queryClient.setQueryData(clientesKeys.list(CUENTA), { items: CLIENTES_BASE, truncado: false }, { updatedAt: Date.now() - 120_000 });
    base.clientesCaidos = true;
    await abrir();
    await settle(10);
    expect(estadoDeLaLista()).toBe('error');
    await unViajeConEntrega(CLIENTE_1);
    base.inserts = ['nunca-llego'];
    const pedidos = callsTo('clientes').length;
    await guardar();
    await settle(10);
    expect(crearCalls()).toHaveLength(1);
    expect(texto()).toContain(NETWORK_SAVE_ERROR_MESSAGE);
    expect(callsTo('clientes')).toHaveLength(pedidos);
  });
});

// Lo pegado no se corta en el campo: aunque pase de lo que se puede guardar, el borrador tiene que seguir guardándose y recuperándose.
describe('un texto pegado muy largo no frena el borrador', () => {
  it('en la nota y en un problema: se guarda entero, se sigue guardando lo demás y al volver se recupera entero', async () => {
    const nota = 'n'.repeat(30_000);
    const problema = 'p'.repeat(45_000);
    await abrir();
    await unViajeConEntrega();
    await click(botones().find((b) => b.textContent?.includes('Agregar nota')));
    await escribir(byId<HTMLTextAreaElement>('viaje-observaciones'), nota);
    await click(botones().find((b) => b.textContent?.includes('Agregar un problema')));
    await escribir(incidencias()[0]!, problema);
    await ocultar();
    expect(sobre().datos.observaciones).toBe(nota);
    expect(sobre().datos.entregas[0]!.incidencias).toBe(problema);
    // Lo que se escribe después sigue guardándose (no quedó congelado sin avisar).
    await escribir(destino(), 'Otro Destino');
    await ocultar();
    expect(sobre().datos.destino).toBe('Otro Destino');
    await cerrarLaApp();
    await abrir();
    expect(haySinGuardar()).toBe(true);
    await click(boton('Seguir'));
    expect(byId<HTMLTextAreaElement>('viaje-observaciones')!.value).toBe(nota);
    expect(incidencias()[0]!.value).toBe(problema);
    expect(destino().value).toBe('Otro Destino');
  });
});

describe('en modo estricto de React (dos montajes seguidos, como en desarrollo)', () => {
  const estricto = { estricto: true };

  it('escribir, perder la respuesta, cerrar, «Seguir» y guardar: «Ya estaba guardado», sin duplicar', async () => {
    base.inserts = ['respuesta-perdida'];
    await abrir('/viajes/nuevo', estricto);
    await unViajeConEntrega();
    await guardar();
    await cerrarLaApp();
    await abrir('/viajes/nuevo', estricto);
    expect(titulo()).toContain('Tienes un viaje sin guardar');
    await click(boton('Seguir'));
    expect(origen().value).toBe('Ciudad Norte');
    expect(document.activeElement?.id).toBe('viaje-recuperado');
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Viajes.');
    expect(base.filas).toHaveLength(1);
    expect(actualizarCalls()).toHaveLength(0);
    await click(boton('Entendido'));
    expect(guardado()).toBeNull();
  });

  it('lo que ya no existe se avisa una sola vez, y lo recuperado se guarda y se borra', async () => {
    base.clientes = CLIENTES_BASE.filter((c) => c.id !== CLIENTE_2);
    dejarBorrador({ entregas: [{ clienteId: CLIENTE_1, incidencias: '' }, { clienteId: CLIENTE_2, incidencias: 'x' }] });
    await abrir('/viajes/nuevo', estricto);
    await click(boton('Seguir'));
    expect(aviso().split(textos.clienteQuitado(2))).toHaveLength(2);
    await elegirEnLista(selectsDeClientes()[1]!, CLIENTE_3);
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    expect(guardado()).toBeNull();
  });

  it('salir conserva lo escrito y el éxito lo borra aunque la persona se haya ido', async () => {
    await abrir('/viajes/nuevo', estricto);
    await unViaje('Villa Este', 'Monte Oeste');
    await click(byId('irse'));
    expect(sobre().datos.origen).toBe('Villa Este');
    await click(byId('volver-a-nuevo'));
    await click(boton('Seguir'));
    base.inserts = ['espera'];
    await guardar();
    await click(byId('irse'));
    await act(async () => base.soltar!());
    await settle();
    expect(guardado()).toBeNull();
  });

  it('un recuperado guarda con la clave recuperada aun dibujado dos veces', async () => {
    dejarConEntrega({}, { unica: uuid(920) });
    await abrir('/viajes/nuevo', estricto);
    await click(boton('Seguir'));
    await guardar();
    expect(rpcArgs(crearCalls()[0]!).p_client_ref).toBe(uuid(920));
  });
});

describe('sin storage todo funciona como antes', () => {
  const romper = () => {
    for (const metodo of ['getItem', 'setItem', 'removeItem', 'key'] as const) {
      vi.spyOn(Storage.prototype, metodo).mockImplementation(() => {
        throw new DOMException('sin storage', 'SecurityError');
      });
    }
  };

  it('se carga y se guarda un viaje sin pregunta ni consulta', async () => {
    romper();
    await abrir();
    await unViajeConEntrega();
    await ocultar();
    await guardar();
    expect(consultas()).toHaveLength(0);
    expect(base.filas).toHaveLength(1);
    expect(byId('detalle')!.dataset.aviso).toBe('viaje-guardado');
  });

  it('reintentar tras una respuesta perdida sigue como siempre (sin duplicar)', async () => {
    romper();
    base.inserts = ['respuesta-perdida'];
    await abrir();
    await unViaje();
    await guardar();
    await reintentar();
    expect(base.filas).toHaveLength(1);
    expect(byId('detalle')).not.toBeNull();
  });

  it('con la cuota llena (se lee pero no se escribe) también se guarda', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('lleno', 'QuotaExceededError');
    });
    await abrir();
    await unViajeConEntrega();
    await guardar();
    expect(base.filas).toHaveLength(1);
    expect(byId('detalle')).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// En un recuperado, lo que se manda es lo que se ve
// ---------------------------------------------------------------------------

describe('en un recuperado, lo que se manda es lo que se ve', () => {
  const campos = () => [origen(), destino(), ingreso(), selectsDeClientes()[0]!, byId<HTMLButtonElement>('viaje-entregas-agregar')!];

  /** El navegador le puede quitar el foco a un campo que se apaga; jsdom no lo hace (ni deja quitárselo apagado): se imita. */
  async function perderElFoco(campo: HTMLElement) {
    const apagados = [...document.querySelectorAll('fieldset')].filter((grupo) => grupo.disabled);
    await act(async () => {
      for (const grupo of apagados) grupo.disabled = false;
      campo.blur();
      for (const grupo of apagados) grupo.disabled = true;
    });
    expect(document.activeElement).toBe(document.body);
  }

  it('mientras revisa y guarda, los campos quedan apagados; la barra de guardado queda aparte', async () => {
    dejarConEntrega();
    base.consultas = ['espera'];
    base.inserts = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    for (const campo of campos()) expect(campo.matches(':disabled')).toBe(false);
    await guardar();
    for (const campo of campos()) expect(campo.matches(':disabled')).toBe(true);
    expect(botonDeGuardar()!.textContent).toContain('Guardando…');
    expect(botonDeGuardar()!.closest('fieldset')).toBeNull();
    await soltar('soltarConsulta');
    for (const campo of campos()) expect(campo.matches(':disabled')).toBe(true);
    await soltar('soltar');
    expect(base.filas[0]!.origen).toBe('Ciudad Norte');
    expect(byId('detalle')).not.toBeNull();
  });

  it('el contenedor de los campos no ensancha la pantalla', async () => {
    dejarConEntrega();
    await abrir();
    await click(boton('Seguir'));
    const contenedor = origen().closest('fieldset')!;
    expect(contenedor.contains(selectsDeClientes()[0]!)).toBe(true);
    expect(contenedor.className).toContain('min-w-0');
  });

  it('si falla, los campos vuelven y el foco vuelve al campo desde el que se envió', async () => {
    dejarConEntrega();
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    origen().focus();
    await forzarEnvio();
    expect(origen().matches(':disabled')).toBe(true);
    await perderElFoco(origen());
    base.consultaCaida = true;
    await soltar('soltarConsulta');
    expect(texto()).toContain('No hay señal');
    expect(origen().matches(':disabled')).toBe(false);
    expect(document.activeElement).toBe(origen());
  });

  it('si al terminar hay un error en un campo, el foco va a ese campo y no al de antes', async () => {
    dejarConEntrega({ destino: '' }, { intentadas: [uuid(900)] });
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    ingreso().focus();
    await forzarEnvio();
    await perderElFoco(ingreso());
    await soltar('soltarConsulta');
    expect(document.activeElement).toBe(destino());
  });

  it('si mientras revisa cambia la lista de camiones, se manda lo que quedó a la vista', async () => {
    base.camiones = [CAMION_A];
    dejarConEntrega();
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    expect(byId('viaje-camion-linea')!.textContent).toContain('AA 000 AA');
    await guardar();
    base.camiones = [CAMION_B];
    await act(async () => {
      await queryClient.refetchQueries();
    });
    await settle();
    expect(byId('viaje-camion-linea')!.textContent).toContain('BB 000 BB');
    await soltar('soltarConsulta');
    expect(rpcArgs(crearCalls()[0]!).p_camion_id).toBe(CAMION_B.id);
  });

  it('en un viaje que NO es recuperado los campos siguen como antes mientras guarda', async () => {
    base.inserts = ['espera'];
    await abrir();
    await unViaje();
    await guardar();
    expect(origen().matches(':disabled')).toBe(false);
    expect(origen().closest('fieldset')).toBeNull();
    await soltar('soltar');
    expect(byId('detalle')).not.toBeNull();
  });

  it('el aviso de «recuperamos tu viaje» es un estado accesible y puede recibir el foco', async () => {
    dejarConEntrega();
    await abrir();
    await click(boton('Seguir'));
    const nota = byId('viaje-recuperado')!;
    expect(nota.getAttribute('role')).toBe('status');
    expect(nota.getAttribute('tabindex')).toBe('-1');
    expect(nota.textContent).toBe('Recuperamos tu viaje sin guardar. Revísalo antes de guardarlo.');
  });
});

// ---------------------------------------------------------------------------
// El aviso de «cambió en otra ventana»
// ---------------------------------------------------------------------------

describe('el aviso de que el viaje cambió en otra ventana', () => {
  const alerta = () => [...document.querySelectorAll('[role="alert"]')].find((a) => a.textContent?.includes(textos.CAMBIO_EN_OTRA_VENTANA)) ?? null;

  it('aparece apenas se intenta guardar lo escrito (sin tocar «Guardar»), pegado bajo el encabezado, con un botón para volver a abrirlo', async () => {
    await abrir();
    await unViaje();
    await ocultar();
    otraVentana();
    const ajeno = guardado();
    expect(alerta()).toBeNull();
    await escribir(ingreso(), '801');
    await act(async () => {
      await new Promise((r) => setTimeout(r, DEMORA_GUARDADO_MS + 50));
    });
    expect(alerta()).not.toBeNull();
    expect(alerta()!.closest('form')).not.toBeNull();
    expect(alerta()!.parentElement!.className).toContain('sticky');
    expect(alerta()!.parentElement!.className).toContain('top-[calc(4rem+1px)]');
    const reabrir = boton('Volver a abrir')!;
    expect(reabrir.type).toBe('button');
    expect(reabrir.className).toContain('min-h-14');
    expect(reabrir.className).toContain('whitespace-normal');
    // Lo escrito desde acá no se guardó (el borrador sigue siendo el de la otra ventana) ni se envía.
    expect(guardado()).toBe(ajeno);
    expect(ingreso().value).toBe('801');

    await click(reabrir);
    expect(titulo()).toContain('Tienes un viaje sin guardar');
    expect(crearCalls()).toHaveLength(0);
    await click(boton('Seguir'));
    expect(alerta()).toBeNull();
    expect(origen().value).toBe('Ciudad Norte');
  });

  it('en un recuperado también, y «Guardar» desde ahí sigue sin enviar', async () => {
    dejarConEntrega();
    await abrir();
    await click(boton('Seguir'));
    otraVentana();
    await escribir(ingreso(), '802');
    await ocultar();
    expect(alerta()).not.toBeNull();
    await guardar();
    expect(titulo()).toBe('Este viaje se abrió en otra ventana');
    expect(crearCalls()).toHaveLength(0);
  });

  it('si allá se guardó o se descartó, «Volver a abrir» pide revisar la lista antes de dar un formulario vacío', async () => {
    await abrir();
    await unViaje();
    await ocultar();
    localStorage.removeItem(clave());
    await escribir(ingreso(), '803');
    await ocultar();
    expect(alerta()).not.toBeNull();
    await click(boton('Volver a abrir'));
    expect(titulo()).toBe('Ese viaje sin guardar ya no está');
    expect(texto()).toContain('Revisa la lista antes de anotarlo de nuevo.');
    await click(boton('Continuar'));
    expect(origen().value).toBe('');
    expect(alerta()).toBeNull();
  });

  it('no aparece por el propio guardado', async () => {
    base.inserts = ['espera'];
    await abrir();
    await unViaje();
    await guardar();
    await ocultar();
    expect(alerta()).toBeNull();
    await soltar('soltar');
    expect(byId('detalle')).not.toBeNull();
    expect(alerta()).toBeNull();
  });

  /** Se manda y, con el pedido todavía en vuelo, otra ventana toma lo guardado y acá se nota. */
  async function tomarDuranteElEnvio(como: 'espera' | 'espera-y-falla') {
    base.inserts = [como];
    await abrir();
    await unViaje();
    await guardar();
    otraVentana();
    await escribir(ingreso(), '805');
    await ocultar();
    expect(botonDeGuardar()!.textContent).toContain('Guardando');
  }

  it('no aparece durante el envío; si el intento falla, aparece apenas termina', async () => {
    await tomarDuranteElEnvio('espera-y-falla');
    expect(alerta()).toBeNull();
    await soltar('soltar');
    expect(alerta()).not.toBeNull();
  });

  it('si ese envío termina guardando, no aparece', async () => {
    await tomarDuranteElEnvio('espera');
    expect(alerta()).toBeNull();
    await soltar('soltar');
    expect(byId('detalle')).not.toBeNull();
    expect(alerta()).toBeNull();
  });

  it('no aparece al descartar, vaciar el formulario ni volver a escribir', async () => {
    dejarConEntrega();
    await abrir();
    await click(boton('Descartar'));
    await agregarEntrega();
    await ocultar();
    await click(botones().find((b) => b.getAttribute('aria-label') === 'Quitar entrega 1'));
    await ocultar();
    expect(guardado()).toBeNull();
    await unViaje('Villa Este', 'Monte Oeste');
    await ocultar();
    expect(alerta()).toBeNull();
  });

  it('no aparece tras un cierre (limpieza al cerrar sesión)', async () => {
    await abrir();
    await unViaje();
    await ocultar();
    borrarTodosLosBorradores();
    await escribir(ingreso(), '804');
    await ocultar();
    expect(alerta()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Lo de siempre sigue funcionando
// ---------------------------------------------------------------------------

describe('lo de siempre del formulario de viaje sigue funcionando', () => {
  it('«Repetir un recorrido» sigue: completa origen y destino, se guarda en el borrador y al guardar se abre el viaje', async () => {
    base.recientes = [RECIENTE_1];
    await abrir();
    const repetir = botones().find((b) => b.textContent?.includes('Villa Este'));
    await click(repetir);
    expect(origen().value).toBe('Villa Este');
    expect(destino().value).toBe('Monte Oeste');
    await ocultar();
    expect(sobre().datos).toMatchObject({ origen: 'Villa Este', destino: 'Monte Oeste' });
    await guardar();
    expect(byId('detalle')!.dataset.aviso).toBe('viaje-guardado');
  });

  it('un recuperado no ofrece «Repetir un recorrido» (ya tiene origen y destino)', async () => {
    base.recientes = [RECIENTE_1];
    dejarConEntrega();
    await abrir();
    await click(boton('Seguir'));
    expect(botones().find((b) => b.textContent?.includes('Villa Este'))).toBeUndefined();
  });

  it('los pliegues de los km y de la nota se ven abiertos si lo recuperado tiene algo, y plegados si no', async () => {
    dejarBorrador({ kmRecorridos: '450', observaciones: '', entregas: [{ clienteId: '', incidencias: '' }] });
    await abrir();
    await click(boton('Seguir'));
    expect(byId<HTMLInputElement>('viaje-km-recorridos')!.value).toBe('450');
    expect(byId('viaje-observaciones')).toBeNull();
    expect(botones().some((b) => b.textContent?.includes('Agregar nota'))).toBe(true);
    expect(botones().some((b) => b.textContent?.includes('Agregar kilómetros'))).toBe(false);
    expect(botones().some((b) => b.textContent?.includes('Agregar un problema'))).toBe(true);
  });

  it('la fecha recuperada se ve en su fila: el día elegido, o «hoy»', async () => {
    dejarConEntrega({ fecha: '2026-01-02', eligioFecha: true });
    await abrir();
    await click(boton('Seguir'));
    expect(byId('viaje-fecha-linea')!.textContent).toContain('2 ene');
    expect(byId('viaje-fecha-linea')!.textContent).not.toContain('hoy');
    await cerrarLaApp();
    localStorage.clear();
    dejarConEntrega();
    await abrir();
    await click(boton('Seguir'));
    expect(byId('viaje-fecha-linea')!.textContent).toContain('hoy');
  });

  it('el viaje guardado abre su detalle con «Volver» a la lista de su mes', async () => {
    await abrir();
    await click(botones().find((b) => b.getAttribute('aria-label') === 'Cambiar la fecha'));
    await escribir(byId<HTMLInputElement>('viaje-fecha'), '2026-02-05');
    await unViaje();
    await guardar();
    expect(byId('detalle')!.dataset.volver).toBe('?mes=2026-02');
    expect(byId('detalle')!.dataset.path).toBe(`/viajes/${base.filas[0]!.id}`);
  });
});

// ---------------------------------------------------------------------------
// Detalles que cuidan lo anotado
// ---------------------------------------------------------------------------

describe('detalles que cuidan lo anotado', () => {
  const recientesPedidos = () => callsTo('viajes').filter((c) => c.ops.some((o) => o.m === 'limit')).length;

  it('la fecha que se había elegido sigue contando como escrito: vaciar lo demás no borra el borrador, ni cambiarla y volver a ponerla', async () => {
    dejarBorrador({ origen: '', destino: '', fecha: '2026-01-02', eligioFecha: true });
    await abrir();
    await click(boton('Seguir'));
    await escribir(ingreso(), '5');
    await ocultar();
    expect(sobre().datos.eligioFecha).toBe(true);
    await escribir(ingreso(), '');
    await ocultar();
    expect(guardado()).not.toBeNull();
    await click(botones().find((b) => b.getAttribute('aria-label') === 'Cambiar la fecha'));
    await escribir(byId<HTMLInputElement>('viaje-fecha'), '2026-01-03');
    await escribir(byId<HTMLInputElement>('viaje-fecha'), '2026-01-02');
    await ocultar();
    expect(sobre().datos).toMatchObject({ fecha: '2026-01-02', eligioFecha: true });
  });

  it('si ya estaba guardado, la lista de viajes se vuelve a pedir (la respuesta perdida la había dejado vieja)', async () => {
    dejarConEntrega({}, { intentadas: [uuid(900)] });
    base.filas = [{ id: VIAJE_EXISTENTE, client_ref: uuid(900), fecha: todayLocal() }];
    await abrir();
    await click(boton('Seguir'));
    const antes = recientesPedidos();
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Viajes.');
    expect(recientesPedidos()).toBeGreaterThan(antes);
  });

  it('«Descartar» no se lleva por delante lo que otra ventana dejó mientras tanto: pregunta por eso', async () => {
    dejarConEntrega();
    await abrir();
    const ajeno = { ...sobre(), id: uuid(777), datos: { ...sobre().datos, origen: 'Origen Ajeno' } };
    localStorage.setItem(clave(), JSON.stringify(ajeno));
    await click(boton('Descartar'));
    expect(titulo()).toContain('Tienes un viaje sin guardar');
    expect(texto()).toContain('Origen Ajeno');
    expect(sobre().id).toBe(uuid(777));
  });

  it('si se quita algo dos veces, «Todavía no se envió…» se dice una sola vez (y cada cliente quitado, el suyo)', async () => {
    dejarBorrador(
      { entregas: [{ clienteId: CLIENTE_1, incidencias: '' }, { clienteId: CLIENTE_2, incidencias: '' }, { clienteId: CLIENTE_3, incidencias: '' }] },
      { intentadas: [uuid(900)] },
    );
    base.clientes = CLIENTES_BASE.filter((c) => c.id !== CLIENTE_2);
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(aviso()).toContain(textos.clienteQuitado(2));
    // Otro cliente se borra mientras tanto: un segundo toque quita también ese.
    base.clientes = CLIENTES_BASE.filter((c) => c.id === CLIENTE_1);
    await act(async () => {
      await queryClient.refetchQueries();
    });
    await settle();
    await guardar();
    expect(crearCalls()).toHaveLength(0);
    expect(aviso()).toContain(textos.clienteQuitado(3));
    expect(aviso().split(textos.NO_SE_ENVIO_REVISA)).toHaveLength(2);
    expect(aviso().split(textos.clienteQuitado(2))).toHaveLength(2);
  });

  it('después de un intento que no terminó, lo que ya no existe no se quita antes de consultar', async () => {
    dejarBorrador({ entregas: [{ clienteId: CLIENTE_1, incidencias: '' }, { clienteId: CLIENTE_2, incidencias: 'Se rompió una caja' }] });
    base.inserts = ['nunca-llego'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    // Mientras tanto el cliente 2 se borra y la lista se vuelve a leer.
    base.clientes = CLIENTES_BASE.filter((c) => c.id !== CLIENTE_2);
    await act(async () => {
      await queryClient.refetchQueries();
    });
    await settle();
    expect(aviso()).toBe(textos.VIAJE_RECUPERADO);
    expect(selectsDeClientes().map((s) => s.value)).toEqual([CLIENTE_1, CLIENTE_2]);
    await guardar();
    expect(crearCalls()).toHaveLength(1);
    expect(aviso()).toContain(textos.clienteQuitado(2));
    expect(aviso()).toContain(textos.NO_SE_ENVIO_REVISA);
  });
});
