import { describe, expect, it } from 'vitest';

import { MAX_CARACTERES_BORRADOR } from '@/features/borrador/borrador-sobre';
import type { CamionDeLista } from '@/features/camiones/camion';
import { MAX_ENTREGAS } from './constants';
import {
  BORRADOR_DE_VIAJE,
  MAX_TEXTO_LARGO,
  MAX_TEXTO_LUGAR,
  MAX_TEXTO_NUMERO,
  clavesDelViaje,
  clavesParaConsultar,
  datosDelBorradorDeViaje,
  hayAlgoEscrito,
  leerDatosDelViaje,
  valoresDesdeDatos,
  type DatosDelBorradorDeViaje,
} from './viaje-borrador';
import {
  avisosDeLoQuitado,
  entregasSinRevisar,
  faltaAlgo,
  quitarClientes,
  referenciasQueFaltan,
  sumarAvisos,
} from './viaje-borrador-referencias';
import { cobradoParaMostrar, cuandoSeAnoto, recorridoParaMostrar, resumenDelBorrador } from './viaje-borrador-resumen';
import * as textos from './viaje-borrador-textos';
import { emptyViajeValues, type EntregaFormRow } from './viaje-form';

const uuid = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CLIENTE_A = uuid(1);
const CLIENTE_B = uuid(2);
const CAMION = uuid(20);
const REF = uuid(50);

const vacio = (): DatosDelBorradorDeViaje => ({
  fecha: '2026-11-30',
  eligioFecha: false,
  origen: '',
  destino: '',
  camionId: '',
  ingreso: '',
  kmModo: 'recorridos',
  kmInicial: '',
  kmFinal: '',
  kmRecorridos: '',
  observaciones: '',
  entregas: [],
});
const lleno = (): DatosDelBorradorDeViaje => ({
  fecha: '2026-11-29',
  eligioFecha: true,
  origen: 'Ciudad Norte',
  destino: 'Puerto Sur',
  camionId: CAMION,
  ingreso: '150.000',
  kmModo: 'inicial-final',
  kmInicial: '1.000',
  kmFinal: '1.450',
  kmRecorridos: '',
  observaciones: 'Llovió todo el camino',
  entregas: [
    { clienteId: CLIENTE_A, incidencias: 'Faltó una caja' },
    { clienteId: '', incidencias: '' },
    { clienteId: CLIENTE_A, incidencias: '' },
  ],
});
/** Lo que sale de `localStorage`: pasa por JSON. */
const porJson = (valor: unknown): unknown => JSON.parse(JSON.stringify(valor));

