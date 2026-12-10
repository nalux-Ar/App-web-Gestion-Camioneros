import { describe, expect, it, vi } from 'vitest';

// Con los trozos reales: la precarga baja cada uno una sola vez y, si ya están bajados, el `lazy` los reutiliza.
const cargados = vi.hoisted(() => ({ tour: 0, hoja: 0, disparador: 0 }));
vi.mock('./tour-ayuda', () => {
  cargados.tour++;
  return { TourAyuda: () => null };
});
vi.mock('./hoja-ayuda', () => {
  cargados.hoja++;
  return { HojaAyuda: () => null };
});
vi.mock('./disparador-tour', () => {
  cargados.disparador++;
  return { DisparadorTour: () => null };
});

import { CARGAS_DE_AYUDA } from './ayuda-lazy';

describe('precarga de la ayuda: trozos que sí bajan', () => {
  it('baja los tres trozos, una sola vez cada uno aunque se precargue dos veces', async () => {
    await Promise.all(CARGAS_DE_AYUDA.map((cargar) => cargar()));
    await Promise.all(CARGAS_DE_AYUDA.map((cargar) => cargar()));
    expect(cargados).toEqual({ tour: 1, hoja: 1, disparador: 1 });
  });
});
