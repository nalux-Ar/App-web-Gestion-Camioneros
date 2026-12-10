import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router';
import { AuthApiError, type Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Restablecer la contraseña (paso 6, parte A de la tanda 4): la contraseña nueva se ve de entrada con «Repite la contraseña»,
// las dos se ponen en verde (con texto) cuando coinciden y cumplen los requisitos, «Cancelar y volver a ingresar» queda a 24 px
// de «Guardar contraseña», y al enviar los campos vuelven a type="password" para que el celular ofrezca guardarla.
const h = vi.hoisted(() => ({ updateUser: vi.fn(), signOut: vi.fn(), getSession: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { updateUser: h.updateUser, signOut: h.signOut, getSession: h.getSession } },
}));

import { AuthContext, type AuthContextValue } from '../auth-context';
import { isRecoveryPending, markRecoveryPending } from '@/lib/recovery-lock';
import { GENERIC_ERROR_MESSAGE, NETWORK_ERROR_MESSAGE } from '../auth-errors';
import { ResetPasswordPage } from './reset-password-page';

const CANCELAR_FALLO = 'No pudimos cancelar. Revisa tu conexión y prueba de nuevo.';

const CORREO = 'persona@ejemplo.com';
const CLAVE = 'ClaveDePrueba1';

let root: Root;
let app: HTMLElement;
// Rechazos de promesas que nadie atrapó durante la prueba: tiene que haber CERO (se revisa en afterEach).
let rechazosSinManejar: unknown[] = [];
const alRechazarSinManejar = (motivo: unknown) => {
  rechazosSinManejar.push(motivo);
};

function sesion(email: string | null = CORREO): Session {
  return { access_token: 'token-de-prueba', user: { id: 'usuario-de-prueba', email: email ?? undefined } } as unknown as Session;
}

function Sonda() {
  const location = useLocation();
  const tipo = useNavigationType();
  return <p data-testid="sonda">{`${location.pathname}|${tipo}`}</p>;
}

function Pantallas({ children }: { children: ReactNode }) {
  return (
    <Routes>
      <Route path="/restablecer-contrasena" element={children} />
      <Route path="*" element={<Sonda />} />
    </Routes>
  );
}

async function montar(ctx: Partial<AuthContextValue> = {}) {
  const valor: AuthContextValue = {
    session: sesion(),
    user: null,
    status: 'ready',
    signOut: vi.fn(),
    ...ctx,
  };
  await act(async () => {
    root.render(
      <AuthContext.Provider value={valor}>
        <MemoryRouter initialEntries={['/restablecer-contrasena']}>
          <Pantallas>
            <ResetPasswordPage />
          </Pantallas>
        </MemoryRouter>
      </AuthContext.Provider>,
    );
  });
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.updateUser.mockReset();
  h.signOut.mockReset();
  h.signOut.mockResolvedValue({ error: null });
  h.getSession.mockReset();
  h.getSession.mockResolvedValue({ data: { session: null }, error: null });
  rechazosSinManejar = [];
  process.on('unhandledRejection', alRechazarSinManejar);
  localStorage.clear();
  markRecoveryPending();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
});

afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
  localStorage.clear();
  // `unhandledRejection` se emite recién cuando se vacía la cola de microtareas: se espera un turno completo antes de mirar.
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  process.off('unhandledRejection', alRechazarSinManejar);
  expect(rechazosSinManejar).toEqual([]);
});

const campos = () => [...app.querySelectorAll<HTMLInputElement>('input[autocomplete="new-password"]')];
const nueva = () => campos()[0];
const repite = () => campos()[1];
const usuario = () => app.querySelector<HTMLInputElement>('input[autocomplete="username"]');
const botones = () => [...app.querySelectorAll<HTMLButtonElement>('button')];
const botonesDeVer = () => botones().filter((b) => /contraseña$/.test(b.textContent ?? '') && b.hasAttribute('aria-pressed'));
// Por tipo y por rótulo (no por el texto exacto): mientras guarda o cancela el rótulo pasa a «Guardando…» / «Cancelando…».
const guardar = () => app.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const cancelar = () => botones().find((b) => /Cancelar y volver a ingresar|Cancelando…/.test(b.textContent ?? ''))!;
const alerta = () => app.querySelector('[role="alert"]')?.textContent ?? null;
const sonda = () => app.querySelector('[data-testid="sonda"]')?.textContent ?? null;
const clases = (el: Element) => el.className.split(/\s+/);
const tiposDeLosCampos = () => campos().map((c) => c.type);
const regionDeCoincidencia = () => app.querySelector('[data-slot="password-match"]')!;
const mensajeDeCoincidencia = () => regionDeCoincidencia().textContent ?? '';

async function escribir(el: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, valor);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function llenar(a = CLAVE, b = a) {
  await escribir(nueva(), a);
  await escribir(repite(), b);
}
async function clic(el: HTMLElement) {
  await act(async () => el.click());
}
async function esperarUnTurno() {
  await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}
