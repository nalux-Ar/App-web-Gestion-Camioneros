import { describe, expect, it, vi } from 'vitest';

import {
  MAX_CARACTERES_BORRADOR,
  MAX_CLAVES_BORRADOR,
  PREFIJO_BORRADOR,
  TOLERANCIA_RELOJ_MS,
  VIGENCIA_BORRADOR_MS,
  analizarSobre,
  claveDeBorrador,
  duenoDeLaClave,
  huellaDeContenido,
  idGuardado,
  partesDeLaClave,
  serializarSobre,
  type SobreDeBorrador,
} from './borrador-sobre';

const uuid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const USUARIO = uuid(1);
const CUENTA = uuid(2);
const AHORA = 1_800_000_000_000;

const crudoValido = (cambios: Record<string, unknown> = {}) =>
  JSON.stringify({
    v: 1,
    userId: USUARIO,
    transportistaId: CUENTA,
    guardadoEn: AHORA - 1000,
    id: uuid(3),
    pestana: uuid(4),
    clave: uuid(5),
    clavesPorCategoria: [
      [uuid(10), uuid(6)],
      [uuid(11), uuid(7)],
    ],
    intentadas: [uuid(5)],
    datos: { origen: 'Ciudad Norte' },
    ...cambios,
  });

const analizar = (crudo: string) => analizarSobre(crudo, { userId: USUARIO, transportistaId: CUENTA, ahora: AHORA });

describe('claves de borrador', () => {
  it('el formato es elan:borrador:v1:<userId>:<tipo>', () => {
    expect(claveDeBorrador(USUARIO, 'gasto')).toBe(`elan:borrador:v1:${USUARIO}:gasto`);
    expect(claveDeBorrador(USUARIO, 'viaje')).toBe(`elan:borrador:v1:${USUARIO}:viaje`);
    expect(claveDeBorrador(USUARIO, 'viaje').startsWith(PREFIJO_BORRADOR)).toBe(true);
  });

  it('partesDeLaClave: solo las de esta versión, con un usuario y un tipo que valen', () => {
    expect(partesDeLaClave(claveDeBorrador(USUARIO, 'gasto'))).toEqual({ userId: USUARIO, tipo: 'gasto' });
    for (const mala of [
      `elan:borrador:v2:${USUARIO}:gasto`,
      `elan:borrador:v1:${USUARIO}:cliente`,
      `elan:borrador:v1:${USUARIO}`,
      `elan:borrador:v1:${USUARIO}:gasto:extra`,
      'elan:borrador:v1:otro:gasto',
      'elan:borrador:',
      `otra:borrador:v1:${USUARIO}:gasto`,
    ]) {
      expect(partesDeLaClave(mala)).toBeNull();
    }
  });

  it('duenoDeLaClave: el de cualquier versión', () => {
    expect(duenoDeLaClave(`elan:borrador:v7:${USUARIO}:loquesea`)).toBe(USUARIO);
    expect(duenoDeLaClave('elan:borrador:roto')).toBeUndefined();
  });
});

