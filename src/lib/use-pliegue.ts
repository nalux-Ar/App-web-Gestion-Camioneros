import { useCallback, useState } from 'react';

/**
 * Un pliegue de formulario (algo que casi nunca se completa y va detrás de un botón): arranca cerrado, salvo que se pida abierto de
 * entrada; se abre con `abrir()` o solo, en el MISMO render, cuando `hayAlgo` (datos adentro o un error: lo plegado nunca esconde ninguna
 * de las dos cosas). Lo que se vio abierto queda abierto: no se pliega bajo el dedo al borrar lo escrito ni al corregir el error.
 */
export function usePliegue(hayAlgo: boolean, abiertoDeEntrada: boolean | (() => boolean) = false) {
  const [abierto, setAbierto] = useState(abiertoDeEntrada);
  const visible = abierto || hayAlgo;
  // Ajuste de estado durante el render (condicional: React vuelve a dibujar antes de pintar), así no depende de que cada campo o
  // manejador se acuerde de recordar que ya se abrió.
  if (visible && !abierto) setAbierto(true);
  const abrir = useCallback(() => setAbierto(true), []);
  return { visible, abrir };
}