describe('leerDatosDelViaje', () => {
  it('lee de vuelta, igual, un formulario completo y uno vacío; el tipo del borrador es «viaje»', () => {
    expect(leerDatosDelViaje(porJson(lleno()))).toEqual(lleno());
    expect(leerDatosDelViaje(porJson(vacio()))).toEqual(vacio());
    expect(leerDatosDelViaje(porJson({ ...vacio(), fecha: '' }))).toEqual({ ...vacio(), fecha: '' });
    expect(BORRADOR_DE_VIAJE.tipo).toBe('viaje');
    expect(BORRADOR_DE_VIAJE.leerDatos(porJson(lleno()))).toEqual(lleno());
  });

  it('acepta el mismo cliente en dos entregas (un viaje puede entregar dos veces al mismo cliente)', () => {
    expect(leerDatosDelViaje(porJson(lleno()))!.entregas.filter((e) => e.clienteId === CLIENTE_A)).toHaveLength(2);
  });

  it('arma el resultado campo por campo: lo que sobra no pasa (ni etiquetas, ni patentes, ni key, ni id)', () => {
    const conDeMas = {
      ...lleno(),
      patente: 'AA000AA',
      etiquetaDeCamion: 'AA 000 AA',
      desdeViaje: { id: uuid(9) },
      volver: '?mes=2026-11',
      entregas: lleno().entregas.map((e) => ({ ...e, key: 'k', id: uuid(7), nombre: 'Transportes Ejemplo' })),
    };
    expect(leerDatosDelViaje(porJson(conDeMas))).toEqual(lleno());
  });

  it('topes holgados: acepta lo pegado mucho más largo que lo que se puede guardar', () => {
    const largo = {
      ...vacio(),
      origen: 'a'.repeat(MAX_TEXTO_LUGAR),
      destino: 'b'.repeat(MAX_TEXTO_LUGAR),
      ingreso: '9'.repeat(MAX_TEXTO_NUMERO),
      observaciones: 'c'.repeat(MAX_TEXTO_LARGO),
      entregas: [{ clienteId: '', incidencias: 'd'.repeat(MAX_TEXTO_LARGO) }],
    };
    expect(MAX_TEXTO_LUGAR).toBeGreaterThanOrEqual(2_000);
    expect(MAX_TEXTO_LARGO).toBeGreaterThanOrEqual(100_000);
    expect(MAX_TEXTO_NUMERO).toBeGreaterThanOrEqual(100);
    expect(leerDatosDelViaje(porJson(largo))).toEqual(largo);
  });

  it('un texto pegado de decenas de miles de caracteres en la nota o en los problemas se lee de vuelta (antes frenaba el borrador a los 20.000)', () => {
    for (const largo of [20_001, 25_000, 60_000]) {
      const nota = { ...vacio(), observaciones: 'n'.repeat(largo) };
      const problema = { ...vacio(), entregas: [{ clienteId: '', incidencias: 'p'.repeat(largo) }] };
      expect(leerDatosDelViaje(porJson(nota))).toEqual(nota);
      expect(leerDatosDelViaje(porJson(problema))).toEqual(problema);
    }
  });

  it('el tope de la nota y de los problemas es de 100.000: justo el tope entra, un carácter más se descarta (no se recorta)', () => {
    expect(MAX_TEXTO_LARGO).toBe(100_000);
    const justoNota = { ...vacio(), observaciones: 'n'.repeat(100_000) };
    const justoProblema = { ...vacio(), entregas: [{ clienteId: CLIENTE_A, incidencias: 'p'.repeat(100_000) }] };
    expect(leerDatosDelViaje(porJson(justoNota))).toEqual(justoNota);
    expect(leerDatosDelViaje(porJson(justoProblema))).toEqual(justoProblema);
    expect(leerDatosDelViaje(porJson({ ...vacio(), observaciones: 'n'.repeat(100_001) }))).toBeNull();
    expect(leerDatosDelViaje(porJson({ ...vacio(), entregas: [{ clienteId: CLIENTE_A, incidencias: 'p'.repeat(100_001) }] }))).toBeNull();
    // Cada entrega tiene su propio tope: la segunda con un carácter de más descarta todo, aunque la primera esté justo.
    expect(
      leerDatosDelViaje(
        porJson({
          ...vacio(),
          entregas: [
            { clienteId: '', incidencias: 'p'.repeat(100_000) },
            { clienteId: '', incidencias: 'p'.repeat(100_001) },
          ],
        }),
      ),
    ).toBeNull();
  });

  it('una nota y varios problemas pegados enteros (al tope de cada campo) entran en lo que se guarda en total', () => {
    const maximo: DatosDelBorradorDeViaje = {
      ...vacio(),
      origen: 'a'.repeat(MAX_TEXTO_LUGAR),
      destino: 'b'.repeat(MAX_TEXTO_LUGAR),
      observaciones: 'n'.repeat(MAX_TEXTO_LARGO),
      entregas: Array.from({ length: 4 }, () => ({ clienteId: CLIENTE_B, incidencias: 'p'.repeat(MAX_TEXTO_LARGO) })),
    };
    expect(JSON.stringify(maximo).length).toBeLessThan(MAX_CARACTERES_BORRADOR);
    expect(leerDatosDelViaje(porJson(maximo))).toEqual(maximo);
  });

  it(`acepta hasta ${MAX_ENTREGAS} entregas`, () => {
    const justo = { ...vacio(), entregas: Array.from({ length: MAX_ENTREGAS }, () => ({ clienteId: CLIENTE_B, incidencias: '' })) };
    expect(leerDatosDelViaje(porJson(justo))).toEqual(justo);
  });

  const roto: Array<[string, (d: DatosDelBorradorDeViaje) => unknown]> = [
    ['no es un objeto', () => []],
    ['es null', () => null],
    ['sin fecha', (d) => ({ ...d, fecha: undefined })],
    ['una fecha que no existe', (d) => ({ ...d, fecha: '2026-02-30' })],
    ['una fecha con otro formato', (d) => ({ ...d, fecha: '30/11/2026' })],
    ['una fecha que no es texto', (d) => ({ ...d, fecha: 20261130 })],
    ['la marca de fecha elegida no es booleana', (d) => ({ ...d, eligioFecha: 'si' })],
    ['sin la marca de fecha elegida', (d) => ({ ...d, eligioFecha: undefined })],
    ['un origen que no es texto', (d) => ({ ...d, origen: 5 })],
    ['un destino que no es texto', (d) => ({ ...d, destino: null })],
    ['un origen desmedido (se descarta, no se recorta)', (d) => ({ ...d, origen: 'a'.repeat(MAX_TEXTO_LUGAR + 1) })],
    ['un destino desmedido', (d) => ({ ...d, destino: 'a'.repeat(MAX_TEXTO_LUGAR + 1) })],
    ['un camión que no es uuid', (d) => ({ ...d, camionId: 'AA000AA' })],
    ['un camión que es un número', (d) => ({ ...d, camionId: 7 })],
    ['lo cobrado que no es texto', (d) => ({ ...d, ingreso: 150000 })],
    ['lo cobrado desmedido', (d) => ({ ...d, ingreso: '1'.repeat(MAX_TEXTO_NUMERO + 1) })],
    ['una forma de anotar los km inventada', (d) => ({ ...d, kmModo: 'tablero' })],
    ['sin forma de anotar los km', (d) => ({ ...d, kmModo: undefined })],
    ['un km inicial que no es texto', (d) => ({ ...d, kmInicial: 1000 })],
    ['un km final desmedido', (d) => ({ ...d, kmFinal: '1'.repeat(MAX_TEXTO_NUMERO + 1) })],
    ['unos km recorridos que no son texto', (d) => ({ ...d, kmRecorridos: {} })],
    ['una nota que no es texto', (d) => ({ ...d, observaciones: ['x'] })],
    ['una nota desmedida', (d) => ({ ...d, observaciones: 'a'.repeat(MAX_TEXTO_LARGO + 1) })],
    ['sin entregas (la lista falta)', (d) => ({ ...d, entregas: undefined })],
    ['las entregas no son una lista', (d) => ({ ...d, entregas: { 0: { clienteId: '', incidencias: '' } } })],
    ['más entregas que el tope', (d) => ({ ...d, entregas: Array.from({ length: MAX_ENTREGAS + 1 }, () => ({ clienteId: '', incidencias: '' })) })],
    ['una entrega que no es un objeto', (d) => ({ ...d, entregas: [...d.entregas, 'x'] })],
    ['un cliente que no es uuid', (d) => ({ ...d, entregas: [{ clienteId: 'cliente-1', incidencias: '' }] })],
    ['un cliente «__proto__»', (d) => ({ ...d, entregas: [{ clienteId: '__proto__', incidencias: '' }] })],
    ['unas incidencias que no son texto', (d) => ({ ...d, entregas: [{ clienteId: '', incidencias: 3 }] })],
    ['unas incidencias desmedidas', (d) => ({ ...d, entregas: [{ clienteId: '', incidencias: 'a'.repeat(MAX_TEXTO_LARGO + 1) }] })],
  ];
  it.each(roto)('rechaza: %s', (_nombre, romper) => {
    expect(leerDatosDelViaje(porJson(romper(lleno())))).toBeNull();
  });
});

