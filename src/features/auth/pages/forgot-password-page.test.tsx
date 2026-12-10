import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { AuthApiError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Recuperar la contraseña (revisión de usabilidad, fila A12): «correo» en vez de «email», y dónde buscar el mensaje. El
// resultado es SIEMPRE el mismo, exista o no una cuenta con ese correo (no se revela cuáles están registrados).
const h = vi.hoisted(() => ({ reset: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { resetPasswordForEmail: h.reset } } }));

import { NETWORK_ERROR_MESSAGE } from '../auth-errors';
import { ForgotPasswordPage } from './forgot-password-page';

const MENSAJE =
  'Si ese correo tiene una cuenta en Elan, te enviamos un enlace para que elijas una contraseña nueva. Búscalo en Recibidos, Spam o Correo no deseado.';

let root: Root;
let app: HTMLElement;

beforeEach(async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.reset.mockReset();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/recuperar-contrasena']}>
        <ForgotPasswordPage />
      </MemoryRouter>,
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
});

async function pedirEnlace() {
  const campo = app.querySelector<HTMLInputElement>('input[type="email"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(campo, 'chofer@correo.test');
    campo.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}

describe('recuperar la contraseña', () => {
  it('pide el «Correo electrónico» y habla de «correo» (nada de «email»)', () => {
    expect([...app.querySelectorAll('label')].map((l) => l.textContent)).toContain('Correo electrónico');
    expect(app.textContent).toContain('Escribe tu correo y te enviamos un enlace para elegir una nueva.');
    expect(app.textContent).not.toMatch(/email/i);
  });

  it('al enviar: dice dónde buscar el mensaje, con los nombres de las carpetas, y no afirma que la cuenta exista', async () => {
    h.reset.mockResolvedValue({ data: {}, error: null });
    await pedirEnlace();
    expect(app.textContent).toContain('Revisa tu correo');
    expect(app.textContent).toContain(MENSAJE);
    expect(app.textContent).toContain('Búscalo en Recibidos, Spam o Correo no deseado.');
    expect(app.textContent).toContain('Si ese correo tiene una cuenta'); // condicional: no confirma nada
  });

  it('el MISMO texto aunque el servidor diga que no hay cuenta (no se puede averiguar qué correos están registrados)', async () => {
    h.reset.mockResolvedValue({ data: null, error: new AuthApiError('User not found', 400, 'user_not_found') });
    await pedirEnlace();
    expect(app.textContent).toContain(MENSAJE);
    expect(app.textContent).not.toMatch(/no existe|no hay ninguna cuenta|no encontramos/i);
  });

  it('sin señal sí avisa (el pedido ni llegó), con el texto neutro, y deja reintentar', async () => {
    h.reset.mockRejectedValue(new TypeError('Failed to fetch'));
    await pedirEnlace();
    expect(app.querySelector('[role="alert"]')!.textContent).toBe(NETWORK_ERROR_MESSAGE);
    expect(app.textContent).not.toContain('Revisa tu correo');
  });
});

// El correo que ya escribió en «Ingresar» llega por el `state` del enrutador (nunca por la URL ni por el storage) y arranca el campo;
// «Volver a ingresar» (en el formulario y en «Revisa tu correo») lo devuelve a «Ingresar».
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
          <Route path="/recuperar-contrasena" element={<ForgotPasswordPage />} />
          <Route path="*" element={<Destino />} />
        </Routes>
      </MemoryRouter>,
    );
  });
}

const campoCorreo = () => app.querySelector<HTMLInputElement>('input[type="email"]')!;
const enlaceVolver = () => [...app.querySelectorAll('a')].find((a) => a.textContent === 'Volver a ingresar')!;
const destino = () => JSON.parse(app.querySelector('[data-testid="destino"]')!.textContent!) as { pathname: string; search: string; hash: string; state: unknown };

