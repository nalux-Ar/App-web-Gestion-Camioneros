import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock de supabase: solo `rpc`. Cada prueba decide qué contesta `mi_suscripcion`. El resto (hook, provider, aviso, pantalla,
// botones desactivados, mapeo de errores, query client) es código REAL del proyecto.
const h = vi.hoisted(() => ({
  rpc: vi.fn<(fn: string, args?: unknown) => unknown>(),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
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

import { SubmitBar } from '@/components/shared/submit-bar';
import { ConfirmDelete } from '@/components/shared/confirm-delete';
import { MemberContext, type MemberContextValue } from '@/features/member/member-context';
import { queryClient } from '@/lib/query-client';
import { DataRequestError, isRetryableDataError, mapDataError } from '@/lib/data-errors';
import { AvisoSuscripcion } from './aviso-suscripcion';
import { BotonPagar } from './boton-pagar';
import { BotonDeCarga, NotaSoloLectura } from './solo-lectura-ui';
import { SuscripcionPage } from './suscripcion-page';
import { SuscripcionProvider } from './suscripcion-provider';
import { suscripcionDeEjemplo } from './suscripcion-simulacion';
import type { Situacion } from './suscripcion-tipos';
import { useSoloLectura } from './solo-lectura';

const ok = (data: unknown) => ({ data, error: null, status: 200 });
const falla = (code: string, message: string, status: number) => ({ data: null, error: { code, message, details: '', hint: '' }, status });

const miembro = {
  member: { rol: 'admin', tema: 'dark', colorAcento: '#F59E0B', transportistaId: 'tenant-a', transportistaNombre: 'Cuenta de prueba', camionActivoId: null, tourVersionVista: 1 },
  status: 'ready',
  error: null,
} as unknown as MemberContextValue;

/** `mi_suscripcion` devuelve esta situación (una fila); lo demás (`soy_admin_elan`) da false. */
function conSituacion(situacion: Situacion, cambios: Partial<ReturnType<typeof suscripcionDeEjemplo>> = {}) {
  h.rpc.mockImplementation((fn) => (fn === 'mi_suscripcion' ? ok([{ ...suscripcionDeEjemplo(situacion), ...cambios }]) : ok(false)));
}

let root: Root;
let app: HTMLElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  queryClient.clear();
  h.rpc.mockReset();
  window.localStorage.clear();
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllEnvs();
});

async function asentar() {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}

async function montar(arbol: ReactNode, ruta = '/') {
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemberContext.Provider value={miembro}>
          <MemoryRouter initialEntries={[ruta]}>{arbol}</MemoryRouter>
        </MemberContext.Provider>
      </QueryClientProvider>,
    );
  });
  await asentar();
}

const texto = () => app.textContent ?? '';
const aviso = () => app.querySelector('[data-aviso-suscripcion]');
const boton = (nombre: string) => [...app.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === nombre);

