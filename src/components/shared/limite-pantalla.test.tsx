import { act, Suspense, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Link, MemoryRouter, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { crearPantalla } from '@/lib/carga-pantalla';
import { ErrorBoundary } from './error-boundary';
import { LimitePantalla, TEXTO_CON_SENAL, TEXTO_SIN_SENAL } from './limite-pantalla';

// El límite de rutas con la carga REAL (`crearPantalla` + `use`): el primer intento rechaza, se ve el aviso, «Reintentar» baja
// de nuevo la MISMA pantalla sin recargar la página.
const reload = vi.fn();

function fijarSenal(hay: boolean) {
  Object.defineProperty(navigator, 'onLine', { value: hay, configurable: true });
}

const Hola: ComponentType<object> = () => <h1 id="hola">Pantalla lista</h1>;

function Ubicacion() {
  const l = useLocation();
  return <span id="ubicacion" data-path={l.pathname} />;
}

/** El marco: encabezado y menú FUERA del límite (como AppShell), la pantalla adentro. */
function Marco({ children, volverA = '/' }: { children: React.ReactNode; volverA?: string }) {
  return (
    <>
      <header id="encabezado">Encabezado</header>
      <nav id="menu">
        <Link to="/otra">Otra</Link>
      </nav>
      <LimitePantalla volverA={volverA}>
        <Suspense fallback={<p id="espera">cargando</p>}>{children}</Suspense>
      </LimitePantalla>
    </>
  );
}

let root: Root;
let app: HTMLElement;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  reload.mockReset();
  vi.stubGlobal('location', { ...window.location, reload });
  fijarSenal(true);
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  app = document.createElement('div');
  document.body.appendChild(app);
  root = createRoot(app);
});

afterEach(async () => {
  await act(async () => root.unmount());
  app.remove();
  errorSpy.mockRestore();
  vi.unstubAllGlobals();
});

const esperarUnTurno = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

async function montar(ui: React.ReactNode, entradas: string[] = ['/']) {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={entradas}>{ui}</MemoryRouter>);
  });
  await esperarUnTurno();
}

const boton = (texto: string) => [...app.querySelectorAll('button')].find((b) => b.textContent === texto);
const clic = async (el: Element | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await esperarUnTurno();
};
const avisar = (evento: 'online' | 'offline') =>
  act(async () => {
    window.dispatchEvent(new Event(evento));
  });

function pantallaQueFallaYLuegoAnda() {
  const importer = vi
    .fn<() => Promise<ComponentType<object>>>()
    .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
    .mockResolvedValue(Hola);
  return { importer, ...crearPantalla(importer) };
}

