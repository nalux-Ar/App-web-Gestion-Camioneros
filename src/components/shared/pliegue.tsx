import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';

interface PliegueProps {
  /** El id de la región que se despliega: está SIEMPRE en la página (oculta mientras está plegada). */
  id: string;
  /** Se ve el contenido (si no, el botón). Ver `usePliegue`. */
  abierto: boolean;
  /** Lo que dice el botón. */
  texto: string;
  /** Solo si el texto visible no alcanza para saber de qué es (varios botones iguales): tiene que EMPEZAR con `texto`. */
  nombreAccesible?: string;
  /** Tocar el botón: quien usa el componente abre el pliegue y pasa el foco al primer campo. */
  onAbrir: () => void;
  children: ReactNode;
}

/**
 * Campos que casi nunca se completan, detrás de un botón de ancho completo («Agregar …»). Plegado es SOLO el botón; desplegado quedan los
 * campos y el botón desaparece. La región está siempre en la página, así el `aria-controls` del botón apunta a un elemento que existe; su
 * contenido solo se dibuja desplegado (no hay campos ocultos). Va suelto (sin caja propia) para tomar el espaciado de donde se lo ponga:
 * `space-y-*` no cuenta los elementos con `hidden`.
 */
export function Pliegue({ id, abierto, texto, nombreAccesible, onAbrir, children }: PliegueProps) {
  return (
    <>
      <div id={id} hidden={!abierto} className="space-y-5">
        {abierto ? children : null}
      </div>
      {!abierto ? (
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-12 w-full whitespace-normal py-2"
          aria-expanded="false"
          aria-controls={id}
          aria-label={nombreAccesible}
          onClick={onAbrir}
        >
          <Plus aria-hidden="true" />
          {texto}
        </Button>
      ) : null}
    </>
  );
}
