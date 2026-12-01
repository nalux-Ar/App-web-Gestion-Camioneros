import { useEffect, useLayoutEffect, useState } from 'react';

import { crearEscritorDeBorrador, type EscritorDeBorrador, type OpcionesDelEscritor } from './borrador-escritor';

/** Le pasa al escritor, que se crea una sola vez, las funciones del último render. */
function crearPuente<D>(iniciales: OpcionesDelEscritor<D>) {
  let ultimas = iniciales;
  return {
    actualizar(opciones: OpcionesDelEscritor<D>) {
      ultimas = opciones;
    },
    escritor: crearEscritorDeBorrador<D>({
      definicion: iniciales.definicion,
      userId: iniciales.userId,
      transportistaId: iniciales.transportistaId,
      leerContenido: () => ultimas.leerContenido(),
      alPerder: () => ultimas.alPerder?.(),
    }),
  };
}

/**
 * El escritor de un borrador atado a la vida de un formulario: se crea al montar, guarda lo pendiente cuando la página se oculta o se
 * cierra (en el celular puede ser la última oportunidad) y al salir de la pantalla. Salir NO lo cierra: un guardado que estaba en vuelo
 * todavía tiene que poder llamar a `exito()`.
 *
 * `leerContenido` y `alPerder` pueden cambiar en cada render (siempre se usa el último). La definición, `userId` y `transportistaId`
 * son los del montaje: si cambia la persona, el formulario se desmonta (y la limpieza ya cerró el escritor).
 *
 * El formulario tiene que avisar cada cambio con `guardarLuego()`. Para empezar otro borrador después de uno cerrado hay que volver a
 * montar el formulario (p. ej. cambiando su `key`).
 */
export function useEscritorDeBorrador<D>(opciones: OpcionesDelEscritor<D>): EscritorDeBorrador<D> {
  const [puente] = useState(() => crearPuente(opciones));
  // Efecto de layout: corre antes que los efectos del formulario que avisan los cambios.
  useLayoutEffect(() => {
    puente.actualizar(opciones);
  });

  const { escritor } = puente;
  useEffect(() => {
    const alCambiarLaVisibilidad = () => {
      if (document.visibilityState === 'hidden') escritor.flush();
    };
    const alIrse = () => escritor.flush();
    document.addEventListener('visibilitychange', alCambiarLaVisibilidad);
    window.addEventListener('pagehide', alIrse);
    return () => {
      document.removeEventListener('visibilitychange', alCambiarLaVisibilidad);
      window.removeEventListener('pagehide', alIrse);
      escritor.flush();
    };
  }, [escritor]);

  return escritor;
}
