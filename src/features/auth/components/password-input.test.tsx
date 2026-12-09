import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PasswordInput } from './password-input';

// El campo de contraseña: un BOTÓN DE TEXTO («Ver contraseña» / «Ocultar contraseña») debajo del campo (no encima ni adentro: no tapa
// lo que se escribe), de 48 px de alto como mínimo, que puede partir el texto en dos líneas sin cortarse a 320 px con la letra grande.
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

async function montar(ui: React.ReactElement) {
  await act(async () => root.render(ui));
}

const campo = () => app.querySelector<HTMLInputElement>('input')!;
const boton = () => app.querySelector<HTMLButtonElement>('button')!;
const clasesDe = (el: Element) => el.className.split(/\s+/);

async function clic(el: HTMLElement) {
  await act(async () => el.click());
}

function Controlado(props: Partial<React.ComponentProps<typeof PasswordInput>>) {
  const [valor, setValor] = useState('');
  return (
    <PasswordInput label="Contraseña" value={valor} onChange={setValor} autoComplete="current-password" {...props} />
  );
}

describe('PasswordInput: el botón de texto', () => {
  it('por defecto la contraseña arranca OCULTA y el botón dice «Ver contraseña»', async () => {
    await montar(<Controlado />);
    expect(campo().type).toBe('password');
    expect(boton().textContent).toBe('Ver contraseña');
    expect(boton().getAttribute('aria-pressed')).toBe('false');
  });

  it('al tocarlo se ve la contraseña, el botón pasa a «Ocultar contraseña» y `aria-pressed` pasa a true; al volver a tocarlo, vuelve', async () => {
    await montar(<Controlado />);
    await clic(boton());
    expect(campo().type).toBe('text');
    expect(boton().textContent).toBe('Ocultar contraseña');
    expect(boton().getAttribute('aria-pressed')).toBe('true');
    await clic(boton());
    expect(campo().type).toBe('password');
    expect(boton().textContent).toBe('Ver contraseña');
    expect(boton().getAttribute('aria-pressed')).toBe('false');
  });

  it('con `initialVisible` (contraseña nueva) arranca a la vista y el botón dice «Ocultar contraseña»', async () => {
    await montar(<Controlado initialVisible />);
    expect(campo().type).toBe('text');
    expect(boton().textContent).toBe('Ocultar contraseña');
    expect(boton().getAttribute('aria-pressed')).toBe('true');
  });

  it('`initialVisible` solo cuenta al montar: cambiarlo después no mueve la visibilidad', async () => {
    await montar(<Controlado initialVisible={false} />);
    await montar(<Controlado initialVisible />);
    expect(campo().type).toBe('password');
  });

  it('el nombre accesible del botón es su texto visible (sin un `aria-label` que lo pise: WCAG 2.5.3) y apunta al campo', async () => {
    await montar(<Controlado />);
    expect(boton().hasAttribute('aria-label')).toBe(false);
    expect(boton().getAttribute('aria-controls')).toBe(campo().id);
    expect(boton().getAttribute('type')).toBe('button');
  });

  it('el ícono es decorativo (aria-hidden) y cambia con el estado; el texto va después del ícono', async () => {
    await montar(<Controlado />);
    const icono = boton().querySelector('svg')!;
    expect(icono.getAttribute('aria-hidden')).toBe('true');
    const claseOculta = icono.getAttribute('class');
    await clic(boton());
    expect(boton().querySelector('svg')!.getAttribute('class')).not.toBe(claseOculta); // ojo / ojo tachado
    expect(boton().firstElementChild!.tagName.toLowerCase()).toBe('svg');
  });

  it('no envía el formulario al tocarlo (es type="button")', async () => {
    const enviar = vi.fn((event: Event) => event.preventDefault());
    await montar(
      <form onSubmit={enviar as unknown as React.FormEventHandler}>
        <Controlado />
      </form>,
    );
    await clic(boton());
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe('PasswordInput: tamaño y lugar del botón (a 320 px con la letra al 130 %)', () => {
  it('mide 48 px de alto como mínimo (min-h-12), con texto de 16 px (text-base)', async () => {
    await montar(<Controlado />);
    const clases = clasesDe(boton());
    expect(clases).toContain('min-h-12');
    expect(clases).toContain('text-base');
  });

  it('el texto puede partirse en dos líneas (whitespace-normal, no nowrap) y la altura crece (h-auto): no se corta', async () => {
    await montar(<Controlado />);
    const clases = clasesDe(boton());
    expect(clases).toContain('whitespace-normal');
    expect(clases).not.toContain('whitespace-nowrap');
    expect(clases).toContain('h-auto');
    expect(clases).not.toContain('h-12'); // una altura fija de 48 px cortaría el texto partido
    expect(clases).toContain('max-w-full');
  });

  it('va DEBAJO del campo, en su propia fila a la derecha, y no encima de él: no tapa lo que se escribe', async () => {
    await montar(<Controlado />);
    const fila = boton().parentElement!;
    expect(clasesDe(fila)).toContain('flex');
    expect(clasesDe(fila)).toContain('justify-end');
    expect(clasesDe(boton())).not.toContain('absolute');
    expect(clasesDe(campo())).not.toContain('pr-12'); // el campo ya no reserva lugar para un botón adentro
    expect(campo().compareDocumentPosition(boton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(campo().contains(boton())).toBe(false);
    expect(fila.contains(campo())).toBe(false);
  });

  it('la etiqueta va antes del campo y apunta a él', async () => {
    await montar(<Controlado label="Contraseña nueva" />);
    const etiqueta = app.querySelector('label')!;
    expect(etiqueta.textContent).toBe('Contraseña nueva');
    expect(etiqueta.getAttribute('for')).toBe(campo().id);
    expect(etiqueta.compareDocumentPosition(campo()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('respeta el `id` que le pasan', async () => {
    await montar(<Controlado id="clave-propia" />);
    expect(campo().id).toBe('clave-propia');
    expect(app.querySelector('label')!.getAttribute('for')).toBe('clave-propia');
    expect(boton().getAttribute('aria-controls')).toBe('clave-propia');
  });
});

describe('PasswordInput: el campo', () => {
  it('apaga la mayúscula inicial, la autocorrección y el corrector ortográfico', async () => {
    await montar(<Controlado />);
    expect(campo().getAttribute('autocapitalize')).toBe('none');
    expect(campo().getAttribute('autocorrect')).toBe('off');
    expect(campo().getAttribute('spellcheck')).toBe('false');
  });

  it('también cuando arranca visible (type="text")', async () => {
    await montar(<Controlado initialVisible />);
    expect(campo().type).toBe('text');
    expect(campo().getAttribute('autocapitalize')).toBe('none');
    expect(campo().getAttribute('autocorrect')).toBe('off');
    expect(campo().getAttribute('spellcheck')).toBe('false');
  });

  it.each(['current-password', 'new-password'] as const)('pasa `autocomplete="%s"` al campo', async (valor) => {
    await montar(<Controlado autoComplete={valor} />);
    expect(campo().getAttribute('autocomplete')).toBe(valor);
  });

  it('es obligatorio y avisa cada cambio con el texto nuevo', async () => {
    const alCambiar = vi.fn();
    await montar(<PasswordInput label="Contraseña" value="" onChange={alCambiar} autoComplete="current-password" />);
    expect(campo().required).toBe(true);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(campo(), 'ClaveDePrueba1');
      campo().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(alCambiar).toHaveBeenCalledWith('ClaveDePrueba1');
  });

  it('con `disabled` se apagan el campo Y el botón (no se puede cambiar la visibilidad en pleno envío)', async () => {
    await montar(<Controlado disabled />);
    expect(campo().disabled).toBe(true);
    expect(boton().disabled).toBe(true);
  });

  it('sin `disabled` los dos andan', async () => {
    await montar(<Controlado />);
    expect(campo().disabled).toBe(false);
    expect(boton().disabled).toBe(false);
  });
});

describe('PasswordInput: borde verde (`success`)', () => {
  it('sin `success` el borde es el de siempre (border-input)', async () => {
    await montar(<Controlado />);
    expect(clasesDe(campo())).toContain('border-input');
    expect(clasesDe(campo())).not.toContain('border-success');
  });

  it('con `success` el borde es verde y deja de ser el neutro (sin dos colores de borde peleando)', async () => {
    await montar(<Controlado success />);
    expect(clasesDe(campo())).toContain('border-success');
    expect(clasesDe(campo())).not.toContain('border-input');
  });

  it('el aro de foco sigue siendo el de siempre (el foco se ve igual con el borde verde)', async () => {
    await montar(<Controlado success />);
    expect(clasesDe(campo())).toContain('focus-visible:ring-ring');
  });
});

describe('PasswordInput: visibilidad compartida (`visibility`)', () => {
  it('manda sobre el estado propio: se ve lo que dice `visible` y el botón avisa con `toggle`', async () => {
    const toggle = vi.fn();
    await montar(
      <Controlado initialVisible={false} visibility={{ visible: true, toggle }} />,
    );
    expect(campo().type).toBe('text');
    expect(boton().textContent).toBe('Ocultar contraseña');
    expect(boton().getAttribute('aria-pressed')).toBe('true');
    await clic(boton());
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(campo().type).toBe('text'); // no se mueve solo: lo decide quien comparte el estado
  });

  it('con `visible: false` externo se ve oculta aunque `initialVisible` diga lo contrario', async () => {
    await montar(<Controlado initialVisible visibility={{ visible: false, toggle: () => {} }} />);
    expect(campo().type).toBe('password');
    expect(boton().textContent).toBe('Ver contraseña');
  });
});