async function tocarCancelar() {
  await clic(cancelar());
  await esperarUnTurno();
  await esperarUnTurno();
}
async function enviar() {
  await act(async () => {
    app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}

describe('Restablecer: antes de mostrar el formulario', () => {
  it('mientras se comprueba el enlace: «Comprobando el enlace…» y ningún campo', async () => {
    await montar({ status: 'loading', session: null });
    expect(app.textContent).toContain('Comprobando el enlace…');
    expect(campos()).toHaveLength(0);
    expect(app.querySelector('form')).toBeNull();
  });

  it('sin sesión (enlace vencido, ya usado o abierto a mano): el mismo mensaje y un enlace para pedir otro; sin campos', async () => {
    await montar({ session: null });
    expect(app.textContent).toContain('El enlace venció o ya se usó');
    expect(app.textContent).toContain('Pide un enlace nuevo para elegir tu contraseña.');
    const enlace = app.querySelector('a')!;
    expect(enlace.textContent).toBe('Pedir un enlace nuevo');
    expect(enlace.getAttribute('href')).toBe('/recuperar-contrasena');
    expect(campos()).toHaveLength(0);
    expect(usuario()).toBeNull();
    expect(app.querySelector('form')).toBeNull();
  });
});

describe('Restablecer: «usa el correo más nuevo»', () => {
  const AVISO = 'Si pediste más de un enlace, usa el correo más nuevo.';

  it('en la tarjeta de enlace vencido o ya usado agrega el texto exacto, sin cambiar lo demás', async () => {
    await montar({ session: null });
    const parrafos = [...app.querySelectorAll('p')].filter((p) => p.textContent === AVISO);
    expect(parrafos).toHaveLength(1);
    expect(parrafos[0].className).not.toMatch(/sr-only|hidden/);
    expect(app.textContent).toContain('El enlace venció o ya se usó');
    expect(app.textContent).toContain('Pide un enlace nuevo para elegir tu contraseña.');
    expect(app.querySelector('a')!.textContent).toBe('Pedir un enlace nuevo');
    expect(app.querySelector('a')!.getAttribute('href')).toBe('/recuperar-contrasena');
  });

  it('NO aparece mientras se comprueba el enlace', async () => {
    await montar({ status: 'loading', session: null });
    expect(app.textContent).not.toContain('correo más nuevo');
  });

  it('NO aparece en el formulario con sesión', async () => {
    await montar();
    expect(app.textContent).not.toContain('correo más nuevo');
  });

  it('habla en «tú» (nada de voseo)', () => {
    for (const voseo of ['pedí', 'usá']) expect(AVISO).not.toContain(voseo);
  });
});

describe('Restablecer: con sesión', () => {
  it('dice de QUÉ cuenta es la contraseña (el correo completo) y cita el botón por su nombre exacto', async () => {
    await montar();
    expect(app.textContent).toContain('Elige tu nueva contraseña');
    expect(app.querySelector('strong')!.textContent).toBe(CORREO);
    expect(app.textContent).toContain('Si no es tu cuenta, presiona «Cancelar y volver a ingresar».');
    expect(app.textContent).toContain(`«${cancelar().textContent}»`);
  });

  it('sin correo en la sesión igual muestra el aviso (y cita el mismo botón) y no pone el campo de usuario', async () => {
    await montar({ session: sesion(null) });
    expect(app.querySelector('strong')).toBeNull();
    expect(app.textContent).toContain('Vas a elegir la contraseña de esta cuenta. Si no es tu cuenta, presiona «Cancelar y volver a ingresar».');
    expect(usuario()).toBeNull();
    expect(campos()).toHaveLength(2);
  });

  it('tiene los dos campos: «Contraseña nueva» y «Repite la contraseña» (la repetición SE QUEDA)', async () => {
    await montar();
    expect([...app.querySelectorAll('label')].map((l) => l.textContent)).toEqual(['Contraseña nueva', 'Repite la contraseña']);
    expect(campos()).toHaveLength(2);
    for (const campo of campos()) expect(campo.required).toBe(true);
  });

  it('la lista de requisitos va entre los dos campos', async () => {
    await montar();
    const lista = app.querySelector('ul')!;
    expect(nueva().compareDocumentPosition(lista) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lista.compareDocumentPosition(repite()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lista.textContent).toContain('al menos 8 caracteres');
  });

  it('los dos campos llevan sin mayúscula inicial, sin autocorrección y sin corrector ortográfico', async () => {
    await montar();
    for (const campo of campos()) {
      expect(campo.getAttribute('autocapitalize')).toBe('none');
      expect(campo.getAttribute('autocorrect')).toBe('off');
      expect(campo.getAttribute('spellcheck')).toBe('false');
    }
  });
});

describe('Restablecer: ver / ocultar', () => {
  it('la contraseña nueva se ve DE ENTRADA y los dos botones arrancan diciendo «Ocultar contraseña»', async () => {
    await montar();
    expect(tiposDeLosCampos()).toEqual(['text', 'text']);
    expect(botonesDeVer().map((b) => b.textContent)).toEqual(['Ocultar contraseña', 'Ocultar contraseña']);
    expect(botonesDeVer().map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'true']);
  });

  it('tocar el botón de cualquiera de los dos oculta AMBOS (es el mismo secreto), y volver a tocarlo los muestra', async () => {
    await montar();
    await clic(botonesDeVer()[0]);
    expect(tiposDeLosCampos()).toEqual(['password', 'password']);
    expect(botonesDeVer().map((b) => b.textContent)).toEqual(['Ver contraseña', 'Ver contraseña']);
    expect(botonesDeVer().map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false']);
    await clic(botonesDeVer()[1]);
    expect(tiposDeLosCampos()).toEqual(['text', 'text']);
  });

  it('cada botón mide 48 px como mínimo y puede partir el texto sin cortarse', async () => {
    await montar();
    for (const boton of botonesDeVer()) {
      expect(clases(boton)).toContain('min-h-12');
      expect(clases(boton)).toContain('whitespace-normal');
    }
  });
});

describe('Restablecer: «Repite la contraseña», coincidencia y verde', () => {
  it('coinciden y cumplen los requisitos: los DOS campos en verde y el texto «Las contraseñas coinciden» con ícono', async () => {
    await montar();
    await llenar();
    expect(campos().map((c) => clases(c).includes('border-success'))).toEqual([true, true]);
    expect(mensajeDeCoincidencia()).toBe('Las contraseñas coinciden');
    const texto = regionDeCoincidencia().querySelector('p')!;
    expect(texto.querySelector('svg')).not.toBeNull();
    expect(clases(texto)).toContain('text-success-text');
  });

  it('el aviso va debajo del segundo campo (y su botón), antes de los botones de guardar', async () => {
    await montar();
    await llenar();
    const aviso = regionDeCoincidencia();
    expect(repite().compareDocumentPosition(aviso) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(aviso.compareDocumentPosition(guardar()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('con el segundo campo vacío no hay verde ni mensaje', async () => {
    await montar();
    await escribir(nueva(), CLAVE);
    expect(campos().some((c) => clases(c).includes('border-success'))).toBe(false);
    expect(mensajeDeCoincidencia()).toBe('');
  });

  it('el segundo campo tiene texto y NO coincide: «Las contraseñas no coinciden.» en vivo, sin verde', async () => {
    await montar();
    await llenar(CLAVE, 'ClaveDePrueba');
    expect(mensajeDeCoincidencia()).toBe('Las contraseñas no coinciden.');
    expect(clases(regionDeCoincidencia().querySelector('p')!)).toContain('text-destructive-text');
    expect(campos().some((c) => clases(c).includes('border-success'))).toBe(false);
  });

  it('el mensaje de «no coinciden» aparece apenas se escribe la primera letra del segundo campo (no espera al envío)', async () => {
    await montar();
    await escribir(nueva(), CLAVE);
    await escribir(repite(), 'C');
    expect(mensajeDeCoincidencia()).toBe('Las contraseñas no coinciden.');
    expect(alerta()).toBeNull(); // todavía no se envió nada
  });

  it('pasa de «no coinciden» a verde cuando termina de escribir la misma contraseña, y vuelve a «no coinciden» si la cambia', async () => {
    await montar();
    await llenar(CLAVE, 'ClaveDePrueba');
    await escribir(repite(), CLAVE);
    expect(mensajeDeCoincidencia()).toBe('Las contraseñas coinciden');
    await escribir(nueva(), `${CLAVE}2`);
    expect(mensajeDeCoincidencia()).toBe('Las contraseñas no coinciden.');
    expect(campos().some((c) => clases(c).includes('border-success'))).toBe(false);
  });

  it('coinciden pero NO cumplen los requisitos: estado neutro (ni verde ni mensaje)', async () => {
    await montar();
    await llenar('abc', 'abc');
    expect(campos().some((c) => clases(c).includes('border-success'))).toBe(false);
    expect(mensajeDeCoincidencia()).toBe('');
    expect(clases(nueva())).toContain('border-input');
  });

  it('los colores de los campos salen de tokens (nada de colores sueltos): border-success / border-input', async () => {
    await montar();
    await llenar();
    for (const campo of campos()) expect(campo.className).not.toMatch(/#[0-9a-f]{3,8}|green-|emerald-/i);
  });
});

describe('Restablecer: validaciones al enviar', () => {
  it('contraseña que no cumple los requisitos: avisa y NO llama a updateUser', async () => {
    await montar();
    await llenar('abc', 'abc');
    await enviar();
    expect(alerta()).toBe('Completa los requisitos de la contraseña.');
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it('no coinciden: avisa en la alerta y NO llama a updateUser', async () => {
    await montar();
    await llenar(CLAVE, `${CLAVE}x`);
    await enviar();
    expect(alerta()).toBe('Las contraseñas no coinciden.');
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it('una validación que falla no mueve la visibilidad (todavía no se envió nada)', async () => {
    await montar();
    await llenar('abc', 'abc');
    await enviar();
    expect(tiposDeLosCampos()).toEqual(['text', 'text']);
    expect(isRecoveryPending()).toBe(true);
  });

  it('la alerta se limpia al volver a enviar', async () => {
    await montar();
    await llenar('abc', 'abc');
    await enviar();
    expect(alerta()).not.toBeNull();
    h.updateUser.mockResolvedValue({ data: {}, error: null });
    await llenar();
    await enviar();
    expect(alerta()).toBeNull();
  });
});

describe('Restablecer: guardar la contraseña nueva', () => {
  it('éxito: llama a updateUser con la contraseña, marca que la recuperación terminó y va a la app (reemplazando la entrada)', async () => {
    h.updateUser.mockResolvedValue({ data: {}, error: null });
    await montar();
    await llenar();
    expect(isRecoveryPending()).toBe(true);
    await enviar();
    expect(h.updateUser).toHaveBeenCalledTimes(1);
    expect(h.updateUser).toHaveBeenCalledWith({ password: CLAVE });
    expect(isRecoveryPending()).toBe(false);
    expect(sonda()).toBe('/|REPLACE');
  });

  it('no se manda el correo ni la repetición: solo { password }', async () => {
    h.updateUser.mockResolvedValue({ data: {}, error: null });
    await montar();
    await llenar();
    await enviar();
    expect(Object.keys(h.updateUser.mock.calls[0][0])).toEqual(['password']);
  });

  it('error `same_password`: lo muestra traducido (no el texto crudo), no termina la recuperación y no navega', async () => {
    h.updateUser.mockResolvedValue({ data: null, error: new AuthApiError('New password should be different', 422, 'same_password') });
    await montar();
    await llenar();
    await enviar();
    expect(alerta()).toBe('La contraseña nueva tiene que ser distinta de la que ya tenías.');
    expect(app.textContent).not.toContain('New password should be different');
    expect(isRecoveryPending()).toBe(true);
    expect(sonda()).toBeNull();
    expect(app.querySelector('form')).not.toBeNull();
  });

  it('error `weak_password` y error sin señal: cada uno con su texto', async () => {
    h.updateUser.mockResolvedValue({ data: null, error: new AuthApiError('Password is too weak', 422, 'weak_password') });
    await montar();
    await llenar();
    await enviar();
    expect(alerta()).toBe('La contraseña es muy débil. Usa al menos 8 caracteres, con una letra y un número.');
    h.updateUser.mockResolvedValue({ data: null, error: new AuthApiError('boom', 500, 'unexpected_failure') });
    await enviar();
    expect(alerta()).toBe('El servicio no está disponible en este momento. Prueba de nuevo en un rato.');
    expect(isRecoveryPending()).toBe(true);
  });

  it('tras un error lo escrito sigue ahí y los campos se pueden volver a usar', async () => {
    h.updateUser.mockResolvedValue({ data: null, error: new AuthApiError('x', 422, 'same_password') });
    await montar();
    await llenar();
    await enviar();
    expect(nueva().value).toBe(CLAVE);
    expect(repite().value).toBe(CLAVE);
    expect(campos().every((c) => !c.disabled)).toBe(true);
    expect(guardar().disabled).toBe(false);
    expect(cancelar().disabled).toBe(false);
  });

  it('mientras guarda: «Guardando…», todo apagado, y un segundo envío no repite el pedido', async () => {
    let resolver: (valor: unknown) => void = () => {};
    h.updateUser.mockReturnValue(new Promise((r) => (resolver = r)));
    await montar();
    await llenar();
    await act(async () => {
      app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(guardar().textContent).toContain('Guardando…');
    expect(guardar().disabled).toBe(true);
    expect(cancelar().disabled).toBe(true);
    expect(campos().every((c) => c.disabled)).toBe(true);
    expect(botonesDeVer().every((b) => b.disabled)).toBe(true);
    await enviar();
    expect(h.updateUser).toHaveBeenCalledTimes(1);
    await act(async () => resolver({ data: {}, error: null }));
  });
});

describe('Restablecer: al enviar los campos vuelven a type="password" (para que el celular ofrezca guardarla)', () => {
  it('cuando se llama a updateUser los dos campos YA son type="password" en el DOM (estaban a la vista)', async () => {
    let tiposAlLlamar: string[] = [];
    h.updateUser.mockImplementation(() => {
      tiposAlLlamar = tiposDeLosCampos();
      return Promise.resolve({ data: {}, error: null });
    });
    await montar();
    await llenar();
    expect(tiposDeLosCampos()).toEqual(['text', 'text']);
    await enviar();
    expect(tiposAlLlamar).toEqual(['password', 'password']);
  });

  it('si el envío falla, se restaura la visibilidad que tenían: a la vista → a la vista', async () => {
    h.updateUser.mockResolvedValue({ data: null, error: new AuthApiError('x', 422, 'same_password') });
    await montar();
    await llenar();
    await enviar();
    expect(tiposDeLosCampos()).toEqual(['text', 'text']);
    expect(botonesDeVer().map((b) => b.textContent)).toEqual(['Ocultar contraseña', 'Ocultar contraseña']);
  });

  it('…y si las había ocultado a mano antes de enviar, siguen ocultas (no las muestra de golpe)', async () => {
    h.updateUser.mockResolvedValue({ data: null, error: new AuthApiError('x', 422, 'same_password') });
    await montar();
    await llenar();
    await clic(botonesDeVer()[0]);
    expect(tiposDeLosCampos()).toEqual(['password', 'password']);
    await enviar();
    expect(tiposDeLosCampos()).toEqual(['password', 'password']);
    expect(botonesDeVer().map((b) => b.textContent)).toEqual(['Ver contraseña', 'Ver contraseña']);
  });

  it('mientras el pedido está en curso los campos siguen siendo type="password"', async () => {
    let resolver: (valor: unknown) => void = () => {};
    h.updateUser.mockReturnValue(new Promise((r) => (resolver = r)));
    await montar();
    await llenar();
    await act(async () => {
      app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(tiposDeLosCampos()).toEqual(['password', 'password']);
    await act(async () => resolver({ data: null, error: new AuthApiError('x', 422, 'same_password') }));
    expect(tiposDeLosCampos()).toEqual(['text', 'text']);
  });
});

describe('Restablecer: el campo de usuario para el administrador de contraseñas', () => {
  it('es un campo de correo con el correo de la sesión, `username`, de solo lectura, fuera del orden del teclado y escondido del lector', async () => {
    await montar();
    const campo = usuario()!;
    expect(campo.type).toBe('email');
    expect(campo.value).toBe(CORREO);
    expect(campo.getAttribute('autocomplete')).toBe('username');
    expect(campo.readOnly).toBe(true);
    expect(campo.tabIndex).toBe(-1);
    expect(campo.getAttribute('aria-hidden')).toBe('true');
  });

  it('está DENTRO del formulario y ANTES de los campos de contraseña (así el navegador lo toma como el usuario)', async () => {
    await montar();
    const formulario = app.querySelector('form')!;
    expect(formulario.contains(usuario())).toBe(true);
    expect(usuario()!.compareDocumentPosition(nueva()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('queda fuera de la vista pero NO oculto de verdad: sin `hidden`, sin display:none, sin type="hidden"', async () => {
    await montar();
    const campo = usuario()!;
    expect(clases(campo)).toContain('sr-only');
    expect(campo.hasAttribute('hidden')).toBe(false);
    expect(campo.type).not.toBe('hidden');
    expect(campo.className).not.toMatch(/\b(hidden|invisible)\b/);
    expect(campo.style.display).toBe('');
    expect(campo.closest('[hidden]')).toBeNull();
  });

  it('no suma un hueco arriba del primer aviso: está afuera de la zona con `space-y`', async () => {
    await montar();
    expect(usuario()!.closest('[data-slot="card-content"]')).toBeNull();
  });

  it('no cuenta como campo de contraseña ni se manda: updateUser solo recibe la contraseña', async () => {
    h.updateUser.mockResolvedValue({ data: {}, error: null });
    await montar();
    await llenar();
    await enviar();
    expect(JSON.stringify(h.updateUser.mock.calls)).not.toContain(CORREO);
  });
});

describe('Restablecer: «Cancelar y volver a ingresar»', () => {
  it('es un botón de contorno (no ghost), con el rótulo nuevo, que se puede partir en dos líneas y mide 48 px como mínimo', async () => {
    await montar();
    expect(cancelar().textContent).toBe('Cancelar y volver a ingresar');
    expect(botones().some((b) => b.textContent === 'Cancelar')).toBe(false);
    const c = clases(cancelar());
    expect(c).toContain('border');
    expect(c).toContain('border-input');
    expect(c).toContain('bg-background');
    expect(c).not.toContain('bg-primary');
    expect(c).toContain('min-h-12');
    expect(c).toContain('whitespace-normal');
    expect(c).not.toContain('whitespace-nowrap');
    expect(c).toContain('h-auto');
    expect(c).toContain('w-full');
    expect(cancelar().type).toBe('button');
  });

  it('va DESPUÉS de «Guardar contraseña» y separado 24 px (gap-6) en la misma columna', async () => {
    await montar();
    const pie = guardar().parentElement!;
    expect(cancelar().parentElement).toBe(pie);
    expect([...pie.children]).toEqual([guardar(), cancelar()]);
    expect(clases(pie)).toContain('flex-col');
    expect(clases(pie)).toContain('gap-6'); // 1,5 rem = 24 px
    expect(clases(pie)).not.toContain('gap-3');
    expect(clases(pie)).not.toContain('gap-4');
    // el orden que se VE es el del código: nada de `order-*` ni de columna invertida (el DOM solo no alcanza para saberlo)
    expect(clases(pie)).not.toContain('flex-col-reverse');
    for (const boton of [guardar(), cancelar()]) expect(clases(boton).some((c) => /^order-/.test(c))).toBe(false);
  });

  it('«Guardar contraseña» es el botón principal (relleno), de tamaño grande', async () => {
    await montar();
    expect(guardar().type).toBe('submit');
    expect(clases(guardar())).toContain('bg-primary');
    expect(clases(guardar())).toContain('h-14');
  });

  it('al tocarlo: cierra la sesión SOLO en este navegador, termina la recuperación y vuelve a «Ingresar» reemplazando la entrada', async () => {
    await montar();
    await tocarCancelar();
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(isRecoveryPending()).toBe(false);
    expect(sonda()).toBe('/ingresar|REPLACE');
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it('si signOut sale bien NO se mira getSession (no hace falta comprobar nada)', async () => {
    await montar();
    await tocarCancelar();
    expect(h.getSession).not.toHaveBeenCalled();
    expect(sonda()).toBe('/ingresar|REPLACE');
  });

  it('si signOut devuelve un error pero getSession CONFIRMA que no queda sesión, se da por cerrada: termina la recuperación y vuelve a «Ingresar»', async () => {
    h.signOut.mockResolvedValue({ error: new AuthApiError('x', 500, 'unexpected_failure') });
    h.getSession.mockResolvedValue({ data: { session: null }, error: null });
    await montar();
    await tocarCancelar();
    expect(h.getSession).toHaveBeenCalledTimes(1);
    expect(isRecoveryPending()).toBe(false);
    expect(sonda()).toBe('/ingresar|REPLACE');
    expect(alerta()).toBeNull();
  });

  it('mientras se cancela dice «Cancelando…» y todo queda apagado', async () => {
    let resolver: (valor: unknown) => void = () => {};
    h.signOut.mockReturnValue(new Promise((r) => (resolver = r)));
    await montar();
    await clic(cancelar());
    expect(cancelar().textContent).toContain('Cancelando…');
    expect(cancelar().disabled).toBe(true);
    expect(guardar().disabled).toBe(true);
    expect(campos().every((c) => c.disabled)).toBe(true);
    await act(async () => resolver({ error: null }));
    expect(sonda()).toBe('/ingresar|REPLACE');
  });

  it('un segundo toque mientras cancela no repite el cierre de sesión', async () => {
    let resolver: (valor: unknown) => void = () => {};
    h.signOut.mockReturnValue(new Promise((r) => (resolver = r)));
    await montar();
    await clic(cancelar());
    await clic(cancelar());
    expect(h.signOut).toHaveBeenCalledTimes(1);
    await act(async () => resolver({ error: null }));
  });
});

// Cancelar cuando el cierre de sesión FALLA: un error cuenta como «sigue adentro» salvo que `getSession` confirme lo contrario (sin
// error y sin sesión). Si la sesión de recuperación sigue viva, volver a «Ingresar» sería mentira (rebotaría a la app y la persona
// quedaría adentro sin haber elegido contraseña): se avisa, el marcador de recuperación NO se limpia y se puede reintentar.
const SESION_VIVA = { data: { session: { access_token: 'token-de-prueba' } }, error: null };
const SIGNOUT_CON_ERROR = { error: new AuthApiError('x', 500, 'unexpected_failure') };

function comprobarQuedoEnLaPantalla() {
  expect(alerta()).toBe(CANCELAR_FALLO);
  expect(isRecoveryPending()).toBe(true);
  expect(sonda()).toBeNull();
  expect(app.querySelector('form')).not.toBeNull();
  // todo activo otra vez para reintentar
  expect(cancelar().textContent).toBe('Cancelar y volver a ingresar');
  expect(cancelar().disabled).toBe(false);
  expect(guardar().disabled).toBe(false);
  expect(campos().every((c) => !c.disabled)).toBe(true);
  expect(botonesDeVer().every((b) => !b.disabled)).toBe(true);
}

describe('Restablecer: cancelar cuando el cierre de sesión falla', () => {
  it('(a) signOut devuelve error y getSession dice que la sesión sigue viva: avisa, no navega, no limpia el marcador y deja reintentar', async () => {
    h.signOut.mockResolvedValue(SIGNOUT_CON_ERROR);
    h.getSession.mockResolvedValue(SESION_VIVA);
    await montar();
    await tocarCancelar();
    expect(h.getSession).toHaveBeenCalledTimes(1);
    comprobarQuedoEnLaPantalla();
  });

  it('(a) …y un segundo toque que ahora SÍ cierra termina bien: limpia el marcador, va a «Ingresar» y no queda el aviso', async () => {
    h.signOut.mockResolvedValueOnce(SIGNOUT_CON_ERROR);
    h.getSession.mockResolvedValue(SESION_VIVA);
    await montar();
    await tocarCancelar();
    comprobarQuedoEnLaPantalla();
    h.signOut.mockResolvedValue({ error: null });
    await tocarCancelar();
    expect(h.signOut).toHaveBeenCalledTimes(2);
    expect(h.signOut).toHaveBeenLastCalledWith({ scope: 'local' });
    expect(h.getSession).toHaveBeenCalledTimes(1); // el segundo cierre salió bien: no hubo que comprobar
    expect(isRecoveryPending()).toBe(false);
    expect(sonda()).toBe('/ingresar|REPLACE');
  });

  it('(b) signOut devuelve error y getSession devuelve un error (aunque diga «sin sesión»): no se puede confirmar, cuenta como «sigue adentro»', async () => {
    h.signOut.mockResolvedValue(SIGNOUT_CON_ERROR);
    h.getSession.mockResolvedValue({ data: { session: null }, error: new AuthApiError('x', 500, 'unexpected_failure') });
    await montar();
    await tocarCancelar();
    expect(h.getSession).toHaveBeenCalledTimes(1);
    comprobarQuedoEnLaPantalla();
  });

  it('(b) getSession con error Y con sesión viva también es «sigue adentro»', async () => {
    h.signOut.mockResolvedValue(SIGNOUT_CON_ERROR);
    h.getSession.mockResolvedValue({ ...SESION_VIVA, error: new AuthApiError('x', 500, 'unexpected_failure') });
    await montar();
    await tocarCancelar();
    comprobarQuedoEnLaPantalla();
  });

  it('(c) signOut RECHAZA y getSession confirma que no hay sesión ni error: se da por cerrada y vuelve a «Ingresar»', async () => {
    h.signOut.mockRejectedValue(new TypeError('Failed to fetch'));
    h.getSession.mockResolvedValue({ data: { session: null }, error: null });
    await montar();
    await tocarCancelar();
    expect(h.getSession).toHaveBeenCalledTimes(1);
    expect(isRecoveryPending()).toBe(false);
    expect(sonda()).toBe('/ingresar|REPLACE');
    expect(alerta()).toBeNull();
  });

  it('(c) signOut rechaza y getSession dice que la sesión sigue viva: no se cierra', async () => {
    h.signOut.mockRejectedValue(new TypeError('Failed to fetch'));
    h.getSession.mockResolvedValue(SESION_VIVA);
    await montar();
    await tocarCancelar();
    comprobarQuedoEnLaPantalla();
  });

  it('(d) signOut rechaza y getSession también rechaza: avisa, marcador intacto, no navega y no queda ningún rechazo sin manejar', async () => {
    h.signOut.mockRejectedValue(new TypeError('Failed to fetch'));
    h.getSession.mockRejectedValue(new TypeError('Failed to fetch'));
    await montar();
    await tocarCancelar();
    expect(h.getSession).toHaveBeenCalledTimes(1);
    comprobarQuedoEnLaPantalla();
    // (afterEach exige que no haya rechazos sin manejar)
  });

  it('(d) signOut devuelve error y getSession rechaza: también «sigue adentro»', async () => {
    h.signOut.mockResolvedValue(SIGNOUT_CON_ERROR);
    h.getSession.mockRejectedValue(new Error('boom'));
    await montar();
    await tocarCancelar();
    comprobarQuedoEnLaPantalla();
  });

  it('el aviso es un mensaje propio de la pantalla (no el texto crudo del servidor) y usa «tú»', async () => {
    h.signOut.mockResolvedValue({ error: new AuthApiError('Texto crudo del servidor', 500, 'unexpected_failure') });
    h.getSession.mockResolvedValue(SESION_VIVA);
    await montar();
    await tocarCancelar();
    expect(alerta()).toBe('No pudimos cancelar. Revisa tu conexión y prueba de nuevo.');
    expect(app.textContent).not.toContain('Texto crudo del servidor');
    expect(alerta()).not.toMatch(/revisá|probá|tenés/i);
  });

  it('(g) el aviso NO queda pegado al volver a intentar: desaparece apenas empieza el nuevo intento y vuelve si falla otra vez (uno solo)', async () => {
    h.signOut.mockResolvedValue(SIGNOUT_CON_ERROR);
    h.getSession.mockResolvedValue(SESION_VIVA);
    await montar();
    await tocarCancelar();
    expect(alerta()).toBe(CANCELAR_FALLO);

    let resolver: (valor: unknown) => void = () => {};
    h.signOut.mockReturnValue(new Promise((r) => (resolver = r)));
    await clic(cancelar());
    expect(cancelar().textContent).toContain('Cancelando…');
    expect(alerta()).toBeNull(); // mientras reintenta no se ve el aviso viejo
    await act(async () => resolver(SIGNOUT_CON_ERROR));
    await esperarUnTurno();
    expect(app.querySelectorAll('[role="alert"]')).toHaveLength(1);
    comprobarQuedoEnLaPantalla();
  });

  it('(g) …y si el reintento cierra bien, no queda el aviso', async () => {
    h.signOut.mockResolvedValueOnce(SIGNOUT_CON_ERROR);
    h.getSession.mockResolvedValue(SESION_VIVA);
    await montar();
    await tocarCancelar();
    expect(alerta()).toBe(CANCELAR_FALLO);
    h.signOut.mockResolvedValue({ error: null });
    await tocarCancelar();
    expect(alerta()).toBeNull();
    expect(sonda()).toBe('/ingresar|REPLACE');
  });

  it('tras el fallo se puede seguir con «Guardar contraseña»: el aviso de cancelar se reemplaza por lo que pase al guardar', async () => {
    h.signOut.mockResolvedValue(SIGNOUT_CON_ERROR);
    h.getSession.mockResolvedValue(SESION_VIVA);
    h.updateUser.mockResolvedValue({ data: {}, error: null });
    await montar();
    await tocarCancelar();
    expect(alerta()).toBe(CANCELAR_FALLO);
    await llenar();
    await enviar();
    expect(h.updateUser).toHaveBeenCalledWith({ password: CLAVE });
    expect(sonda()).toBe('/|REPLACE');
    expect(isRecoveryPending()).toBe(false);
  });
});

// `updateUser` normalmente devuelve `{ error }`, pero si RECHAZA (red cortada, respuesta rota) la pantalla no puede quedar en
// «Guardando…» para siempre ni dejar un rechazo sin manejar.
describe('Restablecer: guardar cuando updateUser RECHAZA', () => {
  it('(f) muestra el mensaje de mapAuthError (genérico), reactiva botones y campos, y no termina la recuperación ni navega', async () => {
    h.updateUser.mockRejectedValue(new Error('boom'));
    await montar();
    await llenar();
    await enviar();
    expect(alerta()).toBe(GENERIC_ERROR_MESSAGE);
    expect(app.textContent).not.toContain('boom');
    expect(guardar().textContent).toBe('Guardar contraseña'); // ya no dice «Guardando…»
    expect(guardar().disabled).toBe(false);
    expect(cancelar().disabled).toBe(false);
    expect(campos().every((c) => !c.disabled)).toBe(true);
    expect(botonesDeVer().every((b) => !b.disabled)).toBe(true);
    expect(isRecoveryPending()).toBe(true);
    expect(sonda()).toBeNull();
    expect(nueva().value).toBe(CLAVE);
    expect(repite().value).toBe(CLAVE);
  });

  it('(f) si la causa es la red (TypeError de fetch), el texto de «sin señal»', async () => {
    h.updateUser.mockRejectedValue(new TypeError('Failed to fetch'));
    await montar();
    await llenar();
    await enviar();
    expect(alerta()).toBe(NETWORK_ERROR_MESSAGE);
  });

  it('(f) se restaura la visibilidad previa: a la vista → vuelve a la vista', async () => {
    h.updateUser.mockRejectedValue(new Error('boom'));
    await montar();
    await llenar();
    expect(tiposDeLosCampos()).toEqual(['text', 'text']);
    await enviar();
    expect(tiposDeLosCampos()).toEqual(['text', 'text']);
    expect(botonesDeVer().map((b) => b.textContent)).toEqual(['Ocultar contraseña', 'Ocultar contraseña']);
  });

  it('(f) …y si las había ocultado a mano, siguen ocultas', async () => {
    h.updateUser.mockRejectedValue(new Error('boom'));
    await montar();
    await llenar();
    await clic(botonesDeVer()[0]);
    await enviar();
    expect(tiposDeLosCampos()).toEqual(['password', 'password']);
  });

  it('(f) mientras el pedido está en curso los campos son type="password" (antes de que rechace)', async () => {
    let rechazar: (motivo: unknown) => void = () => {};
    h.updateUser.mockReturnValue(new Promise((_, r) => (rechazar = r)));
    await montar();
    await llenar();
    await act(async () => {
      app.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(tiposDeLosCampos()).toEqual(['password', 'password']);
    expect(guardar().textContent).toContain('Guardando…');
    await act(async () => rechazar(new Error('boom')));
    await esperarUnTurno();
    expect(tiposDeLosCampos()).toEqual(['text', 'text']);
    expect(guardar().textContent).toBe('Guardar contraseña');
  });

  it('(f) después del rechazo se puede reintentar y, si ahora sale bien, termina la recuperación y navega', async () => {
    h.updateUser.mockRejectedValueOnce(new Error('boom'));
    await montar();
    await llenar();
    await enviar();
    expect(alerta()).toBe(GENERIC_ERROR_MESSAGE);
    h.updateUser.mockResolvedValue({ data: {}, error: null });
    await enviar();
    expect(h.updateUser).toHaveBeenCalledTimes(2);
    expect(alerta()).toBeNull();
    expect(isRecoveryPending()).toBe(false);
    expect(sonda()).toBe('/|REPLACE');
  });
});
