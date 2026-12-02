import { describe, expect, it, vi } from 'vitest';

import type { CamionDeLista } from '@/features/camiones/camion';
import { DataRequestError, NETWORK_SAVE_ERROR_MESSAGE, UserMessageError, isRetryableDataError, mapDataError } from '@/lib/data-errors';
import type { Categoria } from './categorias';
import { CLIENT_REF_CONSTRAINT } from './client-ref';
import { COMBUSTIBLE_CATEGORIA_ID } from './constants';
import type { DatosDelBorradorDeGasto } from './gasto-borrador';
import { anotarIntento, consultarYaGuardados, errorAlRevisar } from './gasto-borrador-envio';
import {
  avisosDeLoQuitado,
  categoriaDisponible,
  faltaAlgo,
  quitarCategorias,
  referenciasQueFaltan,
  sumarAvisos,
} from './gasto-borrador-referencias';
import { cuandoSeAnoto, notaDelViaje, resumenDelBorrador } from './gasto-borrador-resumen';
import * as textos from './gasto-borrador-textos';
import { clavesDelEnvio, envioConClaves } from './gasto-envio';
import type { GastoColumns } from './gasto-form';
import { LoteDeGastosDistintoError } from './gasto-lote-errores';
import { crearGastos } from './gasto-lote-save';
import { crearGasto } from './gasto-save';
import { CARGA_VACIA, alternarCategoria, bloqueDe, cambiarCampo } from './gasto-varios-estado';

const uuid = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PEAJES = uuid(1);
const LAVADO = uuid(2);
const VIEJA = uuid(3);
const VIAJE = uuid(10);
const CAMION = uuid(20);
const CATS: Categoria[] = [
  { id: PEAJES, nombre: 'Peajes', activa: true, transportista_id: null },
  { id: COMBUSTIBLE_CATEGORIA_ID, nombre: 'Combustible', activa: true, transportista_id: null },
  { id: VIEJA, nombre: 'Gomería', activa: false, transportista_id: null },
];

const datos = (cambio: Partial<DatosDelBorradorDeGasto> = {}): DatosDelBorradorDeGasto => ({
  elegidas: [],
  bloques: [],
  fecha: '2026-11-30',
  eligioFecha: false,
  viajeId: '',
  eligioViaje: false,
  combustible: { camionId: '', litros: '', kmOdometro: '', tanqueLleno: '' },
  ...cambio,
});
const bloque = (categoriaId: string, monto: string) => ({ categoriaId, monto, descripcion: '', metodoPago: '' as const });
/** El espacio de `formatMoney` es el que no corta línea. */
const plata = (texto: string) => texto.replace(' ', ' ');

describe('resumenDelBorrador', () => {
  it('una línea por categoría, en el orden de la pantalla, con el monto en formato de la app y el total si hay varias', () => {
    const resumen = resumenDelBorrador(
      datos({ elegidas: [PEAJES, COMBUSTIBLE_CATEGORIA_ID], bloques: [bloque(PEAJES, '800,50'), bloque(COMBUSTIBLE_CATEGORIA_ID, '40.000')] }),
      CATS,
    );
    expect(resumen.lineas.map((l) => [l.nombre, l.monto])).toEqual([
      ['Combustible', plata('$ 40.000')],
      ['Peajes', plata('$ 800,50')],
    ]);
    expect(resumen.total).toBe(plata('$ 40.800,50'));
  });

  it('con una sola categoría no hay total; sin monto o con uno que no se entiende se dice', () => {
    expect(resumenDelBorrador(datos({ elegidas: [PEAJES], bloques: [bloque(PEAJES, '10')] }), CATS).total).toBeNull();
    const resumen = resumenDelBorrador(datos({ elegidas: [PEAJES, COMBUSTIBLE_CATEGORIA_ID], bloques: [bloque(PEAJES, '1,2,3')] }), CATS);
    expect(resumen.lineas.map((l) => l.monto)).toEqual(['sin monto', 'monto por revisar']);
    expect(resumen.total).toBeNull();
  });

  it('una categoría que ya no existe sigue apareciendo con su monto; una inactiva lo dice', () => {
    const resumen = resumenDelBorrador(datos({ elegidas: [uuid(99), VIEJA], bloques: [bloque(uuid(99), '3'), bloque(VIEJA, '4')] }), CATS);
    expect(resumen.lineas.map((l) => l.nombre)).toEqual(['Gomería (inactiva)', 'Categoría que ya no está']);
    expect(resumen.total).toBe(plata('$ 7'));
  });

  it('sin categoría: el monto escrito; sin nada, ninguna línea', () => {
    expect(resumenDelBorrador(datos({ bloques: [bloque('', '25')] }), CATS).lineas).toEqual([
      { clave: '', nombre: 'Sin categoría', monto: plata('$ 25') },
    ]);
    expect(resumenDelBorrador(datos(), CATS)).toEqual({ lineas: [], total: null });
  });
});

