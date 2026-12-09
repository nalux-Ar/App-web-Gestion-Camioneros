import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearRecoveryPending, isRecoveryPending, markRecoveryPending, useRecoveryPending } from './recovery-lock';

// El marcador de «hay una recuperación de contraseña en curso»: solo '1' o ausente (nunca tokens), en localStorage. Todo el acceso al
// storage va en try/catch: si está bloqueado, la app sigue (sin este resguardo extra). La versión reactiva re-renderiza al marcar o limpiar.
const CLAVE = 'elan:recovery-pending';

let root: Root;
let app: HTMLElement;
const contador = { renders: 0 };

function Estado({ etiqueta = 'estado' }: { etiqueta?: string }) {
  contador.renders += 1;
  return <p data-testid={etiqueta}>{useRecoveryPending() ? 'pendiente' : 'libre'}</p>;
}
const texto = (etiqueta = 'estado') => app.querySelector(`[data-testid="${etiqueta}"]`)?.textContent;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  contador.renders = 0;
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
});

afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('marcar, limpiar y leer', () => {
  it('sin marca: no está pendiente', () => {
    expect(isRecoveryPending()).toBe(false);
  });

  it('marcar guarda «1» bajo la clave propia (y solo eso: nada sensible) y pasa a pendiente', () => {
    markRecoveryPending();
    expect(localStorage.getItem(CLAVE)).toBe('1');
    expect(localStorage.length).toBe(1);
    expect(isRecoveryPending()).toBe(true);
  });

  it('marcar dos veces es lo mismo que una', () => {
    markRecoveryPending();
    markRecoveryPending();
    expect(localStorage.getItem(CLAVE)).toBe('1');
    expect(isRecoveryPending()).toBe(true);
  });

  it('limpiar borra la marca', () => {
    markRecoveryPending();
    clearRecoveryPending();
    expect(localStorage.getItem(CLAVE)).toBeNull();
    expect(isRecoveryPending()).toBe(false);
  });

  it('limpiar sin marca no rompe', () => {
    expect(() => clearRecoveryPending()).not.toThrow();
    expect(isRecoveryPending()).toBe(false);
  });

  it.each(['0', 'true', '2', '', ' 1', '1 '])('solo el valor exacto «1» cuenta como pendiente (no «%s»)', (valor) => {
    localStorage.setItem(CLAVE, valor);
    expect(isRecoveryPending()).toBe(false);
  });

  it('no toca otras claves del storage', () => {
    localStorage.setItem('otra-clave', 'valor');
    markRecoveryPending();
    clearRecoveryPending();
    expect(localStorage.getItem('otra-clave')).toBe('valor');
  });
});

describe('con el storage bloqueado', () => {
  it('marcar no rompe ni tira, y el estado queda como «no pendiente» (no hay dónde guardarlo)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError');
    });
    expect(() => markRecoveryPending()).not.toThrow();
    expect(isRecoveryPending()).toBe(false);
  });

  it('leer no rompe: devuelve false', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError');
    });
    expect(() => isRecoveryPending()).not.toThrow();
    expect(isRecoveryPending()).toBe(false);
  });

  it('limpiar no rompe', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError');
    });
    expect(() => clearRecoveryPending()).not.toThrow();
  });

  it('aunque el storage falle, igual avisa a quienes están escuchando (el componente se entera)', async () => {
    await act(async () => root.render(<Estado />));
    const leer = vi.spyOn(Storage.prototype, 'getItem');
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError');
    });
    await act(async () => clearRecoveryPending());
    expect(leer).toHaveBeenCalled(); // `notify()` corrió: el hook volvió a leer el estado
  });
});

describe('useRecoveryPending (versión reactiva)', () => {
  it('muestra el estado de arranque: libre sin marca, pendiente con marca', async () => {
    await act(async () => root.render(<Estado />));
    expect(texto()).toBe('libre');
    await act(async () => root.unmount());
    root = createRoot(app);
    localStorage.setItem(CLAVE, '1');
    await act(async () => root.render(<Estado />));
    expect(texto()).toBe('pendiente');
  });

  it('se actualiza solo al marcar y al limpiar, desde cualquier parte', async () => {
    await act(async () => root.render(<Estado />));
    await act(async () => markRecoveryPending());
    expect(texto()).toBe('pendiente');
    await act(async () => clearRecoveryPending());
    expect(texto()).toBe('libre');
  });

  it('avisa a TODOS los componentes que lo usan', async () => {
    await act(async () =>
      root.render(
        <>
          <Estado etiqueta="a" />
          <Estado etiqueta="b" />
        </>,
      ),
    );
    await act(async () => markRecoveryPending());
    expect(texto('a')).toBe('pendiente');
    expect(texto('b')).toBe('pendiente');
  });

  it('al desmontarse deja de escuchar (no queda una suscripción colgada)', async () => {
    await act(async () => root.render(<Estado />));
    await act(async () => root.unmount());
    root = createRoot(app);
    const leer = vi.spyOn(Storage.prototype, 'getItem');
    markRecoveryPending();
    clearRecoveryPending();
    expect(leer).not.toHaveBeenCalled(); // sin oyentes, `notify()` no tiene a quién llamar
  });

  it('un cambio que no cambia el valor no re-renderiza (limpiar sin marca)', async () => {
    await act(async () => root.render(<Estado />));
    const antes = contador.renders;
    await act(async () => clearRecoveryPending());
    expect(contador.renders).toBe(antes);
  });
});
