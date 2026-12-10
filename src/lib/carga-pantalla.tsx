import { use, type ComponentType } from 'react';

/**
 * Carga de las pantallas (y de cualquier trozo de código que se baja aparte) pensada para moverse por la app SIN señal.
 *
 * Por qué no `React.lazy` a secas: `lazy` guarda el rechazo de la primera importación y esa pantalla sigue fallando para
 * siempre, aunque la señal vuelva. Acá cada pantalla tiene UNA promesa compartida (la usan la precarga y la navegación, así el
 * navegador no baja dos veces lo mismo) y, si falla, el reintento descarta el fallo y vuelve a bajar.
 */

/**
 * El código de una pantalla no se pudo bajar (sin señal, o un archivo viejo que ya no existe tras publicar una versión
 * nueva). Es una clase PROPIA, con el error original en `cause`: así el límite de rutas la reconoce sin leer el texto del
 * mensaje del navegador (que cambia entre Chrome, Safari y Firefox).
 */
export class PantallaNoCargoError extends Error {
  constructor(cause: unknown) {
    super('No se pudo cargar el código de la pantalla.', { cause });
    this.name = 'PantallaNoCargoError';
  }
}

/** Las cargas que fallaron y todavía no se olvidaron: ver `olvidarCargasFallidas`. */
const olvidadores = new Set<() => void>();

/**
 * Baja el código UNA sola vez aunque se pida varias veces a la vez (devuelve siempre la misma promesa). Si la descarga
 * falla, la promesa rechazada SE QUEDA guardada hasta que alguien decida reintentar (`olvidarCargasFallidas`, que llama el
 * límite de rutas con «Reintentar») o la precarga (`precargar`, que no deja un fallo guardado).
 *
 * Por qué no se descarta sola al fallar: cuando una pantalla se suspende con `use()` y la promesa se rechaza, React vuelve a
 * dibujarla UNA vez más para leer el rechazo y mandárselo al límite de errores. Si la promesa ya se hubiera descartado, ese
 * dibujo pediría una descarga NUEVA y la pantalla quedaría reintentando para siempre.
 */
export interface CargaCompartida<T> {
  (): Promise<T>;
  /** Para la precarga en segundo plano: igual que pedirla, pero si falla NO deja el fallo guardado (la navegación volverá a intentar). */
  precargar: () => Promise<void>;
}

export function cargaCompartida<T>(importer: () => Promise<T>): CargaCompartida<T> {
  let pendiente: Promise<T> | null = null;
  let fallida = false;

  const cargar = (() => {
    if (pendiente) return pendiente;
    fallida = false;
    // `new Promise` por si `importer` tira en seco (no devuelve una promesa): se trata igual que un rechazo.
    const intento: Promise<T> = new Promise<T>((resolve) => resolve(importer())).catch((error: unknown) => {
      if (pendiente === intento) fallida = true;
      throw error;
    });
    pendiente = intento;
    return intento;
  }) as CargaCompartida<T>;

  cargar.precargar = () => {
    const intento = cargar();
    return intento.then(
      () => undefined,
      (error: unknown) => {
        if (pendiente === intento) {
          pendiente = null;
          fallida = false;
        }
        throw error;
      },
    );
  };

  olvidadores.add(() => {
    if (fallida) {
      pendiente = null;
      fallida = false;
    }
  });
  return cargar;
}

/** Descarta las descargas que fallaron: la próxima vez que se pida cada una, vuelve a bajar. Las que salieron bien no se tocan. */
export function olvidarCargasFallidas(): void {
  for (const olvidar of olvidadores) olvidar();
}

export interface Pantalla<P extends object> {
  /** El componente para poner en la ruta: se suspende mientras baja y, si no baja, tira un `PantallaNoCargoError`. */
  Componente: ComponentType<P>;
  /** Baja el código (o devuelve la descarga que ya está en curso / ya terminó). Rechaza con `PantallaNoCargoError`. */
  cargar: () => Promise<ComponentType<P>>;
  /** La descarga para la precarga en segundo plano (comparte la de `cargar`; si falla, no deja el fallo guardado). */
  precargar: () => Promise<void>;
}

/** Una pantalla con carga diferida y reintento. `importer` devuelve el componente (no el módulo). */
export function crearPantalla<P extends object>(importer: () => Promise<ComponentType<P>>): Pantalla<P> {
  const cargar = cargaCompartida<ComponentType<P>>(() =>
    // `new Promise` por si `importer` tira en seco: también es una pantalla que no se pudo bajar.
    new Promise<ComponentType<P>>((resolve) => resolve(importer())).then(
      (componente) => componente,
      (causa: unknown) => {
        throw new PantallaNoCargoError(causa);
      },
    ),
  );

  function PantallaDiferida(props: P) {
    // `use` suspende hasta que la promesa compartida se resuelve y, si se rechaza, tira el error al límite de rutas más
    // cercano. Una vez bajada, la misma promesa ya resuelta devuelve el componente de inmediato.
    const Cargado = use(cargar());
    return <Cargado {...props} />;
  }

  return { Componente: PantallaDiferida, cargar, precargar: cargar.precargar };
}