describe('cuandoSeAnoto', () => {
  const ahora = new Date(2026, 11, 1, 9, 0).getTime();
  it('de hoy, de ayer y con fecha (la hora local, con dos cifras)', () => {
    expect(cuandoSeAnoto(new Date(2026, 11, 1, 8, 5).getTime(), ahora)).toBe('de hoy a las 08:05');
    expect(cuandoSeAnoto(new Date(2026, 10, 30, 23, 59).getTime(), ahora)).toBe('de ayer a las 23:59');
    expect(cuandoSeAnoto(new Date(2026, 10, 29, 10, 32).getTime(), ahora)).toBe('del 29 nov a las 10:32');
  });
  it('«ayer» es el día anterior del calendario, también al empezar el año; de otro año lleva el año', () => {
    const enero = new Date(2027, 0, 1, 0, 30).getTime();
    expect(cuandoSeAnoto(new Date(2026, 11, 31, 10, 0).getTime(), enero)).toBe('de ayer a las 10:00');
    expect(cuandoSeAnoto(new Date(2026, 11, 30, 10, 0).getTime(), enero)).toBe('del 30 dic 2026 a las 10:00');
  });
});

describe('notaDelViaje', () => {
  it('solo si se llega desde un viaje y lo anotado es de otro o de ninguno', () => {
    expect(notaDelViaje(VIAJE, null)).toBeNull();
    expect(notaDelViaje('', null)).toBeNull();
    expect(notaDelViaje(VIAJE, VIAJE.toUpperCase())).toBeNull();
    expect(notaDelViaje(VIAJE, uuid(11))).toBe(textos.ES_DE_OTRO_VIAJE);
    expect(notaDelViaje('', uuid(11))).toBe(textos.NO_TIENE_VIAJE);
  });
});