describe('datosDelBorradorDeViaje: lo que se guarda', () => {
  const estado = () => ({
    values: {
      ...emptyViajeValues('2026-11-30'),
      origen: 'Ciudad Norte',
      destino: 'Puerto Sur',
      ingreso: '150.000',
      kmRecorridos: '450',
      observaciones: 'Sin novedades',
      entregas: [
        { key: 'k1', id: null, clienteId: CLIENTE_A, incidencias: 'Faltó una caja' },
        { key: 'k2', id: uuid(77), clienteId: '', incidencias: '' },
      ] as EntregaFormRow[],
    },
    eligioFecha: false,
    camionId: CAMION,
  });

  it('SOLO las claves permitidas, en este orden (ni etiquetas, ni nombres, ni errores, ni estado de navegación)', () => {
    const datos = datosDelBorradorDeViaje(estado());
    expect(Object.keys(datos)).toEqual([
      'fecha',
      'eligioFecha',
      'origen',
      'destino',
      'camionId',
      'ingreso',
      'kmModo',
      'kmInicial',
      'kmFinal',
      'kmRecorridos',
      'observaciones',
      'entregas',
    ]);
    for (const entrega of datos.entregas) expect(Object.keys(entrega)).toEqual(['clienteId', 'incidencias']);
    // Lo que de verdad queda escrito en el navegador: sin la `key` de la fila ni el `id` de una entrega.
    const texto = JSON.stringify(datos);
    expect(texto).not.toContain('"key"');
    expect(texto).not.toContain('"id"');
    expect(texto).not.toContain(uuid(77));
    expect(texto).not.toContain('k1');
  });

  it('guarda cada campo tal como se escribió (nada se pierde, nada se inventa)', () => {
    expect(datosDelBorradorDeViaje({ ...estado(), eligioFecha: true })).toEqual({
      fecha: '2026-11-30',
      eligioFecha: true,
      origen: 'Ciudad Norte',
      destino: 'Puerto Sur',
      camionId: CAMION,
      ingreso: '150.000',
      kmModo: 'recorridos',
      kmInicial: '',
      kmFinal: '',
      kmRecorridos: '450',
      observaciones: 'Sin novedades',
      entregas: [
        { clienteId: CLIENTE_A, incidencias: 'Faltó una caja' },
        { clienteId: '', incidencias: '' },
      ],
    });
    const otros = { ...estado().values, kmModo: 'inicial-final' as const, kmInicial: '1.000', kmFinal: '1.450', kmRecorridos: '' };
    expect(datosDelBorradorDeViaje({ ...estado(), values: otros })).toMatchObject({ kmModo: 'inicial-final', kmInicial: '1.000', kmFinal: '1.450', kmRecorridos: '' });
  });

  it('guarda el camión que se VE (el que le pasan), no el del formulario; sin camión, vacío', () => {
    expect(datosDelBorradorDeViaje({ ...estado(), camionId: '' }).camionId).toBe('');
    const conOtro = { ...estado(), camionId: uuid(21) };
    conOtro.values = { ...conOtro.values, camionId: CAMION };
    expect(datosDelBorradorDeViaje(conOtro).camionId).toBe(uuid(21));
  });

  it('una fecha que el lector no aceptaría se guarda vacía y el resultado igual se puede leer', () => {
    for (const fecha of ['', '275760-01-01', '2026-13-01', 'ayer']) {
      const datos = datosDelBorradorDeViaje({ ...estado(), values: { ...estado().values, fecha } });
      expect(datos.fecha).toBe('');
      expect(leerDatosDelViaje(porJson(datos))).not.toBeNull();
    }
  });

  it('siempre en el mismo orden: lo mismo escrito da el mismo texto', () => {
    expect(JSON.stringify(datosDelBorradorDeViaje(estado()))).toBe(JSON.stringify(datosDelBorradorDeViaje(estado())));
  });

  it('ida y vuelta: lo guardado, leído y vuelto a guardar es lo mismo', () => {
    const datos = datosDelBorradorDeViaje(estado());
    const leido = leerDatosDelViaje(porJson(datos))!;
    expect(leido).toEqual(datos);
    const valores = valoresDesdeDatos(leido);
    expect(datosDelBorradorDeViaje({ values: valores, eligioFecha: leido.eligioFecha, camionId: leido.camionId })).toEqual(datos);
  });
});

