import { describe, expect, it } from 'vitest';

import { VIAJE_FIELD_ORDER, type EntregaFormRow, type ViajeFormErrors, type ViajeFormField } from './viaje-form';
import { CAMPOS_ANTES_DE_LAS_ENTREGAS, CAMPOS_DESPUES_DE_LAS_ENTREGAS, primerErrorEnPantalla } from './viaje-orden-visual';

const fila = (key: string): EntregaFormRow => ({ key, id: null, clienteId: '', incidencias: '' });
const FILAS = [fila('k1'), fila('k2')];

describe('el orden en que se ven los campos del viaje', () => {
  it('arriba de las entregas: fecha, origen, destino, camión y lo que cobraste; debajo: los km y la nota', () => {
    expect(CAMPOS_ANTES_DE_LAS_ENTREGAS).toEqual(['fecha', 'origen', 'destino', 'camionId', 'ingreso']);
    expect(CAMPOS_DESPUES_DE_LAS_ENTREGAS).toEqual(['kmInicial', 'kmFinal', 'kmRecorridos', 'observaciones']);
  });

  it('son los mismos campos que los de la validación, cada uno una vez (ninguno se queda sin foco)', () => {
    const todos = [...CAMPOS_ANTES_DE_LAS_ENTREGAS, ...CAMPOS_DESPUES_DE_LAS_ENTREGAS];
    expect(new Set(todos).size).toBe(todos.length);
    expect([...todos].sort()).toEqual([...VIAJE_FIELD_ORDER].sort());
  });

  it('con todo mal, avanza de arriba hacia abajo: campos, sección de entregas, filas, km y nota', () => {
    const campos: ViajeFormErrors['campos'] = Object.fromEntries(VIAJE_FIELD_ORDER.map((field) => [field, 'x']));
    const errors: ViajeFormErrors = {
      campos,
      entregasGeneral: 'x',
      entregas: { k1: { incidencias: 'x' }, k2: { clienteId: 'x', incidencias: 'x' } },
    };
    const recorrido: string[] = [];
    for (;;) {
      const foco = primerErrorEnPantalla(errors, FILAS);
      if (!foco) break;
      if (foco.tipo === 'campo') {
        recorrido.push(foco.field);
        delete errors.campos[foco.field];
      } else if (foco.tipo === 'entregas') {
        recorrido.push('entregas');
        delete errors.entregasGeneral;
      } else {
        recorrido.push(`${foco.key}:${foco.field}`);
        delete errors.entregas[foco.key]![foco.field];
      }
    }
    expect(recorrido).toEqual([
      'fecha',
      'origen',
      'destino',
      'camionId',
      'ingreso',
      'entregas',
      'k1:incidencias',
      'k2:clienteId',
      'k2:incidencias',
      'kmInicial',
      'kmFinal',
      'kmRecorridos',
      'observaciones',
    ]);
  });

  it.each(CAMPOS_DESPUES_DE_LAS_ENTREGAS.map((field) => [field]))('una entrega con error va antes que %s', (field: ViajeFormField) => {
    const errors: ViajeFormErrors = { campos: { [field]: 'x' }, entregas: { k2: { clienteId: 'x' } } };
    expect(primerErrorEnPantalla(errors, FILAS)).toEqual({ tipo: 'entrega', key: 'k2', field: 'clienteId' });
  });

  it.each(CAMPOS_ANTES_DE_LAS_ENTREGAS.map((field) => [field]))('%s va antes que cualquier error de entregas', (field: ViajeFormField) => {
    const errors: ViajeFormErrors = { campos: { [field]: 'x' }, entregasGeneral: 'x', entregas: { k1: { clienteId: 'x' } } };
    expect(primerErrorEnPantalla(errors, FILAS)).toEqual({ tipo: 'campo', field });
  });

  it('un campo con el error descartado (undefined) no cuenta; sin errores, null', () => {
    expect(primerErrorEnPantalla({ campos: { fecha: undefined, observaciones: 'x' }, entregas: {} }, FILAS)).toEqual({
      tipo: 'campo',
      field: 'observaciones',
    });
    expect(primerErrorEnPantalla({ campos: {}, entregas: { k1: {} } }, FILAS)).toBeNull();
  });

  it('no modifica los errores que recibe', () => {
    const errors: ViajeFormErrors = { campos: { observaciones: 'x' }, entregas: {} };
    const copia = structuredClone(errors);
    primerErrorEnPantalla(errors, FILAS);
    expect(errors).toEqual(copia);
  });
});
