import { act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { crearPantalla } from '@/lib/carga-pantalla';
import { AuthShell } from './auth-shell';

const Lista: ComponentType<object> = () => <h1 id="lista">Pantalla de acceso</h1>;

function Ubicacion() {
  return <span id="ubicacion" data-path={useLocation().pathname} />;
}

let root: Root;
let app: HTMLElement;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
});

afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
  errorSpy.mockRestore();
});

async function montar() {
  const importer = vi
    .fn<() => Promise<ComponentType<object>>>()
    .mockRejectedValueOnce(new Error('sin señal'))
    .mockResolvedValue(Lista);
  const { Componente } = crearPantalla(importer);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/registro']}>
        <Ubicacion />
        <Routes>
          <Route element={<AuthShell />}>
            <Route path="/registro" element={<Componente />} />
            <Route path="/ingresar" element={<p id="ingresar">Ingresar</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
  });
  await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  return importer;
}

const boton = (texto: string) => [...app.querySelectorAll('button')].find((b) => b.textContent === texto)!;

describe('AuthShell: si una pantalla de acceso no se pudo abrir', () => {
  it('el aviso sale adentro del marco (con la placa del logo) y no en el «Algo salió mal» global', async () => {
    await montar();
    expect(app.querySelector('img[alt="Elan"]')).not.toBeNull();
    expect(app.querySelector('[role="alert"]')?.textContent).toContain('No hay señal. Esta pantalla no se pudo abrir.');
    expect(app.textContent).not.toContain('Algo salió mal');
  });

  it('«Reintentar» abre la pantalla sin recargar', async () => {
    const importer = await montar();
    await act(async () => boton('Reintentar').click());
    await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    expect(app.querySelector('#lista')).not.toBeNull();
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it('«Volver», sin pantalla anterior, lleva a /ingresar (no a Inicio)', async () => {
    await montar();
    await act(async () => boton('Volver').click());
    expect(app.querySelector('#ubicacion')?.getAttribute('data-path')).toBe('/ingresar');
    expect(app.querySelector('#ingresar')).not.toBeNull();
  });
});