describe('hayAlgoEscrito', () => {
  it('lo que viene puesto de entrada no cuenta: la fecha de hoy, el camión precompletado, la forma de anotar los km', () => {
    expect(hayAlgoEscrito(vacio())).toBe(false);
    expect(hayAlgoEscrito({ ...vacio(), camionId: CAMION })).toBe(false);
    expect(hayAlgoEscrito({ ...vacio(), kmModo: 'inicial-final' })).toBe(false);
    expect(hayAlgoEscrito({ ...vacio(), origen: '   ', destino: '\n', observaciones: ' ' })).toBe(false);
  });

  const algo: Array<[string, Partial<DatosDelBorradorDeViaje>]> = [
    ['la fecha elegida', { eligioFecha: true }],
    ['un origen', { origen: 'a' }],
    ['un destino', { destino: 'b' }],
    ['lo cobrado', { ingreso: '1' }],
    ['un km inicial', { kmInicial: '1' }],
    ['un km final', { kmFinal: '1' }],
    ['unos km recorridos', { kmRecorridos: '1' }],
    ['una nota', { observaciones: 'x' }],
    ['una entrega agregada (aunque no tenga cliente todavía)', { entregas: [{ clienteId: '', incidencias: '' }] }],
  ];
  it.each(algo)('cuenta: %s', (_nombre, cambio) => {
    expect(hayAlgoEscrito({ ...vacio(), ...cambio })).toBe(true);
  });
});

