import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router';
import { AuthApiError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Crear cuenta (el registro hoy está cerrado desde el servidor, pero la pantalla existe): solo cambian los botones de ver/ocultar,
// la contraseña a la vista de entrada, el verde cuando las dos coinciden, y el pasaje a type="password" al enviar.
const h = vi.hoisted(() => ({ signUp: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { signUp: h.signUp } } }));

import { ACCOUNT_MAYBE_EXISTS_MESSAGE, NETWORK_ERROR_MESSAGE } from '../auth-errors';
import { RegisterPage } from './register-page';

const CORREO = 'persona@ejemplo.com';
const CLAVE = 'ClaveDePrueba1';

let root: Root;
let app: HTMLElement;

function Sonda() {
  const location = useLocation();
  const tipo = useNavigationType();
  return <p data-testid="sonda">{`${location.pathname}|${tipo}`}</p>;
}

beforeEach(async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.signUp.mockReset();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/registro']}>
        <Routes>
          <Route path="/registro" element={<RegisterPage />} />
          <Route path="*" element={<Sonda />} />
        </Routes>
      </MemoryRouter>,
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
});

const correo = () => app.querySelector<HTMLInputElement>('input[type="email"]')!;
const campos = () => [...app.querySelectorAll<HTMLInputElement>('input[autocomplete="new-password"]')];
const clave = () => campos()[0];
const repite = () => campos()[1];
const botones = () => [...app.querySelectorAll<HTMLButtonElement>('button')];
const botonesDeVer = () => botones().filter((b) => b.hasAttribute('aria-pressed'));
const enviarBoton = () => app.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const alerta = () => app.querySelector('[role="alert"]')?.textContent ?? null;
const sonda = () => app.querySelector('[data-testid="sonda"]')?.textContent ?? null;
const clases = (el: Element) => el.className.split(/\s+/);
const tipos = () => campos().map((c) => c.type);
const regionDeCoincidencia = () => app.querySelector('[data-slot="password-match"]')!;
const mensajeDeCoincidencia = () => regionDeCoincidencia().textContent ?? '';

