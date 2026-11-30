import { act, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useFechaPlegada } from './use-fecha-plegada';
import { usePliegue } from './use-pliegue';

let root: Root;
let container: HTMLElement;
/** Lo que quedó EN PANTALLA en cada actualización confirmada: sirve para ver que no hay un cuadro intermedio plegado. */
let confirmados: string[] = [];
let abrir: () => void = () => {};

function Sonda({ hayAlgo, entrada }: { hayAlgo: boolean; entrada?: boolean }) {
  const pliegue = usePliegue(hayAlgo, entrada);
  useEffect(() => {
    abrir = pliegue.abrir;
    confirmados.push(`${hayAlgo ? 'algo' : 'nada'}:${pliegue.visible ? 'abierto' : 'cerrado'}`);
  });
  return <p>{pliegue.visible ? 'abierto' : 'cerrado'}</p>;
}

function SondaFecha({ inicial, error }: { inicial: string; error?: string }) {
  const fecha = useFechaPlegada(inicial, error);
  useEffect(() => {
    abrir = fecha.abrir;
  });
  return <p>{fecha.visible ? 'abierto' : 'cerrado'}</p>;
}

const dibujar = (nodo: ReactNode) => act(async () => root.render(nodo));

beforeEach(() => {
  confirmados = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('usePliegue', () => {
  it('arranca cerrado si no hay nada, y `abrir` lo abre', async () => {
    await dibujar(<Sonda hayAlgo={false} />);
    expect(container.textContent).toBe('cerrado');
    await act(async () => abrir());
    expect(container.textContent).toBe('abierto');
  });

  it('con algo adentro está abierto desde el primer cuadro', async () => {
    await dibujar(<Sonda hayAlgo />);
    expect(confirmados).toEqual(['algo:abierto']);
  });

  it('cuando aparece algo (datos o un error) se abre en ese MISMO cuadro, sin uno plegado en el medio', async () => {
    await dibujar(<Sonda hayAlgo={false} />);
    await dibujar(<Sonda hayAlgo />);
    expect(confirmados).toEqual(['nada:cerrado', 'algo:abierto']);
  });

  it('lo que se vio abierto queda abierto cuando deja de haber algo', async () => {
    await dibujar(<Sonda hayAlgo />);
    await dibujar(<Sonda hayAlgo={false} />);
    expect(container.textContent).toBe('abierto');
    expect(confirmados).not.toContain('nada:cerrado');
  });

  it('se puede pedir abierto de entrada', async () => {
    await dibujar(<Sonda hayAlgo={false} entrada />);
    expect(container.textContent).toBe('abierto');
  });
});

describe('useFechaPlegada', () => {
  it('una fecha que se entiende arranca plegada; un error la abre y queda abierta', async () => {
    await dibujar(<SondaFecha inicial="2026-11-25" />);
    expect(container.textContent).toBe('cerrado');
    await dibujar(<SondaFecha inicial="2026-11-25" error="mal" />);
    expect(container.textContent).toBe('abierto');
    await dibujar(<SondaFecha inicial="2026-11-25" />);
    expect(container.textContent).toBe('abierto');
  });

  it.each(['', 'infinity', '2026-02-30'])('una fecha que no se entiende («%s») arranca abierta', async (inicial) => {
    await dibujar(<SondaFecha inicial={inicial} />);
    expect(container.textContent).toBe('abierto');
  });

  it('la fecha de entrada se mira solo al principio: que después cambie por una rara no lo abre sola', async () => {
    await dibujar(<SondaFecha inicial="2026-11-25" />);
    await dibujar(<SondaFecha inicial="" />);
    expect(container.textContent).toBe('cerrado');
  });
});