describe('analizarSobre', () => {
  it('lee un sobre válido y arma las claves como Map', () => {
    expect(analizar(crudoValido())).toEqual({
      userId: USUARIO,
      transportistaId: CUENTA,
      guardadoEn: AHORA - 1000,
      id: uuid(3),
      pestana: uuid(4),
      claves: {
        unica: uuid(5),
        porCategoria: new Map([
          [uuid(10), uuid(6)],
          [uuid(11), uuid(7)],
        ]),
      },
      intentadas: [uuid(5)],
      datos: { origen: 'Ciudad Norte' },
    });
  });

  it('arma el resultado campo por campo: lo que sobra en lo guardado no pasa', () => {
    const crudo = crudoValido({ sent: ['x'], bloqueo: 'varias', sinSalida: true }).replace('{', '{"__proto__":{"v":1},');
    const sobre = analizar(crudo)!;
    expect(Object.keys(sobre).sort()).toEqual(
      ['claves', 'datos', 'guardadoEn', 'id', 'intentadas', 'pestana', 'transportistaId', 'userId'].sort(),
    );
    expect(Object.getPrototypeOf(sobre)).toBe(Object.prototype);
  });

  it('sin transportista esperado (barrido) acepta cualquiera que sea un uuid', () => {
    expect(analizarSobre(crudoValido({ transportistaId: uuid(99) }), { userId: USUARIO, ahora: AHORA })).not.toBeNull();
    expect(analizarSobre(crudoValido({ transportistaId: 'x' }), { userId: USUARIO, ahora: AHORA })).toBeNull();
  });

  it.each([
    ['no es JSON', '{"v":1'],
    ['es null', 'null'],
    ['es una lista', '[]'],
    ['es un texto', '"hola"'],
    ['versión 2', crudoValido({ v: 2 })],
    ['versión como texto', crudoValido({ v: '1' })],
    ['sin versión', crudoValido({ v: undefined })],
    ['otro usuario', crudoValido({ userId: uuid(50) })],
    ['usuario que no es uuid', crudoValido({ userId: 'user-a' })],
    ['otra cuenta', crudoValido({ transportistaId: uuid(51) })],
    ['cuenta ausente', crudoValido({ transportistaId: undefined })],
    ['hora como texto', crudoValido({ guardadoEn: String(AHORA) })],
    ['hora ausente', crudoValido({ guardadoEn: undefined })],
    ['hora nula', crudoValido({ guardadoEn: null })],
    ['hora futura más allá de la tolerancia', crudoValido({ guardadoEn: AHORA + TOLERANCIA_RELOJ_MS + 1 })],
    ['vencido justo a las 48 h', crudoValido({ guardadoEn: AHORA - VIGENCIA_BORRADOR_MS })],
    ['vencido hace rato', crudoValido({ guardadoEn: 0 })],
    ['id que no es uuid', crudoValido({ id: '1' })],
    ['token que no es uuid', crudoValido({ pestana: '' })],
    ['clave única que no es uuid', crudoValido({ clave: 'abc' })],
    ['sin clave única', crudoValido({ clave: undefined })],
    ['claves por categoría que no son lista', crudoValido({ clavesPorCategoria: {} })],
    ['par de largo 1', crudoValido({ clavesPorCategoria: [[uuid(10)]] })],
    ['par de largo 3', crudoValido({ clavesPorCategoria: [[uuid(10), uuid(6), uuid(7)]] })],
    ['par que no es lista', crudoValido({ clavesPorCategoria: [{ 0: uuid(10), 1: uuid(6), length: 2 }] })],
    ['categoría que no es uuid', crudoValido({ clavesPorCategoria: [['x', uuid(6)]] })],
    ['clave de categoría que no es uuid', crudoValido({ clavesPorCategoria: [[uuid(10), 'x']] })],
    [
      'categoría repetida',
      crudoValido({
        clavesPorCategoria: [
          [uuid(10), uuid(6)],
          [uuid(10).toUpperCase(), uuid(7)],
        ],
      }),
    ],
    [
      'misma clave en dos categorías (sin mirar mayúsculas)',
      crudoValido({
        clavesPorCategoria: [
          [uuid(10), 'abcdef00-0000-4000-8000-000000000000'],
          [uuid(11), 'ABCDEF00-0000-4000-8000-000000000000'],
        ],
      }),
    ],
    ['una categoría con la clave única', crudoValido({ clavesPorCategoria: [[uuid(10), uuid(5)]] })],
    ['intentadas que no son lista', crudoValido({ intentadas: uuid(5) })],
    ['sin intentadas', crudoValido({ intentadas: undefined })],
    ['una intentada que no es uuid', crudoValido({ intentadas: [uuid(5), 'x'] })],
    ['demasiadas intentadas', crudoValido({ intentadas: Array.from({ length: MAX_CLAVES_BORRADOR + 1 }, (_, i) => uuid(i)) })],
    [
      'demasiadas claves por categoría',
      crudoValido({
        clavesPorCategoria: Array.from({ length: MAX_CLAVES_BORRADOR + 1 }, (_, i) => [uuid(1000 + i), uuid(2000 + i)]),
      }),
    ],
    ['datos ausentes', crudoValido({ datos: undefined })],
    ['datos nulos', crudoValido({ datos: null })],
    ['datos que son lista', crudoValido({ datos: [] })],
  ])('rechaza: %s', (_caso, crudo) => {
    expect(analizar(crudo)).toBeNull();
  });

  it('rechaza una hora infinita (1e999 se lee como Infinity)', () => {
    const crudo = crudoValido().replace(/"guardadoEn":\d+/, '"guardadoEn":-1e999');
    expect(crudo).toContain('-1e999');
    expect(analizar(crudo)).toBeNull();
  });

  it('en el límite: la hora de ahora y la de hace 48 h menos 1 ms valen', () => {
    expect(analizar(crudoValido({ guardadoEn: AHORA }))).not.toBeNull();
    expect(analizar(crudoValido({ guardadoEn: AHORA - VIGENCIA_BORRADOR_MS + 1 }))).not.toBeNull();
    expect(VIGENCIA_BORRADOR_MS).toBe(172_800_000);
  });

  it('tolera hasta 5 minutos de hora futura (el reloj del teléfono se corrige) y la conserva tal cual', () => {
    expect(TOLERANCIA_RELOJ_MS).toBe(300_000);
    for (const adelanto of [1, 60_000, TOLERANCIA_RELOJ_MS]) {
      expect(analizar(crudoValido({ guardadoEn: AHORA + adelanto }))?.guardadoEn).toBe(AHORA + adelanto);
    }
    expect(analizar(crudoValido({ guardadoEn: AHORA + TOLERANCIA_RELOJ_MS + 1 }))).toBeNull();
    expect(analizar(crudoValido({ guardadoEn: AHORA + VIGENCIA_BORRADOR_MS }))).toBeNull();
  });

  it('la tolerancia no estira el vencimiento: sigue siendo a las 48 h de la hora guardada', () => {
    const guardadoEn = AHORA + TOLERANCIA_RELOJ_MS;
    const a = (ahora: number) => analizarSobre(crudoValido({ guardadoEn }), { userId: USUARIO, ahora });
    expect(a(guardadoEn + VIGENCIA_BORRADOR_MS - 1)).not.toBeNull();
    expect(a(guardadoEn + VIGENCIA_BORRADOR_MS)).toBeNull();
  });

  it('el tope de tamaño se mira ANTES de JSON.parse', () => {
    const base = crudoValido({ datos: { texto: '' } });
    const justo = crudoValido({ datos: { texto: 'a'.repeat(MAX_CARACTERES_BORRADOR - base.length) } });
    expect(justo).toHaveLength(MAX_CARACTERES_BORRADOR);
    expect(analizar(justo)).not.toBeNull();

    const parse = vi.spyOn(JSON, 'parse');
    expect(analizar(`${justo} `)).toBeNull();
    expect(idGuardado(`${justo} `)).toBeNull();
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
  });
});

