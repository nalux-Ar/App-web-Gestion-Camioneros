import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { AuthApiError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El ingreso (revisión de usabilidad, filas A5 y A12): «Olvidé mi contraseña» es un BOTÓN de 48 px con el texto a 16 px y 16 px
// de aire sobre el campo; el campo del correo dice «Correo electrónico»; y el error de credenciales cita ese botón por su nombre.
const h = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { signInWithPassword: h.signIn } } }));

import { CREDENCIALES_MESSAGE, NETWORK_ERROR_MESSAGE } from '../auth-errors';
import { LoginPage } from './login-page';

let root: Root;
let app: HTMLElement;

beforeEach(async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.signIn.mockReset();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/ingresar']}>
        <LoginPage />
      </MemoryRouter>,
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
});

const enlaceOlvide = () => [...app.querySelectorAll('a')].find((a) => a.getAttribute('href') === '/recuperar-contrasena')!;
const correo = () => app.querySelector<HTMLInputElement>('input[type="email"]')!;
const clave = () => app.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!;

async function escribir(el: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function enviar() {
  await act(async () => {
    app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}

describe('ingreso: el correo y «Olvidé mi contraseña»', () => {
  it('el campo se llama «Correo electrónico» (ya no «Email») y el texto de arriba también habla de «correo»', () => {
    const etiquetas = [...app.querySelectorAll('label')].map((l) => l.textContent);
    expect(etiquetas).toContain('Correo electrónico');
    expect(etiquetas).not.toContain('Email');
    expect(app.textContent).toContain('Ingresa con tu correo y tu contraseña.');
    expect(app.textContent).not.toMatch(/email/i);
  });

  it('«Olvidé mi contraseña» es un botón de 48 px de alto, con el texto a 16 px y la forma de un botón (borde), no un enlace chico', () => {
    const boton = enlaceOlvide();
    expect(boton.textContent).toBe('Olvidé mi contraseña');
    const clases = boton.className.split(/\s+/);
    expect(clases).toContain('h-12'); // 48 px
    expect(clases).toContain('text-base'); // 16 px
    expect(clases).toContain('border'); // se ve como un botón
    expect(clases).not.toContain('underline'); // y no como un enlace subrayado
    expect(app.textContent).not.toContain('¿Olvidaste tu contraseña?');
  });

  it('sigue siendo un enlace (navega a recuperar la contraseña), hermano del campo de la contraseña y a 16 px de él', () => {
    const boton = enlaceOlvide();
    expect(boton.tagName).toBe('A');
    const grupo = boton.parentElement!.parentElement!;
    expect(grupo.className.split(/\s+/)).toContain('space-y-4'); // 16 px entre el campo y el botón (antes: 6 px)
    expect(grupo.className).not.toContain('space-y-1.5');
    expect(grupo.querySelector('input[autocomplete="current-password"]')).toBe(clave());
    expect(grupo.firstElementChild!.contains(clave())).toBe(true); // el campo va ANTES que el botón
  });

  it('con credenciales malas el error dice qué hacer y cita el botón EXACTAMENTE como se llama', async () => {
    h.signIn.mockResolvedValue({ error: new AuthApiError('Invalid login credentials', 400, 'invalid_credentials') });
    await escribir(correo(), 'chofer@correo.test');
    await escribir(clave(), 'una-clave-mala');
    await enviar();
    const alerta = app.querySelector('[role="alert"]')!;
    expect(alerta.textContent).toBe(CREDENCIALES_MESSAGE);
    expect(alerta.textContent).toContain(`«${enlaceOlvide().textContent}»`);
    expect(alerta.textContent).not.toContain('Invalid login credentials');
  });

  it('sin señal al ingresar: el texto neutro (no habla de guardar ni de «Reintentar»: el botón es «Ingresar»)', async () => {
    h.signIn.mockRejectedValue(new TypeError('Failed to fetch'));
    await escribir(correo(), 'chofer@correo.test');
    await escribir(clave(), 'una-clave');
    await enviar();
    expect(app.querySelector('[role="alert"]')!.textContent).toBe(NETWORK_ERROR_MESSAGE);
  });
});

// Paso 6 (parte A): el correo viaja entre «Ingresar» y «¿Olvidaste tu contraseña?» por el `state` del enrutador (nunca por la URL ni el
// storage), y la contraseña de ingreso arranca OCULTA con un botón de texto «Ver contraseña».
const CORREO = 'persona@ejemplo.com';

function Destino() {
  const location = useLocation();
  return (
    <p data-testid="destino">{JSON.stringify({ pathname: location.pathname, search: location.search, hash: location.hash, state: location.state })}</p>
  );
}

async function montarConEntrada(entrada: string | { pathname: string; state?: unknown }) {
  await act(async () => root.unmount());
  app.remove();
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[entrada]}>
        <Routes>
          <Route path="/ingresar" element={<LoginPage />} />
          <Route path="*" element={<Destino />} />
        </Routes>
      </MemoryRouter>,
    );
  });
}

