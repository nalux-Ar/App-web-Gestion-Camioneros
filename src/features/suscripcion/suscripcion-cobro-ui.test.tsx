import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// La pantalla de Suscripción y el aviso de arriba con el cobro automático (migración 023): todo el código es el real; solo se reemplazan
// supabase (rpc y functions.invoke) y el «abrir Mercado Pago» (jsdom no sabe navegar). Datos inventados.
const h = vi.hoisted(() => ({
  rpc: vi.fn<(fn: string, args?: unknown) => unknown>(),
  invoke: vi.fn<(nombre: string, o: { body: unknown; signal: AbortSignal }) => Promise<{ data: unknown; error: unknown }>>(),
  abrir: vi.fn<(enlace: string) => void>(),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    functions: { invoke: (nombre: string, o: { body: unknown; signal: AbortSignal }) => h.invoke(nombre, o) },
    rpc: (fn: string, args?: unknown) => {
      const builder = {
        abortSignal: () => builder,
        then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => {
          try {
            return Promise.resolve(h.rpc(fn, args)).then(ok, ko);
          } catch (e) {
            return Promise.reject(e).then(ok, ko);
          }
        },
      };
      return builder;
    },
  },
}));
vi.mock('./abrir-enlace', () => ({ abrirEnLaMismaPestana: (enlace: string) => h.abrir(enlace) }));

import { MemberContext, type MemberContextValue } from '@/features/member/member-context';
import { queryClient } from '@/lib/query-client';
import { AvisoSuscripcion } from './aviso-suscripcion';
import { SuscripcionPage } from './suscripcion-page';
import { suscripcionDeEjemplo } from './suscripcion-simulacion';
import type { MiSuscripcion, Situacion } from './suscripcion-tipos';
import { INTERVALO_SONDEO_MS, SONDEOS_MAXIMOS } from './use-vuelta-de-mercado-pago';

const ok = (data: unknown) => ({ data, error: null, status: 200 });
const ENLACE_MP = 'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_plan_id=PLAN-DE-EJEMPLO';

const miembro = {
  member: { rol: 'admin', tema: 'dark', colorAcento: '#F59E0B', transportistaId: 'tenant-a', transportistaNombre: 'Cuenta de prueba', camionActivoId: null, tourVersionVista: 1 },
  status: 'ready',
  error: null,
} as unknown as MemberContextValue;

const APAGADO = { precio_mensual: null, puede_pagar_automatico: false, cobro_automatico: false, cobro_estado: null, intento_de_pago: false } as const;
const PUEDE = { ...APAGADO, precio_mensual: 1234, puede_pagar_automatico: true } as const;
const INTENTO = { ...PUEDE, intento_de_pago: true } as const;
const ACTIVO = { ...APAGADO, precio_mensual: 1234, cobro_automatico: true, cobro_estado: 'authorized' } as const;
const PAUSADO = { ...ACTIVO, cobro_estado: 'paused' } as const;
const PENDIENTE = { ...PUEDE, cobro_automatico: true, cobro_estado: 'pending' } as const;

/** Lo que contesta `mi_suscripcion`: se puede cambiar entre llamadas. */
let fila: Record<string, unknown>;
const conFila = (situacion: Situacion, cobro: Partial<MiSuscripcion> = APAGADO, extra: Partial<MiSuscripcion> = {}) => {
  fila = { ...suscripcionDeEjemplo(situacion), ...cobro, ...extra };
};
const lecturas = () => h.rpc.mock.calls.filter(([fn]) => fn === 'mi_suscripcion').length;

