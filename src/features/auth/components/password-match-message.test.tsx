import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PasswordMatchState } from '../password-match';
import { PASSWORDS_MATCH_TEXT, PASSWORDS_MISMATCH_TEXT, PasswordMatchMessage } from './password-match-message';

let root: Root;
let app: HTMLElement;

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

async function montar(state: PasswordMatchState) {
  await act(async () => root.render(<PasswordMatchMessage state={state} />));
}

describe('PasswordMatchMessage', () => {
  it('los textos son los de la pantalla', () => {
    expect(PASSWORDS_MATCH_TEXT).toBe('Las contraseñas coinciden');
    expect(PASSWORDS_MISMATCH_TEXT).toBe('Las contraseñas no coinciden.');
  });

  it('`match`: texto + ícono (nunca solo color), en el verde de éxito para texto', async () => {
    await montar('match');
    const texto = app.querySelector('p')!;
    expect(texto.textContent).toBe('Las contraseñas coinciden');
    expect(texto.className.split(/\s+/)).toContain('text-success-text');
    expect(texto.className.split(/\s+/)).toContain('text-base');
    const icono = texto.querySelector('svg')!;
    expect(icono.getAttribute('aria-hidden')).toBe('true');
  });

  it('`mismatch`: texto en el rojo de error para texto, sin ícono verde', async () => {
    await montar('mismatch');
    const texto = app.querySelector('p')!;
    expect(texto.textContent).toBe('Las contraseñas no coinciden.');
    expect(texto.className.split(/\s+/)).toContain('text-destructive-text');
    expect(texto.className).not.toContain('success');
  });

  it('`idle`: no dice nada', async () => {
    await montar('idle');
    expect(app.querySelector('p')).toBeNull();
    expect(app.textContent).toBe('');
  });

  it('la región `role="status"` existe SIEMPRE (también vacía), para que el lector de pantalla anuncie el cambio', async () => {
    await montar('idle');
    const region = app.querySelector('[role="status"]')!;
    expect(region).not.toBeNull();
    await montar('match');
    expect(app.querySelector('[role="status"]')).toBe(region); // la misma región, no una nueva
    expect(region.textContent).toBe('Las contraseñas coinciden');
    await montar('mismatch');
    expect(region.textContent).toBe('Las contraseñas no coinciden.');
  });
});