describe('valoresDesdeDatos', () => {
  it('rearma el formulario: las entregas reciben una key nueva y distinta, sin id', () => {
    const valores = valoresDesdeDatos(lleno());
    expect(valores.entregas).toHaveLength(3);
    expect(new Set(valores.entregas.map((e) => e.key)).size).toBe(3);
    for (const fila of valores.entregas) {
      expect(fila.id).toBeNull();
      expect(fila.key).not.toBe('');
    }
    expect(valores.entregas.map((e) => [e.clienteId, e.incidencias])).toEqual([
      [CLIENTE_A, 'Faltó una caja'],
      ['', ''],
      [CLIENTE_A, ''],
    ]);
    expect(valores).toMatchObject({
      fecha: '2026-11-29',
      origen: 'Ciudad Norte',
      destino: 'Puerto Sur',
      camionId: CAMION,
      kmModo: 'inicial-final',
      kmInicial: '1.000',
      kmFinal: '1.450',
      ingreso: '150.000',
      observaciones: 'Llovió todo el camino',
    });
  });

  it('dos aperturas del mismo borrador no comparten keys', () => {
    const una = valoresDesdeDatos(lleno()).entregas.map((e) => e.key);
    const otra = valoresDesdeDatos(lleno()).entregas.map((e) => e.key);
    expect(una.some((key) => otra.includes(key))).toBe(false);
  });
});

describe('lo que se deduce de las claves', () => {
  it('un viaje tiene UNA sola clave y ninguna por categoría', () => {
    const claves = clavesDelViaje(REF);
    expect(claves.unica).toBe(REF);
    expect(claves.porCategoria.size).toBe(0);
  });

  it('se consulta por la de ahora ∪ las intentadas, en minúsculas y sin repetir', () => {
    expect(clavesParaConsultar(REF, [])).toEqual([REF]);
    expect(clavesParaConsultar(REF, [uuid(51).toUpperCase(), uuid(77), REF.toUpperCase(), uuid(77)])).toEqual([REF, uuid(51), uuid(77)]);
  });
});

