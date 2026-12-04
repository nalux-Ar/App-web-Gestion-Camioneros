import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Lo que la PANTALLA del viaje pide por adelantado, en paralelo con el resto. El formulario se reemplaza por nada a propósito: él pide lo
// mismo (comparten la consulta), así que con el formulario real no se vería quién la pidió.
const hooks = vi.hoisted(() => ({
  useViaje: vi.fn(() => ({ data: undefined, isPending: true, isError: false })),
  useViajesRecientes: vi.fn<(opciones?: { enabled?: boolean }) => unknown>(() => ({})),
}));

vi.mock('@/features/viajes/use-viajes', () => hooks);
vi.mock('@/features/viajes/viaje-formulario', () => ({ ViajeFormulario: () => null }));
// El alta pasa por `ViajeNuevo` (pregunta por el borrador y necesita la sesión y el miembro, que acá no hay): también se reemplaza.
vi.mock('@/features/viajes/viaje-nuevo', () => ({ ViajeNuevo: () => null }));
vi.mock('@/features/clientes/use-clientes', () => ({ useClientes: () => ({}) }));
vi.mock('@/features/camiones/use-camiones', () => ({ useCamiones: () => ({}) }));
vi.mock('@/components/shared/page-header', () => ({ PageHeader: () => null }));
vi.mock('@/components/shared/list-skeleton', () => ({ ListSkeleton: () => null }));

import { ViajeFormPage } from '@/features/viajes/viaje-form-page';

const ID = 'b0000000-0000-4000-8000-000000000001';

let root: Root;
let container: HTMLElement;

async function mount(url: string, modo: 'nuevo' | 'editar') {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path={modo === 'nuevo' ? '/viajes/nuevo' : '/viajes/:id/editar'} element={<ViajeFormPage modo={modo} />} />
        </Routes>
      </MemoryRouter>,
    );
  });
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollTo = (() => {}) as never;
  hooks.useViajesRecientes.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('la pantalla del viaje adelanta los viajes recientes', () => {
  it('al abrir un viaje NUEVO los pide', async () => {
    await mount('/viajes/nuevo', 'nuevo');
    expect(hooks.useViajesRecientes).toHaveBeenCalled();
    expect(hooks.useViajesRecientes.mock.calls.every(([opciones]) => opciones?.enabled === true)).toBe(true);
  });

  it.each([
    ['un viaje', `/viajes/${ID}/editar`],
    ['un id que no es uuid', '/viajes/no-es-un-uuid/editar'],
  ])('al editar %s NO los pide', async (_nombre, url) => {
    await mount(url, 'editar');
    expect(hooks.useViajesRecientes.mock.calls.every(([opciones]) => opciones?.enabled === false)).toBe(true);
  });
});
