import { isValidDateString } from '@/lib/dates';
import { usePliegue } from '@/lib/use-pliegue';

/**
 * Cuándo se ve el campo de una fecha plegada: al tocar «Cambiar» (`abrir`) o, en el mismo render, ante un error de la fecha. Una vez
 * abierto queda abierto. Una fecha de entrada que no se entiende (la base acepta cosas raras) no se puede resumir en una línea: el campo
 * arranca abierto. `fechaInicial` solo se mira en el primer render.
 */
export function useFechaPlegada(fechaInicial: string, error: string | undefined) {
  return usePliegue(error !== undefined, () => !isValidDateString(fechaInicial));
}
