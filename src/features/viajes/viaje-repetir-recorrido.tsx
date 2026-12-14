import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { useSoloLectura } from '@/features/suscripcion/solo-lectura';
import { useViajesRecientes } from './use-viajes';
import { TITULO_REPETIR_RECORRIDO, recorridosRecientes, type Recorrido } from './viaje-recorridos';

interface RepetirRecorridoProps {
  /** Se ofrece (Origen y Destino vacíos). Oculto sigue montado: así no pierde los recorridos que ya fijó. */
  visible: boolean;
  onElegir: (recorrido: Recorrido) => void;
}

/**
 * «Repetir un recorrido»: un botón grande por cada recorrido reciente. Lo monta SOLO el formulario de un viaje nuevo (al
 * editar no existe, así que tampoco pide la consulta). Es una ayuda, no un paso: sin datos, cargando, con error o sin
 * recorridos no se muestra nada (ni mensaje ni esqueleto) y el formulario funciona igual.
 *
 * La lista no cambia bajo el dedo: se FIJA con los primeros datos que no se estén volviendo a pedir (si el refresco falló y
 * quedaron datos viejos, valen) y queda así mientras viva el formulario. Mientras se refresca no se fija ni se muestra la
 * caché vieja (al abrir un viaje nuevo justo después de guardar otro, todavía no trae ese recorrido). `idle` a propósito:
 * un refresco en pausa por falta de señal también es un refresco pendiente.
 */
export function RepetirRecorrido({ visible, onElegir }: RepetirRecorridoProps) {
  const { data, fetchStatus } = useViajesRecientes();
  const [recorridos, setRecorridos] = useState<readonly Recorrido[] | null>(null);
  // Con la cuenta «solo para mirar» los botones quedan desactivados (la explicación va arriba del formulario).
  const soloLectura = useSoloLectura();
  // Ajuste de estado durante el render (condicional, una sola vez), como en `usePliegue`.
  if (recorridos === null && data && fetchStatus === 'idle') setRecorridos(recorridosRecientes(data));

  if (!visible || recorridos === null || recorridos.length === 0) return null;

  return (
    // `min-w-0`: un `fieldset` por defecto no se achica por debajo de su palabra más larga.
    <fieldset className="min-w-0">
      <legend className="mb-1.5 p-0 text-base font-medium leading-none">{TITULO_REPETIR_RECORRIDO}</legend>
      <ul className="space-y-2">
        {recorridos.map((recorrido) => (
          <li key={recorrido.clave}>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-12 w-full whitespace-normal py-2"
              disabled={soloLectura}
              onClick={() => onElegir(recorrido)}
            >
              {/* Todo el texto en UN solo hijo del botón (que es flex): así parte en renglones como una frase. La flecha es
                  decorativa y el lector de pantalla oye "a" entre origen y destino. */}
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {recorrido.origen} <span aria-hidden="true">→</span>
                <span className="sr-only"> a </span> {recorrido.destino}
              </span>
            </Button>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