async function escribir(el: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function llenar(a = CLAVE, b = a, mail = CORREO) {
  await escribir(correo(), mail);
  await escribir(clave(), a);
  await escribir(repite(), b);
}
async function clic(el: HTMLElement) {
  await act(async () => el.click());
}
async function enviar() {
  await act(async () => {
    app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}

describe('Crear cuenta: los campos', () => {
  it('sigue teniendo «Correo electrónico», «Contraseña» y «Repite la contraseña» (la repetición SE QUEDA)', () => {
    expect([...app.querySelectorAll('label')].map((l) => l.textContent)).toEqual([
      'Correo electrónico',
      'Contraseña',
      'Repite la contraseña',
    ]);
    expect(campos()).toHaveLength(2);
    expect(app.textContent).toContain('Crear cuenta');
    expect(app.textContent).toContain('Con tu correo y una contraseña alcanza para arrancar.');
  });

  it('las contraseñas se ven de entrada y los dos botones dicen «Ocultar contraseña»', () => {
    expect(tipos()).toEqual(['text', 'text']);
    expect(botonesDeVer().map((b) => b.textContent)).toEqual(['Ocultar contraseña', 'Ocultar contraseña']);
    expect(botonesDeVer().map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'true']);
  });

  it('tocar el botón de cualquiera oculta o muestra AMBOS campos', async () => {
    await clic(botonesDeVer()[1]);
    expect(tipos()).toEqual(['password', 'password']);
    expect(botonesDeVer().map((b) => b.textContent)).toEqual(['Ver contraseña', 'Ver contraseña']);
    await clic(botonesDeVer()[0]);
    expect(tipos()).toEqual(['text', 'text']);
  });

  it('los dos campos de contraseña llevan sin mayúscula inicial, sin autocorrección y sin corrector ortográfico', () => {
    for (const campo of campos()) {
      expect(campo.getAttribute('autocapitalize')).toBe('none');
      expect(campo.getAttribute('autocorrect')).toBe('off');
      expect(campo.getAttribute('spellcheck')).toBe('false');
    }
  });

  it('no hay campo de usuario escondido (el correo ya es un campo de verdad, antes de las contraseñas)', () => {
    expect(app.querySelector('input[autocomplete="username"]')).toBeNull();
    expect(correo().compareDocumentPosition(clave()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('el botón de crear sigue siendo el principal y los enlaces de siempre siguen ahí', () => {
    expect(enviarBoton().textContent).toBe('Crear cuenta');
    const enlace = [...app.querySelectorAll('a')].find((a) => a.textContent === 'Ingresa aquí')!;
    expect(enlace.getAttribute('href')).toBe('/ingresar');
    expect(app.textContent).toContain('¿Ya tienes cuenta?');
  });
});

describe('Crear cuenta: coincidencia y verde', () => {
  it('coinciden y cumplen los requisitos: los DOS campos en verde y «Las contraseñas coinciden» con ícono', async () => {
    await llenar();
    expect(campos().map((c) => clases(c).includes('border-success'))).toEqual([true, true]);
    expect(mensajeDeCoincidencia()).toBe('Las contraseñas coinciden');
    expect(regionDeCoincidencia().querySelector('svg')).not.toBeNull();
    expect(clases(regionDeCoincidencia().querySelector('p')!)).toContain('text-success-text');
  });

  it('el correo NO se pinta de verde (solo los dos campos de contraseña)', async () => {
    await llenar();
    expect(clases(correo())).not.toContain('border-success');
  });

  it('segundo campo vacío: nada', async () => {
    await escribir(clave(), CLAVE);
    expect(mensajeDeCoincidencia()).toBe('');
    expect(campos().some((c) => clases(c).includes('border-success'))).toBe(false);
  });

  it('no coinciden: «Las contraseñas no coinciden.» en vivo y sin verde', async () => {
    await llenar(CLAVE, 'ClaveDePrueba');
    expect(mensajeDeCoincidencia()).toBe('Las contraseñas no coinciden.');
    expect(clases(regionDeCoincidencia().querySelector('p')!)).toContain('text-destructive-text');
    expect(campos().some((c) => clases(c).includes('border-success'))).toBe(false);
  });

  it('coinciden pero no cumplen los requisitos: neutro (ni verde ni mensaje)', async () => {
    await llenar('abc', 'abc');
    expect(mensajeDeCoincidencia()).toBe('');
    expect(campos().some((c) => clases(c).includes('border-success'))).toBe(false);
  });
});

describe('Crear cuenta: validaciones y envío', () => {
  it('contraseña que no cumple los requisitos: avisa y no llama a signUp', async () => {
    await llenar('abc', 'abc');
    await enviar();
    expect(alerta()).toBe('Completa los requisitos de la contraseña.');
    expect(h.signUp).not.toHaveBeenCalled();
    expect(tipos()).toEqual(['text', 'text']); // todavía no se envió: la visibilidad no se toca
  });

  it('no coinciden: avisa y no llama a signUp', async () => {
    await llenar(CLAVE, `${CLAVE}x`);
    await enviar();
    expect(alerta()).toBe('Las contraseñas no coinciden.');
    expect(h.signUp).not.toHaveBeenCalled();
  });

  it('manda a signUp el correo SIN espacios, la contraseña y a dónde volver (sin captcha: Turnstile está pausado)', async () => {
    h.signUp.mockResolvedValue({ data: { session: null, user: null }, error: null });
    await llenar(CLAVE, CLAVE, `  ${CORREO}  `);
    await enviar();
    expect(h.signUp).toHaveBeenCalledTimes(1);
    expect(h.signUp).toHaveBeenCalledWith({
      email: CORREO,
      password: CLAVE,
      options: { emailRedirectTo: `${window.location.origin}/ingresar`, captchaToken: undefined },
    });
  });

  it('con sesión inmediata va a la app reemplazando la entrada', async () => {
    h.signUp.mockResolvedValue({ data: { session: { access_token: 't' }, user: { id: 'u' } }, error: null });
    await llenar();
    await enviar();
    expect(sonda()).toBe('/|REPLACE');
  });

  it('sin sesión («Confirm email» activado): «Revisa tu correo» con las salidas «Ingresar» y «Recuperar la contraseña», sin formulario', async () => {
    h.signUp.mockResolvedValue({ data: { session: null, user: null }, error: null });
    await llenar();
    await enviar();
    expect(app.textContent).toContain('Revisa tu correo');
    expect(app.textContent).toContain('Si el correo es nuevo, te enviamos un mensaje para confirmar la cuenta.');
    expect(app.querySelector('form')).toBeNull();
    expect(campos()).toHaveLength(0);
    const enlaces = [...app.querySelectorAll('a')];
    expect(enlaces.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Ingresar', '/ingresar'],
      ['Recuperar la contraseña', '/recuperar-contrasena'],
    ]);
    expect(sonda()).toBeNull();
  });

  it('un correo que ya tiene cuenta: el texto neutro (no confirma que exista) y no avanza', async () => {
    h.signUp.mockResolvedValue({ data: { session: null, user: null }, error: new AuthApiError('User already registered', 422, 'user_already_exists') });
    await llenar();
    await enviar();
    expect(alerta()).toBe(ACCOUNT_MAYBE_EXISTS_MESSAGE);
    expect(app.textContent).not.toContain('User already registered');
    expect(app.querySelector('form')).not.toBeNull();
  });

  it('sin señal (signUp tira): texto neutro de sin señal', async () => {
    h.signUp.mockRejectedValue(new TypeError('Failed to fetch'));
    await llenar();
    await enviar();
    expect(alerta()).toBe(NETWORK_ERROR_MESSAGE);
  });

  it('mientras crea: «Creando cuenta…», todo apagado y un segundo envío no repite el pedido', async () => {
    let resolver: (valor: unknown) => void = () => {};
    h.signUp.mockReturnValue(new Promise((r) => (resolver = r)));
    await llenar();
    await act(async () => {
      app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(enviarBoton().textContent).toContain('Creando cuenta…');
    expect(enviarBoton().disabled).toBe(true);
    expect(campos().every((c) => c.disabled)).toBe(true);
    expect(botonesDeVer().every((b) => b.disabled)).toBe(true);
    await enviar();
    expect(h.signUp).toHaveBeenCalledTimes(1);
    await act(async () => resolver({ data: { session: null, user: null }, error: null }));
  });
});

describe('Crear cuenta: al enviar los campos vuelven a type="password"', () => {
  it('cuando se llama a signUp los dos campos YA son type="password" en el DOM (estaban a la vista)', async () => {
    let tiposAlLlamar: string[] = [];
    h.signUp.mockImplementation(() => {
      tiposAlLlamar = tipos();
      return Promise.resolve({ data: { session: null, user: null }, error: null });
    });
    await llenar();
    expect(tipos()).toEqual(['text', 'text']);
    await enviar();
    expect(tiposAlLlamar).toEqual(['password', 'password']);
  });

  it('si falla (error de la cuenta), se restaura la visibilidad que tenían: a la vista → a la vista', async () => {
    h.signUp.mockResolvedValue({ data: { session: null, user: null }, error: new AuthApiError('x', 422, 'user_already_exists') });
    await llenar();
    await enviar();
    expect(tipos()).toEqual(['text', 'text']);
    expect(botonesDeVer().map((b) => b.textContent)).toEqual(['Ocultar contraseña', 'Ocultar contraseña']);
  });

  it('si falla porque no hay señal (signUp tira), también se restaura', async () => {
    h.signUp.mockRejectedValue(new TypeError('Failed to fetch'));
    await llenar();
    await enviar();
    expect(tipos()).toEqual(['text', 'text']);
  });

  it('…y si las había ocultado a mano, siguen ocultas', async () => {
    h.signUp.mockResolvedValue({ data: { session: null, user: null }, error: new AuthApiError('x', 422, 'user_already_exists') });
    await llenar();
    await clic(botonesDeVer()[0]);
    await enviar();
    expect(tipos()).toEqual(['password', 'password']);
    expect(botonesDeVer().map((b) => b.textContent)).toEqual(['Ver contraseña', 'Ver contraseña']);
  });

  it('lo escrito se conserva tras el error', async () => {
    h.signUp.mockResolvedValue({ data: { session: null, user: null }, error: new AuthApiError('x', 422, 'user_already_exists') });
    await llenar();
    await enviar();
    expect(correo().value).toBe(CORREO);
    expect(clave().value).toBe(CLAVE);
    expect(repite().value).toBe(CLAVE);
  });
});