describe('resumenDelBorrador (nunca nombres de clientes ni de camiones)', () => {
  const ahora = new Date(2026, 10, 30, 10, 32);

  it('cuatro líneas, siempre las mismas: recorrido, fecha, lo que cobraste y cuántas entregas', () => {
    const resumen = resumenDelBorrador(lleno(), ahora);
    expect(resumen.lineas.map((l) => l.clave)).toEqual(['recorrido', 'fecha', 'cobraste', 'entregas']);
    expect(resumen.lineas.map((l) => l.rotulo)).toEqual(['Recorrido', 'Fecha', 'Lo que cobraste', 'Entregas']);
    expect(resumen.lineas[0]!.valor).toBe('Ciudad Norte → Puerto Sur');
    expect(resumen.lineas[2]!.valor).toBe('$ 150.000');
    expect(resumen.lineas[3]!.valor).toBe('3');
  });

  it('lo que falta se dice con palabras, no con huecos', () => {
    const resumen = resumenDelBorrador({ ...vacio(), fecha: '' }, ahora);
    expect(resumen.lineas.map((l) => l.valor)).toEqual(['sin anotar', 'sin fecha', 'sin monto', 'ninguna']);
  });

  it('el recorrido a medias nombra lo que falta; un lugar larguísimo se acorta', () => {
    expect(recorridoParaMostrar('Ciudad Norte', '')).toBe('Ciudad Norte → sin destino');
    expect(recorridoParaMostrar(' ', 'Puerto Sur')).toBe('sin origen → Puerto Sur');
    const largo = recorridoParaMostrar('a'.repeat(500), 'b');
    expect(largo.length).toBeLessThan(80);
    expect(largo).toContain('…');
  });

  it('lo cobrado: con formato de la app; algo que no es un monto se dice «por revisar»', () => {
    expect(cobradoParaMostrar('1.500')).toBe('$ 1.500');
    expect(cobradoParaMostrar('0')).toBe('$ 0');
    expect(cobradoParaMostrar('')).toBe('sin monto');
    expect(cobradoParaMostrar('mucho')).toBe('monto por revisar');
  });

  it('la fecha de este año va corta; la de otro año, con año', () => {
    const esteAno = resumenDelBorrador({ ...vacio(), fecha: '2026-11-29' }, ahora).lineas[1]!.valor;
    const otroAno = resumenDelBorrador({ ...vacio(), fecha: '2025-11-29' }, ahora).lineas[1]!.valor;
    expect(esteAno).not.toContain('2026');
    expect(otroAno).toContain('2025');
  });

  it('nunca sale un id ni un nombre aunque el borrador los tenga', () => {
    const texto = JSON.stringify(resumenDelBorrador(lleno(), ahora));
    expect(texto).not.toContain(CLIENTE_A);
    expect(texto).not.toContain(CAMION);
    expect(texto).not.toContain('Faltó una caja');
    expect(texto).not.toContain('Llovió');
  });

  it('«de hoy a las 10:32»: es la misma regla del gasto (se reutiliza)', () => {
    expect(cuandoSeAnoto(new Date(2026, 10, 30, 10, 32).getTime(), ahora.getTime())).toBe('de hoy a las 10:32');
  });
});