describe('aviso de arriba', () => {
  it('prueba: dice los días que quedan y ofrece «Ver suscripción»', async () => {
    conSituacion('prueba', { dias_restantes: 12 });
    await montar(<AvisoSuscripcion />);
    expect(texto()).toContain('Estás usando Elan gratis por 30 días. Te quedan 12 días.');
    const enlace = [...app.querySelectorAll('a')].find((a) => a.textContent === 'Ver suscripción');
    expect(enlace?.getAttribute('href')).toBe('/suscripcion');
  });

  it('gracia: título según de qué venció, los días que quedan y el botón «Pagar» a /suscripcion', async () => {
    conSituacion('gracia', { estado: 'prueba', dias_gracia_restantes: 5 });
    await montar(<AvisoSuscripcion />);
    expect(texto()).toContain('Tu prueba gratis terminó');
    expect(texto()).toContain('Para seguir cargando datos, paga la suscripción. Tienes 5 días más.');
    const pagar = [...app.querySelectorAll('a')].find((a) => a.textContent === 'Pagar');
    expect(pagar?.getAttribute('href')).toBe('/suscripcion');
  });

  it('solo lectura: el aviso fijo y «Pagar»', async () => {
    conSituacion('solo_lectura');
    await montar(<AvisoSuscripcion />);
    expect(texto()).toContain('Elan quedó solo para mirar. Para volver a cargar datos, paga la suscripción.');
    expect([...app.querySelectorAll('a')].some((a) => a.textContent === 'Pagar')).toBe(true);
  });

  it('solo lectura SIN PRUEBA (el correo ya la usó): dice por qué en lugar de «Elan quedó solo para mirar…», con el mismo botón «Pagar»', async () => {
    conSituacion('solo_lectura', { sin_prueba: true });
    await montar(<AvisoSuscripcion />);
    expect(texto()).toContain('Ya usaste la prueba gratis con este correo. Para cargar datos tienes que pagar la suscripción.');
    expect(texto()).not.toContain('Elan quedó solo para mirar');
    const pagar = [...app.querySelectorAll('a')].find((a) => a.textContent === 'Pagar');
    expect(pagar?.getAttribute('href')).toBe('/suscripcion');
    expect(aviso()?.getAttribute('data-aviso-suscripcion')).toBe('solo_lectura');
  });

  it('`sin_prueba` solo cuenta en «solo para mirar»: una cuenta al día (pagó después) no dice nada', async () => {
    conSituacion('al_dia', { sin_prueba: true });
    await montar(<AvisoSuscripcion />);
    expect(aviso()).toBeNull();
  });

  it('una base sin la migración 021 (la fila no trae `sin_prueba`) se lee como «con prueba»: el aviso de siempre', async () => {
    const { sin_prueba: _quitada, ...sinLaColumna } = suscripcionDeEjemplo('solo_lectura');
    void _quitada;
    h.rpc.mockImplementation((fn) => (fn === 'mi_suscripcion' ? ok([sinLaColumna]) : ok(false)));
    await montar(<AvisoSuscripcion />);
    expect(texto()).toContain('Elan quedó solo para mirar. Para volver a cargar datos, paga la suscripción.');
    expect(texto()).not.toContain('Ya usaste la prueba gratis');
  });

  it.each(['/suscripcion', '/suscripcion/'])('en la propia pantalla de Suscripción (%s) no se muestra (repetía lo mismo y bajaba el botón de pago)', async (ruta) => {
    conSituacion('solo_lectura');
    await montar(<AvisoSuscripcion />, ruta);
    expect(aviso()).toBeNull();
    expect(texto()).toBe('');
  });

  it('en otras pantallas sí (la ruta de Suscripción no tapa a las que empiezan parecido)', async () => {
    conSituacion('solo_lectura');
    await montar(<AvisoSuscripcion />, '/suscripcionx');
    expect(aviso()).not.toBeNull();
  });

  it('al día: no se muestra nada', async () => {
    conSituacion('al_dia');
    await montar(<AvisoSuscripcion />);
    expect(aviso()).toBeNull();
    expect(texto()).toBe('');
  });
});

describe('falla abierta: si no se sabe la situación, no hay aviso y nada se desactiva', () => {
  const casos: Array<[string, () => void]> = [
    ['la llamada da error (la función todavía no existe)', () => h.rpc.mockReturnValue(falla('PGRST202', 'Could not find the function', 404))],
    ['la llamada tira (sin red)', () => h.rpc.mockImplementation(() => { throw new TypeError('Failed to fetch'); })],
    ['devuelve 0 filas', () => h.rpc.mockReturnValue(ok([]))],
    ['devuelve una fila rara', () => h.rpc.mockReturnValue(ok([{ situacion: 'inventada' }]))],
  ];

  it.each(casos)('%s', async (_nombre, preparar) => {
    preparar();
    function Prueba() {
      return (
        <>
          <AvisoSuscripcion />
          <BotonDeCarga to="/gastos/nuevo">Nuevo gasto</BotonDeCarga>
          <NotaSoloLectura />
        </>
      );
    }
    await montar(
      <SuscripcionProvider>
        <Prueba />
      </SuscripcionProvider>,
    );
    expect(aviso()).toBeNull();
    expect(app.querySelector('[data-solo-lectura-nota]')).toBeNull();
    expect(app.querySelector('a[href="/gastos/nuevo"]')).not.toBeNull(); // sigue siendo un enlace activo
    expect(app.querySelectorAll('button:disabled')).toHaveLength(0);
  });

  it('useSoloLectura es false fuera del provider (pantallas de ingreso, otras pruebas)', async () => {
    let valor: boolean | null = null;
    function Lee() {
      valor = useSoloLectura();
      return null;
    }
    await montar(<Lee />);
    expect(valor).toBe(false);
  });
});

