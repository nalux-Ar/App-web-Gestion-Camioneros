import { CARGAS_DE_AYUDA } from '@/features/ayuda/ayuda-lazy';
import { CARGAS_DE_PANTALLAS } from './pantallas';

/** Cuánto se espera, como máximo, a que el navegador esté ocioso antes de empezar (con `requestIdleCallback`). */
const ESPERA_MAXIMA_MS = 5000;
/** Sin `requestIdleCallback` (Safari), se espera este rato fijo a que la pantalla actual termine de cargar. */
const ESPERA_RESPALDO_MS = 3000;

type ConexionConAhorro = { connection?: { saveData?: boolean } };

/** «Ahorro de datos» prendido: la persona eligió gastar menos, así que no se baja nada que no pidió. */
function ahorroDeDatos(): boolean {
  return (navigator as Navigator & ConexionConAhorro).connection?.saveData === true;
}

/**
 * Arma la precarga: baja en segundo plano, DE A UNA y con baja prioridad, el código de todas las pantallas, para poder
 * moverse por la app aunque después se pierda la señal. Se hace una sola vez por carga de página (bandera de esta función).
 *
 * - Sin señal al empezar: espera al evento `online` (una vez) y entonces arranca.
 * - Con «Ahorro de datos»: no baja nada.
 * - Espera a que el navegador esté ocioso (que termine la pantalla actual y sus pedidos de datos).
 * - Si una descarga falla, sigue con las demás y no reintenta (la navegación la volverá a pedir si la necesita). Nunca deja
 *   una promesa rechazada sin atender y no escribe en la consola.
 */
export function crearPrecarga(cargas: ReadonlyArray<() => Promise<unknown>>): () => void {
  let iniciada = false;

  async function bajarDeAUna() {
    if (ahorroDeDatos()) return;
    for (const cargar of cargas) {
      try {
        await cargar();
      } catch {
        // Sin señal o archivo viejo: se sigue con la próxima. Esa pantalla se pedirá de nuevo al abrirla.
      }
    }
  }

  function esperarMomentoOcioso() {
    const empezar = () => void bajarDeAUna();
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(empezar, { timeout: ESPERA_MAXIMA_MS });
    } else {
      window.setTimeout(empezar, ESPERA_RESPALDO_MS);
    }
  }

  return function iniciarPrecarga() {
    if (iniciada) return;
    if (ahorroDeDatos()) return;
    iniciada = true;
    if (navigator.onLine === false) {
      window.addEventListener('online', esperarMomentoOcioso, { once: true });
      return;
    }
    esperarMomentoOcioso();
  };
}

/** La precarga de la app: todas las pantallas y los trozos de la ayuda. La arranca el `AppShell` (ya con sesión y miembro). */
export const iniciarPrecargaDePantallas = crearPrecarga([...CARGAS_DE_PANTALLAS, ...CARGAS_DE_AYUDA]);