describe('límite de rutas: sin señal', () => {
  it('muestra el texto exacto, «Reintentar» y «Volver», con el encabezado y el menú a la vista', async () => {
    fijarSenal(false);
    const { Componente } = pantallaQueFallaYLuegoAnda();
    await montar(
      <Marco>
        <Componente />
      </Marco>,
    );
    const aviso = app.querySelector('[role="alert"]')!;
    expect(aviso.querySelector('p')?.textContent).toBe(
      'No hay señal. Esta pantalla no se pudo abrir. Cuando vuelva la señal, toca «Reintentar».',
    );
    expect(TEXTO_SIN_SENAL).toBe(aviso.querySelector('p')?.textContent);
    expect(boton('Reintentar')).toBeDefined();
    expect(boton('Volver')).toBeDefined();
    expect(boton('Recargar')).toBeUndefined();
    expect(app.querySelector('#encabezado')).not.toBeNull();
    expect(app.querySelector('#menu')).not.toBeNull();
  });

  it('«Reintentar» baja ESA pantalla otra vez y la muestra, SIN recargar la página (primer intento rechaza, el segundo anda)', async () => {
    fijarSenal(false);
    const { Componente, importer } = pantallaQueFallaYLuegoAnda();
    await montar(
      <Marco>
        <Componente />
      </Marco>,
    );
    expect(importer).toHaveBeenCalledTimes(1);
    expect(app.querySelector('#hola')).toBeNull();
    await clic(boton('Reintentar'));
    expect(importer).toHaveBeenCalledTimes(2);
    expect(app.querySelector('#hola')?.textContent).toBe('Pantalla lista');
    expect(app.querySelector('[role="alert"]')).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('si el segundo intento también falla, vuelve a mostrar el aviso (y se puede seguir intentando)', async () => {
    fijarSenal(false);
    const importer = vi
      .fn<() => Promise<ComponentType<object>>>()
      .mockRejectedValueOnce(new Error('uno'))
      .mockRejectedValueOnce(new Error('dos'))
      .mockResolvedValue(Hola);
    const { Componente } = crearPantalla(importer);
    await montar(
      <Marco>
        <Componente />
      </Marco>,
    );
    await clic(boton('Reintentar'));
    expect(app.querySelector('[role="alert"]')).not.toBeNull();
    expect(importer).toHaveBeenCalledTimes(2);
    await clic(boton('Reintentar'));
    expect(app.querySelector('#hola')).not.toBeNull();
    expect(importer).toHaveBeenCalledTimes(3);
  });

  it('cuando vuelve la señal (evento `online`) reintenta solo, una vez', async () => {
    fijarSenal(false);
    const { Componente, importer } = pantallaQueFallaYLuegoAnda();
    await montar(
      <Marco>
        <Componente />
      </Marco>,
    );
    expect(importer).toHaveBeenCalledTimes(1);
    fijarSenal(true);
    await avisar('online');
    await esperarUnTurno();
    expect(importer).toHaveBeenCalledTimes(2);
    expect(app.querySelector('#hola')).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('el reintento automático es UNO: si vuelve a fallar con señal, no insiste solo (ofrece «Recargar»)', async () => {
    fijarSenal(false);
    const importer = vi.fn<() => Promise<ComponentType<object>>>().mockRejectedValue(new Error('x'));
    const { Componente } = crearPantalla(importer);
    await montar(
      <Marco>
        <Componente />
      </Marco>,
    );
    fijarSenal(true);
    await avisar('online');
    await esperarUnTurno();
    expect(importer).toHaveBeenCalledTimes(2);
    await avisar('online');
    await esperarUnTurno();
    expect(importer).toHaveBeenCalledTimes(2);
    expect(boton('Recargar')).toBeDefined();
  });

  it('el foco va al botón principal y los botones miden al menos 48 px de alto (h-12 / h-14)', async () => {
    fijarSenal(false);
    const { Componente } = pantallaQueFallaYLuegoAnda();
    await montar(
      <Marco>
        <Componente />
      </Marco>,
    );
    expect(document.activeElement).toBe(boton('Reintentar'));
    for (const b of app.querySelectorAll('[role="alert"] button')) expect(b.className).toMatch(/\bh-(12|14)\b/);
  });

  it('los botones son de ancho completo (el texto parte en dos líneas en vez de cortarse a 320 px)', async () => {
    fijarSenal(false);
    const { Componente } = pantallaQueFallaYLuegoAnda();
    await montar(
      <Marco>
        <Componente />
      </Marco>,
    );
    for (const b of app.querySelectorAll('[role="alert"] button')) expect(b.className).toContain('w-full');
    expect(app.querySelector('[role="alert"] p')?.className).not.toMatch(/truncate|whitespace-nowrap/);
  });
});

describe('límite de rutas: con señal', () => {
  it('muestra el texto exacto y «Recargar» (que sí recarga la página) y «Volver»; no ofrece «Reintentar»', async () => {
    const { Componente } = pantallaQueFallaYLuegoAnda();
    await montar(
      <Marco>
        <Componente />
      </Marco>,
    );
    const aviso = app.querySelector('[role="alert"]')!;
    expect(aviso.querySelector('p')?.textContent).toBe(
      'No pudimos abrir esta pantalla. Toca «Recargar» para traer la versión nueva.',
    );
    expect(TEXTO_CON_SENAL).toBe(aviso.querySelector('p')?.textContent);
    expect(boton('Reintentar')).toBeUndefined();
    expect(boton('Volver')).toBeDefined();
    expect(app.querySelector('#encabezado')).not.toBeNull();
    await clic(boton('Recargar'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('con señal NO reintenta solo al llegar un evento `online`', async () => {
    const { Componente, importer } = pantallaQueFallaYLuegoAnda();
    await montar(
      <Marco>
        <Componente />
      </Marco>,
    );
    await avisar('online');
    expect(importer).toHaveBeenCalledTimes(1);
  });
});

describe('límite de rutas: qué errores atrapa', () => {
  it('un error que NO es de carga (un bug) sube al ErrorBoundary global, no se muestra el aviso de pantalla', async () => {
    function Rota(): never {
      throw new Error('bug de verdad');
    }
    await montar(
      <ErrorBoundary>
        <Marco>
          <Rota />
        </Marco>
      </ErrorBoundary>,
    );
    expect(app.textContent).toContain('Algo salió mal');
    expect(app.querySelector('#encabezado')).toBeNull(); // el global se lleva toda la pantalla
    expect(app.textContent).not.toContain('No hay señal. Esta pantalla');
    expect(app.textContent).not.toContain('No pudimos abrir esta pantalla');
  });

  it('un error de carga NO llega al global: queda adentro del marco', async () => {
    const { Componente } = pantallaQueFallaYLuegoAnda();
    await montar(
      <ErrorBoundary>
        <Marco>
          <Componente />
        </Marco>
      </ErrorBoundary>,
    );
    expect(app.textContent).not.toContain('Algo salió mal');
    expect(app.querySelector('#encabezado')).not.toBeNull();
  });

  it('un error cualquiera cuyo texto parece de carga («Failed to fetch dynamically imported module») NO se confunde: solo cuenta la clase propia', async () => {
    function Rota(): never {
      throw new TypeError('Failed to fetch dynamically imported module: /assets/x.js');
    }
    await montar(
      <ErrorBoundary>
        <Marco>
          <Rota />
        </Marco>
      </ErrorBoundary>,
    );
    expect(app.textContent).toContain('Algo salió mal');
  });
});

describe('límite de rutas: «Volver» y moverse', () => {
  // La pantalla se arma UNA vez por prueba (si se armara al dibujar, cada dibujo tendría su propio «primer intento»).
  let Componente: ComponentType<object>;
  let importer: ReturnType<typeof pantallaQueFallaYLuegoAnda>['importer'];
  beforeEach(() => {
    ({ Componente, importer } = pantallaQueFallaYLuegoAnda());
  });
  function Ir() {
    const navigate = useNavigate();
    return (
      <button id="ir" onClick={() => navigate('/rota')}>
        ir
      </button>
    );
  }
  function Rutas({ volverA }: { volverA?: string }) {
    return (
      <>
        <Ubicacion />
        <Routes>
          <Route
            element={
              <Marco volverA={volverA}>
                <Outlet />
              </Marco>
            }
          >
            <Route path="/" element={<p id="inicio">Inicio</p>} />
            <Route path="/rota" element={<Componente />} />
            <Route path="/otra" element={<p id="otra">Otra pantalla</p>} />
          </Route>
        </Routes>
      </>
    );
  }

  it('sin pantalla anterior dentro de la app, «Volver» va a Inicio (/) y reemplaza la entrada', async () => {
    fijarSenal(false);
    await montar(<Rutas />, ['/rota']);
    expect(app.querySelector('[role="alert"]')).not.toBeNull();
    await clic(boton('Volver'));
    expect(app.querySelector('#ubicacion')?.getAttribute('data-path')).toBe('/');
    expect(app.querySelector('#inicio')).not.toBeNull();
  });

  it('en las pantallas de acceso «Volver» sin anterior va a /ingresar', async () => {
    fijarSenal(false);
    await montar(<Rutas volverA="/ingresar" />, ['/rota']);
    await clic(boton('Volver'));
    expect(app.querySelector('#ubicacion')?.getAttribute('data-path')).toBe('/ingresar');
  });

  it('con una pantalla anterior, «Volver» vuelve a ella (no a Inicio)', async () => {
    fijarSenal(false);
    await montar(
      <>
        <Rutas />
        <Ir />
      </>,
      ['/otra'],
    );
    expect(app.querySelector('#otra')).not.toBeNull();
    await clic(app.querySelector('#ir')!);
    expect(app.querySelector('[role="alert"]')).not.toBeNull();
    // Navegar a una pantalla que falla deja el aviso: no lo reinicia ni baja la pantalla por segunda vez.
    expect(importer).toHaveBeenCalledTimes(1);
    await clic(boton('Volver'));
    expect(app.querySelector('#ubicacion')?.getAttribute('data-path')).toBe('/otra');
    expect(app.querySelector('#otra')).not.toBeNull();
  });

  it('en el navegador, la entrada inicial de la pestaña (history.state.idx = 0) cuenta como SIN anterior aunque la ubicación ya no sea la «default»', async () => {
    fijarSenal(false);
    window.history.replaceState({ idx: 0 }, '');
    await montar(<Rutas />, ['/otra', '/rota']); // en memoria hay una entrada anterior, pero el navegador dice que es la primera
    await clic(boton('Volver'));
    window.history.replaceState(null, '');
    expect(app.querySelector('#ubicacion')?.getAttribute('data-path')).toBe('/');
  });

  it('con history.state.idx mayor que 0 «Volver» retrocede en el historial', async () => {
    fijarSenal(false);
    window.history.replaceState({ idx: 2 }, '');
    await montar(<Rutas />, ['/otra', '/rota']);
    await clic(boton('Volver'));
    window.history.replaceState(null, '');
    expect(app.querySelector('#ubicacion')?.getAttribute('data-path')).toBe('/otra');
  });

  it('si la persona toca el menú estando el aviso, el aviso se va y se abre la otra pantalla', async () => {
    fijarSenal(false);
    await montar(<Rutas />, ['/rota']);
    expect(app.querySelector('[role="alert"]')).not.toBeNull();
    await clic(app.querySelector('#menu a')!);
    expect(app.querySelector('[role="alert"]')).toBeNull();
    expect(app.querySelector('#otra')).not.toBeNull();
  });

  it('al volver a la pantalla que había fallado (desde el menú), se intenta bajar de nuevo en vez de mostrar el fallo viejo', async () => {
    fijarSenal(false);
    await montar(
      <>
        <Rutas />
        <Ir />
      </>,
      ['/rota'],
    );
    expect(importer).toHaveBeenCalledTimes(1);
    await clic(app.querySelector('#menu a')!);
    await clic(app.querySelector('#ir')!);
    expect(importer).toHaveBeenCalledTimes(2);
    expect(app.querySelector('#hola')).not.toBeNull();
  });
});
