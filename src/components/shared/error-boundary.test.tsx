import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { limpiarErroresRecientes } from '@/lib/errores-recientes';
import { AVISO_SIN_SENAL, ErrorBoundary } from './error-boundary';

const reload = vi.fn();

function Rota(): never {
  throw new Error('detalle interno que no se debe mostrar');
}

let root: Root;
let app: HTMLElement;
let errorSpy: ReturnType<typeof vi.spyOn>;

function fijarSenal(hay: boolean) {
  Object.defineProperty(navigator, 'onLine', { value: hay, configurable: true });
}

beforeEach(async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  reload.mockReset();
  vi.stubGlobal('location', { ...window.location, reload });
  limpiarErroresRecientes();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  fijarSenal(true);
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
  await act(async () => {
    root.render(
      <ErrorBoundary>
        <Rota />
      </ErrorBoundary>,
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
  errorSpy.mockRestore();
  vi.unstubAllGlobals();
});

const recargar = () => [...app.querySelectorAll('button')].find((b) => b.textContent === 'Recargar')!;
const aviso = () => app.querySelector('[role="status"]')!;

describe('ErrorBoundary global', () => {
  it('sigue mostrando «Algo salió mal» sin nada del error', () => {
    expect(app.textContent).toContain('Algo salió mal');
    expect(app.textContent).not.toContain('detalle interno');
    expect(app.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('con señal, «Recargar» recarga la página y no muestra ningún aviso', async () => {
    await act(async () => recargar().click());
    expect(reload).toHaveBeenCalledTimes(1);
    expect(aviso().textContent).toBe('');
  });

  it('sin señal NO recarga (llevaría a la página de error del navegador) y avisa debajo, con el texto exacto', async () => {
    fijarSenal(false);
    await act(async () => recargar().click());
    expect(reload).not.toHaveBeenCalled();
    expect(aviso().textContent).toBe('Todavía no hay señal. Prueba de nuevo cuando vuelva.');
    expect(AVISO_SIN_SENAL).toBe(aviso().textContent);
    expect(recargar()).toBeDefined(); // el botón sigue ahí para reintentar
  });

  it('el aviso aparece sin mover el botón: su lugar ya estaba reservado (altura mínima de 48 px)', async () => {
    expect(aviso().className).toContain('min-h-12');
    const antes = recargar().parentElement!.children.length;
    fijarSenal(false);
    await act(async () => recargar().click());
    expect(recargar().parentElement!.children.length).toBe(antes);
  });

  it('al volver la señal, el mismo botón recarga (y quita el aviso)', async () => {
    fijarSenal(false);
    await act(async () => recargar().click());
    expect(reload).not.toHaveBeenCalled();
    fijarSenal(true);
    await act(async () => recargar().click());
    expect(reload).toHaveBeenCalledTimes(1);
    expect(aviso().textContent).toBe('');
  });

  it('el aviso se anuncia como `status` (cortés) y el botón sigue siendo grande', () => {
    expect(aviso().getAttribute('role')).toBe('status');
    expect(recargar().className).toMatch(/\bh-14\b/);
  });
});
