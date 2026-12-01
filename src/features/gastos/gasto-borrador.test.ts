import { describe, expect, it } from 'vitest';

import { COMBUSTIBLE_CATEGORIA_ID, MAX_GASTOS_POR_CARGA } from './constants';
import {
  BORRADOR_DE_GASTO,
  MAX_TEXTO_DESCRIPCION,
  MAX_TEXTO_NUMERO,
  bloqueoDeLasIntentadas,
  cargaDesdeDatos,
  clavesParaConsultar,
  datosDelBorrador,
  hayAlgoEscrito,
  huboIntentoDeVarios,
  leerDatosDelGasto,
  type DatosDelBorradorDeGasto,
} from './gasto-borrador';
import { CARGA_VACIA, SIN_CATEGORIA, alternarCategoria, cambiarCampo } from './gasto-varios-estado';

const uuid = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PEAJES = uuid(1);
const LAVADO = uuid(2);
const VIAJE = uuid(10);
const CAMION = uuid(20);

const vacio = (): DatosDelBorradorDeGasto => ({
  elegidas: [],
  bloques: [],
  fecha: '2026-11-30',
  eligioFecha: false,
  viajeId: '',
  eligioViaje: false,
  combustible: { camionId: '', litros: '', kmOdometro: '', tanqueLleno: '' },
});
const lleno = (): DatosDelBorradorDeGasto => ({
  elegidas: [PEAJES, COMBUSTIBLE_CATEGORIA_ID],
  bloques: [
    { categoriaId: PEAJES, monto: '800', descripcion: 'Puerto Sur', metodoPago: 'efectivo' },
    { categoriaId: COMBUSTIBLE_CATEGORIA_ID, monto: '40.000', descripcion: '', metodoPago: '' },
  ],
  fecha: '2026-11-29',
  eligioFecha: true,
  viajeId: VIAJE,
  eligioViaje: true,
  combustible: { camionId: CAMION, litros: '40', kmOdometro: '154.000', tanqueLleno: 'si' },
});
/** Lo que sale de `localStorage`: pasa por JSON. */
const porJson = (valor: unknown): unknown => JSON.parse(JSON.stringify(valor));

