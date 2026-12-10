import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { crearPrecarga } from './precarga-pantallas';

// La precarga con cargas inventadas: cada una es una función que devuelve una promesa que la prueba controla.
function diferida() {
  let resolver!: () => void;
  let rechazar!: (e: unknown) => void;
  const promesa = new Promise<void>((res, rej) => {
    resolver = res;
    rechazar = rej;
  });
  return { promesa, resolver, rechazar };
}

const vaciar = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

let idle: Array<() => void>;
let rechazosSinAtender: unknown[];
const alRechazar = (motivo: unknown) => rechazosSinAtender.push(motivo);

function fijarSenal(hay: boolean) {
  Object.defineProperty(navigator, 'onLine', { value: hay, configurable: true });
}
function fijarAhorro(valor: boolean | undefined) {
  Object.defineProperty(navigator, 'connection', { value: valor === undefined ? undefined : { saveData: valor }, configurable: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  fijarSenal(true);
  fijarAhorro(undefined);
  idle = [];
  Object.defineProperty(window, 'requestIdleCallback', {
    value: (cb: () => void) => {
      idle.push(cb);
      return idle.length;
    },
    configurable: true,
  });
  rechazosSinAtender = [];
  process.on('unhandledRejection', alRechazar);
});

afterEach(() => {
  process.off('unhandledRejection', alRechazar);
  vi.useRealTimers();
  Object.defineProperty(window, 'requestIdleCallback', { value: undefined, configurable: true });
  fijarAhorro(undefined);
});

const soltarIdle = async () => {
  idle.splice(0).forEach((cb) => cb());
  await vaciar();
};

describe('precarga de pantallas', () => {
  it('no baja nada al arrancar: espera a que el navegador esté ocioso', async () => {
    const a = vi.fn(() => Promise.resolve());
    crearPrecarga([a])();
    await vaciar();
    expect(a).not.toHaveBeenCalled();
    expect(idle).toHaveLength(1);
    await soltarIdle();
    expect(a).toHaveBeenCalledTimes(1);
  });

  it('pide el momento ocioso con un tope de espera (no se queda esperando para siempre)', () => {
    const espiado = vi.fn((cb: () => void) => {
      idle.push(cb);
      return 1;
    });
    Object.defineProperty(window, 'requestIdleCallback', { value: espiado, configurable: true });
    crearPrecarga([() => Promise.resolve()])();
    expect(espiado).toHaveBeenCalledWith(expect.any(Function), { timeout: 5000 });
  });

  it('sin requestIdleCallback (Safari) espera unos segundos con un temporizador', async () => {
    Object.defineProperty(window, 'requestIdleCallback', { value: undefined, configurable: true });
    const a = vi.fn(() => Promise.resolve());
    crearPrecarga([a])();
    await vi.advanceTimersByTimeAsync(2900);
    expect(a).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(a).toHaveBeenCalledTimes(1);
  });

  it('baja de a UNA, en orden: la siguiente no arranca hasta que la anterior termina', async () => {
    const d1 = diferida();
    const d2 = diferida();
    const a = vi.fn(() => d1.promesa);
    const b = vi.fn(() => d2.promesa);
    const c = vi.fn(() => Promise.resolve());
    crearPrecarga([a, b, c])();
    await soltarIdle();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
    d1.resolver();
    await vaciar();
    expect(b).toHaveBeenCalledTimes(1);
    expect(c).not.toHaveBeenCalled();
    d2.resolver();
    await vaciar();
    expect(c).toHaveBeenCalledTimes(1);
    expect(a.mock.invocationCallOrder[0]).toBeLessThan(b.mock.invocationCallOrder[0]);
    expect(b.mock.invocationCallOrder[0]).toBeLessThan(c.mock.invocationCallOrder[0]);
  });

  it('corre UNA sola vez por carga de página, aunque se pida muchas veces', async () => {
    const a = vi.fn(() => Promise.resolve());
    const iniciar = crearPrecarga([a]);
    iniciar();
    iniciar();
    iniciar();
    await soltarIdle();
    iniciar();
    await soltarIdle();
    expect(idle).toHaveLength(0);
    expect(a).toHaveBeenCalledTimes(1);
  });

  it('sin señal al empezar, espera al evento `online` (una vez) y entonces arranca', async () => {
    fijarSenal(false);
    const a = vi.fn(() => Promise.resolve());
    crearPrecarga([a])();
    await soltarIdle();
    expect(a).not.toHaveBeenCalled();
    expect(idle).toHaveLength(0);
    fijarSenal(true);
    window.dispatchEvent(new Event('online'));
    expect(idle).toHaveLength(1);
    await soltarIdle();
    expect(a).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('online')); // un segundo `online` no vuelve a arrancar
    expect(idle).toHaveLength(0);
  });

  it('con «Ahorro de datos» prendido NO precarga nada (ni espera el momento ocioso)', async () => {
    fijarAhorro(true);
    const a = vi.fn(() => Promise.resolve());
    crearPrecarga([a])();
    expect(idle).toHaveLength(0); // ni siquiera pidió el momento ocioso
    await soltarIdle();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(a).not.toHaveBeenCalled();
  });

  it('con «Ahorro de datos» prendido y sin señal tampoco arranca al volver la señal', async () => {
    fijarAhorro(true);
    fijarSenal(false);
    const a = vi.fn(() => Promise.resolve());
    crearPrecarga([a])();
    fijarSenal(true);
    window.dispatchEvent(new Event('online'));
    await soltarIdle();
    expect(a).not.toHaveBeenCalled();
  });

  it('si el ahorro se prende mientras espera el momento ocioso, no baja nada', async () => {
    const a = vi.fn(() => Promise.resolve());
    crearPrecarga([a])();
    fijarAhorro(true);
    await soltarIdle();
    expect(a).not.toHaveBeenCalled();
  });

  it('con el ahorro apagado (`saveData` en false) sí precarga', async () => {
    fijarAhorro(false);
    const a = vi.fn(() => Promise.resolve());
    crearPrecarga([a])();
    await soltarIdle();
    expect(a).toHaveBeenCalledTimes(1);
  });

  it('una descarga que falla no corta las demás, no se reintenta, y no deja rechazos sin atender', async () => {
    const a = vi.fn(() => Promise.resolve());
    const falla = vi.fn(() => Promise.reject(new Error('sin señal')));
    const c = vi.fn(() => Promise.resolve());
    crearPrecarga([a, falla, c])();
    await soltarIdle();
    await vi.advanceTimersByTimeAsync(60_000);
    await vaciar();
    expect(a).toHaveBeenCalledTimes(1);
    expect(falla).toHaveBeenCalledTimes(1);
    expect(c).toHaveBeenCalledTimes(1);
    expect(rechazosSinAtender).toEqual([]);
  });

  it('una carga que tira en seco (no devuelve promesa) tampoco corta las demás', async () => {
    const tira = vi.fn((): Promise<void> => {
      throw new Error('en seco');
    });
    const c = vi.fn(() => Promise.resolve());
    crearPrecarga([tira, c])();
    await soltarIdle();
    expect(c).toHaveBeenCalledTimes(1);
    expect(rechazosSinAtender).toEqual([]);
  });

  it('no escribe nada en la consola, ni siquiera cuando algo falla', async () => {
    const espias = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    crearPrecarga([() => Promise.reject(new Error('x')), () => Promise.resolve()])();
    await soltarIdle();
    for (const e of espias) expect(e).not.toHaveBeenCalled();
    espias.forEach((e) => e.mockRestore());
  });
});
