import { Fragment, StrictMode, act, useMemo, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter, Route, Routes, useLocation, type InitialEntry } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El borrador de «Nuevo gasto» de punta a punta: la pantalla real, los hooks reales, el escritor real y `localStorage`. Solo Supabase
// es de mentira: una «base» en memoria que guarda lo insertado con su `client_ref`, rechaza uno repetido (23505) y contesta la consulta
// por claves. Sirve para simular la respuesta perdida, el pedido que nunca llega y la señal caída. Todos los datos son inventados.
type Op = { m: string; args: unknown[] };
type Call = { target: string; ops: Op[] };

const h = vi.hoisted(() => {
  const calls: Array<{ target: string; ops: Array<{ m: string; args: unknown[] }> }> = [];
  const state = { responder: null as null | ((call: { target: string; ops: Array<{ m: string; args: unknown[] }> }) => unknown) };
  function from(target: string) {
    const call = { target, ops: [] as Array<{ m: string; args: unknown[] }> };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {};
    for (const m of ['select', 'update', 'insert', 'delete', 'eq', 'is', 'in', 'abortSignal', 'order', 'limit', 'gte', 'lt', 'maybeSingle']) {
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
  return { calls, state, from };
});

vi.mock('@/lib/supabase', () => ({ supabase: { from: h.from } }));

import { RequireMember } from '@/app/guards';
import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import { borrarTodosLosBorradores } from '@/features/borrador/borrador-limpieza';
import { DEMORA_GUARDADO_MS, crearEscritorDeBorrador } from '@/features/borrador/borrador-escritor';
import { claveDeBorrador, type Borrador } from '@/features/borrador/borrador-sobre';
import type { Categoria } from '@/features/gastos/categorias';
import { CLIENT_REF_CONSTRAINT } from '@/features/gastos/client-ref';
import { COMBUSTIBLE_CATEGORIA_ID, GASTOS_VARIOS_CATEGORIA_ID } from '@/features/gastos/constants';
import { BORRADOR_DE_GASTO, type DatosDelBorradorDeGasto } from '@/features/gastos/gasto-borrador';
import * as textos from '@/features/gastos/gasto-borrador-textos';
import { GastoFormPage } from '@/features/gastos/gasto-form-page';
import { MemberProvider } from '@/features/member/member-provider';
import { todayLocal } from '@/lib/dates';
import { queryClient } from '@/lib/query-client';

// ---------------------------------------------------------------------------
// Datos inventados
// ---------------------------------------------------------------------------

const uuid = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const USUARIO = uuid(1);
const CUENTA = uuid(2);
const PEAJES = uuid(11);
const LAVADO = uuid(12);
const CATS_BASE: Categoria[] = [
  { id: COMBUSTIBLE_CATEGORIA_ID, nombre: 'Combustible', activa: true, transportista_id: null },
  { id: GASTOS_VARIOS_CATEGORIA_ID, nombre: 'Gastos varios', activa: true, transportista_id: null },
  { id: PEAJES, nombre: 'Peajes', activa: true, transportista_id: null },
  { id: LAVADO, nombre: 'Lavado', activa: true, transportista_id: CUENTA },
];
type CamionFalso = { id: string; patente: string; marca: null; modelo: null; anio: null; activa: boolean };
const camion = (n: number, patente: string, activa = true): CamionFalso => ({ id: uuid(n), patente, marca: null, modelo: null, anio: null, activa });
const CAMION_A = camion(21, 'AA000AA');
const CAMION_B = camion(22, 'BB000BB');
type ViajeFalso = { id: string; fecha: string; origen: string; destino: string; camion_id: string | null };
const VIAJE_1: ViajeFalso = { id: uuid(31), fecha: '2026-11-20', origen: 'Ciudad Norte', destino: 'Puerto Sur', camion_id: null };
const VIAJE_2: ViajeFalso = { id: uuid(32), fecha: '2026-11-21', origen: 'Puerto Sur', destino: 'Villa Este', camion_id: null };
/** No está entre los recientes: solo se puede pedir por id. */
const VIAJE_VIEJO: ViajeFalso = { id: uuid(33), fecha: '2026-01-05', origen: 'Monte Oeste', destino: 'Ciudad Norte', camion_id: null };
const GASTO_ID = uuid(41);

// ---------------------------------------------------------------------------
// La base de mentira
// ---------------------------------------------------------------------------

type Fila = Record<string, unknown> & { client_ref: string; fecha: string };
type Resp = { data: unknown; error: { message: string; code: string; details?: string; hint?: string } | null; status: number };
const ok = (data: unknown): Resp => ({ data, error: null, status: 200 });
const sinRed = (): Resp => ({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, status: 0 });
const repetido = (): Resp => ({
  data: null,
  error: { code: '23505', message: `duplicate key value violates unique constraint "${CLIENT_REF_CONSTRAINT}"` },
  status: 409,
});

const base = {
  filas: [] as Fila[],
  categorias: CATS_BASE,
  camiones: [CAMION_A] as CamionFalso[],
  recientes: [VIAJE_1, VIAJE_2],
  viajes: [VIAJE_1, VIAJE_2, VIAJE_VIEJO],
  activo: null as string | null,
  /** Cómo responde cada INSERT, en orden; sin más, se guarda bien. */
  inserts: [] as Array<'bien' | 'respuesta-perdida' | 'nunca-llego' | 'repetido' | 'espera' | 'espera-y-falla'>,
  /** Mientras esté, la consulta por claves falla. */
  consultaCaida: false,
  /** Cómo responde cada consulta por claves, en orden; sin más, al momento. «espera» la deja colgada hasta `soltarConsulta()`. */
  consultas: [] as Array<'bien' | 'espera'>,
  soltarConsulta: null as null | (() => void),
  viajeCaido: false,
  /** Mientras esté, el viaje pedido por id queda colgado hasta `soltarViaje()`. */
  viajeEnEspera: false,
  soltarViaje: null as null | (() => void),
  /** Lo que se ve en `localStorage` en el momento en que llega cada INSERT. */
  borradorAlInsertar: [] as Array<string | null>,
  soltar: null as null | (() => void),
};

const clave = () => claveDeBorrador(USUARIO, 'gasto');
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
  datos: DatosDelBorradorDeGasto;
};
const sobre = () => JSON.parse(guardado()!) as Sobre;
const refDe = (categoriaId: string, de: Sobre = sobre()) => new Map(de.clavesPorCategoria).get(categoriaId)!;

function responder(call: Call): unknown {
  const op = (m: string) => call.ops.find((o) => o.m === m);
  if (call.target === 'miembros') {
    return ok({ rol: 'admin', tema: 'dark', color_acento: '#F59E0B', transportista_id: CUENTA, camion_activo_id: base.activo, transportistas: { nombre: 'Transportes Ejemplo' } });
  }
  if (call.target === 'categorias_gasto') return ok(base.categorias);
  if (call.target === 'camiones') return ok(base.camiones);
  if (call.target === 'viajes') {
    if (op('limit')) return ok(base.recientes);
    if (base.viajeCaido) return sinRed();
    const contestar = () => ok(base.viajes.find((viaje) => viaje.id === op('eq')!.args[1]) ?? null);
    if (base.viajeEnEspera) {
      return new Promise((resolve) => {
        base.soltarViaje = () => resolve(contestar());
      });
    }
    return contestar();
  }
  if (call.target === 'gastos') {
    if (op('insert')) {
      const cuerpo = op('insert')!.args[0] as Fila | Fila[];
      const filas = Array.isArray(cuerpo) ? cuerpo : [cuerpo];
      base.borradorAlInsertar.push(guardadoSiSePuede());
      const como = base.inserts.shift() ?? 'bien';
      if (como === 'nunca-llego') return sinRed();
      if (como === 'repetido') return repetido();
      const guardar = (): Resp => {
        if (filas.some((fila) => base.filas.some((otra) => otra.client_ref === fila.client_ref))) return repetido();
        base.filas.push(...filas);
        return ok(null);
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
    if (op('update')) return ok([{ id: GASTO_ID }]);
    if (op('in')) {
      const [columna, refs] = op('in')!.args as [string, string[]];
      expect(columna).toBe('client_ref');
      const contestar = () => {
        if (base.consultaCaida) return sinRed();
        return ok(base.filas.filter((fila) => refs.includes(fila.client_ref)).map((fila) => ({ id: GASTO_ID, fecha: fila.fecha })));
      };
      if (base.consultas.shift() === 'espera') {
        return new Promise((resolve) => {
          base.soltarConsulta = () => resolve(contestar());
        });
      }
      return contestar();
    }
    return ok({
      id: GASTO_ID, categoria_id: PEAJES, fecha: '2026-11-01', monto: 900, descripcion: null, metodo_pago: 'efectivo', litros: null,
      precio_por_litro: null, km_odometro: null, tanque_lleno: null, camion_id: null, viaje_id: null, viajes: null,
    });
  }
  throw new Error(`pedido inesperado: ${call.target}`);
}

const gastos = () => h.calls.filter((c) => c.target === 'gastos');
const inserts = () => gastos().filter((c) => c.ops.some((o) => o.m === 'insert'));
const updates = () => gastos().filter((c) => c.ops.some((o) => o.m === 'update'));
const consultas = () => gastos().filter((c) => c.ops.some((o) => o.m === 'in'));
const refsConsultadas = (call: Call) => call.ops.find((o) => o.m === 'in')!.args[1] as string[];
const filasDe = (call: Call) => {
  const cuerpo = call.ops.find((o) => o.m === 'insert')!.args[0] as Fila | Fila[];
  return Array.isArray(cuerpo) ? cuerpo : [cuerpo];
};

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
  const state = (location.state as { aviso?: string; cantidad?: unknown } | null) ?? {};
  return (
    <div id="lista" data-aviso={state.aviso ?? ''} data-search={location.search}>
      lista
    </div>
  );
}
function DetalleProbe() {
  const location = useLocation();
  return (
    <div id="detalle" data-path={location.pathname} data-aviso={(location.state as { aviso?: string } | null)?.aviso ?? ''}>
      detalle
    </div>
  );
}

let root: Root | null = null;
let container: HTMLElement | null = null;
let errorSpy: ReturnType<typeof vi.spyOn>;

async function settle(veces = 6) {
  for (let i = 0; i < veces; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function abrir(entry: InitialEntry = '/gastos/nuevo', { estricto = false } = {}) {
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
              <Link id="volver-a-nuevo" to="/gastos/nuevo" aria-label="volver" />
              <RequireMember>
                <Routes>
                  <Route path="/gastos/nuevo" element={<GastoFormPage modo="nuevo" />} />
                  <Route path="/gastos/:id/editar" element={<GastoFormPage modo="editar" />} />
                  <Route path="/gastos" element={<ListaProbe />} />
                  <Route path="/viajes/:id" element={<DetalleProbe />} />
                  <Route path="/otra" element={<div id="otra">otra</div>} />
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
const casilla = (id: string) => document.querySelector<HTMLInputElement>(`input[type="checkbox"][value="${id}"]`)!;
const marcadas = () => [...document.querySelectorAll<HTMLInputElement>('fieldset input[type="checkbox"]:checked')].map((c) => c.value);
const titulo = () => document.querySelector('section h2')?.textContent ?? '';
const monto = (categoriaId?: string) => byId<HTMLInputElement>(categoriaId ? `gasto-monto-${categoriaId}` : 'gasto-monto')!;
const aviso = () => byId('gasto-recuperado')?.textContent ?? '';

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
/** Marca un método de pago (el grupo del bloque de esa categoría, o el único). */
async function pagar(categoriaId?: string, valor = 'efectivo') {
  const prefijo = categoriaId ? `gasto-metodo-${categoriaId}-` : 'gasto-metodo-';
  await click(document.querySelector<HTMLInputElement>(`input[type="radio"][id^="${prefijo}"][value="${valor}"]`));
}
const guardar = async () => {
  await click(botones().find((b) => b.type === 'submit' && /^Guardar/.test(b.textContent ?? '')));
};
const reintentar = () => click(boton('Reintentar'));
/** El celular guarda lo pendiente cuando la página se va. */
async function ocultar() {
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'));
  });
}
async function abrirNotaYViaje() {
  const abrirlo = botones().find((b) => b.getAttribute('aria-controls') === 'gasto-pliegue');
  if (abrirlo) await click(abrirlo);
}
async function unPeaje(valor = '800') {
  await click(casilla(PEAJES));
  await escribir(monto(), valor);
  await pagar();
}
async function peajeYLavado() {
  await click(casilla(PEAJES));
  await click(casilla(LAVADO));
  await escribir(monto(PEAJES), '800');
  await pagar(PEAJES);
  await escribir(monto(LAVADO), '1.500');
  await pagar(LAVADO);
}

/** Un borrador puesto a mano (con el escritor real), como lo habría dejado otra vez de la app. */
function dejarBorrador(
  datos: Partial<DatosDelBorradorDeGasto>,
  { porCategoria = [], intentadas = [], unica = uuid(900) }: { porCategoria?: Array<[string, string]>; intentadas?: string[]; unica?: string } = {},
) {
  const completos: DatosDelBorradorDeGasto = {
    elegidas: [],
    bloques: [],
    fecha: todayLocal(),
    eligioFecha: false,
    viajeId: '',
    eligioViaje: false,
    combustible: { camionId: '', litros: '', kmOdometro: '', tanqueLleno: '' },
    ...datos,
  };
  const escritor = crearEscritorDeBorrador({
    definicion: BORRADOR_DE_GASTO,
    userId: USUARIO,
    transportistaId: CUENTA,
    leerContenido: () => ({ hayAlgo: true, claves: { unica, porCategoria: new Map(porCategoria) }, datos: completos }),
  });
  if (intentadas.length > 0) expect(escritor.antesDeEnviar(intentadas)).toBe('anotado');
  else {
    escritor.guardarLuego();
    escritor.flush();
  }
  expect(guardado()).not.toBeNull();
}
const bloque = (categoriaId: string, montoEscrito = '800') => ({ categoriaId, monto: montoEscrito, descripcion: '', metodoPago: 'efectivo' as const });
/** El borrador de un peaje listo para guardar. */
const dejarPeaje = (extra: Partial<DatosDelBorradorDeGasto> = {}, claves: Parameters<typeof dejarBorrador>[1] = {}) =>
  dejarBorrador({ elegidas: [PEAJES], bloques: [bloque(PEAJES)], ...extra }, { porCategoria: [[PEAJES, uuid(901)]], ...claves });
/** Otra ventana toma lo guardado. */
function otraVentana() {
  let tomado: Borrador<DatosDelBorradorDeGasto> | null = null;
  const escritor = crearEscritorDeBorrador({
    definicion: BORRADOR_DE_GASTO,
    userId: USUARIO,
    transportistaId: CUENTA,
    leerContenido: () => (tomado ? { hayAlgo: true, claves: tomado.claves, datos: tomado.datos } : null),
  });
  tomado = escritor.tomar(sobre().id);
  expect(tomado).not.toBeNull();
  return escritor;
}

beforeEach(() => {
  h.calls.length = 0;
  h.state.responder = responder as never;
  Object.assign(base, {
    filas: [],
    categorias: CATS_BASE,
    camiones: [CAMION_A],
    recientes: [VIAJE_1, VIAJE_2],
    viajes: [VIAJE_1, VIAJE_2, VIAJE_VIEJO],
    activo: null,
    inserts: [],
    consultaCaida: false,
    consultas: [],
    soltarConsulta: null,
    viajeCaido: false,
    viajeEnEspera: false,
    soltarViaje: null,
    borradorAlInsertar: [],
    soltar: null,
  });
  localStorage.clear();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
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
});

// ---------------------------------------------------------------------------
// Escribir
// ---------------------------------------------------------------------------

describe('qué se guarda y cuándo', () => {
  it('abrir y no tocar nada no guarda nada, tampoco con el viaje preseleccionado', async () => {
    await abrir();
    await ocultar();
    expect(guardado()).toBeNull();
    await cerrarLaApp();
    await abrir(`/gastos/nuevo?viaje=${VIAJE_1.id}`);
    expect(byId<HTMLSelectElement>('gasto-viaje')!.value).toBe(VIAJE_1.id);
    await ocultar();
    await cerrarLaApp();
    expect(guardado()).toBeNull();
  });

  it('marcar y desmarcar sin escribir no deja nada', async () => {
    await abrir();
    await click(casilla(PEAJES));
    await ocultar();
    expect(guardado()).not.toBeNull();
    await click(casilla(PEAJES));
    await ocultar();
    expect(guardado()).toBeNull();
  });

  it('se guarda lo escrito, solo con las claves permitidas: sin nombres, etiquetas, patentes ni el viaje de llegada', async () => {
    base.camiones = [CAMION_A, CAMION_B];
    base.activo = CAMION_B.id;
    await abrir({ pathname: '/gastos/nuevo', search: `?viaje=${VIAJE_1.id}`, state: { desdeViaje: VIAJE_1.id, volverViaje: '' } });
    await click(casilla(COMBUSTIBLE_CATEGORIA_ID));
    await escribir(monto(), '40.000');
    await escribir(byId<HTMLInputElement>('gasto-litros'), '40');
    await ocultar();
    const crudo = guardado()!;
    expect(Object.keys(JSON.parse(crudo)).sort()).toEqual(
      ['v', 'userId', 'transportistaId', 'guardadoEn', 'id', 'pestana', 'clave', 'clavesPorCategoria', 'intentadas', 'datos'].sort(),
    );
    const { datos, intentadas } = sobre();
    expect(Object.keys(datos).sort()).toEqual(['bloques', 'combustible', 'elegidas', 'eligioFecha', 'eligioViaje', 'fecha', 'viajeId'].sort());
    expect(Object.keys(datos.bloques[0]!).sort()).toEqual(['categoriaId', 'descripcion', 'metodoPago', 'monto']);
    expect(Object.keys(datos.combustible).sort()).toEqual(['camionId', 'kmOdometro', 'litros', 'tanqueLleno']);
    // El camión que se VEÍA (el activo precompletado), aunque no se haya tocado.
    expect(datos.combustible).toEqual({ camionId: CAMION_B.id, litros: '40', kmOdometro: '', tanqueLleno: '' });
    expect(datos.viajeId).toBe(VIAJE_1.id);
    expect(datos.eligioViaje).toBe(false);
    expect(intentadas).toEqual([]);
    for (const prohibido of ['BB000BB', 'Combustible', 'Ciudad Norte', 'Puerto Sur', 'desdeViaje', 'persona@correo.test']) {
      expect(crudo).not.toContain(prohibido);
    }
  });

  it('la clave de cada categoría se crea al marcarla y es la que después se manda', async () => {
    await abrir();
    await click(casilla(PEAJES));
    await ocultar();
    const primera = refDe(PEAJES);
    expect(primera).toBeTruthy();
    await click(casilla(LAVADO));
    await ocultar();
    const antes = sobre();
    expect(antes.clavesPorCategoria).toHaveLength(2);
    expect(refDe(PEAJES)).toBe(primera);
    expect(antes.intentadas).toEqual([]);
    await escribir(monto(PEAJES), '800');
    await pagar(PEAJES);
    await escribir(monto(LAVADO), '5');
    await pagar(LAVADO);
    await guardar();
    expect(Object.fromEntries(filasDe(inserts()[0]!).map((fila) => [fila.categoria_id as string, fila.client_ref]))).toEqual({
      [PEAJES]: refDe(PEAJES, antes),
      [LAVADO]: refDe(LAVADO, antes),
    });
  });

  it('antes de mandar, lo guardado ya dice qué claves se intentan; al guardar bien se borra', async () => {
    await abrir();
    await unPeaje();
    await guardar();
    const alMandar = JSON.parse(base.borradorAlInsertar[0]!) as Sobre;
    expect(alMandar.intentadas).toEqual([filasDe(inserts()[0]!)[0]!.client_ref]);
    expect(alMandar.intentadas).toEqual([alMandar.clave]);
    expect(byId('lista')!.dataset.aviso).toBe('guardado');
    expect(guardado()).toBeNull();
    // Un gasto nuevo no consulta antes de mandar.
    expect(consultas()).toHaveLength(0);
  });

  it('cambiar la fecha cuenta como escrito; volver a la que venía puesta, no', async () => {
    await abrir();
    await click(botones().find((b) => b.getAttribute('aria-label') === 'Cambiar la fecha'));
    await escribir(byId<HTMLInputElement>('gasto-fecha'), '2026-01-02');
    await ocultar();
    expect(sobre().datos).toMatchObject({ fecha: '2026-01-02', eligioFecha: true });
    await escribir(byId<HTMLInputElement>('gasto-fecha'), todayLocal());
    await ocultar();
    expect(guardado()).toBeNull();
  });

  it('elegir un viaje cuenta como escrito', async () => {
    await abrir();
    await abrirNotaYViaje();
    await elegirEnLista(byId<HTMLSelectElement>('gasto-viaje'), VIAJE_2.id);
    await ocultar();
    expect(sobre().datos).toMatchObject({ viajeId: VIAJE_2.id, eligioViaje: true });
  });

  it('salir enseguida (antes del guardado diferido) lo conserva', async () => {
    await abrir();
    await click(casilla(PEAJES));
    await escribir(monto(), '75');
    await click(byId('irse'));
    expect(byId('otra')).not.toBeNull();
    expect(sobre().datos.bloques[0]!.monto).toBe('75');
  });
});

// ---------------------------------------------------------------------------
// La pregunta
// ---------------------------------------------------------------------------

describe('la pregunta al abrir con algo sin guardar', () => {
  it('reemplaza al formulario, dice cuándo, resume lo anotado con el total y toma el foco', async () => {
    dejarBorrador({ elegidas: [PEAJES, LAVADO], bloques: [bloque(PEAJES, '800'), bloque(LAVADO, '1.500')] });
    await abrir();
    const hora = new Date(sobre().guardadoEn);
    const esperada = `${String(hora.getHours()).padStart(2, '0')}:${String(hora.getMinutes()).padStart(2, '0')}`;
    expect(titulo()).toBe(`Tienes un gasto sin guardar (de hoy a las ${esperada})`);
    expect(document.activeElement).toBe(document.querySelector('section h2'));
    expect([...document.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Lavado: $ 1.500', 'Peajes: $ 800']);
    expect(texto()).toContain('Total anotado: $ 2.300');
    expect(document.querySelector('form')).toBeNull();
    expect(boton('Seguir')!.className).toContain('min-h-14');
    expect(boton('Descartar')!.className).toContain('min-h-14');
  });

  it('mientras se decide no se escribe, y salir sin elegir lo deja igual', async () => {
    dejarPeaje();
    const antes = guardado();
    await abrir();
    await ocultar();
    await click(byId('irse'));
    expect(guardado()).toBe(antes);
    await click(byId('volver-a-nuevo'));
    expect(titulo()).toContain('Tienes un gasto sin guardar');
    expect(inserts()).toHaveLength(0);
  });

  it('«Seguir» restaura todo, con el foco en el aviso, y abrir y salir sin cambios no renueva la hora', async () => {
    base.camiones = [CAMION_A, CAMION_B];
    base.activo = CAMION_A.id;
    dejarBorrador(
      {
        elegidas: [COMBUSTIBLE_CATEGORIA_ID],
        bloques: [{ categoriaId: COMBUSTIBLE_CATEGORIA_ID, monto: '40.000', descripcion: 'Estación del cruce', metodoPago: 'transferencia' }],
        fecha: '2026-01-02',
        eligioFecha: true,
        viajeId: VIAJE_VIEJO.id,
        eligioViaje: true,
        combustible: { camionId: CAMION_B.id, litros: '40', kmOdometro: '154.000', tanqueLleno: 'si' },
      },
      { porCategoria: [[COMBUSTIBLE_CATEGORIA_ID, uuid(902)]] },
    );
    const antes = sobre();
    await abrir();
    await click(boton('Seguir'));
    expect(document.activeElement?.id).toBe('gasto-recuperado');
    expect(aviso()).toBe(textos.GASTO_RECUPERADO);
    expect(marcadas()).toEqual([COMBUSTIBLE_CATEGORIA_ID]);
    expect(monto().value).toBe('40.000');
    expect(byId<HTMLTextAreaElement>('gasto-descripcion')!.value).toBe('Estación del cruce');
    expect(document.querySelector<HTMLInputElement>('input[id^="gasto-metodo-"]:checked')!.value).toBe('transferencia');
    expect(byId<HTMLInputElement>('gasto-litros')!.value).toBe('40');
    expect(byId<HTMLInputElement>('gasto-km')!.value).toBe('154.000');
    expect(byId('gasto-fecha-linea')!.textContent).toContain('2 ene');
    // Un viaje que no está entre los recientes se pide por id y queda elegido.
    expect(byId<HTMLSelectElement>('gasto-viaje')!.value).toBe(VIAJE_VIEJO.id);
    // El camión que se veía, no el activo.
    expect(byId('gasto-camion-linea')!.textContent).toContain('BB 000 BB');
    expect(sobre().pestana).not.toBe(antes.pestana);
    await click(byId('irse'));
    const despues = sobre();
    expect(despues.guardadoEn).toBe(antes.guardadoEn);
    expect(despues.id).toBe(antes.id);
    expect(despues.clavesPorCategoria).toEqual(antes.clavesPorCategoria);
    expect(despues.clave).toBe(antes.clave);
  });

  it('lo que se sigue escribiendo se guarda con las claves recuperadas', async () => {
    dejarPeaje();
    const antes = sobre();
    await abrir();
    await click(boton('Seguir'));
    await escribir(monto(), '900');
    await ocultar();
    expect(sobre().datos.bloques[0]!.monto).toBe('900');
    expect(sobre().clave).toBe(antes.clave);
    expect(sobre().clavesPorCategoria).toEqual(antes.clavesPorCategoria);
  });

  it('«Seguir» usa lo que está guardado AHORA, no lo que se mostró', async () => {
    dejarPeaje();
    await abrir();
    const cambiado = { ...sobre() };
    cambiado.datos.bloques[0]!.monto = '999';
    localStorage.setItem(clave(), JSON.stringify(cambiado));
    await click(boton('Seguir'));
    expect(monto().value).toBe('999');
  });

  it.each([
    ['otro viaje', VIAJE_2.id, textos.ES_DE_OTRO_VIAJE],
    ['ningún viaje', '', textos.NO_TIENE_VIAJE],
    ['el mismo viaje', VIAJE_1.id, null],
  ])('llegando desde un viaje, con lo anotado de %s', async (_nombre, viajeId, nota) => {
    dejarPeaje({ viajeId });
    await abrir({ pathname: '/gastos/nuevo', search: `?viaje=${VIAJE_1.id}`, state: { desdeViaje: VIAJE_1.id } });
    expect(titulo()).toContain('Tienes un gasto sin guardar');
    if (nota) expect(texto()).toContain(nota);
    else expect(texto()).not.toContain('Ojo:');
  });

  it('un recuperado de otro viaje, guardado llegando desde un viaje, termina en la lista (ahí se ve)', async () => {
    dejarPeaje({ viajeId: VIAJE_2.id });
    await abrir({ pathname: '/gastos/nuevo', search: `?viaje=${VIAJE_1.id}`, state: { desdeViaje: VIAJE_1.id } });
    await click(boton('Seguir'));
    await guardar();
    expect(byId('detalle')).toBeNull();
    expect(byId('lista')!.dataset.aviso).toBe('guardado');
    expect(filasDe(inserts()[0]!)[0]!.viaje_id).toBe(VIAJE_2.id);
  });

  it('un recuperado del mismo viaje vuelve a ese viaje', async () => {
    dejarPeaje({ viajeId: VIAJE_1.id });
    await abrir({ pathname: '/gastos/nuevo', search: `?viaje=${VIAJE_1.id}`, state: { desdeViaje: VIAJE_1.id } });
    await click(boton('Seguir'));
    await guardar();
    expect(byId('detalle')!.dataset.aviso).toBe('gasto-guardado');
  });

  it('«Descartar» sin intentos borra en el acto y muestra el formulario vacío, con el foco en la primera categoría', async () => {
    dejarPeaje();
    await abrir();
    await click(boton('Descartar'));
    expect(guardado()).toBeNull();
    expect(marcadas()).toEqual([]);
    expect(monto().value).toBe('');
    expect(document.activeElement?.id).toBe('gasto-categoria-0');
    // El mismo escritor sigue guardando lo nuevo.
    await unPeaje('12');
    await ocultar();
    expect(sobre().datos.bloques[0]!.monto).toBe('12');
  });

  it('«Descartar» llegando desde un viaje deja el formulario con ese viaje', async () => {
    dejarPeaje();
    await abrir(`/gastos/nuevo?viaje=${VIAJE_1.id}`);
    await click(boton('Descartar'));
    expect(byId<HTMLSelectElement>('gasto-viaje')!.value).toBe(VIAJE_1.id);
  });

  it('«Descartar» con intentos avisa y pide confirmar; cancelar conserva y devuelve el foco', async () => {
    dejarPeaje({}, { porCategoria: [[PEAJES, uuid(901)]], intentadas: [uuid(900)] });
    const antes = guardado();
    await abrir();
    await click(boton('Descartar'));
    expect(texto()).toContain('Puede que ya se haya guardado; descartar no lo borra. Revisa la lista.');
    expect(document.activeElement).toBe(boton('Cancelar'));
    const alaLista = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Ver mis gastos');
    expect(alaLista!.getAttribute('href')).toMatch(/^\/gastos/);
    expect(guardado()).toBe(antes);
    await click(boton('Cancelar'));
    expect(document.activeElement).toBe(boton('Descartar'));
    expect(guardado()).toBe(antes);
    await click(boton('Descartar'));
    await click(boton('Sí, descartar'));
    expect(guardado()).toBeNull();
    expect(document.querySelector('form')).not.toBeNull();
    expect(inserts()).toHaveLength(0);
  });

  it('«Descartar» avisa también si el intento se anotó después de mostrar la pregunta', async () => {
    dejarPeaje();
    await abrir();
    expect(otraVentana().antesDeEnviar([uuid(900)])).toBe('anotado');
    await click(boton('Descartar'));
    expect(texto()).toContain(textos.AVISO_AL_DESCARTAR);
    expect(guardado()).not.toBeNull();
  });

  it('si ya no está al tocar «Seguir», lo dice y «Continuar» deja un formulario que guarda', async () => {
    dejarPeaje();
    await abrir();
    localStorage.removeItem(clave());
    await click(boton('Seguir'));
    expect(titulo()).toBe('Ese gasto sin guardar ya no está');
    expect(document.activeElement).toBe(document.querySelector('section h2'));
    await click(boton('Continuar'));
    await unPeaje('33');
    await ocultar();
    expect(sobre().datos.bloques[0]!.monto).toBe('33');
    await guardar();
    expect(byId('lista')).not.toBeNull();
  });

  it('si no se puede tomar (no deja escribir), no queda trabada: reintentar o descartar', async () => {
    dejarPeaje();
    await abrir();
    const original = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === clave()) throw new DOMException('lleno', 'QuotaExceededError');
      original.call(this, k, v);
    });
    await click(boton('Seguir'));
    expect(titulo()).toBe('No pudimos abrir ese gasto');
    await click(boton('Volver a intentar'));
    expect(titulo()).toContain('Tienes un gasto sin guardar');
    await click(boton('Descartar'));
    expect(document.querySelector('form')).not.toBeNull();
    expect(guardado()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// No duplicar ni pisar
// ---------------------------------------------------------------------------

describe('un gasto recuperado nunca duplica ni pisa', () => {
  it('respuesta perdida → se cierra la app → Seguir → Guardar = «Ya estaba guardado», sin duplicar ni actualizar', async () => {
    base.inserts = ['respuesta-perdida'];
    await abrir();
    await unPeaje();
    await guardar();
    expect(texto()).toContain('No hay señal');
    expect(base.filas).toHaveLength(1);
    const ref = base.filas[0]!.client_ref;
    await cerrarLaApp();

    await abrir();
    await click(boton('Seguir'));
    await escribir(monto(), '950'); // lo cambia: NO tiene que pisar lo guardado
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(document.activeElement).toBe(document.querySelector('section h2'));
    expect(texto()).toContain('Puede tener los datos de un intento anterior.');
    expect(texto()).toContain('Peajes: $ 950');
    expect(refsConsultadas(consultas()[0]!)).toContain(ref);
    expect(consultas()[0]!.ops.map((o) => o.m)).toEqual(['select', 'in', 'abortSignal']);
    expect(inserts()).toHaveLength(0);
    expect(updates()).toHaveLength(0);
    expect(base.filas).toHaveLength(1);
    expect(base.filas[0]!.monto).toBe(800);
    expect(byId('lista')).toBeNull();
    // El borrador sigue hasta que la persona lo reconoce.
    expect(guardado()).not.toBeNull();
    await click(boton('Entendido'));
    expect(guardado()).toBeNull();
    expect(byId('lista')!.dataset.aviso).toBe('');
  });

  it('salir de «Ya estaba guardado» sin «Entendido» conserva lo anotado; el enlace lleva al mes del gasto encontrado', async () => {
    dejarPeaje({ fecha: '2026-03-10', eligioFecha: true }, { intentadas: [uuid(900)] });
    base.filas = [{ client_ref: uuid(900), fecha: '2026-02-05' }];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    const enlace = document.querySelector<HTMLAnchorElement>('a[href^="/gastos?"]')!;
    expect(enlace.getAttribute('href')).toBe('/gastos?mes=2026-02');
    expect(enlace.textContent).toBe('Ver mis gastos');
    await click(enlace);
    expect(byId('lista')!.dataset.search).toBe('?mes=2026-02');
    expect(guardado()).not.toBeNull();
  });

  it('varios: respuesta perdida → cierra → Seguir → Guardar = «Ya estaba guardado», sin duplicar ni actualizar', async () => {
    base.inserts = ['respuesta-perdida'];
    await abrir();
    await peajeYLavado();
    await guardar();
    expect(base.filas).toHaveLength(2);
    await cerrarLaApp();

    await abrir();
    await click(boton('Seguir'));
    expect(casilla(PEAJES).matches(':disabled')).toBe(true);
    expect(texto()).toContain('Para cambiar las categorías, empieza de nuevo.');
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(texto()).toContain(textos.SI_FALTA_ALGUNO);
    expect(texto()).toContain('Total anotado: $ 2.300');
    expect(inserts()).toHaveLength(0);
    expect(updates()).toHaveLength(0);
    expect(base.filas).toHaveLength(2);
  });

  it('varios con solo uno encontrado: no se reinsertan los que faltan', async () => {
    dejarBorrador(
      { elegidas: [PEAJES, LAVADO], bloques: [bloque(PEAJES), bloque(LAVADO)] },
      { porCategoria: [[PEAJES, uuid(901)], [LAVADO, uuid(902)]], intentadas: [uuid(901), uuid(902)] },
    );
    base.filas = [{ client_ref: uuid(902), fecha: todayLocal() }];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(0);
    expect(base.filas).toHaveLength(1);
  });

  it('pedido que nunca llegó → cierra → Seguir → Guardar: se guarda una sola vez, con la misma clave', async () => {
    base.inserts = ['nunca-llego'];
    await abrir();
    await unPeaje();
    await guardar();
    const ref = filasDe(inserts()[0]!)[0]!.client_ref;
    expect(base.filas).toHaveLength(0);
    await cerrarLaApp();

    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(inserts()).toHaveLength(1);
    expect(base.filas.map((f) => f.client_ref)).toEqual([ref]);
    expect(byId('lista')!.dataset.aviso).toBe('guardado');
    expect(guardado()).toBeNull();
  });

  it('varios que nunca llegaron: se guardan una vez, cada uno con su misma clave', async () => {
    base.inserts = ['nunca-llego'];
    await abrir();
    await peajeYLavado();
    await guardar();
    const refs = filasDe(inserts()[0]!).map((f) => f.client_ref);
    await cerrarLaApp();
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(base.filas.map((f) => f.client_ref)).toEqual(refs);
    expect(guardado()).toBeNull();
  });

  it('sin intentos anotados IGUAL se consulta por todas las claves (otra ventana pudo mandar con ellas)', async () => {
    dejarBorrador(
      { elegidas: [PEAJES], bloques: [bloque(PEAJES)] },
      { porCategoria: [[PEAJES, uuid(901)], [LAVADO, uuid(902)]] },
    );
    base.filas = [{ client_ref: uuid(902), fecha: todayLocal() }];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect([...refsConsultadas(consultas()[0]!)].sort()).toEqual([uuid(900), uuid(901), uuid(902)]);
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(0);
  });

  it('también se consulta por las intentadas que ya no son de ninguna categoría', async () => {
    dejarPeaje({}, { porCategoria: [[PEAJES, uuid(901)]], intentadas: [uuid(955)] });
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(refsConsultadas(consultas()[0]!)).toContain(uuid(955));
  });

  it('sin señal en la consulta NO se envía: mensaje con «Reintentar», lo escrito queda, y después se guarda', async () => {
    dejarPeaje({}, { intentadas: [uuid(900)] });
    base.consultaCaida = true;
    await abrir();
    await click(boton('Seguir'));
    await escribir(monto(), '810');
    await guardar();
    expect(texto()).toContain(textos.SIN_SENAL_AL_REVISAR);
    expect(inserts()).toHaveLength(0);
    expect(monto().value).toBe('810');
    expect(guardado()).not.toBeNull();
    base.consultaCaida = false;
    await reintentar();
    expect(consultas()).toHaveLength(2);
    expect(inserts()).toHaveLength(1);
    expect(guardado()).toBeNull();
  });

  it('sin señal en la consulta tampoco se envía un recuperado sin intentos, y no queda como intento', async () => {
    dejarPeaje();
    base.consultaCaida = true;
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(inserts()).toHaveLength(0);
    expect(sobre().intentadas).toEqual([]);
    expect(texto()).not.toContain('Empezar de nuevo');
  });

  it('el alta contesta «ya existe» (la consulta no lo vio): «Ya estaba guardado», sin UPDATE', async () => {
    dejarPeaje();
    base.inserts = ['repetido'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(updates()).toHaveLength(0);
    expect(guardado()).not.toBeNull();
    await click(boton('Entendido'));
    expect(guardado()).toBeNull();
  });

  it('varios: el alta contesta «ya existe» (la consulta no lo vio): «Ya estaba guardado», sin UPDATE', async () => {
    dejarBorrador(
      { elegidas: [PEAJES, LAVADO], bloques: [bloque(PEAJES), bloque(LAVADO)] },
      { porCategoria: [[PEAJES, uuid(901)], [LAVADO, uuid(902)]] },
    );
    base.inserts = ['repetido'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(1);
    expect(updates()).toHaveLength(0);
    expect(byId('lista')).toBeNull();
    expect(guardado()).not.toBeNull();
  });

  it('recuperado, falla, cambia datos y reintenta: nunca UPDATE', async () => {
    dejarPeaje();
    base.inserts = ['respuesta-perdida'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await escribir(monto(), '820');
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(1);
    expect(updates()).toHaveLength(0);
    expect(base.filas).toHaveLength(1);
  });

  it('recuperado, falla, «Reintentar» y la consulta no ve nada pero el alta dice «ya existe»: sigue sin UPDATE', async () => {
    dejarPeaje();
    base.inserts = ['nunca-llego', 'repetido'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await escribir(monto(), '830');
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(updates()).toHaveLength(0);
  });

  it('«una»: cambiar de categoría entre intentos y recuperar; se manda con la misma clave del gasto único', async () => {
    base.inserts = ['nunca-llego', 'nunca-llego'];
    await abrir();
    await unPeaje();
    await guardar();
    await click(casilla(PEAJES));
    await click(casilla(LAVADO));
    await guardar();
    const [primera, segunda] = inserts().map((c) => filasDe(c)[0]!.client_ref);
    expect(segunda).toBe(primera);
    await cerrarLaApp();

    await abrir();
    await click(boton('Seguir'));
    expect(texto()).toContain('Para cambiar la categoría, desmarca la actual y marca otra');
    expect(casilla(PEAJES).matches(':disabled')).toBe(true);
    await click(casilla(LAVADO));
    await click(casilla(PEAJES));
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(refsConsultadas(consultas()[0]!)).toContain(primera);
    expect(filasDe(inserts()[0]!)[0]!.client_ref).toBe(primera);
    expect(base.filas).toHaveLength(1);
  });

  it('«Empezar de nuevo» con intentos avisa antes; después olvida los intentos y usa claves nuevas', async () => {
    dejarPeaje({}, { intentadas: [uuid(900)] });
    const antes = sobre();
    await abrir();
    await click(boton('Seguir'));
    await click(boton('Empezar de nuevo'));
    expect(texto()).toContain('puede que ya se hayan guardado');
    expect(sobre().intentadas).toEqual([uuid(900)]);
    await click(boton('Sí, empezar de nuevo'));
    const nuevo = sobre();
    expect(nuevo.intentadas).toEqual([]);
    expect(nuevo.id).not.toBe(antes.id);
    expect(nuevo.clave).not.toBe(antes.clave);
    expect(refDe(PEAJES, nuevo)).not.toBe(refDe(PEAJES, antes));
    await click(casilla(LAVADO));
    await escribir(monto(LAVADO), '5');
    await pagar(LAVADO);
    await guardar();
    // [0] es la revisión de antes de reiniciar; [1], la de antes de guardar, que sigue preguntando por la clave vieja sin mandarla.
    expect(refsConsultadas(consultas()[0]!)).toContain(uuid(900));
    expect(refsConsultadas(consultas()[1]!)).toContain(uuid(900));
    expect(refsConsultadas(consultas()[1]!)).toContain(refDe(PEAJES, nuevo));
    expect(filasDe(inserts()[0]!).map((f) => f.client_ref)).toContain(refDe(PEAJES, nuevo));
    expect(filasDe(inserts()[0]!).map((f) => f.client_ref)).not.toContain(uuid(900));
    expect(guardado()).toBeNull();
  });

  it('con intentos y datos que no validan, primero consulta: si ya está, lo dice', async () => {
    dejarBorrador(
      { elegidas: [PEAJES], bloques: [bloque(PEAJES, '')] },
      { porCategoria: [[PEAJES, uuid(901)]], intentadas: [uuid(900)] },
    );
    base.filas = [{ client_ref: uuid(900), fecha: todayLocal() }];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
  });

  it('con intentos, datos que no validan y nada guardado: muestra el error y no manda', async () => {
    dejarBorrador(
      { elegidas: [PEAJES], bloques: [bloque(PEAJES, '')] },
      { porCategoria: [[PEAJES, uuid(901)]], intentadas: [uuid(900)] },
    );
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(inserts()).toHaveLength(0);
    expect(monto().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(monto());
    expect(botones().find((b) => b.type === 'submit')!.disabled).toBe(false);
  });

  it('sin intentos y datos que no validan: muestra el error sin consultar', async () => {
    dejarBorrador({ elegidas: [PEAJES], bloques: [bloque(PEAJES, '')] }, { porCategoria: [[PEAJES, uuid(901)]] });
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(consultas()).toHaveLength(0);
    expect(document.activeElement).toBe(monto());
  });
});

// ---------------------------------------------------------------------------
// Otra ventana, desaparecido, cerrado
// ---------------------------------------------------------------------------

describe('si el borrador deja de ser de esta ventana, desde acá no se envía', () => {
  it('lo tomó otra ventana: no se envía, lo dice y «Volver a abrir» vuelve a preguntar', async () => {
    await abrir();
    await unPeaje();
    await ocultar();
    otraVentana();
    await guardar();
    expect(titulo()).toBe('Este gasto se abrió en otra ventana');
    expect(inserts()).toHaveLength(0);
    await click(boton('Volver a abrir'));
    expect(titulo()).toContain('Tienes un gasto sin guardar');
    await click(boton('Seguir'));
    await guardar();
    expect(inserts()).toHaveLength(1);
    expect(guardado()).toBeNull();
  });

  it('un recuperado que otra ventana vuelve a tomar tampoco se envía', async () => {
    dejarPeaje();
    await abrir();
    await click(boton('Seguir'));
    otraVentana();
    await guardar();
    expect(titulo()).toBe('Este gasto se abrió en otra ventana');
    expect(inserts()).toHaveLength(0);
  });

  it('desapareció y está guardado (se guardó en otra parte): «Ya estaba guardado»', async () => {
    await abrir();
    await unPeaje();
    await ocultar();
    base.filas = [{ client_ref: sobre().clave, fecha: todayLocal() }];
    localStorage.removeItem(clave());
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(0);
  });

  it('desapareció y no está guardado: no se envía y pide volver a abrir', async () => {
    await abrir();
    await unPeaje();
    await ocultar();
    localStorage.removeItem(clave());
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(titulo()).toBe('Este gasto sin guardar ya no está');
    expect(inserts()).toHaveLength(0);
    await click(boton('Volver a abrir'));
    expect(monto().value).toBe('');
  });

  it('desapareció y no se puede consultar: mensaje con «Reintentar», sin enviar', async () => {
    await abrir();
    await unPeaje();
    await ocultar();
    localStorage.removeItem(clave());
    base.consultaCaida = true;
    await guardar();
    expect(texto()).toContain(textos.SIN_SENAL_AL_REVISAR);
    base.consultaCaida = false;
    await reintentar();
    expect(titulo()).toBe('Este gasto sin guardar ya no está');
    expect(inserts()).toHaveLength(0);
  });

  it('un recuperado cuyo borrador desapareció consulta una sola vez y no envía', async () => {
    dejarPeaje();
    await abrir();
    await click(boton('Seguir'));
    localStorage.removeItem(clave());
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(titulo()).toBe('Este gasto sin guardar ya no está');
    expect(inserts()).toHaveLength(0);
  });

  it('tras una limpieza (cierre de sesión en otra pestaña) no se envía', async () => {
    await abrir();
    await unPeaje();
    await ocultar();
    borrarTodosLosBorradores();
    await guardar();
    expect(titulo()).toBe('Aquí ya no se puede guardar');
    expect(inserts()).toHaveLength(0);
    await click(boton('Volver a abrir'));
    expect(document.querySelector('form')).not.toBeNull();
  });

  it('si el lugar lo ocupa el borrador de otra ventana, este gasto nuevo se guarda y no toca el ajeno', async () => {
    await abrir();
    dejarPeaje();
    const ajeno = guardado();
    await unPeaje('44');
    await ocultar();
    expect(guardado()).toBe(ajeno);
    await guardar();
    expect(inserts()).toHaveLength(1);
    expect(byId('lista')).not.toBeNull();
    expect(guardado()).toBe(ajeno);
  });
});

// ---------------------------------------------------------------------------
// Irse mientras guarda
// ---------------------------------------------------------------------------

describe('el éxito borra el borrador aunque la persona se haya ido', () => {
  it('un gasto', async () => {
    base.inserts = ['espera'];
    await abrir();
    await unPeaje();
    await guardar();
    await click(byId('irse'));
    expect(guardado()).not.toBeNull();
    await act(async () => base.soltar!());
    await settle();
    expect(guardado()).toBeNull();
    expect(byId('otra')).not.toBeNull();
    expect(byId('lista')).toBeNull();
  });

  it('un recuperado de varios', async () => {
    dejarBorrador(
      { elegidas: [PEAJES, LAVADO], bloques: [bloque(PEAJES), bloque(LAVADO)] },
      { porCategoria: [[PEAJES, uuid(901)], [LAVADO, uuid(902)]] },
    );
    base.inserts = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await click(byId('irse'));
    await act(async () => base.soltar!());
    await settle();
    expect(guardado()).toBeNull();
    expect(byId('lista')).toBeNull();
  });

  it('un «ya existe» de un recuperado con la persona ya afuera NO borra el borrador', async () => {
    dejarPeaje();
    base.inserts = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await click(byId('irse'));
    base.filas = [{ client_ref: uuid(901), fecha: todayLocal() }, { client_ref: uuid(900), fecha: todayLocal() }];
    await act(async () => base.soltar!());
    await settle();
    expect(guardado()).not.toBeNull();
    expect(byId('otra')).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Referencias que ya no existen
// ---------------------------------------------------------------------------

const sinPeajes = () => CATS_BASE.map((c) => (c.id === PEAJES ? { ...c, activa: false } : c));

describe('lo que ya no existe', () => {
  it('sin intentos: la categoría inactiva se quita al confirmar, se avisa y su clave no se pierde', async () => {
    dejarBorrador(
      { elegidas: [PEAJES, LAVADO], bloques: [bloque(PEAJES, '800'), bloque(LAVADO, '5')] },
      { porCategoria: [[PEAJES, uuid(901)], [LAVADO, uuid(902)]] },
    );
    base.categorias = sinPeajes();
    await abrir();
    await click(boton('Seguir'));
    expect(marcadas()).toEqual([LAVADO]);
    expect(aviso()).toContain('Quitamos «Peajes» porque ya no está disponible. Habías anotado $ 800.');
    expect(aviso()).not.toContain(textos.NO_SE_ENVIO_REVISA);
    await ocultar();
    expect(sobre().datos.elegidas).toEqual([LAVADO]);
    expect(sobre().clavesPorCategoria).toHaveLength(2);
    await guardar();
    expect([...refsConsultadas(consultas()[0]!)].sort()).toEqual([uuid(900), uuid(901), uuid(902)]);
    expect(filasDe(inserts()[0]!).map((f) => [f.categoria_id, f.client_ref])).toEqual([[LAVADO, uuid(900)]]);
  });

  it('sin intentos: el viaje que ya no existe y el camión archivado se quitan y se avisa', async () => {
    base.camiones = [CAMION_A, camion(22, 'BB000BB', false), camion(23, 'CC000CC')];
    base.viajes = [VIAJE_1];
    dejarBorrador({
      elegidas: [COMBUSTIBLE_CATEGORIA_ID],
      bloques: [bloque(COMBUSTIBLE_CATEGORIA_ID, '100')],
      viajeId: uuid(39),
      eligioViaje: true,
      combustible: { camionId: CAMION_B.id, litros: '1', kmOdometro: '', tanqueLleno: '' },
    });
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toContain(textos.VIAJE_QUE_YA_NO_EXISTE);
    expect(aviso()).toContain(textos.CAMION_QUE_YA_NO_ESTA);
    expect(byId<HTMLSelectElement>('gasto-viaje')!.value).toBe('');
    await ocultar();
    expect(sobre().datos.viajeId).toBe('');
    expect(sobre().datos.combustible.camionId).toBe('');
  });

  it('cuando manda el camión del viaje no se quita ni se avisa nada del camión anotado', async () => {
    const conCamion = { ...VIAJE_1, camion_id: CAMION_A.id };
    base.recientes = [conCamion];
    base.viajes = [conCamion];
    dejarBorrador({
      elegidas: [COMBUSTIBLE_CATEGORIA_ID],
      bloques: [bloque(COMBUSTIBLE_CATEGORIA_ID, '100')],
      viajeId: VIAJE_1.id,
      eligioViaje: true,
      combustible: { camionId: CAMION_B.id, litros: '1', kmOdometro: '', tanqueLleno: '' },
    });
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toBe(textos.GASTO_RECUPERADO);
    await guardar();
    expect(filasDe(inserts()[0]!)[0]).toMatchObject({ viaje_id: VIAJE_1.id, camion_id: CAMION_A.id });
  });

  it('con intentos, el camión archivado tampoco se toca hasta consultar', async () => {
    base.camiones = [camion(22, 'BB000BB', false), CAMION_A, camion(23, 'CC000CC')];
    dejarBorrador(
      {
        elegidas: [COMBUSTIBLE_CATEGORIA_ID],
        bloques: [bloque(COMBUSTIBLE_CATEGORIA_ID, '100')],
        combustible: { camionId: CAMION_B.id, litros: '1', kmOdometro: '', tanqueLleno: '' },
      },
      { porCategoria: [[COMBUSTIBLE_CATEGORIA_ID, uuid(904)]], intentadas: [uuid(900)] },
    );
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toBe(textos.GASTO_RECUPERADO);
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(inserts()).toHaveLength(0);
    expect(aviso()).toContain(textos.CAMION_QUE_YA_NO_ESTA);
  });

  it('con el viaje que no se pudo revisar no se quita nada: aviso con «Reintentar»', async () => {
    base.viajeCaido = true;
    dejarPeaje({ viajeId: VIAJE_VIEJO.id, eligioViaje: true });
    await abrir();
    await click(boton('Seguir'));
    expect(texto()).toContain(textos.NO_PUDIMOS_REVISAR_EL_VIAJE);
    expect(aviso()).toBe(textos.GASTO_RECUPERADO);
    await guardar();
    expect(inserts()).toHaveLength(0);
    base.viajeCaido = false;
    await click(boton('Reintentar'));
    expect(byId<HTMLSelectElement>('gasto-viaje')!.value).toBe(VIAJE_VIEJO.id);
    await guardar();
    expect(filasDe(inserts()[0]!)[0]!.viaje_id).toBe(VIAJE_VIEJO.id);
  });

  it('con las categorías sin confirmar no se quita nada y no se manda a medias: se pide reintentar', async () => {
    dejarBorrador(
      { elegidas: [PEAJES, LAVADO], bloques: [bloque(PEAJES), bloque(LAVADO)] },
      { porCategoria: [[PEAJES, uuid(901)], [LAVADO, uuid(902)]] },
    );
    // La primera carga (la de la pantalla) trae la lista; la revisión de después falla.
    base.categorias = sinPeajes();
    let cargas = 0;
    let revisionCaida = true;
    h.state.responder = ((call: Call) => {
      if (call.target === 'categorias_gasto' && ++cargas > 1 && revisionCaida) return sinRed();
      return responder(call);
    }) as never;
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toBe(textos.GASTO_RECUPERADO);
    await guardar();
    expect(texto()).toContain(textos.NO_PUDIMOS_REVISAR_CATEGORIAS);
    expect(inserts()).toHaveLength(0);
    revisionCaida = false;
    await reintentar();
    await settle();
    expect(aviso()).toContain('Quitamos «Peajes»');
    expect(inserts()).toHaveLength(0);
  });

  it('con intentos no se toca nada antes de consultar; al guardar consulta, quita, avisa y NO manda', async () => {
    base.viajes = [VIAJE_1];
    dejarBorrador(
      { elegidas: [PEAJES, LAVADO], bloques: [bloque(PEAJES), bloque(LAVADO)], viajeId: uuid(39), eligioViaje: true },
      { porCategoria: [[PEAJES, uuid(901)], [LAVADO, uuid(902)]], intentadas: [uuid(901), uuid(902)] },
    );
    base.categorias = sinPeajes();
    await abrir();
    await click(boton('Seguir'));
    expect(aviso()).toBe(textos.GASTO_RECUPERADO);
    expect(marcadas()).toContain(LAVADO);
    expect(monto(PEAJES).value).toBe('800');
    expect(consultas()).toHaveLength(0);
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(inserts()).toHaveLength(0);
    expect(aviso()).toContain('Quitamos «Peajes»');
    expect(aviso()).toContain(textos.VIAJE_QUE_YA_NO_EXISTE);
    expect(aviso()).toContain(textos.PARA_ELEGIR_OTRA_CATEGORIA);
    expect(aviso()).toContain(textos.NO_SE_ENVIO_REVISA);
    expect(document.activeElement?.id).toBe('gasto-recuperado');
    expect(marcadas()).toEqual([LAVADO]);

    // Segundo toque: la única que queda sigue con SU clave (la del intento de varios), no con la del gasto único.
    await guardar();
    expect(consultas()).toHaveLength(2);
    expect([...refsConsultadas(consultas()[1]!)].sort()).toEqual([uuid(900), uuid(901), uuid(902)]);
    expect(filasDe(inserts()[0]!).map((f) => f.client_ref)).toEqual([uuid(902)]);
    expect(guardado()).toBeNull();
  });

  it('varios con intento: si falla después de quitar una, las categorías siguen fijas', async () => {
    dejarBorrador(
      { elegidas: [PEAJES, LAVADO], bloques: [bloque(PEAJES), bloque(LAVADO)] },
      { porCategoria: [[PEAJES, uuid(901)], [LAVADO, uuid(902)]], intentadas: [uuid(901), uuid(902)] },
    );
    base.categorias = sinPeajes();
    base.inserts = ['nunca-llego'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await guardar();
    expect(inserts()).toHaveLength(1);
    expect(casilla(LAVADO).matches(':disabled')).toBe(true);
    await reintentar();
    expect(filasDe(inserts()[1]!)[0]!.client_ref).toBe(uuid(902));
  });

  it('varios con intento que quedan en dos tras quitar una: se mandan sin chocar con «otras categorías»', async () => {
    const TERCERA = uuid(13);
    base.categorias = [...CATS_BASE, { id: TERCERA, nombre: 'Gomería', activa: true, transportista_id: null }];
    dejarBorrador(
      { elegidas: [PEAJES, LAVADO, TERCERA], bloques: [bloque(PEAJES), bloque(LAVADO), bloque(TERCERA)] },
      { porCategoria: [[PEAJES, uuid(901)], [LAVADO, uuid(902)], [TERCERA, uuid(903)]] },
    );
    base.inserts = ['nunca-llego'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    // Mientras tanto la categoría se desactiva y la lista se vuelve a leer.
    base.categorias = base.categorias.map((c) => (c.id === TERCERA ? { ...c, activa: false } : c));
    await act(async () => {
      await queryClient.refetchQueries();
    });
    await settle(); // TanStack avisa a la pantalla en otra vuelta
    expect(texto()).toContain('Gomería (inactiva)');
    await guardar();
    expect(inserts()).toHaveLength(1);
    await guardar();
    expect(inserts()).toHaveLength(2);
    expect(filasDe(inserts()[1]!).map((f) => f.client_ref).sort()).toEqual([uuid(901), uuid(902)]);
    expect(guardado()).toBeNull();
  });

  it('con intentos y la categoría única que ya no existe: se quita después de consultar y se elige otra con la misma clave', async () => {
    dejarPeaje({}, { porCategoria: [[PEAJES, uuid(901)]], intentadas: [uuid(900)] });
    base.categorias = CATS_BASE.filter((c) => c.id !== PEAJES);
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(aviso()).toContain('Quitamos una categoría que ya no está disponible. Habías anotado $ 800.');
    expect(marcadas()).toEqual([]);
    expect(monto().value).toBe('800');
    await click(casilla(LAVADO));
    await guardar();
    expect(filasDe(inserts()[0]!)[0]!.client_ref).toBe(uuid(900));
  });
});

// ---------------------------------------------------------------------------
// Editar y sin storage
// ---------------------------------------------------------------------------

describe('editar nunca toca el borrador', () => {
  it('con algo sin guardar, editar no pregunta, no lo lee, no escribe y no lo borra', async () => {
    dejarPeaje();
    const antes = guardado();
    const leer = vi.spyOn(Storage.prototype, 'getItem');
    const escribirStorage = vi.spyOn(Storage.prototype, 'setItem');
    const borrar = vi.spyOn(Storage.prototype, 'removeItem');
    await abrir(`/gastos/${GASTO_ID}/editar`);
    expect(texto()).not.toContain('sin guardar');
    await escribir(monto(), '777');
    await ocultar();
    await guardar();
    expect(updates()).toHaveLength(1);
    expect(byId('lista')).not.toBeNull();
    for (const espia of [leer, escribirStorage, borrar]) {
      expect(espia.mock.calls.filter(([k]) => String(k).startsWith('elan:borrador:'))).toEqual([]);
    }
    expect(guardado()).toBe(antes);
    expect(consultas()).toHaveLength(0);
  });
});

describe('en modo estricto de React (dos montajes seguidos, como en desarrollo)', () => {
  const estricto = { estricto: true };

  it('escribir, perder la respuesta, cerrar, «Seguir» y guardar: «Ya estaba guardado», sin duplicar', async () => {
    base.inserts = ['respuesta-perdida'];
    await abrir('/gastos/nuevo', estricto);
    await unPeaje();
    await guardar();
    await cerrarLaApp();
    await abrir('/gastos/nuevo', estricto);
    expect(titulo()).toContain('Tienes un gasto sin guardar');
    await click(boton('Seguir'));
    expect(monto().value).toBe('800');
    expect(document.activeElement?.id).toBe('gasto-recuperado');
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(base.filas).toHaveLength(1);
    expect(updates()).toHaveLength(0);
    await click(boton('Entendido'));
    expect(guardado()).toBeNull();
  });

  it('lo que ya no existe se avisa una sola vez, y lo recuperado se guarda y se borra', async () => {
    base.categorias = CATS_BASE.map((c) => (c.id === PEAJES ? { ...c, activa: false } : c));
    dejarBorrador(
      { elegidas: [PEAJES, LAVADO], bloques: [bloque(PEAJES), bloque(LAVADO)] },
      { porCategoria: [[PEAJES, uuid(901)], [LAVADO, uuid(902)]] },
    );
    await abrir('/gastos/nuevo', estricto);
    await click(boton('Seguir'));
    expect(aviso().split('Quitamos «Peajes»')).toHaveLength(2);
    await guardar();
    expect(inserts()).toHaveLength(1);
    expect(guardado()).toBeNull();
  });

  it('salir conserva lo escrito y el éxito lo borra aunque la persona se haya ido', async () => {
    await abrir('/gastos/nuevo', estricto);
    await unPeaje('61');
    await click(byId('irse'));
    expect(sobre().datos.bloques[0]!.monto).toBe('61');
    await click(byId('volver-a-nuevo'));
    await click(boton('Seguir'));
    base.inserts = ['espera'];
    await guardar();
    await click(byId('irse'));
    await act(async () => base.soltar!());
    await settle();
    expect(guardado()).toBeNull();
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

  it('se carga y se guarda un gasto sin pregunta ni consulta', async () => {
    romper();
    await abrir();
    await unPeaje();
    await ocultar();
    await guardar();
    expect(consultas()).toHaveLength(0);
    expect(base.filas).toHaveLength(1);
    expect(byId('lista')!.dataset.aviso).toBe('guardado');
  });

  it('reintentar tras una respuesta perdida sigue como siempre (sin duplicar)', async () => {
    romper();
    base.inserts = ['respuesta-perdida'];
    await abrir();
    await unPeaje();
    await guardar();
    await reintentar();
    expect(base.filas).toHaveLength(1);
    expect(byId('lista')!.dataset.aviso).toBe('guardado');
  });

  it('con la cuota llena (se lee pero no se escribe) también se guarda', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('lleno', 'QuotaExceededError');
    });
    await abrir();
    await peajeYLavado();
    await guardar();
    expect(base.filas).toHaveLength(2);
    expect(byId('lista')).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// «Empezar de nuevo» en un recuperado: antes de olvidar las claves, se consultan
// ---------------------------------------------------------------------------

const empezarDeNuevo = async () => {
  await click(boton('Empezar de nuevo'));
  await click(boton('Sí, empezar de nuevo'));
};
const botonDeGuardar = () => botones().find((b) => b.type === 'submit' && /^(Guardar|Guardando)/.test((b.textContent ?? '').trim()));
/** Toca «Guardar» solo si el formulario sigue en la pantalla: así, sin el arreglo, el duplicado se llega a mandar y la prueba lo ve. */
const guardarSiSePuede = async () => {
  if (botonDeGuardar()) await guardar();
};
/** El envío forzado (Enter en un campo): no depende de que el botón esté apagado. */
async function forzarEnvio() {
  await act(async () => {
    document.querySelector('form')!.requestSubmit();
  });
  await settle();
}
async function soltar(que: 'soltar' | 'soltarConsulta' | 'soltarViaje') {
  expect(base[que]).not.toBeNull();
  await act(async () => base[que]!());
  await settle();
}

describe('«Empezar de nuevo» en un recuperado: consulta antes de olvidar', () => {
  /** Se manda, llega a la base y se pierde la respuesta; se cierra la app y se retoma con «Seguir». */
  async function perderLaRespuestaYRetomar(llenar: () => Promise<void>) {
    base.inserts = ['respuesta-perdida'];
    await abrir();
    await llenar();
    await guardar();
    const refs = base.filas.map((fila) => fila.client_ref);
    await cerrarLaApp();
    await abrir();
    await click(boton('Seguir'));
    return refs;
  }

  it.each([
    ['un gasto', () => unPeaje(), 1],
    ['varios gastos', () => peajeYLavado(), 2],
  ])('%s: si ya estaba guardado lo dice y no se repite', async (_nombre, llenar, cantidad) => {
    const refs = await perderLaRespuestaYRetomar(llenar);
    expect(refs).toHaveLength(cantidad);

    await empezarDeNuevo();
    await guardarSiSePuede();

    expect(base.filas.map((fila) => fila.client_ref)).toEqual(refs);
    expect(inserts()).toHaveLength(0);
    expect(updates()).toHaveLength(0);
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(document.activeElement).toBe(document.querySelector('section h2'));
    expect(consultas()).toHaveLength(1);
    expect(refsConsultadas(consultas()[0]!)).toEqual(expect.arrayContaining(refs));
    // El borrador sigue hasta que la persona lo reconoce.
    expect(guardado()).not.toBeNull();
    await click(boton('Entendido'));
    expect(guardado()).toBeNull();
  });

  it('consulta por la clave única, las de cada categoría y las intentadas', async () => {
    dejarPeaje({}, { porCategoria: [[PEAJES, uuid(901)], [LAVADO, uuid(902)]], intentadas: [uuid(955)] });
    await abrir();
    await click(boton('Seguir'));
    await empezarDeNuevo();
    expect(consultas()).toHaveLength(1);
    expect([...refsConsultadas(consultas()[0]!)].sort()).toEqual([uuid(900), uuid(901), uuid(902), uuid(955)]);
    expect(consultas()[0]!.ops.map((o) => o.m)).toEqual(['select', 'in', 'abortSignal']);
  });

  it('si no se puede consultar no cambia nada, lo dice y no deja un «Reintentar» que haga otra cosa', async () => {
    base.inserts = ['nunca-llego'];
    await abrir();
    await peajeYLavado();
    await guardar();
    await cerrarLaApp();
    await abrir();
    await click(boton('Seguir'));
    // Un guardado que también falla deja su «Reintentar» (que dispara «Guardar») a la vista.
    base.consultaCaida = true;
    await guardar();
    expect(boton('Reintentar')).toBeDefined();
    const antes = guardado();

    await empezarDeNuevo();

    expect(texto()).toContain('No pudimos revisar si ya estaba guardado. No cambiamos nada.');
    expect(texto()).not.toContain(textos.SIN_SENAL_AL_REVISAR);
    expect(boton('Reintentar')).toBeUndefined();
    expect(document.activeElement?.id).toBe('gasto-reinicio');
    expect(byId('gasto-reinicio')!.querySelector('[role="alert"]')).not.toBeNull();
    expect(guardado()).toBe(antes);
    expect(marcadas()).toEqual([LAVADO, PEAJES]);
    expect(monto(PEAJES).value).toBe('800');
    expect(monto(PEAJES).matches(':disabled')).toBe(false);
    expect(casilla(PEAJES).matches(':disabled')).toBe(true);
    expect(texto()).toContain('Para cambiar las categorías, empieza de nuevo.');
    expect(botonDeGuardar()!.disabled).toBe(false);
    expect(botonDeGuardar()!.textContent).toBe('Guardar 2 gastos');
    expect(inserts()).toHaveLength(0);

    // Con señal, el mismo botón vuelve a revisar; como no había nada guardado, ahora sí se reinicia.
    base.consultaCaida = false;
    await empezarDeNuevo();
    expect(texto()).not.toContain(textos.NO_PUDIMOS_REVISAR_AL_EMPEZAR);
    expect(sobre().intentadas).toEqual([]);
    expect(casilla(PEAJES).matches(':disabled')).toBe(false);
  });

  it('el aviso de que no se pudo revisar se va al tocar «Guardar»', async () => {
    dejarPeaje({}, { intentadas: [uuid(900)] });
    base.consultaCaida = true;
    await abrir();
    await click(boton('Seguir'));
    await empezarDeNuevo();
    expect(texto()).toContain(textos.NO_PUDIMOS_REVISAR_AL_EMPEZAR);
    base.consultaCaida = false;
    base.inserts = ['espera'];
    await guardar();
    expect(texto()).not.toContain(textos.NO_PUDIMOS_REVISAR_AL_EMPEZAR);
  });

  it('sin nada guardado reinicia como siempre; las claves viejas se siguen consultando y no se mandan', async () => {
    base.inserts = ['nunca-llego'];
    await abrir();
    await unPeaje();
    await guardar();
    const vieja = filasDe(inserts()[0]!)[0]!.client_ref;
    await cerrarLaApp();
    await abrir();
    await click(boton('Seguir'));
    const antes = sobre();

    await empezarDeNuevo();

    expect(consultas()).toHaveLength(1);
    const nuevo = sobre();
    expect(nuevo.id).not.toBe(antes.id);
    expect(nuevo.intentadas).toEqual([]);
    expect(nuevo.clave).not.toBe(antes.clave);
    expect(JSON.stringify(nuevo)).not.toContain(vieja);
    expect(document.activeElement?.id).toBe('gasto-categoria-0');
    expect(monto().value).toBe('800');
    expect(boton('Empezar de nuevo')).toBeUndefined();

    await guardar();
    expect(consultas()).toHaveLength(2);
    expect(refsConsultadas(consultas()[1]!)).toContain(vieja);
    const enviada = filasDe(inserts()[0]!)[0]!.client_ref;
    expect(enviada).not.toBe(vieja);
    expect(enviada).toBe(nuevo.clave);
    expect(JSON.parse(base.borradorAlInsertar.at(-1)!).intentadas).toEqual([enviada]);
    expect(guardado()).toBeNull();
  });

  it.each([
    ['un gasto', () => unPeaje(), 1],
    ['varios gastos', () => peajeYLavado(), 2],
  ])('%s: el envío viejo llega DESPUÉS de empezar de nuevo → «Ya estaba guardado», sin repetir', async (_nombre, llenar, cantidad) => {
    base.inserts = ['nunca-llego'];
    await abrir();
    await llenar();
    await guardar();
    const tardias = filasDe(inserts()[0]!);
    await cerrarLaApp();
    await abrir();
    await click(boton('Seguir'));
    await empezarDeNuevo();
    base.filas = [...tardias];

    await guardar();

    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(0);
    expect(base.filas).toHaveLength(cantidad);
    // Con claves dejadas atrás el borrador (que ya tiene las nuevas) se quita: salir sin «Entendido» no deja con qué repetirlo.
    expect(guardado()).toBeNull();
  });

  it('con UNA sola clave dejada atrás (un borrador sin claves por categoría), lo de antes que aparece también quita el borrador', async () => {
    dejarBorrador({ elegidas: [PEAJES], bloques: [bloque(PEAJES)] }, { intentadas: [uuid(900)] }); // sin claves por categoría: la única es uuid(900)
    await abrir();
    await click(boton('Seguir'));
    await empezarDeNuevo(); // nada guardado: reinicia y deja atrás SOLO esa clave
    expect(guardado()).not.toBeNull();
    base.filas = [{ client_ref: uuid(900), fecha: todayLocal() }]; // el pedido de antes llega ahora

    await guardar();

    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(0);
    expect(guardado()).toBeNull();
  });

  it('dos «Empezar de nuevo» seguidos: se acuerda de las claves de los dos', async () => {
    base.inserts = ['nunca-llego', 'nunca-llego'];
    await abrir();
    await unPeaje();
    await guardar();
    const primera = filasDe(inserts()[0]!)[0]!.client_ref;
    await cerrarLaApp();
    await abrir();
    await click(boton('Seguir'));
    await empezarDeNuevo();
    await guardar();
    const segunda = filasDe(inserts()[0]!)[0]!.client_ref;
    await empezarDeNuevo();
    await guardar();
    const ultima = refsConsultadas(consultas().at(-1)!);
    expect(ultima).toEqual(expect.arrayContaining([primera, segunda]));
    const tercera = filasDe(inserts()[1]!)[0]!.client_ref;
    expect([primera, segunda]).not.toContain(tercera);
  });

  it('mientras revisa lo dice, no deja guardar ni tocar nada, y un doble toque consulta una sola vez', async () => {
    dejarPeaje({}, { intentadas: [uuid(900)] });
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    await click(boton('Empezar de nuevo'));
    const confirmar = boton('Sí, empezar de nuevo')!;
    await act(async () => {
      confirmar.click();
      confirmar.click();
    });
    await settle();

    expect(consultas()).toHaveLength(1);
    expect(byId('gasto-reinicio')!.textContent).toBe(textos.REVISANDO_AL_EMPEZAR);
    expect(document.activeElement?.id).toBe('gasto-reinicio');
    expect(botonDeGuardar()!.disabled).toBe(true);
    expect(boton('Empezar de nuevo')!.disabled).toBe(true);
    expect(monto().matches(':disabled')).toBe(true);
    expect(casilla(PEAJES).matches(':disabled')).toBe(true);
    await forzarEnvio();
    expect(consultas()).toHaveLength(1);
    expect(inserts()).toHaveLength(0);
    expect(sobre().intentadas).toEqual([uuid(900)]);

    await soltar('soltarConsulta');
    expect(byId('gasto-reinicio')).toBeNull();
    expect(monto().matches(':disabled')).toBe(false);
    expect(botonDeGuardar()!.disabled).toBe(false);
    expect(document.activeElement?.id).toBe('gasto-categoria-0');
    expect(inserts()).toHaveLength(0);
    // Y se puede guardar.
    await guardar();
    expect(inserts()).toHaveLength(1);
  });

  it.each([
    ['sin nada guardado', false],
    ['con el gasto ya guardado', true],
  ])('irse mientras revisa (%s) no reinicia, no navega y deja lo anotado como estaba', async (_nombre, yaGuardado) => {
    dejarPeaje({}, { intentadas: [uuid(900)] });
    if (yaGuardado) base.filas = [{ client_ref: uuid(900), fecha: todayLocal() }];
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    const antes = guardado();
    await empezarDeNuevo();
    await click(byId('irse'));
    await soltar('soltarConsulta');
    await ocultar();
    expect(guardado()).toBe(antes);
    expect(byId('otra')).not.toBeNull();
    expect(byId('lista')).toBeNull();
  });

  it('en un gasto que NO es recuperado también consulta antes: con nada guardado reinicia, y el guardado siguiente sigue preguntando por las claves de antes', async () => {
    base.inserts = ['nunca-llego'];
    await abrir();
    await unPeaje();
    await guardar();
    await empezarDeNuevo();
    expect(consultas()).toHaveLength(1);
    expect(boton('Empezar de nuevo')).toBeUndefined();
    expect(byId('gasto-reinicio')).toBeNull();
    expect(document.activeElement?.id).toBe('gasto-categoria-0');
    await guardar();
    expect(consultas()).toHaveLength(2);
    expect(inserts()).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// «Empezar de nuevo» en un gasto NUEVO (sin recuperar): también consulta antes de olvidar
// ---------------------------------------------------------------------------

describe('«Empezar de nuevo» en un gasto nuevo: consulta antes de olvidar', () => {
  /** Un gasto nuevo (nada recuperado) cuyo primer envío no terminó bien: queda «Empezar de nuevo». */
  async function conUnIntento(llenar: () => Promise<void>, como: 'nunca-llego' | 'respuesta-perdida') {
    base.inserts = [como];
    await abrir();
    await llenar();
    await guardar();
    expect(inserts()).toHaveLength(1);
    expect(boton('Empezar de nuevo')).toBeDefined();
  }
  const vaciarElMonto = () => escribir(monto(), '');

  it.each([
    ['un gasto', () => unPeaje(), 1],
    ['varios gastos', () => peajeYLavado(), 2],
  ])('%s: si lo intentado ya estaba guardado (respuesta perdida) lo dice, no reinicia y no se repite', async (_nombre, llenar, cantidad) => {
    await conUnIntento(llenar, 'respuesta-perdida');
    const refs = base.filas.map((fila) => fila.client_ref);
    expect(refs).toHaveLength(cantidad);
    const antes = guardado();

    await empezarDeNuevo();
    await guardarSiSePuede();

    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(document.activeElement).toBe(document.querySelector('section h2'));
    expect(consultas()).toHaveLength(1);
    expect(refsConsultadas(consultas()[0]!)).toEqual(expect.arrayContaining(refs));
    expect(inserts()).toHaveLength(1);
    expect(updates()).toHaveLength(0);
    expect(base.filas.map((fila) => fila.client_ref)).toEqual(refs);
    // No se reinició nada: el borrador sigue siendo el mismo hasta que la persona lo reconoce.
    expect(guardado()).toBe(antes);
    await click(boton('Entendido'));
    expect(guardado()).toBeNull();
  });

  it('sin señal para consultar no cambia nada, lo dice junto al botón, sin un «Reintentar» que guarde, y después se puede', async () => {
    await conUnIntento(() => peajeYLavado(), 'nunca-llego');
    expect(boton('Reintentar')).toBeDefined(); // el del guardado fallido: dispararía «Guardar»
    const antes = guardado();
    base.consultaCaida = true;

    await empezarDeNuevo();

    expect(texto()).toContain(textos.NO_PUDIMOS_REVISAR_AL_EMPEZAR);
    expect(texto()).not.toContain(textos.SIN_SENAL_AL_REVISAR);
    expect(boton('Reintentar')).toBeUndefined();
    expect(document.activeElement?.id).toBe('gasto-reinicio');
    expect(byId('gasto-reinicio')!.querySelector('[role="alert"]')).not.toBeNull();
    expect(guardado()).toBe(antes);
    expect(marcadas()).toEqual([LAVADO, PEAJES]);
    expect(monto(PEAJES).value).toBe('800');
    expect(casilla(PEAJES).matches(':disabled')).toBe(true);
    expect(texto()).toContain('Para cambiar las categorías, empieza de nuevo.');
    expect(boton('Empezar de nuevo')!.disabled).toBe(false);
    expect(botonDeGuardar()!.disabled).toBe(false);
    expect(botonDeGuardar()!.textContent).toBe('Guardar 2 gastos');
    expect(inserts()).toHaveLength(1);

    // Con señal, el mismo botón vuelve a revisar; como no había nada guardado, ahora sí se reinicia.
    base.consultaCaida = false;
    await empezarDeNuevo();
    expect(consultas()).toHaveLength(2);
    expect(texto()).not.toContain(textos.NO_PUDIMOS_REVISAR_AL_EMPEZAR);
    expect(sobre().intentadas).toEqual([]);
    expect(casilla(PEAJES).matches(':disabled')).toBe(false);
    expect(boton('Empezar de nuevo')).toBeUndefined();
  });

  it('el aviso de que no se pudo revisar se va al tocar «Guardar», que sigue mandando con las MISMAS claves y sin consulta de más', async () => {
    await conUnIntento(() => unPeaje(), 'nunca-llego');
    const primera = filasDe(inserts()[0]!)[0]!.client_ref;
    base.consultaCaida = true;
    await empezarDeNuevo();
    expect(texto()).toContain(textos.NO_PUDIMOS_REVISAR_AL_EMPEZAR);
    base.consultaCaida = false;
    base.inserts = ['nunca-llego']; // este guardado también falla: el formulario sigue a la vista y se ve si el aviso quedó

    await guardar();

    expect(texto()).not.toContain(textos.NO_PUDIMOS_REVISAR_AL_EMPEZAR);
    expect(boton('Reintentar')).toBeDefined();
    expect(consultas()).toHaveLength(1); // solo la que falló: no se reinició nada, así que no hay claves dejadas que consultar
    expect(inserts()).toHaveLength(2);
    expect(filasDe(inserts()[1]!)[0]!.client_ref).toBe(primera);
  });

  it('sin nada guardado reinicia como siempre: claves nuevas, lo escrito se conserva y el foco va al grupo', async () => {
    await conUnIntento(() => unPeaje(), 'nunca-llego');
    const vieja = filasDe(inserts()[0]!)[0]!.client_ref;
    const antes = sobre();
    const campoDeAntes = monto();

    await empezarDeNuevo();

    expect(consultas()).toHaveLength(1);
    expect(refsConsultadas(consultas()[0]!)).toContain(vieja);
    const nuevo = sobre();
    expect(nuevo.id).not.toBe(antes.id);
    expect(nuevo.intentadas).toEqual([]);
    expect(nuevo.clave).not.toBe(antes.clave);
    expect(JSON.stringify(nuevo)).not.toContain(vieja);
    expect(byId('gasto-reinicio')).toBeNull();
    expect(boton('Empezar de nuevo')).toBeUndefined();
    expect(document.activeElement?.id).toBe('gasto-categoria-0');
    expect(monto().value).toBe('800');
    expect(monto()).toBe(campoDeAntes); // los campos no se remontaron
    expect(casilla(PEAJES).matches(':disabled')).toBe(false);

    await guardar();
    const enviada = filasDe(inserts()[1]!)[0]!.client_ref;
    expect(enviada).not.toBe(vieja);
    expect(enviada).toBe(nuevo.clave);
    expect(guardado()).toBeNull();
    expect(byId('lista')).not.toBeNull();
  });

  it('mientras revisa lo dice, no deja guardar ni tocar las categorías, y un doble toque consulta una sola vez', async () => {
    await conUnIntento(() => unPeaje(), 'nunca-llego');
    expect(casilla(PEAJES).matches(':disabled')).toBe(false); // tras un intento de UN gasto el grupo sigue activo
    base.consultas = ['espera'];
    const campoDeAntes = monto();
    await click(boton('Empezar de nuevo'));
    const confirmar = boton('Sí, empezar de nuevo')!;
    await act(async () => {
      confirmar.click();
      confirmar.click();
    });
    await settle();

    expect(consultas()).toHaveLength(1);
    expect(byId('gasto-reinicio')!.textContent).toBe(textos.REVISANDO_AL_EMPEZAR);
    expect(byId('gasto-reinicio')!.querySelector('[role="status"]')).not.toBeNull();
    expect(document.activeElement?.id).toBe('gasto-reinicio');
    expect(botonDeGuardar()!.disabled).toBe(true);
    expect(boton('Empezar de nuevo')!.disabled).toBe(true);
    expect(casilla(PEAJES).matches(':disabled')).toBe(true); // las casillas se ven apagadas
    // Un gasto nuevo no envuelve los campos: nada se remonta ni se apaga más que lo pedido.
    expect(monto()).toBe(campoDeAntes);
    expect(monto().matches(':disabled')).toBe(false);
    expect(casilla(PEAJES).closest('fieldset')!.parentElement!.tagName).toBe('FORM'); // sin un fieldset que los envuelva
    await forzarEnvio();
    expect(consultas()).toHaveLength(1);
    expect(inserts()).toHaveLength(1);
    expect(sobre().intentadas).toHaveLength(1);

    await soltar('soltarConsulta');
    expect(byId('gasto-reinicio')).toBeNull();
    expect(botonDeGuardar()!.disabled).toBe(false);
    expect(casilla(PEAJES).matches(':disabled')).toBe(false);
    expect(document.activeElement?.id).toBe('gasto-categoria-0');
    expect(inserts()).toHaveLength(1);
    await guardar(); // y se puede guardar
    expect(inserts()).toHaveLength(2);
  });

  it('mientras revisa, aunque se enciendan a la fuerza las casillas, tocarlas no cambia las categorías', async () => {
    await conUnIntento(() => unPeaje(), 'nunca-llego');
    base.consultas = ['espera'];
    await empezarDeNuevo();
    casilla(PEAJES).closest('fieldset')!.disabled = false;
    casilla(PEAJES).disabled = false;
    await click(casilla(PEAJES));
    expect(marcadas()).toEqual([PEAJES]);
    expect(monto().value).toBe('800');
    await soltar('soltarConsulta');
  });

  it.each([
    ['sin nada guardado', 'nunca-llego'],
    ['con el gasto ya guardado', 'respuesta-perdida'],
  ] as const)('irse mientras revisa (%s) no reinicia, no navega y deja lo anotado como estaba', async (_nombre, como) => {
    await conUnIntento(() => unPeaje(), como);
    base.consultas = ['espera'];
    const antes = guardado();
    await empezarDeNuevo();
    await click(byId('irse'));
    await soltar('soltarConsulta');
    await ocultar();
    expect(guardado()).toBe(antes);
    expect(byId('otra')).not.toBeNull();
    expect(byId('lista')).toBeNull();
    expect(inserts()).toHaveLength(1);
  });

  it.each([
    ['un gasto', () => unPeaje(), 1],
    ['varios gastos', () => peajeYLavado(), 2],
  ])('%s: tras reiniciar, un pedido viejo que llega tarde se detecta al guardar: no se manda', async (_nombre, llenar, cantidad) => {
    await conUnIntento(llenar, 'nunca-llego');
    const tardias = filasDe(inserts()[0]!);
    await empezarDeNuevo();
    expect(boton('Empezar de nuevo')).toBeUndefined();
    const nuevo = sobre();
    base.filas = [...tardias]; // el pedido de antes llega a la base recién ahora

    await guardar();

    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(1);
    expect(updates()).toHaveLength(0);
    expect(base.filas).toHaveLength(cantidad);
    expect(consultas()).toHaveLength(2);
    const preguntadas = refsConsultadas(consultas()[1]!);
    expect(preguntadas).toEqual(expect.arrayContaining(tardias.map((fila) => fila.client_ref)));
    // Solo las de antes: las de ahora no se consultan.
    expect(preguntadas).not.toContain(nuevo.clave);
    expect(preguntadas).not.toContain(refDe(PEAJES, nuevo));
    // Con claves dejadas atrás el borrador ya se quitó (ver «detectar no es recordar» más abajo); «Entendido» sigue llevando a la lista.
    expect(guardado()).toBeNull();
    await click(boton('Entendido'));
    expect(byId('lista')).not.toBeNull();
    expect(guardado()).toBeNull();
  });

  it('tras reiniciar, reintentar con las claves NUEVAS sigue siendo idempotente: no cae en «ya estaba» por sus propias claves', async () => {
    await conUnIntento(() => unPeaje(), 'nunca-llego');
    const vieja = filasDe(inserts()[0]!)[0]!.client_ref;
    await empezarDeNuevo();
    const nuevo = sobre();
    base.inserts = ['respuesta-perdida']; // el envío con claves nuevas llega a la base, pero se pierde la respuesta
    await guardar();
    expect(base.filas.map((fila) => fila.client_ref)).toEqual([nuevo.clave]);
    expect(boton('Reintentar')).toBeDefined();

    await reintentar();

    expect(byId('lista')).not.toBeNull();
    expect(byId('lista')!.dataset.aviso).toBe('guardado');
    expect(document.querySelector('section h2')).toBeNull();
    expect(inserts()).toHaveLength(3);
    expect(filasDe(inserts()[2]!)[0]!.client_ref).toBe(nuevo.clave);
    expect(base.filas).toHaveLength(1);
    // Cada consulta del guardado preguntó SOLO por la clave de antes.
    expect(consultas()).toHaveLength(3);
    for (const consulta of consultas().slice(1)) expect(refsConsultadas(consulta)).toContain(vieja);
    for (const consulta of consultas().slice(1)) expect(refsConsultadas(consulta)).not.toContain(nuevo.clave);
    expect(guardado()).toBeNull();
  });

  it('con claves dejadas atrás, si no se puede consultar al guardar NO se manda, dice que no se envió, no cuenta como intento y después se guarda', async () => {
    await conUnIntento(() => unPeaje(), 'nunca-llego');
    await empezarDeNuevo();
    base.consultaCaida = true;

    await guardar();

    expect(texto()).toContain(textos.SIN_SENAL_AL_REVISAR);
    expect(inserts()).toHaveLength(1);
    expect(boton('Reintentar')).toBeDefined();
    expect(monto().value).toBe('800');
    // No empezó ningún envío: ni se anotó un intento ni se limitaron las categorías.
    expect(sobre().intentadas).toEqual([]);
    expect(boton('Empezar de nuevo')).toBeUndefined();
    expect(casilla(PEAJES).matches(':disabled')).toBe(false);

    base.consultaCaida = false;
    await reintentar();
    expect(consultas()).toHaveLength(3);
    expect(inserts()).toHaveLength(2);
    expect(byId('lista')).not.toBeNull();
  });

  it('con claves dejadas atrás y datos que no validan muestra el error en el acto, sin consultar de más', async () => {
    await conUnIntento(() => unPeaje(), 'nunca-llego');
    await empezarDeNuevo();
    await vaciarElMonto();
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(inserts()).toHaveLength(1);
    expect(monto().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(monto());
  });

  it('dos «Empezar de nuevo» seguidos: el guardado consulta las claves de los dos intentos y de ninguna de las de ahora', async () => {
    base.inserts = ['nunca-llego', 'nunca-llego'];
    await abrir();
    await unPeaje();
    await guardar();
    const primera = filasDe(inserts()[0]!)[0]!.client_ref;
    await empezarDeNuevo();
    await guardar();
    const segunda = filasDe(inserts()[1]!)[0]!.client_ref;
    await empezarDeNuevo();
    const nuevo = sobre();
    await guardar();
    const ultima = refsConsultadas(consultas().at(-1)!);
    expect(ultima).toEqual(expect.arrayContaining([primera, segunda]));
    expect(ultima).not.toContain(nuevo.clave);
    const tercera = filasDe(inserts()[2]!)[0]!.client_ref;
    expect([primera, segunda]).not.toContain(tercera);
    expect(tercera).toBe(nuevo.clave);
  });

  it('un gasto nuevo sin claves dejadas atrás se manda sin consulta previa (también al reintentar)', async () => {
    await abrir();
    await peajeYLavado();
    await guardar();
    expect(consultas()).toHaveLength(0);
    expect(inserts()).toHaveLength(1);
    expect(byId('lista')).not.toBeNull();
  });

  it('un reintento sin «Empezar de nuevo» tampoco consulta: manda las mismas claves', async () => {
    base.inserts = ['nunca-llego'];
    await abrir();
    await peajeYLavado();
    await guardar();
    await reintentar();
    expect(consultas()).toHaveLength(0);
    expect(inserts()).toHaveLength(2);
    expect(filasDe(inserts()[1]!).map((fila) => fila.client_ref)).toEqual(filasDe(inserts()[0]!).map((fila) => fila.client_ref));
  });

  // Detectar no es recordar: con claves dejadas atrás, el borrador ya tiene las claves NUEVAS. Si lo de antes aparece y la persona sale sin
  // tocar «Entendido», «Seguir» y «Guardar» mandarían con claves nuevas y se repetiría el gasto. Por eso se quita antes de contarlo.
  const verMisGastos = () => [...document.querySelectorAll('a')].find((a) => a.textContent === 'Ver mis gastos');

  it.each([
    ['un gasto', () => unPeaje(), 1, 'Peajes: $ 800'],
    ['varios gastos', () => peajeYLavado(), 2, 'Lavado: $ 1.500'],
  ])('%s: tras reiniciar, lo de antes aparece al guardar: «Ya estaba guardado», el borrador se quita y salir sin «Entendido» no deja nada que repetir', async (_nombre, llenar, cantidad, linea) => {
    await conUnIntento(llenar, 'nunca-llego');
    const tardias = filasDe(inserts()[0]!);
    await empezarDeNuevo(); // nada guardado todavía: reinicia; el borrador queda con las claves nuevas
    expect(guardado()).not.toBeNull();
    base.filas = [...tardias]; // el pedido de antes llega a la base recién ahora

    await guardar();

    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(texto()).toContain(linea); // la pantalla muestra lo anotado desde la memoria
    expect(inserts()).toHaveLength(1);
    expect(base.filas).toHaveLength(cantidad);
    expect(guardado()).toBeNull();

    // Sale por «Ver mis gastos» (sin «Entendido») y vuelve a abrir «Nuevo gasto»: no hay nada que retomar ni que mandar.
    await click(verMisGastos());
    expect(byId('lista')).not.toBeNull();
    await cerrarLaApp();
    await abrir();
    expect(texto()).not.toContain('Tienes un gasto sin guardar');
    expect(boton('Seguir')).toBeUndefined();
    expect(marcadas()).toEqual([]);
    expect(guardado()).toBeNull();
    expect(inserts()).toHaveLength(0);
    expect(base.filas).toHaveLength(cantidad);
  });

  it('tras quitar el borrador, «Entendido» sigue funcionando: vuelve a la lista y no deja nada guardado', async () => {
    await conUnIntento(() => unPeaje(), 'nunca-llego');
    const tardias = filasDe(inserts()[0]!);
    await empezarDeNuevo();
    base.filas = [...tardias];
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(guardado()).toBeNull();

    await click(boton('Entendido'));

    expect(byId('lista')).not.toBeNull();
    expect(byId('lista')!.dataset.aviso).toBe('');
    expect(guardado()).toBeNull();
    expect(inserts()).toHaveLength(1);
  });

  it('un segundo «Empezar de nuevo» que encuentra lo de antes (ya había claves dejadas) también quita el borrador', async () => {
    await conUnIntento(() => unPeaje(), 'nunca-llego');
    const tardias = filasDe(inserts()[0]!);
    await empezarDeNuevo();
    base.inserts = ['nunca-llego'];
    await guardar(); // con las claves nuevas: tampoco llega
    expect(inserts()).toHaveLength(2);
    expect(boton('Empezar de nuevo')).toBeDefined();
    expect(guardado()).not.toBeNull();
    base.filas = [...tardias];

    await empezarDeNuevo();

    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(2);
    expect(guardado()).toBeNull();
    await click(verMisGastos());
    await cerrarLaApp();
    await abrir();
    expect(texto()).not.toContain('Tienes un gasto sin guardar');
    expect(guardado()).toBeNull();
  });

  it('el PRIMER «Ya estaba guardado» al reiniciar (sin claves dejadas) conserva el borrador: al volver se pregunta y no se repite nada', async () => {
    await conUnIntento(() => unPeaje(), 'respuesta-perdida');
    await empezarDeNuevo();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(guardado()).not.toBeNull();

    await click(verMisGastos());
    await cerrarLaApp();
    await abrir();
    expect(titulo()).toContain('Tienes un gasto sin guardar');
    await click(boton('Seguir'));
    await guardar();

    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(0);
    expect(base.filas).toHaveLength(1);
  });

  // El borrador se quita donde se DETECTA lo de antes, no donde se cuenta: quien consultó puede haberse ido de la pantalla.
  it.each([
    ['un gasto', () => unPeaje(), 1],
    ['varios gastos', () => peajeYLavado(), 2],
  ])('%s: irse mientras se consultan las claves dejadas y encontrar lo de antes también quita el borrador', async (_nombre, llenar, cantidad) => {
    await conUnIntento(llenar, 'nunca-llego');
    const tardias = filasDe(inserts()[0]!);
    await empezarDeNuevo(); // nada guardado todavía: reinicia; el borrador queda con las claves nuevas
    base.filas = [...tardias]; // el pedido de antes llega a la base
    base.consultas = ['espera'];
    await guardar(); // la consulta de las claves de antes queda en vuelo
    expect(consultas()).toHaveLength(2);
    expect(guardado()).not.toBeNull();
    await click(byId('irse'));
    expect(byId('otra')).not.toBeNull();

    await soltar('soltarConsulta'); // encuentra lo de antes con la pantalla ya cerrada
    await ocultar();

    expect(guardado()).toBeNull();
    expect(inserts()).toHaveLength(1);
    expect(base.filas).toHaveLength(cantidad);
    expect(byId('lista')).toBeNull();
    await cerrarLaApp();
    await abrir();
    expect(texto()).not.toContain('Tienes un gasto sin guardar');
    expect(boton('Seguir')).toBeUndefined();
    expect(marcadas()).toEqual([]);
    expect(guardado()).toBeNull();
    expect(inserts()).toHaveLength(0);
  });

  it('lo mismo con un SEGUNDO «Empezar de nuevo» que ya tenía claves dejadas: irse mientras consulta no deja el borrador', async () => {
    await conUnIntento(() => unPeaje(), 'nunca-llego');
    const tardias = filasDe(inserts()[0]!);
    await empezarDeNuevo();
    base.inserts = ['nunca-llego'];
    await guardar(); // con las claves nuevas: tampoco llega
    expect(boton('Empezar de nuevo')).toBeDefined();
    base.filas = [...tardias];
    base.consultas = ['espera'];
    await empezarDeNuevo(); // la consulta queda en vuelo
    expect(consultas()).toHaveLength(3);
    expect(guardado()).not.toBeNull();
    await click(byId('irse'));

    await soltar('soltarConsulta');
    await ocultar();

    expect(guardado()).toBeNull();
    expect(inserts()).toHaveLength(2);
    expect(byId('lista')).toBeNull();
    await cerrarLaApp();
    await abrir();
    expect(texto()).not.toContain('Tienes un gasto sin guardar');
    expect(boton('Seguir')).toBeUndefined();
    expect(guardado()).toBeNull();
  });

  it('irse mientras consulta el PRIMER «Empezar de nuevo» (sin claves dejadas) y encontrar lo guardado CONSERVA el borrador: al volver se pregunta y no se repite nada', async () => {
    await conUnIntento(() => unPeaje(), 'respuesta-perdida');
    base.consultas = ['espera'];
    await empezarDeNuevo(); // la consulta queda en vuelo
    await click(byId('irse'));

    await soltar('soltarConsulta');
    await ocultar();

    expect(guardado()).not.toBeNull();
    await cerrarLaApp();
    await abrir();
    expect(titulo()).toContain('Tienes un gasto sin guardar');
    await click(boton('Seguir'));
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(0);
    expect(base.filas).toHaveLength(1);
  });

  it('no pisa el borrador de OTRA ventana: si otra ventana lo tomó antes de reiniciar, lo de antes que aparece no lo borra', async () => {
    await conUnIntento(() => unPeaje(), 'nunca-llego');
    const tardias = filasDe(inserts()[0]!);
    otraVentana(); // otra ventana toma el borrador tras el primer intento y antes del reinicio
    const deLaOtra = guardado();
    await empezarDeNuevo();
    expect(guardado()).toBe(deLaOtra);
    base.filas = [...tardias];

    await guardar();

    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(1);
    expect(guardado()).toBe(deLaOtra);
  });

  // Los dos caminos que no pasan por «irse mientras consulta» con varias claves dejadas (un recuperado):
  it('un recuperado que reinició y cuyo envío con las claves de ahora contesta «ya existe»: también quita el borrador', async () => {
    dejarPeaje({}, { intentadas: [uuid(900)] });
    await abrir();
    await click(boton('Seguir'));
    await empezarDeNuevo(); // nada guardado: reinicia y deja claves atrás
    base.inserts = ['repetido']; // la base ya tiene esas claves (la consulta no las vio): no pasa por la consulta de las dejadas
    await guardar();

    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(inserts()).toHaveLength(1);
    expect(updates()).toHaveLength(0);
    expect(guardado()).toBeNull();
  });

  it('con UNA sola clave dejada atrás, irse mientras se consulta y encontrar lo de antes también quita el borrador', async () => {
    dejarBorrador({ elegidas: [PEAJES], bloques: [bloque(PEAJES)] }, { intentadas: [uuid(900)] }); // sin claves por categoría: la única es uuid(900)
    await abrir();
    await click(boton('Seguir'));
    await empezarDeNuevo(); // nada guardado: reinicia y deja atrás SOLO esa clave
    base.filas = [{ client_ref: uuid(900), fecha: todayLocal() }];
    base.consultas = ['espera'];
    await guardar(); // la consulta queda en vuelo
    await click(byId('irse'));

    await soltar('soltarConsulta');
    await ocultar();

    expect(guardado()).toBeNull();
    expect(inserts()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// «Ya estaba guardado»: qué se avisa de lo que puede faltar, según cuántas líneas se anotaron
// ---------------------------------------------------------------------------

describe('«Ya estaba guardado»: el aviso de lo que puede faltar depende de cuántas líneas había', () => {
  /** Un borrador con un intento anotado cuya clave ya está en la base: «Seguir» y «Guardar» llevan a «Ya estaba guardado». */
  async function yaEstaba(datos: Partial<DatosDelBorradorDeGasto>, porCategoria: Array<[string, string]> = []) {
    dejarBorrador(datos, { porCategoria, intentadas: [uuid(900)] });
    base.filas = [{ client_ref: uuid(900), fecha: todayLocal() }];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(titulo()).toBe('Ya estaba guardado, revísalo en Gastos.');
  }

  it('con UNA línea dice «Si no es el mismo…» y no el de «Si falta alguno…»', async () => {
    await yaEstaba({ elegidas: [PEAJES], bloques: [bloque(PEAJES)] }, [[PEAJES, uuid(901)]]);
    expect(texto()).toContain('Peajes: $ 800');
    expect(texto()).toContain(textos.SI_NO_ES_EL_MISMO);
    expect(texto()).not.toContain(textos.SI_FALTA_ALGUNO);
  });

  it('con DOS o más líneas dice «Si falta alguno…» y no el de «Si no es el mismo…»', async () => {
    await yaEstaba({ elegidas: [PEAJES, LAVADO], bloques: [bloque(PEAJES), bloque(LAVADO)] }, [[PEAJES, uuid(901)], [LAVADO, uuid(902)]]);
    expect(texto()).toContain('Total anotado: $ 1.600');
    expect(texto()).toContain(textos.SI_FALTA_ALGUNO);
    expect(texto()).not.toContain(textos.SI_NO_ES_EL_MISMO);
  });

  it('sin líneas no dice ninguno de los dos', async () => {
    await yaEstaba({ fecha: '2026-03-10', eligioFecha: true });
    expect(texto()).toContain(textos.SIN_MONTOS);
    expect(texto()).not.toContain(textos.SI_FALTA_ALGUNO);
    expect(texto()).not.toContain(textos.SI_NO_ES_EL_MISMO);
  });
});

// ---------------------------------------------------------------------------
// En un recuperado se manda lo que se ve
// ---------------------------------------------------------------------------

describe('en un recuperado, lo que se manda es lo que se ve', () => {
  const campos = () => [
    casilla(PEAJES),
    monto(),
    document.querySelector<HTMLInputElement>('input[id^="gasto-metodo-"]')!,
    boton('Cambiar')!,
  ];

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
    dejarPeaje();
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
    expect(base.filas[0]!.monto).toBe(800);
    expect(byId('lista')).not.toBeNull();
  });

  it('el contenedor de los campos no ensancha la pantalla', async () => {
    dejarPeaje();
    await abrir();
    await click(boton('Seguir'));
    const contenedor = monto().closest('fieldset')!;
    expect(contenedor.contains(casilla(PEAJES))).toBe(true);
    expect(contenedor.className).toContain('min-w-0');
  });

  it('si falla, los campos vuelven y el foco vuelve al campo desde el que se envió', async () => {
    dejarPeaje();
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    monto().focus();
    await forzarEnvio();
    expect(monto().matches(':disabled')).toBe(true);
    await perderElFoco(monto());
    base.consultaCaida = true;
    await soltar('soltarConsulta');
    expect(texto()).toContain(textos.SIN_SENAL_AL_REVISAR);
    expect(monto().matches(':disabled')).toBe(false);
    expect(document.activeElement).toBe(monto());
  });

  it('si al terminar hay un error en un campo, el foco va a ese campo y no al de antes', async () => {
    dejarPeaje({ bloques: [bloque(PEAJES, '')] }, { intentadas: [uuid(900)] });
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    const metodo = document.querySelector<HTMLInputElement>('input[id^="gasto-metodo-"]')!;
    metodo.focus();
    await forzarEnvio();
    await perderElFoco(metodo);
    await soltar('soltarConsulta');
    expect(document.activeElement).toBe(monto());
  });

  it('si mientras revisa cambia una lista, se manda lo que quedó a la vista', async () => {
    base.camiones = [CAMION_A];
    dejarBorrador(
      { elegidas: [COMBUSTIBLE_CATEGORIA_ID], bloques: [bloque(COMBUSTIBLE_CATEGORIA_ID, '100')], combustible: { camionId: '', litros: '1', kmOdometro: '', tanqueLleno: '' } },
      { porCategoria: [[COMBUSTIBLE_CATEGORIA_ID, uuid(904)]] },
    );
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    expect(byId('gasto-camion-linea')!.textContent).toContain('AA 000 AA');
    await guardar();
    base.camiones = [CAMION_B];
    await act(async () => {
      await queryClient.refetchQueries();
    });
    await settle();
    expect(byId('gasto-camion-linea')!.textContent).toContain('BB 000 BB');
    await soltar('soltarConsulta');
    expect(filasDe(inserts()[0]!)[0]!.camion_id).toBe(CAMION_B.id);
  });

  it('en un gasto que NO es recuperado los campos siguen como antes mientras guarda', async () => {
    base.inserts = ['espera'];
    await abrir();
    await unPeaje();
    await guardar();
    expect(monto().matches(':disabled')).toBe(false);
    expect(monto().closest('fieldset')).toBeNull();
    await soltar('soltar');
    expect(byId('lista')).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// El viaje recuperado que todavía se está revisando
// ---------------------------------------------------------------------------

describe('un recuperado cuyo viaje todavía se está revisando', () => {
  const dejarConViajeViejo = (claves: Parameters<typeof dejarBorrador>[1] = {}) => dejarPeaje({ viajeId: VIAJE_VIEJO.id, eligioViaje: true }, claves);
  const errorDeLaLista = 'Elige un viaje de la lista';

  it('sin intentos: «Guardar» dice que se está revisando, sin consultar ni mandar; después se guarda con el viaje', async () => {
    dejarConViajeViejo();
    base.viajeEnEspera = true;
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(texto()).toContain('Todavía estamos revisando el viaje que habías elegido, así que no se envió.');
    expect(texto()).not.toContain(errorDeLaLista);
    expect(consultas()).toHaveLength(0);
    expect(inserts()).toHaveLength(0);
    expect(sobre().intentadas).toEqual([]);
    expect(texto()).not.toContain('Empezar de nuevo');
    expect(monto().matches(':disabled')).toBe(false);

    await soltar('soltarViaje');
    await reintentar();
    expect(filasDe(inserts()[0]!)[0]!.viaje_id).toBe(VIAJE_VIEJO.id);
  });

  it('si el viaje ya está entre los recientes no hay nada que esperar: se guarda aunque su pedido por id siga colgado', async () => {
    dejarPeaje({ viajeId: VIAJE_1.id, eligioViaje: true });
    base.viajeEnEspera = true;
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(texto()).not.toContain(textos.REVISANDO_EL_VIAJE);
    expect(filasDe(inserts()[0]!)[0]!.viaje_id).toBe(VIAJE_1.id);
  });

  it('con intentos: consulta y, si el viaje sigue en revisión, lo dice sin mandar', async () => {
    dejarConViajeViejo({ intentadas: [uuid(900)] });
    base.viajeEnEspera = true;
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(consultas()).toHaveLength(1);
    expect(texto()).toContain(textos.REVISANDO_EL_VIAJE);
    expect(texto()).not.toContain(errorDeLaLista);
    expect(inserts()).toHaveLength(0);
  });

  it('con intentos y datos que no validan, el viaje en revisión no se informa como error de la lista', async () => {
    dejarPeaje(
      { viajeId: VIAJE_VIEJO.id, eligioViaje: true, bloques: [bloque(PEAJES, '')] },
      { intentadas: [uuid(900)] },
    );
    base.viajeEnEspera = true;
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    expect(texto()).toContain(textos.REVISANDO_EL_VIAJE);
    expect(texto()).not.toContain(errorDeLaLista);
  });

  it('con intentos: si el viaje llega mientras se consulta, el mismo toque lo manda bien', async () => {
    dejarConViajeViejo({ intentadas: [uuid(900)] });
    base.viajeEnEspera = true;
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await soltar('soltarViaje');
    await soltar('soltarConsulta');
    expect(texto()).not.toContain(errorDeLaLista);
    expect(filasDe(inserts()[0]!)[0]!.viaje_id).toBe(VIAJE_VIEJO.id);
    expect(guardado()).toBeNull();
  });

  it('con intentos: si el viaje resulta que ya no existe, se quita después de consultar y no se manda', async () => {
    base.viajes = [VIAJE_1];
    dejarConViajeViejo({ intentadas: [uuid(900)] });
    base.viajeEnEspera = true;
    base.consultas = ['espera'];
    await abrir();
    await click(boton('Seguir'));
    await guardar();
    await soltar('soltarViaje');
    await soltar('soltarConsulta');
    expect(aviso()).toContain(textos.VIAJE_QUE_YA_NO_EXISTE);
    expect(inserts()).toHaveLength(0);
  });
});

describe('el selector con un viaje recuperado sin resolver', () => {
  const SIN_REVISAR = 'Viaje sin revisar';
  const NO_SE_PUDO = 'No pudimos revisar ese viaje. Toca Reintentar o elige «Sin viaje».';
  const dejarConViajeViejo = (claves: Parameters<typeof dejarBorrador>[1] = {}) => dejarPeaje({ viajeId: VIAJE_VIEJO.id, eligioViaje: true }, claves);
  const selector = () => byId<HTMLSelectElement>('gasto-viaje')!;
  const opciones = () => [...selector().options].map((opcion) => opcion.textContent);
  const seVe = () => selector().options[selector().selectedIndex]!.textContent;
  const errorDelCampo = () => byId('gasto-viaje-error')!.textContent;
  async function retomar() {
    await abrir();
    await click(boton('Seguir'));
  }

  it('mientras se pide se ve elegido «sin revisar», y al llegar queda el viaje de verdad', async () => {
    dejarConViajeViejo();
    base.viajeEnEspera = true;
    await retomar();
    expect(selector().value).toBe(VIAJE_VIEJO.id);
    expect(seVe()).toBe(SIN_REVISAR);
    expect(opciones().slice(0, 2)).toEqual(['Sin viaje', SIN_REVISAR]);

    await soltar('soltarViaje');
    expect(selector().value).toBe(VIAJE_VIEJO.id);
    expect(seVe()).toContain('Monte Oeste');
    expect(opciones()).not.toContain(SIN_REVISAR);
  });

  it('si el viaje ya está en la lista o el gasto no tenía viaje, la opción no aparece', async () => {
    dejarPeaje({ viajeId: VIAJE_1.id, eligioViaje: true });
    base.viajeEnEspera = true;
    await retomar();
    expect(selector().value).toBe(VIAJE_1.id);
    expect(opciones()).not.toContain(SIN_REVISAR);
  });

  it('un gasto recuperado sin viaje no ofrece la opción', async () => {
    dejarPeaje();
    await retomar();
    await abrirNotaYViaje();
    expect(selector().value).toBe('');
    expect(opciones()).not.toContain(SIN_REVISAR);
  });

  it.each([
    ['todavía se está pidiendo', { viajeEnEspera: true }],
    ['falló', { viajeCaido: true }],
  ])('si el pedido %s, se puede elegir «Sin viaje» y guardar sin viaje', async (_caso, como) => {
    dejarConViajeViejo();
    Object.assign(base, como);
    await retomar();
    expect(seVe()).toBe(SIN_REVISAR);
    await elegirEnLista(selector(), '');
    expect(seVe()).toBe('Sin viaje');
    expect(opciones()).not.toContain(SIN_REVISAR);
    expect(texto()).not.toContain(textos.NO_PUDIMOS_REVISAR_EL_VIAJE);
    await guardar();
    expect(filasDe(inserts()[0]!)[0]!.viaje_id).toBeNull();
  });

  it.each([
    ['sin intentos', [] as string[]],
    ['con intentos', [uuid(900)]],
  ])('%s y con el pedido fallido, «Guardar» no manda y el campo dice qué hacer', async (_caso, intentadas) => {
    dejarConViajeViejo({ intentadas });
    base.viajeCaido = true;
    await retomar();
    expect(errorDelCampo()).toBe('');
    await guardar();
    expect(inserts()).toHaveLength(0);
    expect(errorDelCampo()).toBe(NO_SE_PUDO);
    expect(texto()).not.toContain('Elige un viaje de la lista');
    expect(seVe()).toBe(SIN_REVISAR);

    await elegirEnLista(selector(), '');
    expect(errorDelCampo()).toBe('');
  });

  it('al reintentar no queda un error viejo: ni mientras se pide ni cuando llega', async () => {
    dejarConViajeViejo();
    base.viajeCaido = true;
    await retomar();
    await guardar();
    base.viajeCaido = false;
    base.viajeEnEspera = true;
    await click(boton('Reintentar'));
    expect(errorDelCampo()).toBe('');
    expect(seVe()).toBe(SIN_REVISAR);

    await soltar('soltarViaje');
    expect(errorDelCampo()).toBe('');
    expect(seVe()).toContain('Monte Oeste');
    expect(opciones()).not.toContain(SIN_REVISAR);
  });

  it('si resulta que no existe (sin intentos), se quita y la opción desaparece', async () => {
    base.viajes = [VIAJE_1];
    dejarConViajeViejo();
    base.viajeEnEspera = true;
    await retomar();
    expect(seVe()).toBe(SIN_REVISAR);
    await soltar('soltarViaje');
    expect(selector().value).toBe('');
    expect(opciones()).not.toContain(SIN_REVISAR);
    expect(aviso()).toContain(textos.VIAJE_QUE_YA_NO_EXISTE);
  });

  it('si no existe pero hubo intentos, sigue a la vista hasta consultar; al guardar se quita', async () => {
    base.viajes = [VIAJE_1];
    dejarConViajeViejo({ intentadas: [uuid(900)] });
    await retomar();
    expect(selector().value).toBe(VIAJE_VIEJO.id);
    expect(seVe()).toBe(SIN_REVISAR);
    await guardar();
    expect(inserts()).toHaveLength(0);
    expect(selector().value).toBe('');
    expect(opciones()).not.toContain(SIN_REVISAR);
    expect(aviso()).toContain(textos.VIAJE_QUE_YA_NO_EXISTE);
  });
});

// ---------------------------------------------------------------------------
// El aviso de que cambió en otra ventana
// ---------------------------------------------------------------------------

describe('el aviso de que el gasto cambió en otra ventana', () => {
  const TEXTO = 'Este gasto cambió en otra ventana. Lo que escribas aquí no se guarda ni se envía.';
  const alerta = () => [...document.querySelectorAll('[role="alert"]')].find((a) => a.textContent?.includes(TEXTO)) ?? null;

  it('aparece apenas se intenta guardar lo escrito (sin tocar «Guardar»), con un botón para volver a abrirlo', async () => {
    await abrir();
    await unPeaje();
    await ocultar();
    otraVentana();
    const ajeno = guardado();
    expect(alerta()).toBeNull();
    await escribir(monto(), '801');
    await act(async () => {
      await new Promise((r) => setTimeout(r, DEMORA_GUARDADO_MS + 50));
    });
    expect(alerta()).not.toBeNull();
    expect(alerta()!.closest('form')).not.toBeNull();
    const reabrir = boton('Volver a abrir')!;
    expect(reabrir.type).toBe('button');
    expect(reabrir.className).toContain('min-h-14');
    expect(reabrir.className).toContain('whitespace-normal');
    expect(guardado()).toBe(ajeno);
    expect(monto().value).toBe('801');

    await click(reabrir);
    expect(titulo()).toContain('Tienes un gasto sin guardar');
    expect(inserts()).toHaveLength(0);
    await click(boton('Seguir'));
    expect(alerta()).toBeNull();
    expect(monto().value).toBe('800');
  });

  it('en un recuperado también, y «Guardar» desde ahí sigue sin enviar', async () => {
    dejarPeaje();
    await abrir();
    await click(boton('Seguir'));
    otraVentana();
    await escribir(monto(), '802');
    await ocultar();
    expect(alerta()).not.toBeNull();
    await guardar();
    expect(titulo()).toBe('Este gasto se abrió en otra ventana');
    expect(inserts()).toHaveLength(0);
  });

  it('si allá se guardó o se descartó, «Volver a abrir» pide revisar la lista antes de dar un formulario vacío', async () => {
    await abrir();
    await unPeaje();
    await ocultar();
    localStorage.removeItem(clave());
    await escribir(monto(), '803');
    await ocultar();
    expect(alerta()).not.toBeNull();
    await click(boton('Volver a abrir'));
    expect(titulo()).toBe('Ese gasto sin guardar ya no está');
    expect(texto()).toContain('Revisa la lista antes de anotarlo de nuevo.');
    await click(boton('Continuar'));
    expect(monto().value).toBe('');
    expect(alerta()).toBeNull();
  });

  it('no aparece por el propio guardado', async () => {
    base.inserts = ['espera'];
    await abrir();
    await unPeaje();
    await guardar();
    await ocultar();
    expect(alerta()).toBeNull();
    await soltar('soltar');
    expect(byId('lista')).not.toBeNull();
    expect(alerta()).toBeNull();
  });

  /** Se manda y, con el pedido todavía en vuelo, otra ventana toma lo guardado y acá se nota. */
  async function tomarDuranteElEnvio(como: 'espera' | 'espera-y-falla') {
    base.inserts = [como];
    await abrir();
    await unPeaje();
    await guardar();
    otraVentana();
    await escribir(monto(), '805');
    await ocultar();
    expect(botonDeGuardar()!.textContent).toContain('Guardando');
  }

  it('no aparece durante el envío; si el intento falla, aparece apenas termina', async () => {
    await tomarDuranteElEnvio('espera-y-falla');
    expect(alerta()).toBeNull();
    // Sin escribir ni ocultar nada más: la pérdida ya estaba notada y solo se esperaba el final del envío.
    await soltar('soltar');
    expect(alerta()).not.toBeNull();
  });

  it('si ese envío termina guardando, no aparece', async () => {
    await tomarDuranteElEnvio('espera');
    expect(alerta()).toBeNull();
    await soltar('soltar');
    expect(byId('lista')).not.toBeNull();
    expect(alerta()).toBeNull();
  });

  it('no aparece al descartar, vaciar el formulario, volver a escribir ni «Empezar de nuevo»', async () => {
    dejarPeaje();
    await abrir();
    await click(boton('Descartar'));
    await click(casilla(PEAJES));
    await ocultar();
    await click(casilla(PEAJES));
    await ocultar();
    expect(guardado()).toBeNull();
    await unPeaje('6');
    await ocultar();
    expect(alerta()).toBeNull();
    base.inserts = ['nunca-llego'];
    await guardar();
    await empezarDeNuevo();
    await escribir(monto(), '7');
    await ocultar();
    expect(alerta()).toBeNull();
  });

  it('no aparece tras un cierre (limpieza al cerrar sesión)', async () => {
    await abrir();
    await unPeaje();
    await ocultar();
    borrarTodosLosBorradores();
    await escribir(monto(), '804');
    await ocultar();
    expect(alerta()).toBeNull();
  });
});

describe('la salida «se abrió en otra ventana»', () => {
  it('pide revisar la lista antes de anotarlo de nuevo y lleva a ella', async () => {
    await abrir();
    await unPeaje();
    await ocultar();
    otraVentana();
    await guardar();
    expect(titulo()).toBe('Este gasto se abrió en otra ventana');
    expect(texto()).toContain('Antes de anotarlo de nuevo, revisa la lista de Gastos.');
    const enlace = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Ver mis gastos')!;
    expect(enlace.getAttribute('href')).toBe('/gastos');
    await click(enlace);
    expect(byId('lista')).not.toBeNull();
  });
});