const destino = () => JSON.parse(app.querySelector('[data-testid="destino"]')!.textContent!) as { pathname: string; search: string; hash: string; state: unknown };
async function tocar(el: HTMLElement) {
  await act(async () => el.click());
}
const botonVer = () => app.querySelector<HTMLButtonElement>('button[aria-pressed]')!;

describe('ingreso: el correo que llega desde «¿Olvidaste tu contraseña?»', () => {
  it('sin state el campo del correo arranca vacío', () => {
    expect(correo().value).toBe('');
  });

  it('con el correo en el state, el campo arranca con él (sin espacios en los bordes)', async () => {
    await montarConEntrada({ pathname: '/ingresar', state: { correo: `  ${CORREO} ` } });
    expect(correo().value).toBe(CORREO);
    expect(clave().value).toBe(''); // la contraseña nunca viaja
  });

  it.each<[string, unknown]>([
    ['un número', { correo: 123 }],
    ['un arreglo', { correo: [CORREO] }],
    ['null', { correo: null }],
    ['vacío', { correo: '' }],
    ['solo espacios', { correo: '   ' }],
    ['255 caracteres', { correo: `${'a'.repeat(255 - 12)}@ejemplo.com` }],
    ['un state que es un texto suelto', CORREO],
    ['un state sin la clave `correo`', { email: CORREO }],
  ])('ignora una entrada inválida (%s)', async (_nombre, state) => {
    await montarConEntrada({ pathname: '/ingresar', state });
    expect(correo().value).toBe('');
  });

  it('NO lee el correo de la URL', async () => {
    await montarConEntrada(`/ingresar?correo=${CORREO}&email=${CORREO}`);
    expect(correo().value).toBe('');
  });

  it('lo que llega precargado se manda tal cual al ingresar', async () => {
    h.signIn.mockResolvedValue({ error: null });
    await montarConEntrada({ pathname: '/ingresar', state: { correo: CORREO } });
    await escribir(clave(), 'ClaveDePrueba1');
    await enviar();
    expect(h.signIn).toHaveBeenCalledWith({ email: CORREO, password: 'ClaveDePrueba1', options: { captchaToken: undefined } });
    expect(destino().pathname).toBe('/');
  });
});

describe('ingreso: «Olvidé mi contraseña» lleva el correo ya escrito', () => {
  it('el correo escrito viaja en el state (sin espacios en los bordes) y NO en la URL', async () => {
    await montarConEntrada('/ingresar');
    await escribir(correo(), `  ${CORREO}  `);
    expect(enlaceOlvide().getAttribute('href')).toBe('/recuperar-contrasena');
    await tocar(enlaceOlvide());
    expect(destino()).toEqual({ pathname: '/recuperar-contrasena', search: '', hash: '', state: { correo: CORREO } });
  });

  it('sigue el correo mientras se escribe (se manda el último)', async () => {
    await montarConEntrada('/ingresar');
    await escribir(correo(), 'primero@ejemplo.com');
    await escribir(correo(), 'segundo@ejemplo.com');
    await tocar(enlaceOlvide());
    expect(destino().state).toEqual({ correo: 'segundo@ejemplo.com' });
  });

  it('con el correo vacío no manda nada', async () => {
    await montarConEntrada('/ingresar');
    await tocar(enlaceOlvide());
    expect(destino().pathname).toBe('/recuperar-contrasena');
    expect(destino().state).toBeNull();
  });

  it('con el correo de solo espacios tampoco', async () => {
    await montarConEntrada('/ingresar');
    await escribir(correo(), '    ');
    await tocar(enlaceOlvide());
    expect(destino().state).toBeNull();
  });

  it('nunca manda la contraseña', async () => {
    await montarConEntrada('/ingresar');
    await escribir(correo(), CORREO);
    await escribir(clave(), 'ClaveDePrueba1');
    await tocar(enlaceOlvide());
    expect(JSON.stringify(destino())).not.toContain('ClaveDePrueba1');
  });

  it('no guarda el correo en localStorage ni sessionStorage', async () => {
    const guardar = vi.spyOn(Storage.prototype, 'setItem');
    await montarConEntrada('/ingresar');
    await escribir(correo(), CORREO);
    await tocar(enlaceOlvide());
    expect(guardar).not.toHaveBeenCalled();
    guardar.mockRestore();
  });

  it('un correo de más de 254 caracteres no se manda', async () => {
    await montarConEntrada('/ingresar');
    await escribir(correo(), `${'a'.repeat(255 - 12)}@ejemplo.com`);
    await tocar(enlaceOlvide());
    expect(destino().state).toBeNull();
  });
});