describe('leerDatosDelGasto', () => {
  it('lee de vuelta, igual, un formulario completo y uno vacío', () => {
    expect(leerDatosDelGasto(porJson(lleno()))).toEqual(lleno());
    expect(leerDatosDelGasto(porJson(vacio()))).toEqual(vacio());
    expect(leerDatosDelGasto(porJson({ ...vacio(), fecha: '' }))).toEqual({ ...vacio(), fecha: '' });
    expect(BORRADOR_DE_GASTO.tipo).toBe('gasto');
    expect(BORRADOR_DE_GASTO.leerDatos(porJson(vacio()))).toEqual(vacio());
  });

  it('arma el resultado campo por campo: lo que sobra no pasa', () => {
    const conDeMas = {
      ...lleno(),
      etiquetaDeViaje: 'Ciudad Norte → Puerto Sur',
      desdeViaje: { id: VIAJE },
      bloques: lleno().bloques.map((bloque) => ({ ...bloque, nombre: 'Peajes' })),
      combustible: { ...lleno().combustible, patente: 'AA000AA' },
    };
    expect(leerDatosDelGasto(porJson(conDeMas))).toEqual(lleno());
  });

  it('topes holgados: acepta una descripción mucho más larga que la que se puede guardar y números largos', () => {
    const largo = {
      ...vacio(),
      bloques: [{ categoriaId: SIN_CATEGORIA, monto: '9'.repeat(MAX_TEXTO_NUMERO), descripcion: 'a'.repeat(MAX_TEXTO_DESCRIPCION), metodoPago: '' }],
    };
    expect(MAX_TEXTO_DESCRIPCION).toBeGreaterThanOrEqual(10_000);
    expect(MAX_TEXTO_NUMERO).toBeGreaterThanOrEqual(100);
    expect(leerDatosDelGasto(porJson(largo))).toEqual(largo);
  });

  const roto: Array<[string, (d: DatosDelBorradorDeGasto) => unknown]> = [
    ['no es un objeto', () => []],
    ['sin elegidas', (d) => ({ ...d, elegidas: undefined })],
    ['una categoría que no es uuid', (d) => ({ ...d, elegidas: ['peajes'] })],
    ['categorías repetidas', (d) => ({ ...d, elegidas: [PEAJES, PEAJES.toUpperCase()] })],
    ['más categorías que el tope', (d) => ({ ...d, elegidas: Array.from({ length: MAX_GASTOS_POR_CARGA + 1 }, (_, i) => uuid(100 + i)) })],
    ['dos bloques de la misma categoría', (d) => ({ ...d, bloques: [d.bloques[0], d.bloques[0]] })],
    ['un bloque de una categoría rara', (d) => ({ ...d, bloques: [{ ...d.bloques[0], categoriaId: '__proto__' }] })],
    ['un método inventado', (d) => ({ ...d, bloques: [{ ...d.bloques[0], metodoPago: 'cheque' }] })],
    ['un monto que no es texto', (d) => ({ ...d, bloques: [{ ...d.bloques[0], monto: 800 }] })],
    ['una descripción desmedida (se descarta, no se recorta)', (d) => ({ ...d, bloques: [{ ...d.bloques[0], descripcion: 'a'.repeat(MAX_TEXTO_DESCRIPCION + 1) }] })],
    ['un monto desmedido', (d) => ({ ...d, bloques: [{ ...d.bloques[0], monto: '1'.repeat(MAX_TEXTO_NUMERO + 1) }] })],
    ['una fecha que no existe', (d) => ({ ...d, fecha: '2026-02-30' })],
    ['un viaje que no es uuid', (d) => ({ ...d, viajeId: 'v1' })],
    ['un camión que no es uuid', (d) => ({ ...d, combustible: { ...d.combustible, camionId: 'AA000AA' } })],
    ['un tanque inventado', (d) => ({ ...d, combustible: { ...d.combustible, tanqueLleno: 'quizás' } })],
    ['litros que no son texto', (d) => ({ ...d, combustible: { ...d.combustible, litros: 40 } })],
    ['sin combustible', (d) => ({ ...d, combustible: null })],
    ['sin la marca de fecha elegida', (d) => ({ ...d, eligioFecha: 'si' })],
    ['sin la marca de viaje elegido', (d) => ({ ...d, eligioViaje: undefined })],
  ];
  it.each(roto)('rechaza: %s', (_nombre, romper) => {
    expect(leerDatosDelGasto(porJson(romper(lleno())))).toBeNull();
  });
});

describe('datosDelBorrador', () => {
  const estado = {
    fecha: '2026-11-30',
    eligioFecha: false,
    viajeId: '',
    eligioViaje: false,
    combustible: { camionId: '', litros: '', kmOdometro: '', tanqueLleno: '' as const },
  };

  it('guarda lo escrito de una categoría desmarcada, pero no un bloque vacío de una desmarcada; siempre en el mismo orden', () => {
    let carga = alternarCategoria(alternarCategoria(CARGA_VACIA, LAVADO), PEAJES);
    carga = cambiarCampo(carga, PEAJES, 'monto', '800');
    carga = cambiarCampo(carga, LAVADO, 'monto', '5');
    carga = alternarCategoria(carga, LAVADO); // se desmarca con algo escrito
    const datos = datosDelBorrador({ ...estado, carga });
    expect(datos.elegidas).toEqual([PEAJES]);
    expect(datos.bloques.map((b) => [b.categoriaId, b.monto])).toEqual([
      [PEAJES, '800'],
      [LAVADO, '5'],
    ]);
    const sinNada = datosDelBorrador({ ...estado, carga: alternarCategoria(alternarCategoria(CARGA_VACIA, PEAJES), PEAJES) });
    expect(sinNada.bloques).toEqual([]);
    const alReves = { elegidas: carga.elegidas, bloques: Object.fromEntries(Object.entries(carga.bloques).reverse()) };
    expect(JSON.stringify(datosDelBorrador({ ...estado, carga: alReves }))).toBe(JSON.stringify(datos));
  });

  it('una fecha que el lector no aceptaría se guarda vacía; solo salen las claves permitidas', () => {
    const datos = datosDelBorrador({ ...estado, carga: CARGA_VACIA, fecha: '275760-01-01' });
    expect(datos.fecha).toBe('');
    expect(leerDatosDelGasto(porJson(datos))).not.toBeNull();
    expect(Object.keys(datos)).toEqual(['elegidas', 'bloques', 'fecha', 'eligioFecha', 'viajeId', 'eligioViaje', 'combustible']);
  });

  it('ida y vuelta: la carga reconstruida es la que se guardó', () => {
    const carga = cargaDesdeDatos(lleno());
    expect(carga.elegidas).toEqual([PEAJES, COMBUSTIBLE_CATEGORIA_ID]);
    expect(carga.bloques[PEAJES]).toEqual({ monto: '800', descripcion: 'Puerto Sur', metodoPago: 'efectivo' });
    expect(datosDelBorrador({ ...lleno(), carga }).bloques).toEqual(
      [...lleno().bloques].sort((a, b) => (a.categoriaId < b.categoriaId ? -1 : 1)),
    );
  });
});

