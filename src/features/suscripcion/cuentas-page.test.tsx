import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { MemberContext, type MemberContextValue } from '@/features/member/member-context';
import { isUuid } from '@/lib/uuid';
import { queryClient } from '@/lib/query-client';
import { CuentasPage } from './cuentas-page';
import type { CuentaSuscripcion } from './suscripcion-tipos';

const ok = (data: unknown) => ({ data, error: null, status: 200 });
const falla = (code: string, message: string, status: number) => ({ data: null, error: { code, message, details: '', hint: '' }, status });

const miembro = {
  member: { rol: 'admin', tema: 'dark', colorAcento: '#F59E0B', transportistaId: 'tenant-a', transportistaNombre: 'Cuenta', camionActivoId: null, tourVersionVista: 1 },
  status: 'ready',
  error: null,
} as unknown as MemberContextValue;

const ID_A = '00000000-0000-4000-8000-0000000000a1';
const ID_B = '00000000-0000-4000-8000-0000000000a2';
const cuenta = (id: string, nombre: string, extra: Partial<CuentaSuscripcion> = {}): CuentaSuscripcion => ({
  transportista_id: id,
  nombre,
  email: `${nombre.toLowerCase().replace(/\s/g, '')}@ejemplo.test`,
  estado: 'pagada',
  situacion: 'al_dia',
  fin_prueba: '2026-01-01',
  pagado_hasta: '2026-03-10',
  vence_el: '2026-03-10',
  dias_restantes: 18,
  cobro_automatico: false,
  ...extra,
});
const LISTA = [cuenta(ID_A, 'Cuenta Uno'), cuenta(ID_B, 'Cuenta Dos', { situacion: 'solo_lectura', dias_restantes: -12, vence_el: '2026-02-01', email: null })];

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
});

async function asentar() {
  for (let i = 0; i < 5; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}

/** Espera (hasta 3 s) a que se cumpla la condición: con la máquina cargada, la redirección puede tardar más que unas vueltas. */
async function esperarA(condicion: () => boolean) {
  for (let i = 0; i < 300 && !condicion(); i++) await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
}

async function montar() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemberContext.Provider value={miembro}>
          <MemoryRouter initialEntries={['/cuentas']}>
            <Routes>
              <Route path="/" element={<p>INICIO</p>} />
              <Route path="/cuentas" element={<CuentasPage />} />
            </Routes>
          </MemoryRouter>
        </MemberContext.Provider>
      </QueryClientProvider>,
    );
  });
  await asentar();
}

const texto = () => app.textContent ?? '';
const boton = (nombre: string | RegExp, dentro: ParentNode = app) =>
  [...dentro.querySelectorAll<HTMLButtonElement>('button')].find((b) => (typeof nombre === 'string' ? b.textContent?.trim() === nombre : nombre.test(b.textContent ?? '')));
const fila = (id: string) => app.querySelector<HTMLElement>(`[data-cuenta="${id}"]`)!;
async function tocar(el: HTMLElement | undefined) {
  if (!el) throw new Error('no se encontró el elemento');
  await act(async () => el.click());
  await asentar();
}

describe('/cuentas: solo para la dueña', () => {
  it.each([
    ['no es la dueña (false)', () => h.rpc.mockImplementation((fn) => (fn === 'soy_admin_elan' ? ok(false) : ok(LISTA)))],
    ['la pregunta falla (la función no existe)', () => h.rpc.mockReturnValue(falla('PGRST202', 'no existe', 404))],
    ['la pregunta tira (sin red)', () => h.rpc.mockImplementation(() => { throw new TypeError('Failed to fetch'); })],
  ])('%s: redirige a Inicio y no muestra nada ni pide la lista', async (_n, preparar) => {
    preparar();
    await montar();
    await esperarA(() => texto() === 'INICIO');
    expect(texto()).toBe('INICIO');
    expect(h.rpc.mock.calls.some(([fn]) => fn === 'admin_listar_suscripciones')).toBe(false);
  });

  it('la dueña ve cada cuenta: nombre, correo, situación en palabras, «Vence el …» y días', async () => {
    h.rpc.mockImplementation((fn) => (fn === 'soy_admin_elan' ? ok(true) : ok(LISTA)));
    await montar();
    expect(fila(ID_A).textContent).toContain('Cuenta Uno');
    expect(fila(ID_A).textContent).toContain('cuentauno@ejemplo.test');
    expect(fila(ID_A).textContent).toContain('Al día');
    expect(fila(ID_A).textContent).toContain('Vence el 10 de marzo');
    expect(fila(ID_A).textContent).toContain('en 18 días');
    expect(fila(ID_B).textContent).toContain('Sin correo');
    expect(fila(ID_B).textContent).toContain('Solo para mirar');
    expect(fila(ID_B).textContent).toContain('hace 12 días');
  });
});

