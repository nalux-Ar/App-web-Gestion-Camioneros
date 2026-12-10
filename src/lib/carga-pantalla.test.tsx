import { act, Suspense, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cargaCompartida, crearPantalla, olvidarCargasFallidas, PantallaNoCargoError } from './carga-pantalla';

const Hola: ComponentType<{ nombre: string }> = ({ nombre }) => <p id="hola">Hola {nombre}</p>;

/** Una promesa que se resuelve o rechaza cuando la prueba quiere. */
function diferida<T>() {
  let resolver!: (v: T) => void;
  let rechazar!: (e: unknown) => void;
  const promesa = new Promise<T>((res, rej) => {
    resolver = res;
    rechazar = rej;
  });
  return { promesa, resolver, rechazar };
}

describe('cargaCompartida', () => {
  it('pedida dos veces a la vez, baja UNA sola vez y las dos reciben la misma promesa', async () => {
    const importer = vi.fn(() => Promise.resolve('codigo'));
    const cargar = cargaCompartida(importer);
    const a = cargar();
    const b = cargar();
    expect(a).toBe(b);
    expect(await a).toBe('codigo');
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it('una vez bajada no vuelve a pedir nada', async () => {
    const importer = vi.fn(() => Promise.resolve(1));
    const cargar = cargaCompartida(importer);
    await cargar();
    await cargar();
    await cargar();
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it('si la descarga falla, el rechazo se queda guardado (no se baja de nuevo solo: evita un bucle al dibujar) hasta que se pide reintentar', async () => {
    const importer = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('sin señal')).mockResolvedValueOnce('ok');
    const cargar = cargaCompartida(importer);
    await expect(cargar()).rejects.toThrow('sin señal');
    await expect(cargar()).rejects.toThrow('sin señal');
    expect(importer).toHaveBeenCalledTimes(1);
    olvidarCargasFallidas();
    expect(await cargar()).toBe('ok');
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it('olvidarCargasFallidas no toca las que salieron bien ni las que todavía están en curso', async () => {
    const d = diferida<string>();
    const enCurso = vi.fn(() => d.promesa);
    const buena = vi.fn(() => Promise.resolve('b'));
    const cargarEnCurso = cargaCompartida(enCurso);
    const cargarBuena = cargaCompartida(buena);
    void cargarEnCurso();
    await cargarBuena();
    olvidarCargasFallidas();
    void cargarEnCurso();
    await cargarBuena();
    expect(enCurso).toHaveBeenCalledTimes(1);
    expect(buena).toHaveBeenCalledTimes(1);
    d.resolver('x');
  });

  it('precargar comparte la descarga y, si falla, NO deja el fallo guardado: pedirla después vuelve a intentar', async () => {
    const importer = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('sin señal')).mockResolvedValueOnce('ok');
    const cargar = cargaCompartida(importer);
    await expect(cargar.precargar()).rejects.toThrow('sin señal');
    expect(await cargar()).toBe('ok');
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it('precargar y pedir la descarga a la vez son UNA sola descarga', async () => {
    const importer = vi.fn(() => Promise.resolve('ok'));
    const cargar = cargaCompartida(importer);
    await Promise.all([cargar.precargar(), cargar(), cargar.precargar()]);
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it('mientras la descarga que falló todavía no terminó, los pedidos comparten ese mismo intento', async () => {
    const d = diferida<string>();
    const importer = vi.fn(() => d.promesa);
    const cargar = cargaCompartida(importer);
    const a = cargar();
    const b = cargar();
    d.rechazar(new Error('x'));
    await expect(a).rejects.toThrow('x');
    await expect(b).rejects.toThrow('x');
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it('un importer que tira en seco se trata como una descarga fallida (y se puede reintentar)', async () => {
    const importer = vi
      .fn<() => Promise<string>>()
      .mockImplementationOnce(() => {
        throw new Error('en seco');
      })
      .mockResolvedValueOnce('ok');
    const cargar = cargaCompartida(importer);
    await expect(cargar()).rejects.toThrow('en seco');
    olvidarCargasFallidas();
    expect(await cargar()).toBe('ok');
  });
});

describe('PantallaNoCargoError', () => {
  it('lleva el error original en `cause` y es reconocible por su clase (no por el texto)', () => {
    const original = new TypeError('Failed to fetch dynamically imported module: /assets/x-abc123.js');
    const error = new PantallaNoCargoError(original);
    expect(error).toBeInstanceOf(PantallaNoCargoError);
    expect(error).toBeInstanceOf(Error);
    expect(error.cause).toBe(original);
    expect(error.name).toBe('PantallaNoCargoError');
    expect(error.message).not.toContain('Failed to fetch');
  });
});

describe('crearPantalla', () => {
  it('si la descarga falla, `cargar` rechaza con PantallaNoCargoError y el error original como `cause`', async () => {
    const original = new Error('Importing a module script failed.');
    const { cargar } = crearPantalla<{ nombre: string }>(() => Promise.reject(original));
    const error = await cargar().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PantallaNoCargoError);
    expect((error as PantallaNoCargoError).cause).toBe(original);
  });

  it('después de fallar y pedir reintentar, `cargar` baja de nuevo (sin recargar la página) y anda', async () => {
    const importer = vi
      .fn<() => Promise<ComponentType<{ nombre: string }>>>()
      .mockRejectedValueOnce(new Error('sin señal'))
      .mockResolvedValueOnce(Hola);
    const { cargar } = crearPantalla(importer);
    await expect(cargar()).rejects.toBeInstanceOf(PantallaNoCargoError);
    olvidarCargasFallidas();
    expect(await cargar()).toBe(Hola);
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it('precargar comparte la descarga con cargar y, si falla, NO deja el fallo guardado: abrir la pantalla después vuelve a intentar', async () => {
    const importer = vi
      .fn<() => Promise<ComponentType<{ nombre: string }>>>()
      .mockRejectedValueOnce(new Error('sin señal'))
      .mockResolvedValueOnce(Hola);
    const { cargar, precargar } = crearPantalla(importer);
    await expect(precargar()).rejects.toBeInstanceOf(PantallaNoCargoError);
    expect(await cargar()).toBe(Hola); // sin olvidarCargasFallidas: la precarga no dejó el fallo guardado
    expect(importer).toHaveBeenCalledTimes(2);
    await precargar();
    expect(importer).toHaveBeenCalledTimes(2); // ya bajada: no pide nada
  });

  it('un importer que tira en seco también termina como PantallaNoCargoError', async () => {
    const { cargar } = crearPantalla<{ nombre: string }>(() => {
      throw new Error('en seco');
    });
    await expect(cargar()).rejects.toBeInstanceOf(PantallaNoCargoError);
  });

  describe('dibujada', () => {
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

    it('muestra lo de `Suspense` mientras baja y después la pantalla, con sus props', async () => {
      const d = diferida<ComponentType<{ nombre: string }>>();
      const { Componente } = crearPantalla(() => d.promesa);
      await act(async () => {
        root.render(
          <Suspense fallback={<p id="espera">cargando</p>}>
            <Componente nombre="Ana" />
          </Suspense>,
        );
      });
      expect(app.querySelector('#espera')).not.toBeNull();
      expect(app.querySelector('#hola')).toBeNull();
      await act(async () => d.resolver(Hola));
      expect(app.querySelector('#hola')?.textContent).toBe('Hola Ana');
      expect(app.querySelector('#espera')).toBeNull();
    });

    it('la precarga y la navegación comparten la descarga: si `cargar` ya la trajo, dibujarla no pide nada más', async () => {
      const importer = vi.fn(() => Promise.resolve(Hola));
      const { Componente, cargar } = crearPantalla(importer);
      await cargar(); // la precarga
      await act(async () => {
        root.render(
          <Suspense fallback={null}>
            <Componente nombre="Luis" />
          </Suspense>,
        );
      });
      expect(app.querySelector('#hola')?.textContent).toBe('Hola Luis');
      expect(importer).toHaveBeenCalledTimes(1);
    });

    it('si la precarga está en curso cuando se abre la pantalla, se usa esa misma descarga', async () => {
      const d = diferida<ComponentType<{ nombre: string }>>();
      const importer = vi.fn(() => d.promesa);
      const { Componente, cargar } = crearPantalla(importer);
      void cargar();
      await act(async () => {
        root.render(
          <Suspense fallback={null}>
            <Componente nombre="Eva" />
          </Suspense>,
        );
      });
      await act(async () => d.resolver(Hola));
      expect(app.querySelector('#hola')?.textContent).toBe('Hola Eva');
      expect(importer).toHaveBeenCalledTimes(1);
    });
  });
});
