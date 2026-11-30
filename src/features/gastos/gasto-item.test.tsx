import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Categoria } from './categorias';
import { COMBUSTIBLE_CATEGORIA_ID } from './constants';
import type { GastoDeFila } from './gastos-api';
import { GastoItem } from './gasto-item';

// La fila de un gasto: el MONTO lleva «$» («$ 5.000», con centavos si los hay); los litros no. El «$» y la cifra van unidos por un
// espacio que no corta línea.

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

const COMBUSTIBLE: Categoria = { id: COMBUSTIBLE_CATEGORIA_ID, nombre: 'Combustible', activa: true, transportista_id: null };
const PEAJES: Categoria = { id: 'c-peajes', nombre: 'Peajes', activa: true, transportista_id: 'tenant-a' };

const gasto = (over: Partial<GastoDeFila> = {}): GastoDeFila => ({
  id: 'g-1',
  categoria_id: PEAJES.id,
  fecha: '2026-10-12',
  monto: 5000,
  descripcion: null,
  litros: null,
  created_at: '2026-10-12T10:00:00Z',
  ...over,
});

async function montar(
  g: GastoDeFila & { viajes?: { origen: string; destino: string } | null },
  categoria: Categoria | undefined,
  extras: Partial<Pick<ComponentProps<typeof GastoItem>, 'desdeViaje' | 'camion'>> = {},
) {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <ul>
          <GastoItem gasto={g} categoria={categoria} {...extras} />
        </ul>
      </MemoryRouter>,
    );
  });
}

/** El monto de la fila (dentro del enlace, en la caja que lo acomoda al lado o debajo del texto). */
const monto = () => container.querySelector('a > div > p.font-semibold')!.textContent!;
const fila = () => container.querySelector('a')!.textContent!;

describe('GastoItem: el monto lleva «$»', () => {
  it('un monto entero va sin centavos: «$ 5.000»', async () => {
    await montar(gasto({ monto: 5000 }), PEAJES);
    expect(monto()).toBe('$\xa05.000');
  });

  it('con centavos, siempre 2 decimales: «$ 1.250,50»', async () => {
    await montar(gasto({ monto: 1250.5 }), PEAJES);
    expect(monto()).toBe('$\xa01.250,50');
  });

  it('un monto de 4 dígitos también lleva punto de miles, y uno grande también', async () => {
    await montar(gasto({ monto: 1234 }), PEAJES);
    expect(monto()).toBe('$\xa01.234');
    await montar(gasto({ monto: 1234567.89 }), PEAJES);
    expect(monto()).toBe('$\xa01.234.567,89');
  });

  it('sin el «,00» de los enteros ni el «$» pegado a la cifra', async () => {
    await montar(gasto({ monto: 800 }), PEAJES);
    expect(monto()).not.toContain(',');
    expect(monto()).toMatch(/^\$\xa0\d/);
  });
});

describe('GastoItem: los litros NO llevan «$»', () => {
  it('combustible con litros: «40 L» sin «$»; el «$» es solo el del monto', async () => {
    await montar(gasto({ categoria_id: COMBUSTIBLE.id, monto: 60000, litros: 40 }), COMBUSTIBLE);
    expect(fila()).toContain('40 L');
    expect(fila()).not.toMatch(/\$\xa0?40/);
    expect(monto()).toBe('$\xa060.000');
    expect(fila().match(/\$/g)).toHaveLength(1);
  });

  it('litros con decimales: «40,125 L», sin «$»', async () => {
    await montar(gasto({ categoria_id: COMBUSTIBLE.id, monto: 60000, litros: 40.125 }), COMBUSTIBLE);
    expect(fila()).toContain('40,125 L');
    expect(fila().match(/\$/g)).toHaveLength(1);
  });

  it('un gasto sin litros tiene un solo «$»: el de su monto', async () => {
    await montar(gasto({ descripcion: 'Peaje norte' }), PEAJES);
    expect(fila().match(/\$/g)).toHaveLength(1);
  });
});

