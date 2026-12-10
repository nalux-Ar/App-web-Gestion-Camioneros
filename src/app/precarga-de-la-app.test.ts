import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// La precarga REAL de la app (`iniciarPrecargaDePantallas`), con cargas inventadas en lugar de las pantallas y la ayuda:
// comprueba que baja las dos listas, primero las pantallas y después la ayuda.
const orden = vi.hoisted(() => [] as string[]);
vi.mock('./pantallas', () => ({
  CARGAS_DE_PANTALLAS: [
    async () => void orden.push('pantalla 1'),
    async () => void orden.push('pantalla 2'),
  ],
}));
vi.mock('@/features/ayuda/ayuda-lazy', () => ({
  CARGAS_DE_AYUDA: [async () => void orden.push('ayuda')],
}));

import { iniciarPrecargaDePantallas } from './precarga-pantallas';

let idle: Array<() => void>;

beforeEach(() => {
  orden.length = 0;
  idle = [];
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  Object.defineProperty(navigator, 'connection', { value: undefined, configurable: true });
  Object.defineProperty(window, 'requestIdleCallback', {
    value: (cb: () => void) => {
      idle.push(cb);
      return idle.length;
    },
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  Reflect.deleteProperty(window, 'requestIdleCallback');
});

describe('precarga de la app', () => {
  it('baja todas las pantallas y DESPUÉS los trozos de la ayuda', async () => {
    iniciarPrecargaDePantallas();
    expect(idle).toHaveLength(1);
    idle[0]();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(orden).toEqual(['pantalla 1', 'pantalla 2', 'ayuda']);
  });
});
