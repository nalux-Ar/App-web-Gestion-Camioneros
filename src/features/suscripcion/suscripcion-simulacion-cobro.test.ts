import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke: h.invoke }, rpc: h.rpc } }));

import { cancelarPagoAutomatico, crearPagoAutomatico, leerMiSuscripcion, listarCobrosConProblemas, sumarMes } from './suscripcion-api';
import {
  CLAVE_SIMULAR_ADMIN,
  CLAVE_SIMULAR_COBRO,
  CLAVE_SIMULAR_SUSCRIPCION,
  PRECIO_DE_EJEMPLO,
  problemasSimulados,
  reiniciarCobroSimulado,
  suscripcionSimuladaConCobro,
  sumarMesSimulado,
} from './suscripcion-simulacion';
import { vistaDeCobro } from './suscripcion-cobro';
import { esTipoDeProblema } from './suscripcion-tipos';

beforeEach(() => {
  window.localStorage.clear();
  reiniciarCobroSimulado();
  h.invoke.mockReset();
  h.rpc.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
});

const simular = (valor: string) => window.localStorage.setItem(CLAVE_SIMULAR_COBRO, valor);

describe('elan:simular-cobro: cada estado se ve como el que dice', () => {
  it.each([
    ['puede_pagar', 'puede_pagar', 'prueba'],
    ['intento', 'intento', 'prueba'],
    ['activo', 'activo', 'al_dia'],
    ['pausado', 'pausado', 'al_dia'],
    ['pendiente', 'pendiente', 'prueba'],
  ] as const)('«%s» → vista «%s» (situación %s si no hay otra)', (valor, vista, situacion) => {
    simular(valor);
    const s = suscripcionSimuladaConCobro()!;
    expect(vistaDeCobro(s)).toBe(vista);
    expect(s.situacion).toBe(situacion);
    expect(s.precio_mensual).toBe(PRECIO_DE_EJEMPLO);
  });

  it('respeta la situación simulada aparte', () => {
    window.localStorage.setItem(CLAVE_SIMULAR_SUSCRIPCION, 'solo_lectura');
    simular('activo');
    expect(suscripcionSimuladaConCobro()!.situacion).toBe('solo_lectura');
  });

  it('sin ninguna clave: nada simulado (lo de producción)', () => {
    expect(suscripcionSimuladaConCobro()).toBeNull();
  });

  it('un valor desconocido no simula el cobro', () => {
    simular('cualquier-cosa');
    expect(suscripcionSimuladaConCobro()).toBeNull();
  });

  it('«volviendo»: las dos primeras lecturas dan «intento» y de la tercera en adelante «activo»', () => {
    simular('volviendo');
    expect([1, 2, 3, 4].map(() => vistaDeCobro(suscripcionSimuladaConCobro()!))).toEqual(['intento', 'intento', 'activo', 'activo']);
  });

  it('la lectura real de la app (leerMiSuscripcion) usa la simulación en desarrollo y NO llama a la base', async () => {
    simular('pausado');
    const s = await leerMiSuscripcion();
    expect(vistaDeCobro(s)).toBe('pausado');
    expect(h.rpc).not.toHaveBeenCalled();
  });
});

describe('las acciones simuladas (solo en memoria, sin tocar ninguna función real)', () => {
  it('«Pagar» NO navega ni llama a la función: devuelve «simulado» sin enlace y deja el estado en «intento»', async () => {
    vi.useFakeTimers();
    simular('puede_pagar');
    const promesa = crearPagoAutomatico();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await promesa).toEqual({ enlace: null, simulado: true });
    expect(h.invoke).not.toHaveBeenCalled();
    expect(vistaDeCobro(suscripcionSimuladaConCobro()!)).toBe('intento');
  });

  it('«Cancelar» con un cobro vivo: {cancelada:true} y pasa a «puede_pagar»; repetirlo: {cancelada:false}', async () => {
    vi.useFakeTimers();
    simular('activo');
    const primera = cancelarPagoAutomatico();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await primera).toEqual({ cancelada: true });
    expect(vistaDeCobro(suscripcionSimuladaConCobro()!)).toBe('puede_pagar');
    const segunda = cancelarPagoAutomatico();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await segunda).toEqual({ cancelada: false });
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it('sin ninguna simulación, las acciones SÍ van a la función real', async () => {
    h.invoke.mockResolvedValue({ data: { enlace: 'https://www.mercadopago.com.ar/x' }, error: null });
    expect(await crearPagoAutomatico()).toEqual({ enlace: 'https://www.mercadopago.com.ar/x', simulado: false });
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });
});

describe('el panel de la dueña simulado', () => {
  it('las cuentas traen una con cobro automático y «Sumar 1 mes» devuelve una fila SIN ese campo, como la base real', async () => {
    window.localStorage.setItem(CLAVE_SIMULAR_ADMIN, '1');
    const fila = await sumarMesSimulado('00000000-0000-4000-8000-0000000000a2');
    expect('cobro_automatico' in fila).toBe(false);
    const fila2 = await sumarMes('00000000-0000-4000-8000-0000000000a1', 'ref-1');
    expect('cobro_automatico' in fila2).toBe(false);
  });

  it('problemas de ejemplo: solo con el cobro simulado, con tipos válidos y datos evidentemente inventados', async () => {
    expect(problemasSimulados()).toEqual([]);
    simular('puede_pagar');
    const lista = problemasSimulados();
    expect(lista.length).toBeGreaterThanOrEqual(3);
    expect(lista.every((p) => esTipoDeProblema(p.tipo_problema))).toBe(true);
    expect(lista.every((p) => p.mp_pago_id.startsWith('SIMULADO-'))).toBe(true);
  });

  it('listarCobrosConProblemas usa la simulación solo con la dueña simulada; si no, pide a la base', async () => {
    simular('puede_pagar');
    h.rpc.mockReturnValue({ then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, status: 200 }).then(ok) });
    expect(await listarCobrosConProblemas()).toEqual([]);
    expect(h.rpc).toHaveBeenCalledWith('admin_cobros_con_problemas');
    window.localStorage.setItem(CLAVE_SIMULAR_ADMIN, '1');
    expect((await listarCobrosConProblemas()).length).toBeGreaterThanOrEqual(3);
  });
});
