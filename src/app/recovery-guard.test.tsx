import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El candado de la recuperación de contraseña (`RecoveryGuard`): qué hace con el marcador pendiente según haya o no sesión, y
// sobre todo que NO lo borre cuando la sesión no se ve pero puede seguir guardada (sin señal y con el token vencido).
const h = vi.hoisted(() => ({
  auth: { session: null as unknown, status: 'ready' as 'ready' | 'loading' },
  pending: true,
  guardada: false,
  clearRecoveryPending: vi.fn(),
}));
vi.mock('@/features/auth/use-auth', () => ({ useAuth: () => h.auth }));
vi.mock('@/features/member/use-member', () => ({ useMember: () => ({}) }));
vi.mock('@/lib/recovery-lock', () => ({
  useRecoveryPending: () => h.pending,
  clearRecoveryPending: h.clearRecoveryPending,
}));
vi.mock('@/features/borrador/borrador-almacen', () => ({ puedeHaberSesionGuardada: () => h.guardada }));

import { RecoveryGuard } from './guards';

function Ubicacion() {
  return <span id="ubicacion" data-path={useLocation().pathname} />;
}

let root: Root;
let app: HTMLElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.auth = { session: null, status: 'ready' };
  h.pending = true;
  h.guardada = false;
  h.clearRecoveryPending.mockReset();
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
});

afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
});

async function montar(ruta = '/viajes') {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[ruta]}>
        <RecoveryGuard>
          <Ubicacion />
          <Routes>
            <Route path="*" element={<p id="pantalla">Pantalla</p>} />
          </Routes>
        </RecoveryGuard>
      </MemoryRouter>,
    );
  });
}

const ruta = () => app.querySelector('#ubicacion')?.getAttribute('data-path');

describe('RecoveryGuard', () => {
  it('marcador pendiente, sin sesión y sin ninguna sesión guardada: borra el marcador huérfano', async () => {
    await montar();
    expect(h.clearRecoveryPending).toHaveBeenCalledTimes(1);
    expect(ruta()).toBe('/viajes');
  });

  it('marcador pendiente y sin sesión VISIBLE, pero puede haber una sesión guardada (sin señal, token vencido): NO borra el marcador', async () => {
    h.guardada = true;
    await montar();
    expect(h.clearRecoveryPending).not.toHaveBeenCalled();
  });

  it('marcador pendiente y con sesión: manda a /restablecer-contrasena desde cualquier otra ruta, sin borrar el marcador', async () => {
    h.auth = { session: { user: { id: 'u' } }, status: 'ready' };
    await montar('/viajes');
    expect(ruta()).toBe('/restablecer-contrasena');
    expect(h.clearRecoveryPending).not.toHaveBeenCalled();
  });

  it('marcador pendiente y con sesión, ya en /restablecer-contrasena: deja ver la pantalla', async () => {
    h.auth = { session: { user: { id: 'u' } }, status: 'ready' };
    await montar('/restablecer-contrasena');
    expect(ruta()).toBe('/restablecer-contrasena');
    expect(app.querySelector('#pantalla')).not.toBeNull();
  });

  it('mientras se está leyendo la sesión no decide nada (ni borra ni redirige)', async () => {
    h.auth = { session: null, status: 'loading' };
    await montar();
    expect(h.clearRecoveryPending).not.toHaveBeenCalled();
    expect(ruta()).toBe('/viajes');
  });

  it('sin marcador pendiente no hace nada', async () => {
    h.pending = false;
    h.auth = { session: { user: { id: 'u' } }, status: 'ready' };
    await montar();
    expect(h.clearRecoveryPending).not.toHaveBeenCalled();
    expect(ruta()).toBe('/viajes');
  });
});