describe('hayAlgoEscrito', () => {
  it('lo que viene puesto de entrada no cuenta: fecha, viaje preseleccionado y camión', () => {
    expect(hayAlgoEscrito(vacio())).toBe(false);
    expect(hayAlgoEscrito({ ...vacio(), viajeId: VIAJE })).toBe(false);
    expect(hayAlgoEscrito({ ...vacio(), combustible: { ...vacio().combustible, camionId: CAMION } })).toBe(false);
    expect(hayAlgoEscrito({ ...vacio(), bloques: [{ categoriaId: '', monto: '', descripcion: '', metodoPago: '' }] })).toBe(false);
  });

  const algo: Array<[string, Partial<DatosDelBorradorDeGasto>]> = [
    ['una categoría marcada', { elegidas: [PEAJES] }],
    ['un monto', { bloques: [{ categoriaId: '', monto: '1', descripcion: '', metodoPago: '' }] }],
    ['una nota', { bloques: [{ categoriaId: '', monto: '', descripcion: 'x', metodoPago: '' }] }],
    ['un método', { bloques: [{ categoriaId: '', monto: '', descripcion: '', metodoPago: 'efectivo' }] }],
    ['la fecha elegida', { eligioFecha: true }],
    ['el viaje elegido', { eligioViaje: true }],
    ['litros', { combustible: { camionId: '', litros: '1', kmOdometro: '', tanqueLleno: '' } }],
    ['km', { combustible: { camionId: '', litros: '', kmOdometro: '1', tanqueLleno: '' } }],
    ['tanque', { combustible: { camionId: '', litros: '', kmOdometro: '', tanqueLleno: 'no' } }],
  ];
  it.each(algo)('cuenta: %s', (_nombre, cambio) => {
    expect(hayAlgoEscrito({ ...vacio(), ...cambio })).toBe(true);
  });
});

describe('lo que se deduce de las claves', () => {
  const UNICA = uuid(50);
  const porCategoria = new Map([
    [PEAJES, uuid(51)],
    [LAVADO, uuid(52)],
  ]);

  it('el bloqueo sale de las intentadas: nada, «una» (la única) o «varias» (alguna por categoría)', () => {
    expect(bloqueoDeLasIntentadas(porCategoria, [])).toBeNull();
    expect(bloqueoDeLasIntentadas(porCategoria, [UNICA])).toBe('una');
    expect(bloqueoDeLasIntentadas(porCategoria, [uuid(52)])).toBe('varias');
    expect(bloqueoDeLasIntentadas(porCategoria, [UNICA, uuid(51).toUpperCase()])).toBe('varias');
    expect(huboIntentoDeVarios(porCategoria, [uuid(99)])).toBe(false);
  });

  it('se consulta por única ∪ porCategoria ∪ intentadas, sin repetir', () => {
    const claves = clavesParaConsultar({ unica: UNICA, porCategoria }, [uuid(51).toUpperCase(), uuid(77)]);
    expect([...claves].sort()).toEqual([UNICA, uuid(51), uuid(52), uuid(77)].sort());
    expect(clavesParaConsultar({ unica: UNICA, porCategoria: new Map() }, [])).toEqual([UNICA]);
  });
});