describe('solo lectura: desactiva y explica', () => {
  async function montarFormulario() {
    const eliminar = vi.fn(async () => {});
    await montar(
      <SuscripcionProvider>
        <NotaSoloLectura />
        <BotonDeCarga to="/gastos/nuevo" size="lg">
          Nuevo gasto
        </BotonDeCarga>
        <form>
          <SubmitBar pending={false} error={null} label="Guardar gasto" />
          <SubmitBar pending={false} error={null} label="Enviar reporte" permitirSoloLectura />
        </form>
        <ConfirmDelete onConfirm={eliminar} label="Eliminar gasto" />
      </SuscripcionProvider>,
    );
    return eliminar;
  }

  it('con la cuenta «solo para mirar»: el enlace pasa a botón apagado, «Guardar» y «Eliminar» quedan apagados y la nota lleva a pagar', async () => {
    conSituacion('solo_lectura');
    await montarFormulario();
    expect(app.querySelector('a[href="/gastos/nuevo"]')).toBeNull();
    expect(boton('Nuevo gasto')?.disabled).toBe(true);
    expect(boton('Guardar gasto')?.disabled).toBe(true);
    expect(boton('Eliminar gasto')?.disabled).toBe(true);
    // Lo que no es cargar datos del negocio se puede dejar activo.
    expect(boton('Enviar reporte')?.disabled).toBe(false);
    const nota = app.querySelector('[data-solo-lectura-nota]');
    expect(nota?.textContent).toBe('Solo para mirar: paga la suscripción para cargar datos.');
    expect(nota?.getAttribute('href')).toBe('/suscripcion');
    // Debajo del «Guardar» apagado se repite la nota, y el botón la anuncia; el que sigue activo no la lleva.
    const guardar = boton('Guardar gasto')!;
    const idNota = guardar.getAttribute('aria-describedby');
    expect(idNota).toBeTruthy();
    const notaDelBoton = document.getElementById(idNota!);
    expect(notaDelBoton?.matches('[data-solo-lectura-nota]')).toBe(true);
    expect(notaDelBoton?.textContent).toBe('Solo para mirar: paga la suscripción para cargar datos.');
    expect(guardar.compareDocumentPosition(notaDelBoton!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(boton('Enviar reporte')?.hasAttribute('aria-describedby')).toBe(false);
    expect(app.querySelectorAll('[data-solo-lectura-nota]')).toHaveLength(2); // la de arriba + la de «Guardar gasto»
  });

  it('con la cuenta al día, todo sigue activo y no hay nota', async () => {
    conSituacion('al_dia');
    await montarFormulario();
    expect(app.querySelector('a[href="/gastos/nuevo"]')).not.toBeNull();
    expect(boton('Guardar gasto')?.disabled).toBe(false);
    expect(boton('Eliminar gasto')?.disabled).toBe(false);
    expect(app.querySelector('[data-solo-lectura-nota]')).toBeNull();
    expect(boton('Guardar gasto')?.hasAttribute('aria-describedby')).toBe(false);
  });
});

describe('botón «Pagar con Mercado Pago»', () => {
  it('con link válido: enlace a otra pestaña con noopener noreferrer', async () => {
    await montar(<BotonPagar linkDePago="https://mpago.la/abc" />);
    const a = app.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://mpago.la/abc');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.textContent).toContain('Pagar con Mercado Pago');
  });

  it('sin link: botón desactivado y «El pago todavía no está disponible.», sin enlace', async () => {
    await montar(<BotonPagar linkDePago={null} />);
    expect(app.querySelector('a')).toBeNull();
    expect(boton('Pagar con Mercado Pago')?.disabled).toBe(true);
    expect(texto()).toContain('El pago todavía no está disponible.');
  });

  it.each([
    ['vacío', ''],
    ['de otro sitio', 'https://example.com/pagar'],
    ['sin https', 'http://mpago.la/abc'],
  ])('la pantalla con el link %s deja el botón desactivado', async (_n, link) => {
    conSituacion('al_dia');
    vi.stubEnv('VITE_SUSCRIPCION_LINK_PAGO', link);
    await montar(<SuscripcionPage />);
    expect(app.querySelector('a[href^="http"]')).toBeNull();
    expect(boton('Pagar con Mercado Pago')?.disabled).toBe(true);
    expect(texto()).toContain('El pago todavía no está disponible.');
  });
});

describe('pantalla Suscripción', () => {
  it('estado, fecha, precio con punto de miles, pasos y botón de pago; sin tarjeta de cuentas si no es la dueña', async () => {
    conSituacion('al_dia', { pagado_hasta: '2026-01-12', vence_el: '2026-01-12' });
    vi.stubEnv('VITE_SUSCRIPCION_LINK_PAGO', 'https://mpago.la/abc');
    vi.stubEnv('VITE_SUSCRIPCION_PRECIO_MENSUAL', '12345');
    await montar(<SuscripcionPage />);
    expect(texto()).toContain('Tu suscripción está al día');
    expect(texto()).toMatch(/Pagado hasta el 12 de enero/);
    expect(texto().replace(/\u00a0/g, ' ')).toContain('$ 12.345 por mes');
    expect(app.querySelector('a[href="https://mpago.la/abc"]')).not.toBeNull();
    expect([...app.querySelectorAll('ol li')].map((li) => li.textContent)).toEqual([
      'Toca «Pagar con Mercado Pago».',
      'Paga en Mercado Pago.',
      'Cuando veamos tu pago, activamos tu mes.',
    ]);
    expect(app.querySelector('a[href="/cuentas"]')).toBeNull();
  });

  it('sin precio válido no hay línea de precio', async () => {
    conSituacion('prueba');
    vi.stubEnv('VITE_SUSCRIPCION_PRECIO_MENSUAL', '');
    await montar(<SuscripcionPage />);
    expect(texto()).not.toContain('por mes');
    expect(texto()).toContain('Estás en la prueba gratis');
  });

  it('la dueña ve la tarjeta que lleva a /cuentas', async () => {
    h.rpc.mockImplementation((fn) => (fn === 'soy_admin_elan' ? ok(true) : ok([suscripcionDeEjemplo('al_dia')])));
    await montar(<SuscripcionPage />);
    expect(app.querySelector('a[href="/cuentas"]')).not.toBeNull();
  });

  it('en solo lectura sigue accesible y muestra «Solo para mirar»', async () => {
    conSituacion('solo_lectura');
    await montar(<SuscripcionPage />);
    expect(texto()).toContain('Solo para mirar');
    expect(texto()).toMatch(/Venció el .*Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar\./);
  });

  it('en solo lectura SIN PRUEBA dice «Ya usaste la prueba gratis con este correo…» (y no una fecha de vencimiento inventada) y deja pagar', async () => {
    conSituacion('solo_lectura', { sin_prueba: true });
    vi.stubEnv('VITE_SUSCRIPCION_LINK_PAGO', 'https://mpago.la/abc');
    await montar(<SuscripcionPage />);
    expect(texto()).toContain('Solo para mirar');
    expect(texto()).toContain('Ya usaste la prueba gratis con este correo. Para cargar datos tienes que pagar la suscripción.');
    expect(texto()).not.toContain('Venció el');
    expect(app.querySelector('a[href="https://mpago.la/abc"]')).not.toBeNull();
  });
});

describe('error PT402 (suscripción vencida)', () => {
  const pt402 = new DataRequestError({ code: 'PT402', message: 'suscripcion_vencida', details: '' }, 402);

  it('muestra el mensaje acordado, sin texto del servidor', () => {
    const mensaje = mapDataError(pt402);
    expect(mensaje).toBe('Tu suscripción venció. Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar la suscripción.');
    expect(mensaje).not.toContain('suscripcion_vencida');
    expect(mapDataError({ code: '', message: 'x', status: 402 })).toBe(mensaje);
  });

  it('al cargar el primer camión tras el alta de una cuenta sin prueba (PT402), el formulario del camión muestra este mismo mensaje y no un error genérico', async () => {
    const { GUARDAR_CAMION_CONTEXT } = await import('@/features/camiones/constants');
    expect(mapDataError(pt402, GUARDAR_CAMION_CONTEXT)).toBe(mapDataError(pt402));
    expect(isRetryableDataError(pt402, GUARDAR_CAMION_CONTEXT)).toBe(false); // no ofrece un «Reintentar» que nunca puede andar
  });

  it('un guardado que falla con PT402 vuelve a pedir la situación de la cuenta', async () => {
    conSituacion('al_dia');
    await montar(
      <SuscripcionProvider>
        <AvisoSuscripcion />
      </SuscripcionProvider>,
    );
    const pedidos = () => h.rpc.mock.calls.filter(([fn]) => fn === 'mi_suscripcion').length;
    expect(pedidos()).toBe(1);

    // Ahora la base dice que venció.
    conSituacion('solo_lectura');
    const { MutationObserver } = await import('@tanstack/react-query');
    await act(async () => {
      await new MutationObserver(queryClient, { mutationFn: async () => { throw pt402; } }).mutate().catch(() => {});
    });
    await asentar();
    expect(pedidos()).toBe(2);
    expect(aviso()?.getAttribute('data-aviso-suscripcion')).toBe('solo_lectura');
  });
});