describe('referenciasQueFaltan: solo con confirmación positiva', () => {
  const camion = (activa: boolean): CamionDeLista => ({ id: CAMION, patente: 'AA000AA', marca: null, modelo: null, anio: null, activa });
  const recuperado = datos({ elegidas: [PEAJES, VIEJA], viajeId: VIAJE, combustible: { camionId: CAMION, litros: '', kmOdometro: '', tanqueLleno: '' } });
  const actual = { elegidas: [PEAJES, VIEJA], viajeId: VIAJE, camionId: CAMION };
  const sinConfirmar = { recuperado, actual, categorias: null, viajeInexistente: false, camiones: null };

  it('sin nada confirmado no falta nada', () => {
    expect(referenciasQueFaltan(sinConfirmar)).toEqual({ categorias: [], viaje: false, camion: false });
    expect(faltaAlgo(referenciasQueFaltan(sinConfirmar))).toBe(false);
  });

  it('categoría inexistente o inactiva = no disponible', () => {
    expect(referenciasQueFaltan({ ...sinConfirmar, categorias: CATS }).categorias).toEqual([VIEJA]);
    expect(referenciasQueFaltan({ ...sinConfirmar, categorias: [] }).categorias).toEqual([PEAJES, VIEJA]);
    expect(categoriaDisponible(CATS, PEAJES)).toBe(true);
    expect(categoriaDisponible(CATS, VIEJA)).toBe(false);
  });

  it('el viaje: solo el recuperado que sigue elegido', () => {
    expect(referenciasQueFaltan({ ...sinConfirmar, viajeInexistente: true }).viaje).toBe(true);
    expect(referenciasQueFaltan({ ...sinConfirmar, viajeInexistente: true, actual: { ...actual, viajeId: uuid(11) } }).viaje).toBe(false);
    expect(referenciasQueFaltan({ ...sinConfirmar, viajeInexistente: true, recuperado: datos(), actual: { ...actual, viajeId: '' } }).viaje).toBe(false);
  });

  it('el camión: inexistente o archivado, y solo el recuperado que sigue puesto', () => {
    expect(referenciasQueFaltan({ ...sinConfirmar, camiones: [] }).camion).toBe(true);
    expect(referenciasQueFaltan({ ...sinConfirmar, camiones: [camion(false)] }).camion).toBe(true);
    expect(referenciasQueFaltan({ ...sinConfirmar, camiones: [camion(true)] }).camion).toBe(false);
    expect(referenciasQueFaltan({ ...sinConfirmar, camiones: [], actual: { ...actual, camionId: uuid(21) } }).camion).toBe(false);
    expect(referenciasQueFaltan({ ...sinConfirmar, camiones: [], recuperado: datos(), actual: { ...actual, camionId: '' } }).camion).toBe(false);
  });

  it('quitar categorías: dos veces da lo mismo y lo escrito en la última queda a la vista', () => {
    let carga = alternarCategoria(alternarCategoria(CARGA_VACIA, PEAJES), VIEJA);
    carga = cambiarCampo(carga, VIEJA, 'monto', '4');
    const una = quitarCategorias(carga, [VIEJA]);
    expect(una.elegidas).toEqual([PEAJES]);
    expect(quitarCategorias(una, [VIEJA])).toEqual(una);
    const sola = quitarCategorias(cambiarCampo(alternarCategoria(CARGA_VACIA, VIEJA), VIEJA, 'monto', '4'), [VIEJA]);
    expect(sola.elegidas).toEqual([]);
    expect(bloqueDe(sola, '').monto).toBe('4');
  });

  it('los avisos: con nombre y monto, sin nombre si ya no existe, y cómo elegir otra si las categorías están fijas', () => {
    let carga = alternarCategoria(alternarCategoria(CARGA_VACIA, VIEJA), uuid(99));
    carga = cambiarCampo(carga, VIEJA, 'monto', '1.500');
    const faltan = { categorias: [VIEJA, uuid(99)], viaje: true, camion: true };
    const avisos = avisosDeLoQuitado(faltan, { categorias: CATS, carga, categoriasFijas: false });
    expect(avisos).toEqual([
      `Quitamos «Gomería» porque ya no está disponible. Habías anotado ${plata('$ 1.500')}.`,
      'Quitamos una categoría que ya no está disponible.',
      textos.VIAJE_QUE_YA_NO_EXISTE,
      textos.CAMION_QUE_YA_NO_ESTA,
    ]);
    expect(avisosDeLoQuitado(faltan, { categorias: CATS, carga, categoriasFijas: true })).toContain(textos.PARA_ELEGIR_OTRA_CATEGORIA);
    expect(avisosDeLoQuitado({ categorias: [], viaje: true, camion: false }, { categorias: CATS, carga, categoriasFijas: true })).toEqual([
      textos.VIAJE_QUE_YA_NO_EXISTE,
    ]);
    const previos = ['a'];
    expect(sumarAvisos(previos, ['a'])).toBe(previos);
    expect(sumarAvisos(previos, ['a', 'b'])).toEqual(['a', 'b']);
  });
});

