import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ViajeItem } from './viaje-item';
import type { ViajeDeLista } from './viajes-list';

// La fila de un viaje: lo que cobraste se ve como «Cobraste $ 150.000» (solo si el viaje tiene ingreso); los kilómetros no llevan «$».

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

const viaje = (over: Partial<ViajeDeLista> = {}): ViajeDeLista => ({
  id: 'v-1',
  fecha: '2026-10-12',
  origen: 'Rosario',
  destino: 'Córdoba',
  camion_id: null,
  km_inicial: null,
  km_final: null,
  km_recorridos: null,
  ingreso: null,
  created_at: '2026-10-12T10:00:00Z',
  cantidad_entregas: 2,
  ...over,
});

async function montar(v: ViajeDeLista) {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <ul>
          <ViajeItem viaje={v} volver="" />
        </ul>
      </MemoryRouter>,
    );
  });
}

const fila = () => container.querySelector('a')!.textContent!;
/** El texto de cobro, si hay (dentro del enlace, en la caja que lo acomoda al lado o debajo del texto). */
const cobro = () => container.querySelector('a > div > p.font-semibold')?.textContent ?? null;

describe('ViajeItem: «Cobraste $ …»', () => {
  it('con ingreso: «Cobraste $ 150.000»', async () => {
    await montar(viaje({ ingreso: 150000 }));
    expect(cobro()).toBe('Cobraste $\xa0150.000');
  });

  it('con centavos: «Cobraste $ 1.250,50»', async () => {
    await montar(viaje({ ingreso: 1250.5 }));
    expect(cobro()).toBe('Cobraste $\xa01.250,50');
  });

  it('un ingreso de 0 se muestra («Cobraste $ 0»): es distinto de no haberlo anotado', async () => {
    await montar(viaje({ ingreso: 0 }));
    expect(cobro()).toBe('Cobraste $\xa00');
  });

  it('sin ingreso no hay texto de cobro (ni «Cobraste» ni «$»)', async () => {
    await montar(viaje({ ingreso: null }));
    expect(cobro()).toBeNull();
    expect(fila()).not.toContain('Cobraste');
    expect(fila()).not.toContain('$');
  });

  it('el «$» y la cifra no se separan: el cobro se parte entre «Cobraste» y «$ 150.000» (ancho mínimo), nunca entre el «$» y la cifra', async () => {
    await montar(viaje({ ingreso: 150000 }));
    const p = container.querySelector('a > div > p.font-semibold')!;
    expect(p.className.split(' ')).toContain('w-min');
    expect(p.textContent).toMatch(/\$\xa0\d/);
    expect(p.textContent).not.toMatch(/\$ \d/); // ningún espacio común entre el «$» y la cifra
  });
});

// jsdom no aplica CSS: acá se fija la estructura y las clases de las que depende el acomodo (se mide en el navegador).
describe('ViajeItem: el cobro va al lado mientras entre; si no, baja debajo del texto', () => {
  const enlace = () => container.querySelector('a')!;
  const caja = () => enlace().firstElementChild as HTMLElement;
  const texto = () => caja().firstElementChild as HTMLElement;
  const conTodo = () => montar(viaje({ ingreso: 246810, km_recorridos: 400 }));

  it('la fila entera sigue siendo UN enlace de 64 px como mínimo, con la caja y la flecha centrada a la derecha', async () => {
    await conTodo();
    expect(container.querySelectorAll('a')).toHaveLength(1);
    expect(enlace().getAttribute('href')).toBe('/viajes/v-1');
    expect(enlace().className.split(' ')).toEqual(expect.arrayContaining(['flex', 'min-h-16', 'items-center', 'gap-3']));
    expect(enlace().className.split(' ')).not.toContain('flex-wrap'); // la flecha nunca baja
    expect([...enlace().children].map((el) => el.tagName)).toEqual(['DIV', 'svg']);
    const flecha = enlace().lastElementChild!;
    expect(flecha.getAttribute('class')!.split(' ')).toContain('shrink-0');
    expect(flecha.getAttribute('aria-hidden')).toBe('true');
  });

  it('la caja parte en renglones (`flex-wrap`) y ocupa lo que deja la flecha', async () => {
    await conTodo();
    expect(caja().className).toBe('flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1');
  });

  it('el texto pide 9 rem como mínimo (crece con la letra) y se queda con casi todo el espacio libre', async () => {
    await conTodo();
    expect(texto().tagName).toBe('DIV');
    expect(texto().className).toBe('min-w-0 grow-[999] basis-[9rem] break-words');
    expect([...texto().querySelectorAll(':scope > p')].map((p) => p.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
      'Rosario → a Córdoba',
      '12 oct · 2 entregas',
      '400 km',
    ]);
    expect(texto().firstElementChild!.className).toBe('line-clamp-2 break-words font-medium');
  });

  it('el cobro va DESPUÉS del texto, mide lo justo al lado y se estira cuando queda solo; puede achicarse y partir una cifra enorme', async () => {
    await conTodo();
    expect(caja().children).toHaveLength(2);
    const monto = caja().children[1]!;
    expect(monto.tagName).toBe('P');
    expect(monto.textContent).toBe('Cobraste $\xa0246.810');
    expect(monto.className).toBe('w-min min-w-0 flex-auto break-words text-right text-base font-semibold tabular-nums');
  });

  it('sin cobro anotado, la caja lleva solo el texto', async () => {
    await montar(viaje({ ingreso: null }));
    expect([...caja().children]).toEqual([texto()]);
    expect(texto().textContent).toContain('Rosario');
  });

  it('nada impide el acomodo: ni columnas que no ceden, ni texto sin corte, ni cortes por ancho en px', async () => {
    await montar(viaje({ ingreso: 123456789, origen: 'A'.repeat(80), destino: 'B'.repeat(80), camion_id: 'c-1' }));
    const clases = [caja(), ...caja().querySelectorAll('[class]')].flatMap((el) => el.getAttribute('class')!.split(' '));
    for (const clase of clases) {
      expect(clase).not.toMatch(/^(shrink-0|flex-none|whitespace-nowrap|truncate|break-all)$/);
      expect(clase).not.toMatch(/^(sm|md|lg|xl|min-\[[^\]]*\]|max-\[[^\]]*\]):|px\]/);
    }
  });

  it('el camión sigue en la línea de la fecha y las entregas', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <ul>
            <ViajeItem viaje={viaje({ ingreso: 1000 })} volver="" camion="AB 123 CD" />
          </ul>
        </MemoryRouter>,
      );
    });
    expect(texto().children[1]!.textContent).toBe('12 oct · 2 entregas · AB 123 CD');
  });
});

describe('ViajeItem: los kilómetros NO llevan «$»', () => {
  it('km recorridos: «1.234,5 km» y, con cobro, un solo «$»', async () => {
    await montar(viaje({ km_recorridos: 1234.5, ingreso: 150000 }));
    expect(fila()).toContain('1.234,5 km');
    expect(fila()).not.toMatch(/\$\xa01\.234/);
    expect(fila().match(/\$/g)).toHaveLength(1);
  });

  it('km inicial y final: la diferencia, sin «$»', async () => {
    await montar(viaje({ km_inicial: 45000, km_final: 45900 }));
    expect(fila()).toContain('900 km');
    expect(fila()).not.toContain('$');
  });

  it('sin ingreso y con km: ningún «$» en toda la fila', async () => {
    await montar(viaje({ km_recorridos: 640 }));
    expect(fila()).toContain('640 km');
    expect(fila()).not.toContain('$');
  });
});
