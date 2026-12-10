import { lazy, type ComponentType } from 'react';

import { cargaCompartida } from '@/lib/carga-pantalla';

/** Si el chunk no baja (sin señal o un deploy nuevo), la ayuda no se muestra: es opcional y no debe tumbar la app. */
function sinFalla<P extends object>(cargar: () => Promise<ComponentType<P>>) {
  return lazy<ComponentType<P>>(() => cargar().then((componente) => ({ default: componente }), () => ({ default: () => null })));
}

// Cada trozo se baja UNA vez (`cargaCompartida`): lo comparten la precarga en segundo plano y el `lazy` de abajo.
const cargarTour = cargaCompartida(() => import('./tour-ayuda').then((m) => m.TourAyuda));
const cargarHoja = cargaCompartida(() => import('./hoja-ayuda').then((m) => m.HojaAyuda));
const cargarDisparador = cargaCompartida(() => import('./disparador-tour').then((m) => m.DisparadorTour));

/** La descarga de cada trozo de la ayuda, para la precarga (`src/app/precarga-pantallas.ts`). */
export const CARGAS_DE_AYUDA: ReadonlyArray<() => Promise<unknown>> = [cargarDisparador.precargar, cargarTour.precargar, cargarHoja.precargar];

/**
 * Las entradas a la ayuda, con carga DIFERIDA: el motor del recorrido y la hoja de la «Ayuda» van en chunks aparte y solo se
 * bajan cuando se van a mostrar (la carga inicial de la app no crece). Montarlos dentro de un `<Suspense>`.
 */
export const TourAyudaDiferido = sinFalla(cargarTour);
export const HojaAyudaDiferida = sinFalla(cargarHoja);
/** El que decide cuándo mostrar el recorrido (va en el AppShell): con sus pasos, también diferido. */
export const DisparadorTourDiferido = sinFalla(cargarDisparador);
