import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { usePasswordVisibility, type PasswordVisibilityControl } from './use-password-visibility';

// El estado de visibilidad compartido por los campos de una pantalla de contraseña nueva. `hideForSubmit` los vuelve a
// `type="password"` ANTES del envío (ya aplicado en el DOM cuando devuelve) y devuelve cómo restaurar lo que se veía.
let root: Root;
let app: HTMLElement;
// La prueba lee lo que devuelve el hook a través de este objeto (ver el comentario de eslint.config.js sobre las pruebas).
const sonda: { control: PasswordVisibilityControl } = { control: null as unknown as PasswordVisibilityControl };

function Prueba({ inicial }: { inicial: boolean }) {
  const control = usePasswordVisibility(inicial);
  sonda.control = control;
  // El DOM refleja el estado: así se ve si lo aplicó ya o recién en el próximo render.
  return <input type={control.visible ? 'text' : 'password'} readOnly />;
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
});

afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
});

const tipo = () => app.querySelector('input')!.type;

describe('usePasswordVisibility', () => {
  it('arranca como se le pide', async () => {
    await act(async () => root.render(<Prueba inicial />));
    expect(sonda.control.visible).toBe(true);
    expect(tipo()).toBe('text');
    await act(async () => root.render(<Prueba inicial={false} />));
    // `useState` solo mira el valor inicial al montar: el segundo render no lo cambia
    expect(sonda.control.visible).toBe(true);
  });

  it('`toggle` alterna', async () => {
    await act(async () => root.render(<Prueba inicial={false} />));
    await act(async () => sonda.control.toggle());
    expect(sonda.control.visible).toBe(true);
    expect(tipo()).toBe('text');
    await act(async () => sonda.control.toggle());
    expect(sonda.control.visible).toBe(false);
    expect(tipo()).toBe('password');
  });

  it('`hideForSubmit` deja el campo en type="password" YA, dentro de la misma llamada (sin esperar al próximo render)', async () => {
    await act(async () => root.render(<Prueba inicial />));
    let tipoAlVolver = '';
    await act(async () => {
      sonda.control.hideForSubmit();
      tipoAlVolver = tipo(); // todavía dentro del `act`: sin `flushSync` seguiría siendo «text»
    });
    expect(tipoAlVolver).toBe('password');
    expect(sonda.control.visible).toBe(false);
  });

  it('la función que devuelve restaura lo que se veía: a la vista → vuelve a la vista', async () => {
    await act(async () => root.render(<Prueba inicial />));
    let restaurar = () => {};
    await act(async () => {
      restaurar = sonda.control.hideForSubmit();
    });
    expect(tipo()).toBe('password');
    await act(async () => restaurar());
    expect(sonda.control.visible).toBe(true);
    expect(tipo()).toBe('text');
  });

  it('…y si estaba oculta antes del envío, restaurar la deja oculta (no la muestra)', async () => {
    await act(async () => root.render(<Prueba inicial />));
    await act(async () => sonda.control.toggle()); // la ocultó a mano
    expect(tipo()).toBe('password');
    let restaurar = () => {};
    await act(async () => {
      restaurar = sonda.control.hideForSubmit();
    });
    await act(async () => restaurar());
    expect(sonda.control.visible).toBe(false);
    expect(tipo()).toBe('password');
  });
});