let root: Root;
let app: HTMLElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  queryClient.clear();
  h.rpc.mockReset();
  h.invoke.mockReset();
  h.abrir.mockReset();
  h.rpc.mockImplementation((fn) => (fn === 'mi_suscripcion' ? ok([fila]) : ok(false)));
  window.localStorage.clear();
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
  conFila('prueba');
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const asentar = async () => {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

function Sonda() {
  const l = useLocation();
  const ir = useNavigate();
  return (
    <div>
      <p data-testid="url">{`${l.pathname}${l.search}`}</p>
      <button type="button" onClick={() => void ir(-1)}>
        ATRAS-DE-PRUEBA
      </button>
    </div>
  );
}

function Arbol({ hijos, rutas, indice }: { hijos: ReactNode; rutas: string[]; indice?: number }) {
  return (
    <QueryClientProvider client={queryClient}>
      <MemberContext.Provider value={miembro}>
        <MemoryRouter initialEntries={rutas} initialIndex={indice}>
          {hijos}
          <Sonda />
        </MemoryRouter>
      </MemberContext.Provider>
    </QueryClientProvider>
  );
}

async function montar(hijos: ReactNode, rutas: string[] = ['/suscripcion'], indice?: number) {
  await act(async () => {
    root.render(<Arbol hijos={hijos} rutas={rutas} indice={indice} />);
  });
  await asentar();
}
const PAGINA = (
  <Routes>
    <Route path="/suscripcion" element={<SuscripcionPage />} />
    <Route path="*" element={<p>OTRA-PANTALLA</p>} />
  </Routes>
);
const montarPagina = (rutas?: string[], indice?: number) => montar(PAGINA, rutas, indice);

const texto = () => (app.textContent ?? '').replace(/\u00a0/g, ' ');
const url = () => app.querySelector('[data-testid="url"]')!.textContent;
const boton = (nombre: string | RegExp) =>
  [...app.querySelectorAll<HTMLButtonElement>('button')].find((b) => (typeof nombre === 'string' ? b.textContent?.trim() === nombre : nombre.test(b.textContent ?? '')));
const alertas = () => [...app.querySelectorAll('[role="alert"]')].map((a) => a.textContent ?? '');
async function tocar(el: HTMLElement | undefined | null) {
  if (!el) throw new Error('no se encontró el elemento');
  await act(async () => el.click());
  await asentar();
}
const invocaciones = () => h.invoke.mock.calls.map(([, o]) => o.body);
const http = (status: number, cuerpo: unknown) => new FunctionsHttpError(new Response(JSON.stringify(cuerpo), { status }));

// ---------------------------------------------------------------------------------------------------------------------------------
describe('cobro APAGADO: todo igual que hoy', () => {
  const ENLACE_MANUAL = 'https://mpago.la/enlace-de-ejemplo';

  it('con los campos en null/false y el link de las variables de entorno: el enlace de siempre, el precio de la variable y nada nuevo', async () => {
    vi.stubEnv('VITE_SUSCRIPCION_LINK_PAGO', ENLACE_MANUAL);
    vi.stubEnv('VITE_SUSCRIPCION_PRECIO_MENSUAL', '777');
    conFila('prueba', APAGADO);
    await montarPagina();
    const enlace = [...app.querySelectorAll('a')].find((a) => a.textContent?.includes('Pagar con Mercado Pago'))!;
    expect(enlace.getAttribute('href')).toBe(ENLACE_MANUAL);
    expect(enlace.getAttribute('target')).toBe('_blank');
    expect(texto()).toContain('$ 777 por mes');
    expect(texto()).toContain('Cómo pagar');
    expect(texto()).toContain('Cuando veamos tu pago, activamos tu mes.');
    expect(texto()).toContain('Una vez pagada la suscripción, no se devuelve el dinero.');
    expect(texto()).not.toMatch(/Cancelar la suscripción|se cobra solo|pago automático|Abriendo/i);
    expect(boton('Pagar con Mercado Pago')).toBeUndefined(); // no es un botón: es el enlace de siempre
  });

  it('sin link de pago: «El pago todavía no está disponible.» con el botón apagado', async () => {
    conFila('al_dia', APAGADO);
    await montarPagina();
    expect(texto()).toContain('El pago todavía no está disponible.');
    expect(boton('Pagar con Mercado Pago')!.disabled).toBe(true);
  });

  it('si la base NO manda los campos nuevos (una base vieja): se trata como apagado, igual que con false', async () => {
    vi.stubEnv('VITE_SUSCRIPCION_LINK_PAGO', ENLACE_MANUAL);
    const vieja = { ...suscripcionDeEjemplo('gracia') } as Record<string, unknown>;
    for (const c of ['precio_mensual', 'puede_pagar_automatico', 'cobro_automatico', 'cobro_estado', 'intento_de_pago']) delete vieja[c];
    fila = vieja;
    await montarPagina();
    expect([...app.querySelectorAll('a')].some((a) => a.getAttribute('href') === ENLACE_MANUAL)).toBe(true);
    expect(texto()).not.toMatch(/Cancelar la suscripción|se cobra solo|Abriendo/i);
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it('con precio pero SIN el campo «puede_pagar_automatico» (la base no lo manda): no se puede pagar con cobro automático', async () => {
    vi.stubEnv('VITE_SUSCRIPCION_LINK_PAGO', ENLACE_MANUAL);
    const rara = { ...suscripcionDeEjemplo('prueba'), ...APAGADO, precio_mensual: 1234 } as Record<string, unknown>;
    delete rara.puede_pagar_automatico;
    fila = rara;
    await montarPagina();
    expect([...app.querySelectorAll('a')].some((a) => a.getAttribute('href') === ENLACE_MANUAL)).toBe(true);
    expect(texto()).not.toMatch(/Cómo funciona|Abriendo/);
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it('un precio basura de la base (negativo) no prende nada', async () => {
    conFila('prueba', { ...APAGADO, puede_pagar_automatico: true, precio_mensual: -50 });
    await montarPagina();
    expect(texto()).toContain('El pago todavía no está disponible.');
    expect(texto()).not.toContain('$ -50');
  });

  it('el aviso de arriba sigue igual (sin cobro automático)', async () => {
    conFila('gracia', APAGADO, { estado: 'pagada', dias_gracia_restantes: 3 });
    await montar(<AvisoSuscripcion />, ['/']);
    expect(texto()).toContain('Tu mes pagado venció');
    expect(texto()).toContain('Tienes 3 días más.');
    expect([...app.querySelectorAll('a')].find((a) => a.textContent === 'Pagar')?.getAttribute('href')).toBe('/suscripcion');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('puede pagar con cobro automático', () => {
  it('el precio es el de la base (no el de las variables de entorno) y se explica ANTES del botón', async () => {
    vi.stubEnv('VITE_SUSCRIPCION_PRECIO_MENSUAL', '777');
    conFila('prueba', PUEDE);
    await montarPagina();
    expect(texto()).toContain('$ 1.234 por mes');
    expect(texto()).not.toContain('777');
    expect(texto()).toContain('Se cobra solo, todos los meses, hasta que lo canceles.');
    expect(texto()).toContain('Pagas ahora, pero tu mes pagado empieza cuando termina la prueba gratis');
    expect(texto()).toContain('Puedes cancelar cuando quieras, desde esta misma pantalla.');
    expect(texto()).toContain('Una vez pagada la suscripción, no se devuelve el dinero.');
    const enlaces = [...app.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(enlaces).toEqual(expect.arrayContaining(['/terminos', '/baja']));
    const aviso = texto().indexOf('no se devuelve el dinero');
    const pagar = texto().indexOf('Pagar con Mercado Pago', texto().indexOf('Cómo funciona'));
    expect(aviso).toBeGreaterThan(-1);
    expect(pagar).toBeGreaterThan(aviso);
  });

  it('fuera de la prueba no habla de la prueba', async () => {
    conFila('al_dia', PUEDE);
    await montarPagina();
    expect(texto()).not.toMatch(/mes pagado empieza/);
  });

  it('también con la cuenta «solo para mirar»: se puede pagar', async () => {
    conFila('solo_lectura', PUEDE);
    await montarPagina();
    expect(boton('Pagar con Mercado Pago')!.disabled).toBe(false);
  });

  it('el toque pide {accion:"crear"}, muestra «Abriendo Mercado Pago…» ocupado y abre el enlace en esta pestaña UNA vez', async () => {
    conFila('prueba', PUEDE);
    let resolver: (v: { data: unknown; error: unknown }) => void = () => {};
    h.invoke.mockImplementation(() => new Promise((r) => (resolver = r)));
    await montarPagina();
    await act(async () => {
      boton('Pagar con Mercado Pago')!.click();
    });
    expect(boton(/Abriendo Mercado Pago/)!.disabled).toBe(true);
    expect(boton(/Abriendo Mercado Pago/)!.getAttribute('aria-busy')).toBe('true');
    await act(async () => {
      boton(/Abriendo Mercado Pago/)!.click(); // doble toque con el pedido en vuelo
    });
    expect(h.invoke).toHaveBeenCalledTimes(1);
    expect(invocaciones()).toEqual([{ accion: 'crear' }]);
    expect(h.abrir).not.toHaveBeenCalled();
    await act(async () => resolver({ data: { enlace: ENLACE_MP }, error: null }));
    await asentar();
    expect(h.abrir).toHaveBeenCalledTimes(1);
    expect(h.abrir).toHaveBeenCalledWith(ENLACE_MP);
    // Sigue «Abriendo…» hasta que la página se vaya: un segundo toque no duplica el pago.
    expect(boton(/Abriendo Mercado Pago/)!.disabled).toBe(true);
    expect(alertas()).toEqual([]);
  });

  it('al volver con «atrás» (pageshow) el botón NO queda trabado', async () => {
    conFila('prueba', PUEDE);
    h.invoke.mockResolvedValue({ data: { enlace: ENLACE_MP }, error: null });
    await montarPagina();
    await tocar(boton('Pagar con Mercado Pago'));
    expect(boton(/Abriendo Mercado Pago/)).toBeDefined();
    await act(async () => void window.dispatchEvent(new Event('pageshow')));
    await asentar();
    expect(boton('Pagar con Mercado Pago')!.disabled).toBe(false);
    expect(boton(/Abriendo/)).toBeUndefined();
  });

  it.each([
    ['con «atrás» (pageshow)', () => window.dispatchEvent(new Event('pageshow'))],
    ['desde la app de Mercado Pago (la página solo quedó oculta)', () => document.dispatchEvent(new Event('visibilitychange'))],
  ])('al volver %s vuelve a pedir la suscripción: ya hay un pago abierto y el botón grande no puede seguir ahí', async (_n, volver) => {
    conFila('prueba', PUEDE);
    h.invoke.mockResolvedValue({ data: { enlace: ENLACE_MP }, error: null });
    await montarPagina();
    await tocar(boton('Pagar con Mercado Pago'));
    conFila('prueba', INTENTO); // el servidor anotó el intento al crear el pago
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(boton(/Abriendo Mercado Pago/)).toBeDefined(); // al irse no se suelta nada
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await act(async () => void volver());
    await asentar();
    expect(texto()).toContain('Estamos esperando la confirmación de Mercado Pago');
    expect(boton('Pagar con Mercado Pago')).toBeUndefined();
    expect(boton('Volver a abrir Mercado Pago')).toBeDefined();
  });

  it('volver a mirar la página con el pedido todavía EN VUELO no suelta el botón (un segundo toque pagaría dos veces)', async () => {
    conFila('prueba', PUEDE);
    h.invoke.mockImplementation(() => new Promise(() => {}));
    await montarPagina();
    await act(async () => boton('Pagar con Mercado Pago')!.click());
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
    });
    await asentar();
    expect(boton(/Abriendo Mercado Pago/)!.disabled).toBe(true);
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    'http://www.mercadopago.com.ar/checkout',
    'https://mercadopago.com.ar.malo.com/checkout',
    'https://malo.com/mercadopago.com.ar',
    'https://evilmercadopago.com.ar/x',
    'https://mercadopago.com/x',
    'https://usuario:clave@www.mercadopago.com.ar/x',
    'https://www.mercadopago.com.ar:8443/x',
    'javascript:alert(1)',
    'data:text/html,hola',
    '//www.mercadopago.com.ar/x',
    'texto suelto',
  ])('un enlace falso (%s) NO se abre: error debajo del botón y el botón queda libre', async (enlace) => {
    conFila('prueba', PUEDE);
    h.invoke.mockResolvedValue({ data: { enlace }, error: null });
    await montarPagina();
    await tocar(boton('Pagar con Mercado Pago'));
    expect(h.abrir).not.toHaveBeenCalled();
    expect(alertas()).toEqual(['No pudimos abrir Mercado Pago de forma segura. Prueba de nuevo en unos minutos.']);
    expect(boton('Pagar con Mercado Pago')!.disabled).toBe(false);
  });

  it('un subdominio de mercadopago.com.ar sí se abre', async () => {
    conFila('prueba', PUEDE);
    h.invoke.mockResolvedValue({ data: { enlace: 'https://pago.sub.mercadopago.com.ar/x?y=1' }, error: null });
    await montarPagina();
    await tocar(boton('Pagar con Mercado Pago'));
    expect(h.abrir).toHaveBeenCalledWith('https://pago.sub.mercadopago.com.ar/x?y=1');
  });

  it.each([
    ['sin_sesion', 401, 'Por seguridad, ingresa de nuevo.'],
    ['sin_cuenta', 404, 'No encontramos tu cuenta. Cierra la sesión, vuelve a entrar y prueba de nuevo.'],
    ['cobro_apagado', 503, 'El pago automático todavía no está disponible.'],
    ['cobro_en_prueba', 423, 'El pago automático todavía no está disponible.'],
    ['no_disponible', 503, 'El pago automático no está disponible en este momento. Prueba de nuevo en unos minutos.'],
    ['mercado_pago_no_responde', 502, 'Mercado Pago no respondió. Prueba de nuevo en unos minutos.'],
    ['error_interno', 500, 'Algo salió mal de nuestro lado. Prueba de nuevo en unos minutos.'],
    ['solicitud_invalida', 400, 'No pudimos completar la acción. Prueba de nuevo y, si sigue igual, escríbenos.'],
  ])('error %s del servidor: su texto propio, debajo del botón, con role="alert" y sin texto crudo', async (codigo, status, esperado) => {
    conFila('prueba', PUEDE);
    h.invoke.mockResolvedValue({ data: null, error: http(status, { codigo, mensaje: 'TEXTO_CRUDO_DEL_SERVIDOR' }) });
    await montarPagina();
    await tocar(boton('Pagar con Mercado Pago'));
    expect(alertas()).toEqual([esperado]);
    expect(texto()).not.toContain('CRUDO');
    expect(h.abrir).not.toHaveBeenCalled();
    expect(boton('Pagar con Mercado Pago')!.disabled).toBe(false);
    const b = boton('Pagar con Mercado Pago')!;
    const a = app.querySelector('[role="alert"]')!;
    expect(b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('cobro_vivo: la pantalla estaba desactualizada → vuelve a pedir la suscripción y la muestra', async () => {
    conFila('prueba', PUEDE);
    await montarPagina();
    const antes = lecturas();
    conFila('prueba', ACTIVO);
    h.invoke.mockResolvedValue({ data: null, error: http(409, { codigo: 'cobro_vivo', mensaje: 'x' }) });
    await tocar(boton('Pagar con Mercado Pago'));
    expect(lecturas()).toBeGreaterThan(antes);
    expect(texto()).toContain('Tu pago es automático');
    expect(boton('Cancelar la suscripción')).toBeDefined();
  });

  it('los tres tipos de error de invoke y la función sin publicar llegan a la pantalla con texto propio', async () => {
    conFila('prueba', PUEDE);
    await montarPagina();
    const casos: [unknown, string][] = [
      [new FunctionsFetchError(new TypeError('Failed to fetch')), 'No hay señal. Revisa la conexión y prueba de nuevo.'],
      [new FunctionsRelayError(new Response(null, { status: 500 })), 'El servicio no está disponible en este momento. Prueba de nuevo en un rato.'],
      [new FunctionsHttpError(new Response('{"code":"NOT_FOUND"}', { status: 404 })), 'El pago automático todavía no está disponible.'],
      [new FunctionsFetchError(new DOMException('x', 'TimeoutError')), 'La señal está lenta y no pudimos abrir Mercado Pago. Inténtalo de nuevo.'],
    ];
    for (const [error, esperado] of casos) {
      h.invoke.mockResolvedValue({ data: null, error });
      await tocar(boton('Pagar con Mercado Pago'));
      expect(alertas()).toEqual([esperado]);
    }
  });

  it('sin señal desde antes: lo de siempre en la app, y ni llama a la función', async () => {
    conFila('prueba', PUEDE);
    await montarPagina();
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await tocar(boton('Pagar con Mercado Pago'));
    expect(h.invoke).not.toHaveBeenCalled();
    expect(alertas()).toEqual(['No hay señal. Revisa la conexión y prueba de nuevo.']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('intento de pago: no pagar dos veces, sin dejar trabado a quien abandonó', () => {
  it('primero «Estamos esperando…» con «Actualizar»; el botón principal de pagar NO está', async () => {
    conFila('prueba', INTENTO);
    await montarPagina();
    expect(texto()).toContain('Estamos esperando la confirmación de Mercado Pago');
    expect(texto()).toContain('Puede tardar unos minutos.');
    expect(boton('Actualizar')).toBeDefined();
    expect(boton('Pagar con Mercado Pago')).toBeUndefined();
    expect(texto()).not.toContain('Cómo funciona');
  });

  it('«Actualizar» vuelve a pedir la suscripción', async () => {
    conFila('prueba', INTENTO);
    await montarPagina();
    const antes = lecturas();
    await tocar(boton('Actualizar'));
    expect(lecturas()).toBeGreaterThan(antes);
  });

  it('volver a abrir Mercado Pago pregunta ANTES; «No, esperar» lo cancela sin llamar a nada', async () => {
    conFila('prueba', INTENTO);
    await montarPagina();
    await tocar(boton('Volver a abrir Mercado Pago'));
    expect(texto()).toContain('Si ya pagaste, no pagues de nuevo.');
    expect(h.invoke).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(boton('No, esperar'));
    await tocar(boton('No, esperar'));
    expect(texto()).not.toContain('Si ya pagaste, no pagues de nuevo.');
    expect(document.activeElement).toBe(boton('Volver a abrir Mercado Pago'));
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it('«Sí, abrir Mercado Pago» recién ahí pide el enlace y lo abre', async () => {
    conFila('prueba', INTENTO);
    h.invoke.mockResolvedValue({ data: { enlace: ENLACE_MP }, error: null });
    await montarPagina();
    await tocar(boton('Volver a abrir Mercado Pago'));
    await tocar(boton('Sí, abrir Mercado Pago'));
    expect(invocaciones()).toEqual([{ accion: 'crear' }]);
    expect(h.abrir).toHaveBeenCalledWith(ENLACE_MP);
  });

  it('un error al volver a abrir se muestra y se puede repetir', async () => {
    conFila('prueba', INTENTO);
    h.invoke.mockResolvedValue({ data: null, error: new FunctionsRelayError(new Response(null)) });
    await montarPagina();
    await tocar(boton('Volver a abrir Mercado Pago'));
    await tocar(boton('Sí, abrir Mercado Pago'));
    expect(alertas()).toHaveLength(1);
    expect(boton('Sí, abrir Mercado Pago')!.disabled).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('la vuelta de Mercado Pago (/suscripcion?volvio=1…)', () => {
  const RUTA_SUCIA = '/suscripcion?volvio=1?preapproval_id=ID-DE-EJEMPLO&status=authorized';

  async function avanzar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }
  async function montarConRelojFalso(rutas: string[], indice?: number) {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
    await act(async () => {
      root.render(<Arbol hijos={PAGINA} rutas={rutas} indice={indice} />);
    });
    await avanzar(10);
  }

  it('con «?volvio=1?preapproval_id=…» (Mercado Pago pega otro «?») lo reconoce, avisa que confirma y limpia la dirección', async () => {
    conFila('prueba', INTENTO);
    await montarConRelojFalso([RUTA_SUCIA]);
    expect(texto()).toContain('Estamos confirmando tu pago con Mercado Pago. Puede tardar unos minutos.');
    expect(url()).toBe('/suscripcion');
  });

  it('también con «?volvio=1&preapproval_id=…»', async () => {
    conFila('prueba', INTENTO);
    await montarConRelojFalso(['/suscripcion?volvio=1&preapproval_id=X']);
    expect(texto()).toContain('Estamos confirmando tu pago');
    expect(url()).toBe('/suscripcion');
  });

  it.each(['/suscripcion', '/suscripcion?volvio=0', '/suscripcion?volvio=', '/suscripcion?volvio=2', '/suscripcion?otra=1', '/suscripcion?volvio=x1'])(
    'no es una vuelta (%s): no pregunta ni avisa nada',
    async (ruta) => {
      conFila('prueba', INTENTO);
      await montarConRelojFalso([ruta]);
      const n = lecturas();
      await avanzar(20_000);
      expect(lecturas()).toBe(n);
      expect(texto()).not.toContain('Estamos confirmando tu pago');
    },
  );

  it('los ids de Mercado Pago no quedan en el historial: «atrás» NO vuelve a la dirección sucia', async () => {
    conFila('prueba', INTENTO);
    await montarConRelojFalso(['/otra-pagina', RUTA_SUCIA], 1);
    expect(url()).toBe('/suscripcion');
    const atras = [...app.querySelectorAll('button')].find((b) => b.textContent === 'ATRAS-DE-PRUEBA')!;
    await act(async () => atras.click());
    expect(texto()).toContain('OTRA-PANTALLA');
    expect(url()).toBe('/otra-pagina');
  });

  it('pregunta cada 4 s; con el débito autorizado dice que quedó hecho y sigue mirando hasta que entra el pago (corre la fecha); ahí deja de preguntar', async () => {
    conFila('prueba', INTENTO);
    await montarConRelojFalso([RUTA_SUCIA]);
    const n0 = lecturas();
    await avanzar(INTERVALO_SONDEO_MS);
    expect(lecturas()).toBe(n0 + 1);
    await avanzar(INTERVALO_SONDEO_MS);
    expect(lecturas()).toBe(n0 + 2);
    expect(texto()).toContain('Estamos confirmando tu pago');
    conFila('prueba', ACTIVO, { pagado_hasta: null, vence_el: '2099-03-10T12:00:00Z' }); // en la prueba: todavía no hay «pagado hasta»
    await avanzar(INTERVALO_SONDEO_MS);
    expect(texto()).toContain('Listo: tu pago automático quedó activo');
    expect(texto()).toContain('Tienes acceso hasta el 10 de marzo de 2099.');
    expect(texto()).not.toContain('Estamos confirmando tu pago');
    conFila('al_dia', ACTIVO, { pagado_hasta: '2099-04-10T12:00:00Z', vence_el: '2099-04-10T12:00:00Z' });
    await avanzar(INTERVALO_SONDEO_MS);
    expect(texto()).toContain('Tienes acceso hasta el 10 de abril de 2099. Se cobra solo, todos los meses.');
    const n = lecturas();
    await avanzar(60_000);
    expect(lecturas()).toBe(n);
  });

  it('con el débito autorizado y el pago que nunca llega, sigue diciendo «listo» pero deja de preguntar a los ~2 minutos', async () => {
    conFila('prueba', ACTIVO);
    await montarConRelojFalso([RUTA_SUCIA]);
    expect(texto()).toContain('Listo: tu pago automático quedó activo');
    await avanzar((SONDEOS_MAXIMOS + 2) * INTERVALO_SONDEO_MS);
    expect(texto()).toContain('Listo: tu pago automático quedó activo');
    expect(texto()).not.toContain('Todavía no recibimos');
    const n = lecturas();
    await avanzar(60_000);
    expect(lecturas()).toBe(n);
  });

  it.each(['gracia', 'solo_lectura'] as const)('cuenta vencida (%s): el débito autorizado solo NO es «listo» (sigue sin acceso); recién con el pago', async (situacion) => {
    const vencida = { pagado_hasta: '2026-01-10T12:00:00Z', vence_el: '2026-01-10T12:00:00Z' };
    conFila(situacion, INTENTO, vencida);
    await montarConRelojFalso([RUTA_SUCIA]);
    conFila(situacion, ACTIVO, vencida);
    await avanzar(INTERVALO_SONDEO_MS);
    expect(texto()).toContain('Estamos confirmando tu pago con Mercado Pago.');
    expect(texto()).not.toContain('Listo: tu pago');
    expect(texto()).not.toContain('Tienes acceso hasta el');
    conFila('al_dia', ACTIVO, { pagado_hasta: '2099-04-10T12:00:00Z', vence_el: '2099-04-10T12:00:00Z' });
    await avanzar(INTERVALO_SONDEO_MS);
    expect(texto()).toContain('Listo: tu pago automático quedó activo');
    expect(texto()).toContain('Tienes acceso hasta el 10 de abril de 2099.');
  });

  it('con la señal lenta (cada respuesta tarda más que los 4 s) no corta la que ya viene: la noticia llega', async () => {
    conFila('prueba', INTENTO);
    await montarConRelojFalso([RUTA_SUCIA]);
    h.rpc.mockImplementation((fn) =>
      fn === 'mi_suscripcion' ? new Promise((r) => setTimeout(() => r(ok([fila])), 7_000)) : ok(false),
    );
    conFila('al_dia', ACTIVO, { pagado_hasta: '2099-04-10T12:00:00Z', vence_el: '2099-04-10T12:00:00Z' });
    await avanzar(16_000);
    expect(texto()).toContain('Listo: tu pago automático quedó activo');
  });

  it('una lectura colgada no frena la espera para siempre: a los 10 s se vuelve a pedir', async () => {
    conFila('prueba', INTENTO);
    await montarConRelojFalso([RUTA_SUCIA]);
    let colgadas = 1;
    h.rpc.mockImplementation((fn) => (fn !== 'mi_suscripcion' ? ok(false) : colgadas-- > 0 ? new Promise(() => {}) : ok([fila])));
    conFila('al_dia', ACTIVO, { pagado_hasta: '2099-04-10T12:00:00Z', vence_el: '2099-04-10T12:00:00Z' });
    await avanzar(20_000);
    expect(texto()).toContain('Listo: tu pago automático quedó activo');
  });

  it.each([
    ['sin intento registrado', PUEDE],
    ['con un pago pendiente', PENDIENTE],
  ])('recién vuelto y todavía sin noticias (%s): no se le ofrece pagar como si nada', async (_n, cobro) => {
    conFila('prueba', cobro);
    await montarConRelojFalso([RUTA_SUCIA]);
    expect(texto()).toContain('Estamos confirmando tu pago');
    expect(boton('Pagar con Mercado Pago')).toBeUndefined();
    expect(boton('Volver a abrir Mercado Pago')).toBeDefined();
    expect(texto()).not.toContain('Empezaste un pago y no lo terminaste');
  });

  it('con el cobro APAGADO, un «?volvio=1» escrito a mano no muestra nada: la pantalla queda como siempre', async () => {
    conFila('prueba', APAGADO);
    await montarConRelojFalso([RUTA_SUCIA]);
    expect(url()).toBe('/suscripcion');
    expect(texto()).toContain('El pago todavía no está disponible.');
    expect(app.querySelector('[data-vuelta]')).toBeNull();
    await avanzar((SONDEOS_MAXIMOS + 2) * INTERVALO_SONDEO_MS);
    expect(app.querySelector('[data-vuelta]')).toBeNull();
  });

  it('también termina si solo avanzó «pagado_hasta» (sin cobro automático registrado todavía)', async () => {
    conFila('al_dia', INTENTO, { pagado_hasta: '2099-01-10T12:00:00Z' });
    await montarConRelojFalso([RUTA_SUCIA]);
    conFila('al_dia', INTENTO, { pagado_hasta: '2099-02-10T12:00:00Z' });
    await avanzar(INTERVALO_SONDEO_MS);
    expect(texto()).toContain('Listo: tu pago automático quedó activo');
    expect(texto()).toContain('10 de febrero de 2099');
  });

  it('NO le cree a la dirección: con «volvio=1&status=approved» y la base sin cambios, no dice que está hecho', async () => {
    conFila('prueba', INTENTO);
    await montarConRelojFalso(['/suscripcion?volvio=1&status=approved&payment_id=1&collection_status=approved']);
    await avanzar(30_000);
    expect(texto()).not.toContain('Listo');
    expect(texto()).toContain('Estamos confirmando tu pago');
  });

  it('se rinde a los ~2 minutos con un mensaje tranquilo (sin decir que falló) y deja de preguntar', async () => {
    conFila('prueba', INTENTO);
    await montarConRelojFalso([RUTA_SUCIA]);
    await avanzar((SONDEOS_MAXIMOS + 2) * INTERVALO_SONDEO_MS);
    expect(texto()).toContain('Todavía no recibimos la confirmación de Mercado Pago. Puede tardar unos minutos más.');
    expect(texto()).toContain('si ya pagaste, no hace falta que pagues de nuevo');
    expect(texto()).not.toMatch(/falló|error|problema/i);
    expect(alertas()).toEqual([]);
    expect(texto()).not.toContain('Estamos confirmando tu pago');
    const n = lecturas();
    await avanzar(120_000);
    expect(lecturas()).toBe(n);
    expect([...app.querySelectorAll('button')].filter((b) => b.textContent === 'Actualizar')).toHaveLength(1);
    conFila('prueba', ACTIVO, { pagado_hasta: null, vence_el: '2099-03-10T12:00:00Z' }); // en la prueba: todavía no hay «pagado hasta»
    await act(async () => {
      [...app.querySelectorAll('button')].find((b) => b.textContent === 'Actualizar')!.click();
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(texto()).toContain('Listo: tu pago automático quedó activo');
  });

  it('con la página oculta no pregunta (ni gasta el tiempo); al volver a verla, pregunta enseguida', async () => {
    conFila('prueba', INTENTO);
    await montarConRelojFalso([RUTA_SUCIA]);
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const n = lecturas();
    await avanzar(60_000);
    expect(lecturas()).toBe(n);
    expect(texto()).not.toContain('Todavía no recibimos');
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(lecturas()).toBeGreaterThan(n);
  });

  it('un error de lectura (sin señal) mientras espera no rompe nada ni dice que falló: sigue esperando', async () => {
    conFila('prueba', INTENTO);
    await montarConRelojFalso([RUTA_SUCIA]);
    h.rpc.mockImplementation(() => {
      throw new TypeError('Failed to fetch');
    });
    await avanzar(12_000);
    expect(texto()).toContain('Estamos confirmando tu pago');
    expect(alertas()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('cobro automático andando, pausado o sin terminar; y cancelar', () => {
  it('authorized: «Tu pago es automático», cuánto y hasta cuándo, y «Cancelar la suscripción»; sin botón de pagar', async () => {
    conFila('al_dia', ACTIVO, { pagado_hasta: '2099-03-10T12:00:00Z' });
    await montarPagina();
    expect(texto()).toContain('Tu pago es automático');
    expect(texto()).toContain('Mercado Pago te cobra $ 1.234 todos los meses.');
    expect(texto()).toContain('Tienes acceso hasta el 10 de marzo de 2099.');
    expect(boton('Cancelar la suscripción')).toBeDefined();
    expect(boton('Pagar con Mercado Pago')).toBeUndefined();
    expect(texto()).not.toContain('Cómo funciona');
  });

  it.each(['gracia', 'solo_lectura'] as const)('cuenta vencida (%s) con débito andando o pausado: nunca promete acceso «hasta» una fecha que ya pasó', async (situacion) => {
    conFila(situacion, ACTIVO);
    await montarPagina();
    expect(texto()).toContain('Todavía no vimos el pago: revisa tu medio de pago en Mercado Pago.');
    expect(texto()).not.toMatch(/acceso hasta/);
    await tocar(boton('Cancelar la suscripción'));
    expect(texto()).toContain('Dejamos de cobrarte desde ahora.');
    expect(texto()).not.toMatch(/acceso hasta/);
    h.invoke.mockResolvedValue({ data: { cancelada: true }, error: null });
    await tocar(boton('Sí, cancelar la suscripción'));
    expect(texto()).toContain('Ya no se te va a cobrar.');
    expect(texto()).not.toMatch(/acceso hasta/);
  });

  it('cancelar no se queda en «Cancelando…» si la lectura de después se cuelga: a los 10 s cuenta lo que confirmó el servidor', async () => {
    conFila('al_dia', ACTIVO, { pagado_hasta: '2099-03-10T12:00:00Z' });
    await montarPagina();
    await tocar(boton('Cancelar la suscripción'));
    h.invoke.mockResolvedValue({ data: { cancelada: true }, error: null });
    h.rpc.mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers();
    await act(async () => {
      boton('Sí, cancelar la suscripción')!.click();
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(texto()).toContain('Cancelando…');
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_500)));
    expect(texto()).toContain('Listo: cancelaste la suscripción');
  });

  it('paused: dice que está pausado en Mercado Pago y se puede cancelar', async () => {
    conFila('al_dia', PAUSADO, { pagado_hasta: '2099-03-10T12:00:00Z' });
    await montarPagina();
    expect(texto()).toContain('Tu pago automático está pausado');
    expect(texto()).toContain('Mientras siga pausado en Mercado Pago, no se cobra.');
    expect(boton('Cancelar la suscripción')).toBeDefined();
    expect(boton('Pagar con Mercado Pago')).toBeUndefined();
  });

  it('pending con puede_pagar_automatico: «Empezaste un pago y no lo terminaste» + puede seguir pagando + cancelar', async () => {
    conFila('prueba', PENDIENTE);
    await montarPagina();
    expect(texto()).toContain('Empezaste un pago y no lo terminaste');
    expect(boton('Pagar con Mercado Pago')).toBeDefined();
    expect(boton('Cancelar la suscripción')).toBeDefined();
  });

  it('pending SIN puede_pagar_automatico: solo cancelar', async () => {
    conFila('prueba', PENDIENTE, { puede_pagar_automatico: false });
    await montarPagina();
    expect(texto()).toContain('Empezaste un pago y no lo terminaste');
    expect(boton('Pagar con Mercado Pago')).toBeUndefined();
    expect(boton('Cancelar la suscripción')).toBeDefined();
  });

  it('el cobro está APAGADO en la base (sin precio) pero hay un cobro vivo: se puede cancelar igual', async () => {
    conFila('al_dia', { ...APAGADO, cobro_automatico: true, cobro_estado: 'authorized' });
    await montarPagina();
    expect(texto()).toContain('Tu pago es automático');
    expect(texto()).toContain('Mercado Pago te cobra solo, todos los meses.');
    expect(boton('Cancelar la suscripción')).toBeDefined();
  });

  it('cancelar son DOS pasos: el primero no llama a nada; explica qué pasa; «No, volver» lo deja como estaba', async () => {
    conFila('al_dia', ACTIVO, { pagado_hasta: '2099-03-10T12:00:00Z' });
    await montarPagina();
    await tocar(boton('Cancelar la suscripción'));
    expect(h.invoke).not.toHaveBeenCalled();
    expect(texto()).toContain('¿Cancelar la suscripción?');
    expect(texto()).toContain('Dejamos de cobrarte desde ahora.');
    expect(texto()).toContain('Sigues con acceso hasta el 10 de marzo de 2099.');
    expect(texto()).toContain('No se devuelve el dinero ya pagado.');
    expect(document.activeElement).toBe(boton('No, volver'));
    await tocar(boton('No, volver'));
    expect(h.invoke).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(boton('Cancelar la suscripción'));
  });

  it('confirmar: {accion:"cancelar"}, «Cancelando…» ocupado, doble toque no repite; {cancelada:true} → vuelve a pedir y cuenta que quedó cancelado', async () => {
    conFila('al_dia', ACTIVO, { pagado_hasta: '2099-03-10T12:00:00Z' });
    let resolver: (v: { data: unknown; error: unknown }) => void = () => {};
    h.invoke.mockImplementation(() => new Promise((r) => (resolver = r)));
    await montarPagina();
    await tocar(boton('Cancelar la suscripción'));
    await act(async () => {
      boton('Sí, cancelar la suscripción')!.click();
    });
    expect(texto()).toContain('Cancelando… Puede tardar un momento.');
    expect(boton(/Cancelando/)!.disabled).toBe(true);
    await act(async () => {
      boton(/Cancelando/)!.click();
    });
    expect(h.invoke).toHaveBeenCalledTimes(1);
    expect(invocaciones()).toEqual([{ accion: 'cancelar' }]);
    expect(texto()).not.toContain('Listo: cancelaste');
    const antes = lecturas();
    conFila('al_dia', PUEDE, { pagado_hasta: '2099-03-10T12:00:00Z' });
    await act(async () => resolver({ data: { cancelada: true }, error: null }));
    await asentar();
    expect(lecturas()).toBeGreaterThan(antes);
    expect(texto()).toContain('Listo: cancelaste la suscripción');
    expect(texto()).toContain('Ya no se te va a cobrar. Sigues con acceso hasta el 10 de marzo de 2099.');
    expect(texto()).not.toContain('Tu pago es automático');
    expect(boton('Pagar con Mercado Pago')).toBeDefined();
    expect(document.activeElement?.getAttribute('data-resultado-cancelacion')).toBe('cancelada');
  });

  it('{cancelada:false} (no había nada vivo): lo dice bien, sin decir «cancelaste»', async () => {
    conFila('al_dia', ACTIVO);
    await montarPagina();
    h.invoke.mockResolvedValue({ data: { cancelada: false }, error: null });
    conFila('al_dia', PUEDE);
    await tocar(boton('Cancelar la suscripción'));
    await tocar(boton('Sí, cancelar la suscripción'));
    expect(texto()).toContain('No había ningún pago automático para cancelar');
    expect(texto()).not.toContain('Listo: cancelaste');
  });

  it.each([
    ['un corte de red', () => new FunctionsFetchError(new TypeError('Failed to fetch'))],
    ['el tiempo agotado', () => new FunctionsFetchError(new DOMException('signal timed out', 'TimeoutError'))],
    ['el servicio caído', () => new FunctionsRelayError(new Response(null, { status: 500 }))],
    ['un error del servidor', () => http(502, { codigo: 'no_se_pudo_cancelar', mensaje: 'x' })],
  ])('ante %s: «No sabemos si se canceló: vuelve a intentarlo», NUNCA «cancelada»; se puede repetir', async (_n, hacerError) => {
    conFila('al_dia', ACTIVO);
    h.invoke.mockResolvedValue({ data: null, error: hacerError() });
    await montarPagina();
    await tocar(boton('Cancelar la suscripción'));
    await tocar(boton('Sí, cancelar la suscripción'));
    expect(alertas()).toEqual(['No sabemos si se canceló: vuelve a intentarlo, no pasa nada si lo repites. Si sigue igual, pídenos la baja con el «Botón de baja».']);
    expect(texto()).not.toContain('Listo: cancelaste');
    expect(texto()).toContain('Tu pago es automático');
    expect(document.activeElement).toBe(boton('Sí, cancelar la suscripción'));
    h.invoke.mockResolvedValue({ data: { cancelada: true }, error: null });
    conFila('al_dia', PUEDE);
    await tocar(boton('Sí, cancelar la suscripción'));
    expect(h.invoke).toHaveBeenCalledTimes(2);
    expect(texto()).toContain('Listo: cancelaste la suscripción');
    expect(alertas()).toEqual([]);
  });

  it('sin señal desde antes: «todavía NO se canceló» y ni llama', async () => {
    conFila('al_dia', ACTIVO);
    await montarPagina();
    await tocar(boton('Cancelar la suscripción'));
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await tocar(boton('Sí, cancelar la suscripción'));
    expect(h.invoke).not.toHaveBeenCalled();
    expect(alertas()).toEqual(['No hay señal. Todavía NO se canceló. Cuando tengas señal, inténtalo de nuevo.']);
  });

  it('con la cuenta «solo para mirar» también se puede cancelar', async () => {
    conFila('solo_lectura', ACTIVO);
    h.invoke.mockResolvedValue({ data: { cancelada: true }, error: null });
    await montarPagina();
    expect(boton('Cancelar la suscripción')!.disabled).toBe(false);
    await tocar(boton('Cancelar la suscripción'));
    await tocar(boton('Sí, cancelar la suscripción'));
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });

  it('el resultado de cancelar sobrevive aunque la tarjeta del cobro desaparezca (el aviso vive afuera)', async () => {
    conFila('al_dia', ACTIVO);
    h.invoke.mockImplementation(async () => {
      conFila('al_dia', APAGADO);
      return { data: { cancelada: true }, error: null };
    });
    await montarPagina();
    await tocar(boton('Cancelar la suscripción'));
    await tocar(boton('Sí, cancelar la suscripción'));
    expect(texto()).toContain('Listo: cancelaste la suscripción');
    expect(boton('Cancelar la suscripción')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('el aviso de arriba con cobro automático', () => {
  const aviso = () => app.querySelector('[data-aviso-suscripcion]');
  const enlace = (t: string) => [...app.querySelectorAll('a')].find((a) => a.textContent === t);

  it('authorized y en la prueba: dice que se cobra solo (no pide pagar)', async () => {
    conFila('prueba', ACTIVO);
    await montar(<AvisoSuscripcion />, ['/']);
    expect(texto()).toContain('Tu pago automático está activo. Falta que Mercado Pago confirme el primer pago');
    expect(enlace('Pagar')).toBeUndefined();
    expect(enlace('Ver suscripción')?.getAttribute('href')).toBe('/suscripcion');
  });

  it('authorized y en gracia: «Mercado Pago todavía no pudo cobrar», revisar el medio de pago ahí; sin botón «Pagar»', async () => {
    conFila('gracia', ACTIVO, { estado: 'pagada', dias_gracia_restantes: 4 });
    await montar(<AvisoSuscripcion />, ['/']);
    expect(texto()).toContain('Mercado Pago todavía no pudo cobrar tu suscripción');
    expect(texto()).toContain('Revisa tu medio de pago en Mercado Pago.');
    expect(enlace('Pagar')).toBeUndefined();
    expect(texto()).not.toContain('paga la suscripción');
    expect(enlace('Ver suscripción')).toBeDefined();
  });

  it('authorized y solo para mirar: tampoco se le pide pagar', async () => {
    conFila('solo_lectura', ACTIVO);
    await montar(<AvisoSuscripcion />, ['/']);
    expect(texto()).toContain('Elan quedó solo para mirar');
    expect(texto()).toContain('Revisa tu medio de pago en Mercado Pago.');
    expect(enlace('Pagar')).toBeUndefined();
  });

  it('authorized y al día: sin aviso', async () => {
    conFila('al_dia', ACTIVO);
    await montar(<AvisoSuscripcion />, ['/']);
    expect(aviso()).toBeNull();
  });

  it.each([
    ['paused', PAUSADO],
    ['pending', PENDIENTE],
    ['sin cobro', APAGADO],
  ] as const)('con el cobro %s: el aviso es el de siempre', async (_n, cobro) => {
    conFila('gracia', cobro, { estado: 'pagada', dias_gracia_restantes: 2 });
    await montar(<AvisoSuscripcion />, ['/']);
    expect(texto()).toContain('Tu mes pagado venció');
    expect(enlace('Pagar')?.getAttribute('href')).toBe('/suscripcion');
  });

  it('en la prueba sin cobro: los días que quedan, como siempre', async () => {
    conFila('prueba', APAGADO, { dias_restantes: 12 });
    await montar(<AvisoSuscripcion />, ['/']);
    expect(texto()).toContain('Te quedan 12 días.');
  });
});
