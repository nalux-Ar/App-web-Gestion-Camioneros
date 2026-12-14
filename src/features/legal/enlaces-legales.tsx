import { Link } from 'react-router';

import { cn } from '@/lib/utils';
import { ENLACES_LEGALES, type EnlaceLegal } from './legal-rutas';

const CLASE_ENLACE =
  'inline-flex min-h-11 items-center rounded-md px-2 text-center text-base text-primary underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

/** Un enlace a una página legal: área táctil de 44 px como mínimo. No se desactiva nunca (ni con la cuenta «solo para mirar»: es de lectura). */
export function EnlaceLegal({ enlace, className }: { enlace: EnlaceLegal; className?: string }) {
  return (
    <Link to={enlace.ruta} className={cn(CLASE_ENLACE, className)}>
      {enlace.texto}
    </Link>
  );
}

/**
 * Una fila (que se parte en renglones si no entra) de enlaces legales, para el pie de «Ingresar» y la lista de Suscripción.
 * A 320 px y con la letra al 130 % los enlaces pasan al renglón de abajo en vez de salirse.
 */
export function FilaDeEnlacesLegales({
  enlaces = ENLACES_LEGALES,
  etiqueta,
  className,
}: {
  enlaces?: readonly EnlaceLegal[];
  /** Nombre de la lista para el lector de pantalla. */
  etiqueta: string;
  className?: string;
}) {
  return (
    <nav aria-label={etiqueta} className={className}>
      <ul className="flex flex-wrap justify-center gap-x-1 gap-y-0">
        {enlaces.map((enlace) => (
          <li key={enlace.ruta} className="max-w-full">
            <EnlaceLegal enlace={enlace} />
          </li>
        ))}
      </ul>
    </nav>
  );
}
