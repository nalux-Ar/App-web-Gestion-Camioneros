import { describe, expect, it } from 'vitest';

import {
  AYUDA_KM_DEL_TABLERO,
  AYUDA_KM_DEL_VIAJE,
  BOTON_AGREGAR_KM,
  BOTON_AGREGAR_NOTA,
  BOTON_AGREGAR_PROBLEMA,
  BOTON_ANOTAR_TABLERO,
  BOTON_ANOTAR_TOTAL,
  ETIQUETA_KM_DEL_VIAJE,
  ETIQUETA_NOTA,
  LEYENDA_KM_DEL_TABLERO,
  hayDatosDeKm,
  hayErrorDeKm,
  hayTexto,
  nombreDeAgregarProblema,
  primerCampoDeKm,
} from './viaje-pliegue';

const SIN_KM = { kmInicial: '', kmFinal: '', kmRecorridos: '' };

describe('los textos de los pliegues del viaje', () => {
  it('son los aprobados', () => {
    expect([BOTON_AGREGAR_KM, BOTON_AGREGAR_NOTA, BOTON_AGREGAR_PROBLEMA]).toEqual([
      'Agregar kilómetros',
      'Agregar nota',
      'Agregar un problema',
    ]);
    expect([ETIQUETA_KM_DEL_VIAJE, ETIQUETA_NOTA, LEYENDA_KM_DEL_TABLERO]).toEqual(['Km del viaje', 'Nota', 'Km del tablero']);
    expect([BOTON_ANOTAR_TABLERO, BOTON_ANOTAR_TOTAL]).toEqual(['Anotar los del tablero', 'Anotar solo el total']);
    expect(AYUDA_KM_DEL_VIAJE).toBe('Los km que hiciste en el viaje, en total.');
    expect(AYUDA_KM_DEL_TABLERO).toBe('Los km del tablero al salir y al llegar. Si el viaje sigue en curso, anota solo el de salida.');
  });

  it('el nombre accesible de «Agregar un problema» empieza por lo que se ve y dice de qué entrega es', () => {
    expect(nombreDeAgregarProblema(1)).toBe('Agregar un problema en la entrega 1');
    expect(nombreDeAgregarProblema(12)).toBe('Agregar un problema en la entrega 12');
    expect(nombreDeAgregarProblema(3).startsWith(BOTON_AGREGAR_PROBLEMA)).toBe(true);
  });
});

describe('cuándo hay algo adentro de un pliegue', () => {
  it('texto: solo espacios o saltos de línea no cuenta', () => {
    expect(hayTexto('')).toBe(false);
    expect(hayTexto('  \n\t ')).toBe(false);
    expect(hayTexto(' a ')).toBe(true);
    expect(hayTexto('0')).toBe(true);
  });

  it('km: cualquiera de los tres campos, también un 0', () => {
    expect(hayDatosDeKm(SIN_KM)).toBe(false);
    expect(hayDatosDeKm({ ...SIN_KM, kmInicial: '0' })).toBe(true);
    expect(hayDatosDeKm({ ...SIN_KM, kmFinal: '1' })).toBe(true);
    expect(hayDatosDeKm({ ...SIN_KM, kmRecorridos: '1' })).toBe(true);
  });

  it('errores de km: cualquiera de los tres; los de otros campos no, ni uno descartado', () => {
    expect(hayErrorDeKm({})).toBe(false);
    expect(hayErrorDeKm({ fecha: 'x', observaciones: 'x', ingreso: 'x', camionId: 'x' })).toBe(false);
    expect(hayErrorDeKm({ kmInicial: undefined, kmFinal: undefined, kmRecorridos: undefined })).toBe(false);
    expect(hayErrorDeKm({ kmInicial: 'x' })).toBe(true);
    expect(hayErrorDeKm({ kmFinal: 'x' })).toBe(true);
    expect(hayErrorDeKm({ kmRecorridos: 'x' })).toBe(true);
  });

  it('el primer campo de cada forma de anotar los km', () => {
    expect(primerCampoDeKm('recorridos')).toBe('kmRecorridos');
    expect(primerCampoDeKm('inicial-final')).toBe('kmInicial');
  });
});