describe('referencias de un viaje recuperado', () => {
  const camion = (id: string, activa = true): CamionDeLista => ({ id, patente: 'AA000AA', marca: null, modelo: null, anio: null, activa });
  const fila = (key: string, clienteId: string, incidencias = ''): EntregaFormRow => ({ key, id: null, clienteId, incidencias });
  const recuperados = new Map([
    ['k1', CLIENTE_A],
    ['k2', CLIENTE_B],
    ['k3', ''],
  ]);
  const base = () => ({
    camionRecuperado: CAMION,
    clientesRecuperados: recuperados,
    actual: { entregas: [fila('k1', CLIENTE_A), fila('k2', CLIENTE_B, 'Se rompió'), fila('k3', '')], camionId: CAMION },
    clientes: [{ id: CLIENTE_A }] as { id: string }[] | null,
    camiones: [camion(CAMION)] as CamionDeLista[] | null,
  });

  it('un cliente que ya no está en la lista CONFIRMADA se marca; el que sigue y la entrega sin cliente, no', () => {
    expect(referenciasQueFaltan(base())).toEqual({ entregas: ['k2'], camion: false });
    expect(faltaAlgo(referenciasQueFaltan(base()))).toBe(true);
  });

  it('con la lista de clientes SIN confirmar (null) no se quita nada: no estar en una lista que no llegó no prueba nada', () => {
    expect(referenciasQueFaltan({ ...base(), clientes: null })).toEqual({ entregas: [], camion: false });
    expect(faltaAlgo(referenciasQueFaltan({ ...base(), clientes: null }))).toBe(false);
  });

  it('un cliente que la persona ya cambió por otro NO se revisa (solo el recuperado)', () => {
    const actual = { entregas: [fila('k1', CLIENTE_A), fila('k2', uuid(3)), fila('k3', '')], camionId: CAMION };
    expect(referenciasQueFaltan({ ...base(), actual }).entregas).toEqual([]);
  });

  it('una entrega nueva (sin key en lo recuperado) no se revisa aunque su cliente no esté', () => {
    const actual = { entregas: [...base().actual.entregas, fila('k9', uuid(4))], camionId: CAMION };
    expect(referenciasQueFaltan({ ...base(), actual }).entregas).toEqual(['k2']);
  });

  it('el camión recuperado que no está en la lista, o está archivado, se marca; con la lista sin confirmar, no', () => {
    expect(referenciasQueFaltan({ ...base(), camiones: [] }).camion).toBe(true);
    expect(referenciasQueFaltan({ ...base(), camiones: [camion(CAMION, false)] }).camion).toBe(true);
    expect(referenciasQueFaltan({ ...base(), camiones: null }).camion).toBe(false);
    expect(referenciasQueFaltan({ ...base(), camiones: [camion(uuid(21))] }).camion).toBe(true);
  });

  it('si la persona ya eligió otro camión, o no había ninguno, no se avisa del recuperado', () => {
    expect(referenciasQueFaltan({ ...base(), camiones: [], actual: { ...base().actual, camionId: uuid(21) } }).camion).toBe(false);
    expect(referenciasQueFaltan({ ...base(), camiones: [], camionRecuperado: '', actual: { ...base().actual, camionId: '' } }).camion).toBe(false);
  });

  it('«sin revisar»: los clientes recuperados que todavía no están en la lista que tenemos (también con la lista aún sin llegar)', () => {
    expect([...entregasSinRevisar(base().actual.entregas, recuperados, [{ id: CLIENTE_A }])]).toEqual(['k2']);
    expect([...entregasSinRevisar(base().actual.entregas, recuperados, null)].sort()).toEqual(['k1', 'k2']);
    expect([...entregasSinRevisar(base().actual.entregas, recuperados, [{ id: CLIENTE_A }, { id: CLIENTE_B }])]).toEqual([]);
    // Si ya eligió otro, deja de ser «sin revisar».
    expect([...entregasSinRevisar([fila('k2', uuid(3))], recuperados, null)]).toEqual([]);
  });

  it('quitar un cliente vacía SOLO el cliente: lo escrito en problemas se conserva y aplicarlo dos veces da lo mismo', () => {
    const entregas = base().actual.entregas;
    const quitado = quitarClientes(entregas, ['k2']);
    expect(quitado.map((e) => e.clienteId)).toEqual([CLIENTE_A, '', '']);
    expect(quitado[1]!.incidencias).toBe('Se rompió');
    expect(quitado[1]!.key).toBe('k2');
    expect(quitarClientes(quitado, ['k2'])).toEqual(quitado);
    expect(quitado[0]).toBe(entregas[0]); // lo que no cambia conserva su identidad
  });

  it('el aviso nombra la entrega por su número de ahora (nunca el nombre del cliente) y el camión con su frase', () => {
    const entregas = base().actual.entregas;
    expect(avisosDeLoQuitado({ entregas: ['k2'], camion: false }, entregas)).toEqual([
      'Quitamos el cliente de la entrega 2 porque ya no existe. Elige otro.',
    ]);
    expect(avisosDeLoQuitado({ entregas: [], camion: true }, entregas)).toEqual([
      'El camión que habías elegido ya no está disponible. Revisa el camión.',
    ]);
    expect(avisosDeLoQuitado({ entregas: ['k404'], camion: false }, entregas)).toEqual([]);
  });

  it('sumar avisos no repite y devuelve la misma lista si no hay nada nuevo', () => {
    const previos = ['a'];
    expect(sumarAvisos(previos, ['a'])).toBe(previos);
    expect(sumarAvisos(previos, ['a', 'b', 'b'])).toEqual(['a', 'b']);
  });
});