// jsdom no aplica CSS: acá se fija la estructura y las clases de las que depende el acomodo (se mide en el navegador).
describe('GastoItem: el monto va a la derecha mientras entre; si no, baja debajo del texto', () => {
  const enlace = () => container.querySelector('a')!;
  const caja = () => enlace().firstElementChild as HTMLElement;
  const texto = () => caja().firstElementChild as HTMLElement;
  const renglones = () => [...texto().children].map((p) => [p.tagName, p.className, p.textContent!.replace(/\s+/g, ' ').trim()]);
  const LINEA = 'line-clamp-2 break-words';
  const APOYO = 'text-base text-muted-foreground';
  const MONTO = 'min-w-0 flex-auto break-words text-right text-base font-semibold tabular-nums';
  const DESCRIPCION = 'Cambio de cubiertas delanteras y alineado completo';
  const completo = () => gasto({ categoria_id: COMBUSTIBLE.id, monto: 246810, litros: 40, descripcion: DESCRIPCION });
  const conViaje = () => ({ ...completo(), viajes: { origen: 'Puerto Ejemplo Sur', destino: 'Las Pruebas' } });
  /** Ninguna clase que impida el acomodo o el partido de palabras, ni cortes por ancho en px. */
  const sinTrabas = () => {
    const clases = [caja(), ...caja().querySelectorAll('[class]')].flatMap((el) => el.getAttribute('class')!.split(' '));
    for (const clase of clases) {
      expect(clase).not.toMatch(/^(shrink-0|flex-none|whitespace-nowrap|truncate|break-all)$/);
      expect(clase).not.toMatch(/^(sm|md|lg|xl|min-\[[^\]]*\]|max-\[[^\]]*\]):|px\]/);
    }
    // Una clase de `display` le ganaría a `line-clamp` (que es `display: -webkit-box`).
    for (const el of caja().querySelectorAll('.line-clamp-2')) {
      expect(el.className.split(' ').filter((c) => /^(block|inline|inline-block|flex|inline-flex|grid|contents|table|flow-root)$/.test(c))).toEqual([]);
    }
  };

  it('la fila entera sigue siendo UN enlace de 64 px como mínimo, con la caja y la flecha centrada a la derecha', async () => {
    await montar(conViaje(), COMBUSTIBLE);
    expect(container.querySelectorAll('a')).toHaveLength(1);
    expect(enlace().getAttribute('href')).toBe('/gastos/g-1/editar');
    expect(enlace().className.split(' ')).toEqual(expect.arrayContaining(['flex', 'min-h-16', 'items-center', 'gap-3']));
    expect(enlace().className.split(' ')).not.toContain('flex-wrap'); // la flecha nunca baja
    expect([...enlace().children].map((el) => el.tagName)).toEqual(['DIV', 'svg']);
    const flecha = enlace().lastElementChild!;
    expect(flecha.getAttribute('class')!.split(' ')).toContain('shrink-0');
    expect(flecha.getAttribute('aria-hidden')).toBe('true');
  });

  it('la caja parte en renglones (`flex-wrap`); el texto pide 9 rem como mínimo (crece con la letra) y se queda con casi todo el espacio libre', async () => {
    await montar(conViaje(), COMBUSTIBLE);
    expect(caja().className).toBe('flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1');
    expect(caja().children).toHaveLength(2);
    expect(texto().tagName).toBe('DIV');
    expect(texto().className).toBe('min-w-0 grow-[999] basis-[9rem] break-words');
  });

  it('categoría, descripción y recorrido van hasta DOS líneas (partiendo palabras larguísimas); la fecha y los litros, enteros', async () => {
    await montar(conViaje(), COMBUSTIBLE);
    expect(renglones()).toEqual([
      ['P', `${LINEA} font-medium`, 'Combustible'],
      ['P', `${LINEA} ${APOYO}`, DESCRIPCION],
      ['P', APOYO, '12 oct · 40 L'],
      ['P', `${LINEA} ${APOYO}`, 'Viaje: Puerto Ejemplo Sur → a Las Pruebas'],
    ]);
    sinTrabas();
  });

  it('el monto va DESPUÉS del texto, a la derecha, se estira cuando queda solo y puede achicarse y partir una cifra enorme', async () => {
    await montar(conViaje(), COMBUSTIBLE);
    const p = caja().children[1]!;
    expect(p.tagName).toBe('P');
    expect(p.textContent).toBe('$\xa0246.810');
    expect(p.className).toBe(MONTO);
  });

  it('nombres y descripciones larguísimos y sin espacios: enteros en la página (los recorta solo la vista) y nada que impida partirlos', async () => {
    const largo = 'x'.repeat(200);
    await montar(
      { ...gasto({ monto: 123456789.5, descripcion: largo }), viajes: { origen: 'A'.repeat(80), destino: 'B'.repeat(80) } },
      { ...PEAJES, nombre: 'Z'.repeat(60) },
    );
    expect(renglones().map((r) => r[2])).toEqual(['Z'.repeat(60), largo, '12 oct', `Viaje: ${'A'.repeat(80)} → a ${'B'.repeat(80)}`]);
    sinTrabas();
  });

  it('sin descripción ni viaje: categoría y fecha, con la misma estructura', async () => {
    await montar(gasto(), undefined);
    expect(renglones()).toEqual([
      ['P', `${LINEA} font-medium`, 'Gasto'],
      ['P', APOYO, '12 oct'],
    ]);
    expect(caja().children[1]!.className).toBe(MONTO);
  });

  it('en el detalle de un viaje (`desdeViaje`) no repite el recorrido, y se acomoda igual', async () => {
    await montar(conViaje(), COMBUSTIBLE, { desdeViaje: { id: 'v-1', volver: '' } });
    expect(renglones().map((r) => r[2])).toEqual(['Combustible', DESCRIPCION, '12 oct · 40 L']);
    expect(caja().className).toBe('flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1');
    expect(texto().className).toBe('min-w-0 grow-[999] basis-[9rem] break-words');
    expect(caja().children[1]!.className).toBe(MONTO);
    expect([...enlace().children].map((el) => el.tagName)).toEqual(['DIV', 'svg']);
    sinTrabas();
  });

  it('con camión: la patente sigue en la línea de la fecha y los litros', async () => {
    await montar(completo(), COMBUSTIBLE, { camion: 'AB 123 CD' });
    expect(renglones().map((r) => r[2])).toEqual(['Combustible', DESCRIPCION, '12 oct · 40 L · AB 123 CD']);
    sinTrabas();
  });
});