async function escribirCorreo(valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(campoCorreo(), valor);
    campoCorreo().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function tocar(el: HTMLElement) {
  await act(async () => el.click());
}
async function enviarFormulario() {
  await act(async () => {
    app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}

describe('recuperar la contraseña: el correo precargado', () => {
  it('sin state el campo arranca vacío', () => {
    expect(campoCorreo().value).toBe('');
  });

  it('con el correo en el state, el campo arranca con él', async () => {
    await montarConEntrada({ pathname: '/recuperar-contrasena', state: { correo: CORREO } });
    expect(campoCorreo().value).toBe(CORREO);
  });

  it('le saca los espacios de los bordes', async () => {
    await montarConEntrada({ pathname: '/recuperar-contrasena', state: { correo: `  ${CORREO} ` } });
    expect(campoCorreo().value).toBe(CORREO);
  });

  it('acepta 254 caracteres', async () => {
    const justo = `${'a'.repeat(254 - 12)}@ejemplo.com`; // 254 caracteres, a propósito un número literal
    expect(justo).toHaveLength(254);
    await montarConEntrada({ pathname: '/recuperar-contrasena', state: { correo: justo } });
    expect(campoCorreo().value).toBe(justo);
  });

  it.each<[string, unknown]>([
    ['un número', { correo: 123 }],
    ['un arreglo', { correo: [CORREO] }],
    ['un objeto', { correo: { valor: CORREO } }],
    ['null', { correo: null }],
    ['vacío', { correo: '' }],
    ['solo espacios', { correo: '    ' }],
    ['255 caracteres', { correo: `${'a'.repeat(255 - 12)}@ejemplo.com` }],
    ['un state que es un texto suelto', CORREO],
    ['un state sin la clave `correo`', { email: CORREO }],
    ['un state vacío', {}],
  ])('ignora una entrada inválida (%s): el campo arranca vacío', async (_nombre, state) => {
    await montarConEntrada({ pathname: '/recuperar-contrasena', state });
    expect(campoCorreo().value).toBe('');
  });

  it('NO lee el correo de la URL (?correo= / ?email=): solo del state', async () => {
    await montarConEntrada(`/recuperar-contrasena?correo=${CORREO}&email=${CORREO}#${CORREO}`);
    expect(campoCorreo().value).toBe('');
  });

  it('no guarda nada en localStorage ni sessionStorage (ni al montar, ni al enviar, ni al volver desde «Revisa tu correo»)', async () => {
    const guardar = vi.spyOn(Storage.prototype, 'setItem');
    h.reset.mockResolvedValue({ data: {}, error: null });
    await montarConEntrada({ pathname: '/recuperar-contrasena', state: { correo: CORREO } });
    await enviarFormulario();
    await tocar(enlaceVolver());
    expect(guardar).not.toHaveBeenCalled();
    guardar.mockRestore();
  });

  it('tampoco al volver desde el formulario (sin haber pedido el enlace)', async () => {
    const guardar = vi.spyOn(Storage.prototype, 'setItem');
    await montarConEntrada({ pathname: '/recuperar-contrasena', state: { correo: CORREO } });
    await escribirCorreo('otra@ejemplo.com');
    await tocar(enlaceVolver());
    expect(destino().state).toEqual({ correo: 'otra@ejemplo.com' });
    expect(guardar).not.toHaveBeenCalled();
    guardar.mockRestore();
  });

  it('el pedido de enlace usa el correo precargado (sin espacios) y vuelve a esta misma pantalla', async () => {
    h.reset.mockResolvedValue({ data: {}, error: null });
    await montarConEntrada({ pathname: '/recuperar-contrasena', state: { correo: CORREO } });
    await enviarFormulario();
    expect(h.reset).toHaveBeenCalledWith(CORREO, { redirectTo: `${window.location.origin}/restablecer-contrasena`, captchaToken: undefined });
  });

  it('el correo precargado se puede cambiar antes de pedir el enlace', async () => {
    h.reset.mockResolvedValue({ data: {}, error: null });
    await montarConEntrada({ pathname: '/recuperar-contrasena', state: { correo: CORREO } });
    await escribirCorreo('otra@ejemplo.com');
    await enviarFormulario();
    expect(h.reset).toHaveBeenCalledWith('otra@ejemplo.com', expect.anything());
  });
});

describe('recuperar la contraseña: «Volver a ingresar» devuelve el correo', () => {
  it('desde el formulario: lleva a «Ingresar» con el correo que haya en el campo, en el state y no en la URL', async () => {
    await montarConEntrada({ pathname: '/recuperar-contrasena', state: { correo: CORREO } });
    await escribirCorreo(`  otra@ejemplo.com `);
    await tocar(enlaceVolver());
    expect(destino()).toEqual({ pathname: '/ingresar', search: '', hash: '', state: { correo: 'otra@ejemplo.com' } });
  });

  it('con el campo vacío no manda nada (state vacío)', async () => {
    await montarConEntrada('/recuperar-contrasena');
    await tocar(enlaceVolver());
    expect(destino().pathname).toBe('/ingresar');
    expect(destino().state).toBeNull();
  });

  it('con el campo de solo espacios tampoco', async () => {
    await montarConEntrada('/recuperar-contrasena');
    await escribirCorreo('   ');
    await tocar(enlaceVolver());
    expect(destino().state).toBeNull();
  });

  it('el enlace no lleva el correo en el href', async () => {
    await montarConEntrada('/recuperar-contrasena');
    await escribirCorreo(CORREO);
    expect(enlaceVolver().getAttribute('href')).toBe('/ingresar');
  });

  it('desde «Revisa tu correo» también lo devuelve', async () => {
    h.reset.mockResolvedValue({ data: {}, error: null });
    await montarConEntrada('/recuperar-contrasena');
    await escribirCorreo(CORREO);
    await enviarFormulario();
    expect(app.textContent).toContain('Revisa tu correo');
    expect(app.querySelector('input')).toBeNull();
    expect(enlaceVolver().getAttribute('href')).toBe('/ingresar');
    await tocar(enlaceVolver());
    expect(destino()).toEqual({ pathname: '/ingresar', search: '', hash: '', state: { correo: CORREO } });
  });

  it('desde «Revisa tu correo» con el correo precargado (sin haber tocado el campo)', async () => {
    h.reset.mockResolvedValue({ data: {}, error: null });
    await montarConEntrada({ pathname: '/recuperar-contrasena', state: { correo: CORREO } });
    await enviarFormulario();
    await tocar(enlaceVolver());
    expect(destino().state).toEqual({ correo: CORREO });
  });
});

describe('recuperar la contraseña: «usa el correo más nuevo»', () => {
  const AVISO =
    'Si pides el enlace otra vez, usa solo el correo más nuevo. En Gmail puede quedar escondido debajo del anterior: toca los tres puntitos (•••).';

  it('en «Revisa tu correo» agrega, VISIBLE, el párrafo con el texto exacto, después del mensaje de siempre', async () => {
    h.reset.mockResolvedValue({ data: {}, error: null });
    await pedirEnlace();
    const parrafos = [...app.querySelectorAll('p, div')].filter((el) => el.textContent === AVISO && el.children.length === 0);
    expect(parrafos).toHaveLength(1);
    const aviso = parrafos[0];
    expect(aviso.tagName).toBe('P');
    expect(aviso.className).not.toMatch(/sr-only|hidden/);
    expect(aviso.hasAttribute('aria-hidden')).toBe(false);
    // Va DESPUÉS del mensaje genérico, que no cambió.
    const texto = app.textContent ?? '';
    expect(texto.indexOf(MENSAJE)).toBeGreaterThan(-1);
    expect(texto.indexOf(AVISO)).toBeGreaterThan(texto.indexOf(MENSAJE));
  });

  it('el mensaje genérico NO cambia (sigue sin revelar si el correo tiene cuenta)', async () => {
    h.reset.mockResolvedValue({ data: {}, error: null });
    await pedirEnlace();
    expect(app.textContent).toContain(MENSAJE);
    // Es un elemento aparte, con SOLO el mensaje de siempre: el texto nuevo no se mezcla con él.
    expect([...app.querySelectorAll('div')].some((el) => el.children.length === 0 && el.textContent === MENSAJE)).toBe(true);
  });

  it('sale igual aunque el servidor diga que no hay cuenta (no sirve para averiguar qué correos existen)', async () => {
    h.reset.mockResolvedValue({ data: null, error: new AuthApiError('User not found', 400, 'user_not_found') });
    await pedirEnlace();
    expect(app.textContent).toContain(AVISO);
  });

  it('NO aparece en el formulario (antes de pedir el enlace)', () => {
    expect(app.textContent).not.toContain('correo más nuevo');
    expect(app.textContent).not.toContain('tres puntitos');
  });

  it('NO aparece cuando el pedido falla por falta de señal (no se mandó ningún correo)', async () => {
    h.reset.mockRejectedValue(new TypeError('Failed to fetch'));
    await pedirEnlace();
    expect(app.textContent).not.toContain('correo más nuevo');
  });

  it('habla en «tú» (nada de voseo)', () => {
    expect(AVISO).not.toMatch(/\b(pedí|usá|tocá)\b/);
  });
});