describe('la revisión antes de enviar', () => {
  const sinRed = () => new DataRequestError({ message: 'TypeError: Failed to fetch', code: '' }, 0);

  it('consulta: nada encontrado = se sigue; algo encontrado = ya estaba, con su fecha', async () => {
    const nada = vi.fn(async () => []);
    expect(await consultarYaGuardados(['a', 'b'], nada)).toBeNull();
    expect(nada).toHaveBeenCalledWith(['a', 'b']);
    expect(await consultarYaGuardados(['a'], async () => [{ id: '1', fecha: '2026-11-02' }])).toEqual({ tipo: 'ya-estaba', fecha: '2026-11-02' });
  });

  it('si no se puede consultar, tira (no se envía) con un mensaje que dice que NO se envió', async () => {
    const fallo = await consultarYaGuardados(['a'], async () => {
      throw sinRed();
    }).catch((error: unknown) => error);
    expect(fallo).toBeInstanceOf(UserMessageError);
    expect(mapDataError(fallo, { network: NETWORK_SAVE_ERROR_MESSAGE })).toBe(textos.SIN_SENAL_AL_REVISAR);
    expect(isRetryableDataError(fallo)).toBe(true);
  });

  it('el mensaje según la clase del error; lo que reintentar no arregla no ofrece reintentar', () => {
    expect(errorAlRevisar(new DOMException('x', 'TimeoutError')).userMessage).toBe(textos.SENAL_LENTA_AL_REVISAR);
    const sesion = errorAlRevisar(new DataRequestError({ message: 'x', code: 'PGRST301' }, 401));
    expect(sesion.userMessage.startsWith(textos.NO_PUDIMOS_REVISAR)).toBe(true);
    expect(sesion.retryable).toBe(false);
    const servidor = errorAlRevisar(new DataRequestError({ message: 'x', code: '' }, 503));
    expect(servidor.userMessage.startsWith(textos.NO_PUDIMOS_REVISAR)).toBe(true);
    expect(servidor.retryable).toBe(true);
  });

  const base = (paso: 'anotado' | 'sin-borrador' | 'perdido' | 'cerrado') => ({
    escritor: { antesDeEnviar: vi.fn(() => paso) },
    claves: ['a'],
    yaConsultado: false,
    hayBorradorGuardado: vi.fn(() => false),
    consultar: vi.fn(async () => null),
  });

  it('anotado y sin borrador: se manda', async () => {
    for (const paso of ['anotado', 'sin-borrador'] as const) {
      const args = base(paso);
      expect(await anotarIntento(args)).toBeNull();
      expect(args.escritor.antesDeEnviar).toHaveBeenCalledWith(['a']);
      expect(args.consultar).not.toHaveBeenCalled();
    }
  });

  it('cerrado: no se manda', async () => {
    expect(await anotarIntento(base('cerrado'))).toEqual({ tipo: 'salida', motivo: 'cerrado' });
  });

  it('perdido con un borrador guardado: otra ventana', async () => {
    const args = { ...base('perdido'), hayBorradorGuardado: () => true };
    expect(await anotarIntento(args)).toEqual({ tipo: 'salida', motivo: 'otra-ventana' });
    expect(args.consultar).not.toHaveBeenCalled();
  });

  it('perdido y ya no está: consulta; si está guardado lo dice, si no, desapareció; ya consultado no repite', async () => {
    const args = base('perdido');
    expect(await anotarIntento(args)).toEqual({ tipo: 'salida', motivo: 'desaparecio' });
    expect(args.consultar).toHaveBeenCalledTimes(1);
    const guardado = { ...base('perdido'), consultar: async () => ({ tipo: 'ya-estaba', fecha: '2026-11-02' }) as const };
    expect(await anotarIntento(guardado)).toEqual({ tipo: 'ya-estaba', fecha: '2026-11-02' });
    const consultado = { ...base('perdido'), yaConsultado: true };
    expect(await anotarIntento(consultado)).toEqual({ tipo: 'salida', motivo: 'desaparecio' });
    expect(consultado.consultar).not.toHaveBeenCalled();
  });
});