describe('idGuardado', () => {
  it('da el id aunque el resto no sirva, y null si no hay un uuid', () => {
    expect(idGuardado(JSON.stringify({ id: uuid(3), v: 9 }))).toBe(uuid(3));
    for (const mala of ['{', 'null', '[]', '{}', '{"id":"x"}']) expect(idGuardado(mala)).toBeNull();
  });
});

describe('serializarSobre', () => {
  const sobre = (cambios: Partial<SobreDeBorrador> = {}): SobreDeBorrador => ({
    userId: USUARIO,
    transportistaId: CUENTA,
    guardadoEn: AHORA,
    id: uuid(3),
    pestana: uuid(4),
    claves: { unica: uuid(5), porCategoria: new Map([[uuid(10), uuid(6)]]) },
    intentadas: [uuid(6)],
    datos: { origen: 'Ciudad Norte', destino: 'Puerto Sur' },
    ...cambios,
  });

  it('ida y vuelta: el Map se guarda como lista y se vuelve a leer igual', () => {
    const serial = serializarSobre(sobre())!;
    const plano = JSON.parse(serial.crudo) as Record<string, unknown>;
    expect(plano.clave).toBe(uuid(5));
    expect(plano.clavesPorCategoria).toEqual([[uuid(10), uuid(6)]]);
    expect(serial.releido).toEqual(sobre());
    expect(analizar(serial.crudo)).toEqual(sobre());
  });

  it('guarda solo los campos del sobre', () => {
    const conDeMas = { ...sobre(), sent: new Set(['x']), bloqueo: 'varias' } as unknown as SobreDeBorrador;
    expect(Object.keys(JSON.parse(serializarSobre(conDeMas)!.crudo) as object)).toEqual([
      'v',
      'userId',
      'transportistaId',
      'guardadoEn',
      'id',
      'pestana',
      'clave',
      'clavesPorCategoria',
      'intentadas',
      'datos',
    ]);
  });

  it('sirve con una hora vieja: acá se mira la forma, no el vencimiento', () => {
    expect(serializarSobre(sobre({ guardadoEn: 5 }))).not.toBeNull();
  });

  it.each([
    ['un Map en los datos', { datos: { entregas: new Map() } }],
    ['un Set bien adentro', { datos: { a: { b: [new Set([1])] } } }],
    ['un BigInt', { datos: { n: 10n } }],
    ['un id que no es uuid', { id: 'x' }],
    ['un usuario que no es uuid', { userId: 'user-a' }],
    ['una cuenta que no es uuid', { transportistaId: '' }],
    ['una clave que no es uuid', { claves: { unica: '', porCategoria: new Map() } }],
    ['claves repetidas', { claves: { unica: uuid(5), porCategoria: new Map([[uuid(10), uuid(5)]]) } }],
    ['una intentada que no es uuid', { intentadas: ['x'] }],
    ['datos que no son un objeto', { datos: 'texto' }],
    ['demasiado grande', { datos: { texto: 'a'.repeat(MAX_CARACTERES_BORRADOR) } }],
  ])('no serializa %s', (_caso, cambios) => {
    expect(serializarSobre(sobre(cambios as Partial<SobreDeBorrador>))).toBeNull();
  });

  it('un viaje al máximo (100 entregas de 2.000 caracteres) entra holgado', () => {
    const entregas = Array.from({ length: 100 }, () => ({ clienteId: uuid(20), incidencias: '🚚'.repeat(2000) }));
    expect(serializarSobre(sobre({ datos: { entregas, observaciones: '\n'.repeat(2000) } }))).not.toBeNull();
  });
});

