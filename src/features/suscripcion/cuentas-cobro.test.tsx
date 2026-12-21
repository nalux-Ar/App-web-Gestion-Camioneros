import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El panel de la dueña con el cobro automático (migración 023): la marca «Pago automático», «Sumar 1 mes» sin perderla y la lista de
// pagos con problemas (solo lectura). Todo real salvo supabase. Datos inventados.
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
import { queryClient } from '@/lib/query-client';
import { CuentasPage } from './cuentas-page';
import { PROBLEMA_EN_PALABRAS } from './suscripcion-cobro-textos';
import type { CobroConProblema, CuentaSuscripcion, FilaSumada } from './suscripcion-tipos';
import { TIPOS_DE_PROBLEMA } from './suscripcion-tipos';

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
  pagado_hasta: '2099-03-10',
  vence_el: '2099-03-10',
  dias_restantes: 18,
  cobro_automatico: false,
  ...extra,
});
const LISTA = [cuenta(ID_A, 'Cuenta Uno', { cobro_automatico: true }), cuenta(ID_B, 'Cuenta Dos', { situacion: 'gracia', dias_restantes: -2 })];

const problema = (extra: Partial<CobroConProblema> = {}): CobroConProblema => ({
  mp_pago_id: 'PAGO-1',
  tipo_problema: 'rechazado',
  estado: 'rejected',
  motivo: null,
  monto: 1234,
  moneda: 'ARS',
  modo: 'real',
  transportista_id: ID_B,
  nombre: 'Cuenta Dos',
  cuenta_existe: true,
  sumo_mes: false,
  creado_at: '2099-02-03T15:00:00Z',
  ...extra,
});

let root: Root;
let app: HTMLElement;
let problemas: unknown;
let esAdmin = true;

