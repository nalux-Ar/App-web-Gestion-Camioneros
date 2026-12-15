import { act, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SoloLecturaContext } from './solo-lectura';
import { CamposSoloParaVer, PanelSoloParaMirar, SoloSiPuedeCargar } from './solo-lectura-ui';

// `SoloSiPuedeCargar` con una pantalla de mentira que cuenta cuántas veces se montó y pide algo «a la base» al montarse: con la cuenta
// «solo para mirar» ni se monta (ni pide nada); si la cuenta paga, vuelve sola sobre el mismo árbol.
let montajes = 0;
let pedidos = 0;
const BORRADOR = 'elan:borrador:prueba';

function Pantalla() {
  useEffect(() => {
    montajes += 1;
    pedidos += 1;
  }, []);
  return <input id="campo" defaultValue="" />;
}

let root: Root;
let container: HTMLDivElement;

function Arbol({ soloLectura, children }: { soloLectura: boolean; children?: ReactNode }) {
  return (
    <MemoryRouter>
      <SoloLecturaContext.Provider value={soloLectura}>
        <SoloSiPuedeCargar>{children ?? <Pantalla />}</SoloSiPuedeCargar>
      </SoloLecturaContext.Provider>
    </MemoryRouter>
  );
}
async function dibujar(soloLectura: boolean) {
  await act(async () => {
    root.render(<Arbol soloLectura={soloLectura} />);
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  montajes = 0;
  pedidos = 0;
  localStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('SoloSiPuedeCargar', () => {
  it('con la cuenta al día muestra la pantalla y ningún panel', async () => {
    await dibujar(false);
    expect(container.querySelector('#campo')).not.toBeNull();
    expect(container.querySelector('[data-solo-lectura-panel]')).toBeNull();
    expect(montajes).toBe(1);
  });

  it('solo para mirar: el panel (candado, frase y «Volver a Inicio» a /, sin otro «Pagar»: ya está en el aviso de arriba), y la pantalla ni se monta ni pide nada', async () => {
    await dibujar(true);
    const panel = container.querySelector('[data-solo-lectura-panel]')!;
    expect(panel.textContent).toContain('Solo para mirar');
    expect(panel.textContent).toContain('Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar la suscripción.');
    expect(panel.querySelector('svg')).not.toBeNull();
    const enlaces = [...panel.querySelectorAll('a')];
    expect(enlaces.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Volver a Inicio', '/']]);
    expect(enlaces[0]!.className).toContain('h-12'); // 48 px
    expect(container.querySelector('#campo')).toBeNull();
    expect(montajes).toBe(0);
    expect(pedidos).toBe(0);
  });

  it('un borrador guardado sigue ahí mientras tanto y cuando la cuenta paga (nadie lo toca), y la pantalla vuelve sola sin recargar', async () => {
    localStorage.setItem(BORRADOR, '{"datos":"un gasto a medias"}');
    await dibujar(true);
    expect(localStorage.getItem(BORRADOR)).toBe('{"datos":"un gasto a medias"}');
    await dibujar(false);
    expect(container.querySelector('[data-solo-lectura-panel]')).toBeNull();
    expect(container.querySelector('#campo')).not.toBeNull();
    expect(montajes).toBe(1);
    expect(localStorage.getItem(BORRADOR)).toBe('{"datos":"un gasto a medias"}');
  });

  it('si la situación pasa de al día a solo para mirar, el panel reemplaza la pantalla (y vuelve a cambiar sin recargar)', async () => {
    await dibujar(false);
    await dibujar(true);
    expect(container.querySelector('[data-solo-lectura-panel]')).not.toBeNull();
    expect(container.querySelector('#campo')).toBeNull();
    await dibujar(false);
    expect(container.querySelector('#campo')).not.toBeNull();
  });

  it('sin provider (situación desconocida o fuera del app) se comporta como hoy: muestra la pantalla', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <SoloSiPuedeCargar>
            <Pantalla />
          </SoloSiPuedeCargar>
        </MemoryRouter>,
      );
    });
    expect(container.querySelector('#campo')).not.toBeNull();
    expect(container.querySelector('[data-solo-lectura-panel]')).toBeNull();
  });

  it('el panel suelto no usa colores fijos (solo variables del tema)', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <PanelSoloParaMirar />
        </MemoryRouter>,
      );
    });
    const clases = [...container.querySelectorAll('*')].map((e) => e.getAttribute('class') ?? '').join(' ');
    expect(clases).not.toMatch(/(?:bg|text|border)-(?:red|rose|orange|amber|slate|gray|zinc|\[#)/);
  });
});

describe('CamposSoloParaVer', () => {
  it('activo: un fieldset disabled con min-w-0 y texto sin atenuar; inactivo: no agrega nada', async () => {
    await act(async () => {
      root.render(
        <CamposSoloParaVer activo>
          <input id="a" />
        </CamposSoloParaVer>,
      );
    });
    const fieldset = container.querySelector('fieldset')!;
    expect(fieldset.disabled).toBe(true);
    expect(fieldset.className).toContain('min-w-0');
    expect(fieldset.className).toContain('!opacity-100');
    expect(fieldset.className).toContain('[&_input:checked+span]:!opacity-100'); // la opción elegida se lee entera
    expect(container.querySelector<HTMLInputElement>('#a')!.matches(':disabled')).toBe(true);
    await act(async () => {
      root.render(
        <CamposSoloParaVer activo={false}>
          <input id="a" />
        </CamposSoloParaVer>,
      );
    });
    expect(container.querySelector('fieldset')).toBeNull();
    expect(container.querySelector<HTMLInputElement>('#a')!.disabled).toBe(false);
  });
});
