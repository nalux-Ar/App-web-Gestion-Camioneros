import {
  firstFocusTarget,
  type EntregaFormRow,
  type ViajeFocusTarget,
  type ViajeFormErrors,
  type ViajeFormField,
} from './viaje-form';

// El orden en que se VEN los campos del formulario de viaje, para llevar el foco al primer error de arriba hacia abajo. Es otro que el de
// la validación (`VIAJE_FIELD_ORDER`, que no cambia): las entregas van en el medio, y los km y la nota al final.

/** Los campos que se ven ARRIBA de las entregas, en orden. */
export const CAMPOS_ANTES_DE_LAS_ENTREGAS: readonly ViajeFormField[] = ['fecha', 'origen', 'destino', 'camionId', 'ingreso'];

/** Los campos que se ven DEBAJO de las entregas, en orden. */
export const CAMPOS_DESPUES_DE_LAS_ENTREGAS: readonly ViajeFormField[] = ['kmInicial', 'kmFinal', 'kmRecorridos', 'observaciones'];

/** El primer error según lo que se ve en la pantalla, o `null` si no hay ninguno. */
export function primerErrorEnPantalla(errors: ViajeFormErrors, entregas: readonly EntregaFormRow[]): ViajeFocusTarget | null {
  const primerCampo = (orden: readonly ViajeFormField[]): ViajeFocusTarget | null => {
    const field = orden.find((candidate) => errors.campos[candidate] !== undefined);
    return field ? { tipo: 'campo', field } : null;
  };
  return (
    primerCampo(CAMPOS_ANTES_DE_LAS_ENTREGAS) ??
    // La sección en conjunto y después fila por fila: la misma regla de la validación, sin los campos sueltos.
    firstFocusTarget({ ...errors, campos: {} }, entregas) ??
    primerCampo(CAMPOS_DESPUES_DE_LAS_ENTREGAS)
  );
}