describe('«Sumar 1 mes»: dos toques, un client_ref por intento', () => {
  const nueva = cuenta(ID_A, 'Cuenta Uno', { vence_el: '2026-04-09', dias_restantes: 48, pagado_hasta: '2026-04-09' });

  function responder(sumar: (args: unknown) => unknown) {
    h.rpc.mockImplementation((fn, args) => {
      if (fn === 'soy_admin_elan') return ok(true);
      if (fn === 'admin_listar_suscripciones') return ok(LISTA);
      if (fn === 'admin_sumar_mes') return sumar(args);
      throw new Error(`rpc inesperada: ${fn}`);
    });
  }
  const sumasPedidas = () => h.rpc.mock.calls.filter(([fn]) => fn === 'admin_sumar_mes');

  it('el primer toque solo pregunta; «Sí, sumar 1 mes» suma con un client_ref uuid, mientras guarda queda desactivado y se ve lo que devuelve la base', async () => {
    let terminar!: (v: unknown) => void;
    responder(() => new Promise((resolve) => (terminar = resolve)));
    await montar();

    await tocar(boton('Sumar 1 mes', fila(ID_A)));
    expect(sumasPedidas()).toHaveLength(0); // el primer toque no suma nada
    expect(fila(ID_A).textContent).toContain('¿Sumar 1 mes a Cuenta Uno?');
    expect(boton('Sumar 1 mes', fila(ID_A))).toBeUndefined();

    await tocar(boton('Sí, sumar 1 mes', fila(ID_A)));
    expect(sumasPedidas()).toHaveLength(1);
    const args = sumasPedidas()[0]![1] as { p_transportista_id: string; p_client_ref: string };
    expect(args.p_transportista_id).toBe(ID_A);
    expect(isUuid(args.p_client_ref)).toBe(true);

    // Mientras guarda: los dos botones apagados y ningún cambio a la vista (sin actualización optimista).
    expect(boton(/Sumando/, fila(ID_A))?.disabled).toBe(true);
    expect(boton('Cancelar', fila(ID_A))?.disabled).toBe(true);
    expect(fila(ID_A).textContent).toContain('Vence el 10 de marzo');
    await tocar(boton(/Sumando/, fila(ID_A)));
    expect(sumasPedidas()).toHaveLength(1); // un toque más sobre el botón apagado no manda otro pedido

    await act(async () => terminar(ok([nueva])));
    await asentar();
    expect(fila(ID_A).textContent).toContain('Vence el 9 de abril');
    expect(fila(ID_A).textContent).toContain('Listo: se sumó 1 mes.');
    expect(boton('Sumar 1 mes', fila(ID_A))).toBeDefined(); // volvió el botón inicial
  });

  it('si falla, conserva el MISMO client_ref para reintentar, también después de cancelar; tras terminar bien, el siguiente usa otro', async () => {
    let n = 0;
    responder(() => (++n === 1 ? falla('57014', 'cancelado', 500) : ok([nueva])));
    await montar();

    await tocar(boton('Sumar 1 mes', fila(ID_A)));
    await tocar(boton('Sí, sumar 1 mes', fila(ID_A)));
    expect(app.querySelector('[role="alert"]')).not.toBeNull();
    expect(fila(ID_A).textContent).toContain('¿Sumar 1 mes a Cuenta Uno?'); // sigue la pregunta

    await tocar(boton('Sí, sumar 1 mes', fila(ID_A)));
    const refs = sumasPedidas().map(([, a]) => (a as { p_client_ref: string }).p_client_ref);
    expect(refs).toHaveLength(2);
    expect(refs[1]).toBe(refs[0]);

    const ultimoRef = () => (sumasPedidas().at(-1)![1] as { p_client_ref: string }).p_client_ref;

    // Terminó bien: el intento siguiente usa otro client_ref (y este falla).
    n = 0;
    await tocar(boton('Sumar 1 mes', fila(ID_A)));
    await tocar(boton('Sí, sumar 1 mes', fila(ID_A)));
    const tercero = ultimoRef();
    expect(tercero).not.toBe(refs[0]);
    expect(app.querySelector('[role="alert"]')).not.toBeNull();

    // Falló y se cancela: la respuesta pudo perderse con el mes ya sumado, así que volver a pedir usa el MISMO client_ref.
    await tocar(boton('Cancelar', fila(ID_A)));
    await tocar(boton('Sumar 1 mes', fila(ID_A)));
    await tocar(boton('Sí, sumar 1 mes', fila(ID_A)));
    expect(sumasPedidas()).toHaveLength(4);
    expect(ultimoRef()).toBe(tercero);
  });

  it('error 42501: «No tienes permiso para esto.»', async () => {
    responder(() => falla('42501', 'solo la dueña', 403));
    await montar();
    await tocar(boton('Sumar 1 mes', fila(ID_B)));
    await tocar(boton('Sí, sumar 1 mes', fila(ID_B)));
    expect(fila(ID_B).textContent).toContain('No tienes permiso para esto.');
    expect(fila(ID_B).textContent).not.toContain('solo la dueña');
  });
});