function contestar(fn: string): unknown {
  switch (fn) {
    case 'soy_admin_elan':
      return ok(esAdmin);
    case 'admin_listar_suscripciones':
      return ok(LISTA);
    case 'admin_cobros_con_problemas':
      return problemas;
    default:
      return ok(null);
  }
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  queryClient.clear();
  h.rpc.mockReset();
  h.rpc.mockImplementation((fn) => contestar(fn));
  problemas = ok([]);
  esAdmin = true;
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
  for (let i = 0; i < 12; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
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
const texto = () => (app.textContent ?? '').replace(/\u00a0/g, ' ');
const fila = (id: string) => app.querySelector<HTMLElement>(`[data-cuenta="${id}"]`)!;
const boton = (nombre: string | RegExp, dentro: ParentNode = app) =>
  [...dentro.querySelectorAll<HTMLButtonElement>('button')].find((b) => (typeof nombre === 'string' ? b.textContent?.trim() === nombre : nombre.test(b.textContent ?? '')));
async function tocar(el: HTMLElement | undefined) {
  if (!el) throw new Error('no se encontró el elemento');
  await act(async () => el.click());
  await asentar();
}
const llamadas = (fn: string) => h.rpc.mock.calls.filter(([f]) => f === fn).length;

describe('la marca «Pago automático»', () => {
  it('aparece solo en las cuentas con cobro automático', async () => {
    await montar();
    expect(fila(ID_A).textContent).toContain('Pago automático');
    expect(fila(ID_B).textContent).not.toContain('Pago automático');
  });

  it('una base que todavía no manda el campo: ninguna marca', async () => {
    h.rpc.mockImplementation((fn) => (fn === 'admin_listar_suscripciones' ? ok(LISTA.map((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'cobro_automatico')))) : contestar(fn)));
    await montar();
    expect(texto()).not.toContain('Pago automático');
  });

  it('«Sumar 1 mes» NO borra la marca: la fila que devuelve admin_sumar_mes no trae ese campo y se mezcla con la que ya estaba', async () => {
    const sumada: FilaSumada = {
      transportista_id: ID_A,
      nombre: 'Cuenta Uno',
      email: 'cuentauno@ejemplo.test',
      estado: 'pagada',
      situacion: 'al_dia',
      fin_prueba: '2026-01-01',
      pagado_hasta: '2099-04-10',
      vence_el: '2099-04-10',
      dias_restantes: 49,
    };
    h.rpc.mockImplementation((fn) => (fn === 'admin_sumar_mes' ? ok([sumada]) : contestar(fn)));
    await montar();
    await tocar(boton('Sumar 1 mes', fila(ID_A)));
    await tocar(boton('Sí, sumar 1 mes'));
    expect(llamadas('admin_sumar_mes')).toBe(1);
    expect(fila(ID_A).textContent).toContain('10 de abril de 2099'); // la fila nueva
    expect(fila(ID_A).textContent).toContain('Pago automático'); // y no perdió la marca
    expect(fila(ID_B).textContent).not.toContain('Pago automático');
  });
});

describe('pagos con problemas (solo la dueña, solo lectura)', () => {
  it('sin problemas: no dibuja nada y las cuentas se ven igual', async () => {
    await montar();
    expect(texto()).not.toContain('Pagos con problemas');
    expect(fila(ID_A)).not.toBeNull();
  });

  it('con problemas: fecha, cuenta, monto y qué pasó en palabras simples', async () => {
    problemas = ok([problema()]);
    await montar();
    expect(texto()).toContain('Pagos con problemas');
    const bloque = app.querySelector('[data-cobros-con-problemas]')!.textContent!.replace(/\u00a0/g, ' ');
    expect(bloque).toContain('Cuenta Dos');
    expect(bloque).toContain('3 de febrero de 2099');
    expect(bloque).toContain('$ 1.234');
    expect(bloque).toContain(PROBLEMA_EN_PALABRAS.rechazado);
    expect(bloque).toContain('Este pago no sumó ningún mes.');
  });

  it('es solo lectura: sin botones dentro del bloque', async () => {
    problemas = ok([problema(), problema({ mp_pago_id: 'PAGO-2', tipo_problema: 'devuelto' })]);
    await montar();
    expect(app.querySelector('[data-cobros-con-problemas]')!.querySelectorAll('button, a, input')).toHaveLength(0);
  });

  it.each(TIPOS_DE_PROBLEMA)('el problema «%s» tiene su texto en palabras simples (sin el código)', async (tipo) => {
    problemas = ok([problema({ tipo_problema: tipo, mp_pago_id: `PAGO-${tipo}` })]);
    await montar();
    const bloque = app.querySelector('[data-cobros-con-problemas]')!.textContent!;
    expect(bloque).toContain(PROBLEMA_EN_PALABRAS[tipo]);
    expect(PROBLEMA_EN_PALABRAS[tipo].length).toBeGreaterThan(10);
    if (tipo.includes('_')) expect(bloque).not.toContain(tipo); // «monto_raro», «en_disputa»… nunca crudos
  });

  it('una cuenta que ya no existe dice «Cuenta borrada»; sin saber de quién es, «Cuenta sin identificar»', async () => {
    problemas = ok([
      problema({ nombre: null, cuenta_existe: false, tipo_problema: 'sin_cuenta' }),
      problema({ mp_pago_id: 'PAGO-2', nombre: null, cuenta_existe: null, transportista_id: null, tipo_problema: 'sin_cobro', sumo_mes: false, monto: null }),
    ]);
    await montar();
    const bloque = app.querySelector('[data-cobros-con-problemas]')!.textContent!;
    expect(bloque).toContain('Cuenta borrada');
    expect(bloque).toContain('Cuenta sin identificar');
    expect(bloque).not.toContain('Este pago no sumó ningún mes.'.repeat(2)); // el «sin_cobro» no cuenta lo del mes
  });

  it('si falla (la función no existe todavía): un aviso chico y el resto del panel anda', async () => {
    problemas = falla('PGRST202', 'no existe', 404);
    await montar();
    expect(texto()).toContain('No pudimos ver los pagos con problemas ahora.');
    expect(fila(ID_A)).not.toBeNull();
    expect(fila(ID_B)).not.toBeNull();
    expect(texto()).not.toContain('PGRST');
  });

  it('si tira (sin red): lo mismo', async () => {
    h.rpc.mockImplementation((fn) => {
      if (fn === 'admin_cobros_con_problemas') throw new TypeError('Failed to fetch');
      return contestar(fn);
    });
    await montar();
    expect(texto()).toContain('No pudimos ver los pagos con problemas ahora.');
    expect(fila(ID_A)).not.toBeNull();
  });

  it('una fila de forma rara se descarta sin romper nada', async () => {
    problemas = ok([{ cualquier: 'cosa' }, problema({ tipo_problema: 'inventado' as never, mp_pago_id: 'PAGO-X' }), problema()]);
    await montar();
    expect(app.querySelectorAll('[data-cobros-con-problemas] li')).toHaveLength(1);
  });

  it('quien no es la dueña: no pide la lista (ni ve nada)', async () => {
    esAdmin = false;
    await montar();
    expect(texto()).toBe('INICIO');
    expect(llamadas('admin_cobros_con_problemas')).toBe(0);
  });
});
