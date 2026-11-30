import { DateField } from '@/components/shared/date-field';
import { Button } from '@/components/ui/button';
import { BOTON_CAMBIAR_FECHA, NOMBRE_CAMBIAR_FECHA, ROTULO_FECHA, textoDeLaFecha } from '@/lib/fecha-plegada';

interface FechaPlegadaProps {
  /** El id del campo; la fila plegada lleva `${id}-linea`. */
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** Hoy en hora local, 'YYYY-MM-DD': es la fecha que se resume como «hoy» y el máximo del campo. */
  today: string;
  /** La fecha más vieja que admite el campo. */
  min: string;
  /** Se ve el campo (si no, la fila). Lo decide `useFechaPlegada`. */
  abierta: boolean;
  /** «Cambiar»: quien usa el componente abre el campo y le pasa el foco. */
  onAbrir: () => void;
  error?: string;
}

/**
 * La fecha de un registro: casi siempre es la de hoy, así que va plegada en una fila («Fecha: hoy» y «Cambiar»). Abierta se reemplaza por
 * el campo de siempre, con sus límites y su error.
 */
export function FechaPlegada({ id, value, onChange, today, min, abierta, onAbrir, error }: FechaPlegadaProps) {
  if (abierta) {
    return <DateField id={id} label="Fecha" min={min} max={today} value={value} onChange={onChange} error={error} />;
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <p id={`${id}-linea`} className="text-base">
        {ROTULO_FECHA} <span className="font-semibold">{textoDeLaFecha(value, today)}</span>
      </p>
      <Button type="button" variant="outline" aria-label={NOMBRE_CAMBIAR_FECHA} onClick={onAbrir}>
        {BOTON_CAMBIAR_FECHA}
      </Button>
    </div>
  );
}