describe('guardar sin actualizar (un gasto recuperado)', () => {
  const columns: GastoColumns = {
    categoria_id: PEAJES,
    monto: 800,
    fecha: '2026-11-30',
    viaje_id: null,
    descripcion: null,
    metodo_pago: 'efectivo',
    litros: null,
    precio_por_litro: null,
    km_odometro: null,
    tanque_lleno: null,
    camion_id: null,
  };
  const duplicado = () => new DataRequestError({ message: `duplicate key value violates unique constraint "${CLIENT_REF_CONSTRAINT}"`, code: '23505' });
  const io = () => ({
    insert: vi.fn(async () => {
      throw duplicado();
    }),
    insertMany: vi.fn(async () => {
      throw duplicado();
    }),
    updateByClientRef: vi.fn(async () => {}),
  });

  it('un gasto: «ya existe» es `ya-existia`, sin UPDATE, aunque antes se haya mandado otra cosa', async () => {
    const escritura = io();
    const sent = new Set(['otra huella']);
    expect(await crearGasto({ columns, clientRef: uuid(1), sent, io: escritura, sinActualizar: true })).toBe('ya-existia');
    expect(escritura.updateByClientRef).not.toHaveBeenCalled();
    // Por defecto sigue igual: actualiza.
    expect(await crearGasto({ columns, clientRef: uuid(1), sent: new Set(['otra huella']), io: escritura })).toBe('ya-guardado-actualizado');
    expect(escritura.updateByClientRef).toHaveBeenCalledTimes(1);
  });

  it('un gasto: lo que entra bien sigue siendo `creado` y otros errores se propagan', async () => {
    const bien = { insert: vi.fn(async () => {}), updateByClientRef: vi.fn() };
    expect(await crearGasto({ columns, clientRef: uuid(1), sent: new Set(), io: bien, sinActualizar: true })).toBe('creado');
    const mal = {
      insert: async () => {
        throw new DataRequestError({ message: 'otro único', code: '23505' });
      },
      updateByClientRef: vi.fn(),
    };
    await expect(crearGasto({ columns, clientRef: uuid(1), sent: new Set(), io: mal, sinActualizar: true })).rejects.toThrow('otro único');
  });

  it('varios: «ya existe» es `ya-existian`, sin UPDATE ni reinsertar lo que falte', async () => {
    const escritura = io();
    const items = [
      { columns, clientRef: uuid(1) },
      { columns: { ...columns, categoria_id: LAVADO }, clientRef: uuid(2) },
    ];
    const sent = new Set(['["otra"]\nx']);
    expect(await crearGastos({ items, sent, io: escritura, sinActualizar: true })).toBe('ya-existian');
    expect(escritura.insertMany).toHaveBeenCalledTimes(1);
    expect(escritura.updateByClientRef).not.toHaveBeenCalled();
    // Por defecto sigue igual: con otras claves mandadas antes, no toca la red.
    await expect(crearGastos({ items, sent: new Set(['["otra"]\nx']), io: escritura })).rejects.toBeInstanceOf(LoteDeGastosDistintoError);
    expect(escritura.insertMany).toHaveBeenCalledTimes(1);
  });
});

describe('el envío de un gasto recuperado', () => {
  it('arranca con las claves del borrador (copiadas) y sin huellas', () => {
    const porCategoria = new Map([[PEAJES, uuid(61)]]);
    const envio = envioConClaves({ unica: uuid(60), porCategoria });
    expect(envio.clave).toBe(uuid(60));
    expect([...envio.porCategoria]).toEqual([[PEAJES, uuid(61)]]);
    expect(envio.porCategoria).not.toBe(porCategoria);
    expect(envio.sent.size).toBe(0);
    expect(clavesDelEnvio(envio)).toEqual({ unica: uuid(60), porCategoria: envio.porCategoria });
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
  it('español neutro de «tú», sin voseo ni palabras de programador', () => {
    expect(todos.length).toBeGreaterThan(30);
    for (const texto of todos) {
      expect(texto).not.toMatch(/(?<![\p{L}])(acá|vos|tenés|podés|querés|revisá|tocá|elegí|escribí|anotá|mirá)(?![\p{L}])/iu);
      expect(texto).not.toMatch(/borrador|client_ref|clave|lote|servidor|base de datos|storage/i);
    }
  });
  it('la pregunta y el aviso de descartar son los pedidos', () => {
    expect(textos.tituloDeLaPregunta('de hoy a las 10:32')).toBe('Tienes un gasto sin guardar (de hoy a las 10:32)');
    expect(textos.AVISO_AL_DESCARTAR).toBe('Puede que ya se haya guardado; descartar no lo borra. Revisa la lista.');
    expect(textos.TITULO_YA_ESTABA).toBe('Ya estaba guardado, revísalo en Gastos.');
    expect(textos.PUEDE_TENER_DATOS_ANTERIORES).toBe('Puede tener los datos de un intento anterior.');
  });
  it('los avisos de «Ya estaba guardado»: uno con varias líneas y otro, distinto, con una sola', () => {
    expect(textos.SI_FALTA_ALGUNO).toBe('Si falta alguno, anótalo como un gasto nuevo.');
    expect(textos.SI_NO_ES_EL_MISMO).toBe('Si no es el mismo, anótalo como un gasto nuevo.');
    expect(textos.SI_NO_ES_EL_MISMO).not.toBe(textos.SI_FALTA_ALGUNO);
  });
});