describe('huellaDeContenido', () => {
  const claves = { unica: uuid(5), porCategoria: new Map([[uuid(10), uuid(6)]]) };

  it('no depende del orden de los campos, de las categorías ni de las intentadas', () => {
    const a = huellaDeContenido(
      {
        unica: uuid(5),
        porCategoria: new Map([
          [uuid(10), uuid(6)],
          [uuid(11), uuid(7)],
        ]),
      },
      [uuid(6), uuid(7)],
      { x: 1, y: { b: 2, a: 1 } },
    );
    const b = huellaDeContenido(
      {
        unica: uuid(5),
        porCategoria: new Map([
          [uuid(11), uuid(7)],
          [uuid(10), uuid(6)],
        ]),
      },
      new Set([uuid(7), uuid(6)]),
      { y: { a: 1, b: 2 }, x: 1 },
    );
    expect(a).toBe(b);
  });

  it('cambia si cambian los datos, el orden de una lista, las claves o las intentadas', () => {
    const base = huellaDeContenido(claves, [], { lista: [1, 2] });
    expect(huellaDeContenido(claves, [], { lista: [2, 1] })).not.toBe(base);
    expect(huellaDeContenido(claves, [], { lista: [1, 3] })).not.toBe(base);
    expect(huellaDeContenido(claves, [uuid(5)], { lista: [1, 2] })).not.toBe(base);
    expect(huellaDeContenido({ ...claves, unica: uuid(8) }, [], { lista: [1, 2] })).not.toBe(base);
    expect(huellaDeContenido({ ...claves, porCategoria: new Map() }, [], { lista: [1, 2] })).not.toBe(base);
  });

  it('da null con datos que no son JSON', () => {
    expect(huellaDeContenido(claves, [], { m: new Map() })).toBeNull();
    expect(huellaDeContenido(claves, [], { s: new Set() })).toBeNull();
  });
});