describe('ingreso: la contraseña con el botón «Ver contraseña»', () => {
  it('arranca OCULTA y el botón dice «Ver contraseña»', () => {
    expect(clave().type).toBe('password');
    expect(botonVer().textContent).toBe('Ver contraseña');
    expect(botonVer().getAttribute('aria-pressed')).toBe('false');
  });

  it('al tocarlo se ve («Ocultar contraseña») y al volver a tocarlo se oculta', async () => {
    await tocar(botonVer());
    expect(clave().type).toBe('text');
    expect(botonVer().textContent).toBe('Ocultar contraseña');
    expect(botonVer().getAttribute('aria-pressed')).toBe('true');
    await tocar(botonVer());
    expect(clave().type).toBe('password');
  });

  it('el campo lleva sin mayúscula inicial, sin autocorrección y sin corrector ortográfico', () => {
    expect(clave().getAttribute('autocapitalize')).toBe('none');
    expect(clave().getAttribute('autocorrect')).toBe('off');
    expect(clave().getAttribute('spellcheck')).toBe('false');
  });

  it('en el ingreso NO se pinta de verde ni hay «Repite la contraseña»', () => {
    expect(clave().className).not.toContain('border-success');
    expect([...app.querySelectorAll('label')].map((l) => l.textContent)).not.toContain('Repite la contraseña');
    expect(app.querySelector('[data-slot="password-match"]')).toBeNull();
  });

  it('el botón de ver es hermano del campo y «Olvidé mi contraseña» sigue después: no se pisan', () => {
    expect(botonVer().compareDocumentPosition(enlaceOlvide()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(clave().compareDocumentPosition(botonVer()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

// «Borrar mi cuenta» termina en «Ingresar» con el aviso «Tu cuenta se borró.» (por el `state` del enrutador, como el correo).
describe('ingreso: el aviso «Tu cuenta se borró.»', () => {
  const aviso = () => app.querySelector('[role="status"]');

  it('sin state no hay aviso', () => {
    expect(aviso()).toBeNull();
    expect(app.textContent).not.toContain('Tu cuenta se borró.');
  });

  it('con `cuentaBorrada: true` en el state, lo muestra como un aviso (no como un error) y deja el correo vacío', async () => {
    await montarConEntrada({ pathname: '/ingresar', state: { cuentaBorrada: true } });
    expect(aviso()!.textContent).toBe('Tu cuenta se borró.');
    expect(app.querySelector('[role="alert"]')).toBeNull();
    expect(correo().value).toBe('');
  });

  it.each<[string, unknown]>([
    ['el texto «true»', { cuentaBorrada: 'true' }],
    ['un 1', { cuentaBorrada: 1 }],
    ['false', { cuentaBorrada: false }],
    ['un objeto', { cuentaBorrada: {} }],
    ['otra clave', { borrada: true }],
    ['un state suelto', true],
  ])('no lo muestra con una entrada que no es exactamente `true` (%s)', async (_nombre, state) => {
    await montarConEntrada({ pathname: '/ingresar', state });
    expect(aviso()).toBeNull();
  });

  it('NO lo lee de la URL', async () => {
    await montarConEntrada('/ingresar?cuentaBorrada=true');
    expect(aviso()).toBeNull();
  });

  it('el aviso no impide ingresar: se puede escribir y mandar como siempre', async () => {
    h.signIn.mockResolvedValue({ error: null });
    await montarConEntrada({ pathname: '/ingresar', state: { cuentaBorrada: true } });
    await escribir(correo(), CORREO);
    await escribir(clave(), 'ClaveDePrueba1');
    await enviar();
    expect(h.signIn).toHaveBeenCalledTimes(1);
  });
});
