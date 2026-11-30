import { NumberField } from '@/components/shared/number-field';
import { Button } from '@/components/ui/button';
import type { KmModo, ViajeFormErrors, ViajeFormField, ViajeFormValues } from './viaje-form';
import { CAMPO_DOM_IDS, KM_TABLERO_AYUDA_DOM_ID } from './viaje-dom-ids';
import {
  AYUDA_KM_DEL_TABLERO,
  AYUDA_KM_DEL_VIAJE,
  BOTON_ANOTAR_TABLERO,
  BOTON_ANOTAR_TOTAL,
  ETIQUETA_KM_DEL_VIAJE,
  LEYENDA_KM_DEL_TABLERO,
} from './viaje-pliegue';

interface ViajeKmProps {
  /** Lo tipeado en las dos formas se conserva; solo se ve (y se envía) la de `kmModo`. */
  values: Pick<ViajeFormValues, 'kmModo' | 'kmInicial' | 'kmFinal' | 'kmRecorridos'>;
  errors: ViajeFormErrors['campos'];
  onChange: (field: ViajeFormField, value: string) => void;
  onCambiarModo: (modo: KmModo) => void;
}

const CLASE_DEL_BOTON = 'h-auto min-h-12 w-full whitespace-normal py-2 sm:w-auto';

/**
 * Los kilómetros del viaje, en una de dos formas (la base no deja mezclarlas): el total («Km del viaje», la de entrada) o los dos del
 * tablero. Debajo de los campos, el botón que pasa a la otra forma.
 */
export function ViajeKm({ values, errors, onChange, onCambiarModo }: ViajeKmProps) {
  if (values.kmModo === 'recorridos') {
    return (
      <>
        <NumberField
          id={CAMPO_DOM_IDS.kmRecorridos}
          label={ETIQUETA_KM_DEL_VIAJE}
          kind="km"
          allowZero
          optional
          unit="km"
          hint={AYUDA_KM_DEL_VIAJE}
          value={values.kmRecorridos}
          onChange={(value) => onChange('kmRecorridos', value)}
          error={errors.kmRecorridos}
        />
        <Button type="button" variant="outline" className={CLASE_DEL_BOTON} onClick={() => onCambiarModo('inicial-final')}>
          {BOTON_ANOTAR_TABLERO}
        </Button>
      </>
    );
  }

  return (
    <>
      {/* `min-w-0`: un `<fieldset>` no se achica por debajo de su contenido y desbordaría en una pantalla angosta. */}
      <fieldset aria-describedby={KM_TABLERO_AYUDA_DOM_ID} className="min-w-0 space-y-3">
        <legend className="sr-only">{LEYENDA_KM_DEL_TABLERO}</legend>
        <p id={KM_TABLERO_AYUDA_DOM_ID} className="text-base text-muted-foreground">
          {AYUDA_KM_DEL_TABLERO}
        </p>
        <div className="grid gap-5 sm:grid-cols-2">
          <NumberField
            id={CAMPO_DOM_IDS.kmInicial}
            label="Km inicial"
            kind="km"
            allowZero
            optional
            unit="km"
            value={values.kmInicial}
            onChange={(value) => onChange('kmInicial', value)}
            error={errors.kmInicial}
          />
          <NumberField
            id={CAMPO_DOM_IDS.kmFinal}
            label="Km final"
            kind="km"
            allowZero
            optional
            unit="km"
            value={values.kmFinal}
            onChange={(value) => onChange('kmFinal', value)}
            error={errors.kmFinal}
          />
        </div>
      </fieldset>
      <Button type="button" variant="outline" className={CLASE_DEL_BOTON} onClick={() => onCambiarModo('recorridos')}>
        {BOTON_ANOTAR_TOTAL}
      </Button>
    </>
  );
}
