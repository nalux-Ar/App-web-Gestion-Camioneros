import { act, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { crearPantalla } from '@/lib/carga-pantalla';

// El marco de la app con sus piezas reemplazadas por otras mínimas: acá solo importa el límite de rutas y la precarga.
const precarga = vi.hoisted(() => ({ iniciar: vi.fn() }));
vi.mock('@/app/precarga-pantallas', () => ({ iniciarPrecargaDePantallas: precarga.iniciar }));
vi.mock('@/features/ayuda/ayuda-lazy', () => ({ DisparadorTourDiferido: () => null }));
vi.mock('@/features/reportar/use-registrar-ultima-pantalla', () => ({ useRegistrarUltimaPantalla: () => undefined }));
vi.mock('./header', () => ({ Header: () => <header id="encabezado">Encabezado</header> }));
vi.mock('./sidebar-nav', () => ({ SidebarNav: () => null }));
vi.mock('./bottom-nav', () => ({ BottomNav: () => <nav id="menu">Menú</nav> }));
// El cobro (aviso de la suscripción y su provider) pide datos a la base: acá no importa, se reemplaza por piezas vacías.
vi.mock('@/features/suscripcion/aviso-suscripcion', () => ({ AvisoSuscripcion: () => null }));
vi.mock('@/features/suscripcion/suscripcion-provider', () => ({ SuscripcionProvider: ({ children }: { children: ReactNode }) => children }));

import { AppShell } from './app-shell';

const Lista: ComponentType<object> = () => <h1 id="lista">Pantalla de la app</h1>;

function Ubicacion() {
  return <span id="ubicacion" data-path={useLocation().pathname} />;
}

let root: Root;
let app: HTMLElement;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  precarga.iniciar.mockClear();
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
      <MemoryRouter initialEntries={['/camiones']}>
        <Ubicacion />
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/camiones" element={<Componente />} />
            <Route path="/" element={<p id="inicio">Inicio</p>} />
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

describe('AppShell: si una pantalla no se pudo abrir', () => {
  it('el aviso sale adentro del marco, con el encabezado y el menú a la vista', async () => {
    await montar();
    expect(app.querySelector('[role="alert"]')?.textContent).toContain('No hay señal. Esta pantalla no se pudo abrir.');
    expect(app.querySelector('#encabezado')).not.toBeNull();
    expect(app.querySelector('#menu')).not.toBeNull();
  });

  it('«Volver», sin pantalla anterior, lleva a Inicio (/), no a /ingresar', async () => {
    await montar();
    await act(async () => boton('Volver').click());
    expect(app.querySelector('#ubicacion')?.getAttribute('data-path')).toBe('/');
    expect(app.querySelector('#inicio')).not.toBeNull();
  });

  it('arranca la precarga al montarse, una vez', async () => {
    await montar();
    expect(precarga.iniciar).toHaveBeenCalledTimes(1);
  });
});