describe('los textos nuevos', () => {
  const todos = Object.values(textos).flatMap((valor) =>
    typeof valor === 'string'
      ? [valor]
      : typeof valor === 'object'
        ? Object.values(valor).flatMap((salida) => [salida.titulo, salida.explicacion, salida.boton])
        : [],
  );
  // Los textos que arman una frase a partir de un dato.
  const armados = [textos.tituloDeLaPregunta('de hoy a las 10:32'), textos.clienteQuitado(2)];

  it('español neutro de «tú», sin voseo ni palabras de programador', () => {
    expect(todos.length).toBeGreaterThan(30);
    for (const texto of [...todos, ...armados]) {
      expect(texto).not.toMatch(/(?<![\p{L}])(acá|vos|tenés|podés|querés|revisá|tocá|elegí|escribí|anotá|mirá|volvé|seguí|descartá)(?![\p{L}])/iu);
      expect(texto).not.toMatch(/borrador|client_ref|clave|lote|servidor|base de datos|storage|localstorage|uuid|\bid\b/i);
    }
  });

  it('los textos que tocan el idioma de «tú» están donde se espera', () => {
    expect(textos.CLIENTE_SIN_REVISAR_ERROR).toContain('Elígelo');
    expect(textos.TITULO_YA_ESTABA).toContain('revísalo');
    expect(textos.VIAJE_RECUPERADO).toContain('Revísalo');
  });

  it('los pedidos al pie de la letra', () => {
    expect(textos.tituloDeLaPregunta('de hoy a las 10:32')).toBe('Tienes un viaje sin guardar (de hoy a las 10:32)');
    expect(textos.TITULO_YA_ESTABA).toBe('Ya estaba guardado, revísalo en Viajes.');
    expect(textos.VIAJE_RECUPERADO).toBe('Recuperamos tu viaje sin guardar. Revísalo antes de guardarlo.');
    expect(textos.NO_SE_ENVIO_REVISA).toBe('Todavía no se envió: revisa estos cambios y vuelve a guardar.');
    expect(textos.CAMION_QUE_YA_NO_ESTA).toBe('El camión que habías elegido ya no está disponible. Revisa el camión.');
    expect(textos.AVISO_AL_DESCARTAR).toBe('Puede que ya se haya guardado; descartar no lo borra. Revisa la lista.');
    expect(textos.PUEDE_TENER_DATOS_ANTERIORES).toBe('Puede tener los datos de un intento anterior.');
    expect(textos.SEGUIR).toBe('Seguir');
    expect(textos.DESCARTAR).toBe('Descartar');
    expect(textos.CLIENTE_SIN_REVISAR_OPCION).toBe('Cliente sin revisar');
    expect(textos.REVISANDO_CLIENTES).toBe('Estamos revisando tus clientes. Espera un momento y vuelve a guardar.');
  });

  it('cada salida tiene título, explicación y botón; las que dicen que no se envió nada lo dicen con palabras', () => {
    for (const [motivo, salida] of Object.entries(textos.SALIDAS)) {
      expect(salida.titulo.length, motivo).toBeGreaterThan(5);
      expect(salida.boton.length, motivo).toBeGreaterThan(3);
    }
    expect(textos.SALIDAS['otra-ventana'].explicacion).toContain('no se envió nada');
    expect(textos.SALIDAS.desaparecio.explicacion).toContain('No se envió nada');
    expect(textos.SALIDAS.cerrado.explicacion).toContain('No se envió nada');
  });

  it('la opción «Cliente sin revisar» es corta (el selector no parte líneas: tiene que entrar a 320 px con letra grande)', () => {
    expect(textos.CLIENTE_SIN_REVISAR_OPCION.length).toBeLessThanOrEqual(24);
  });
});
