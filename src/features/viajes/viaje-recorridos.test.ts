import { describe, expect, it } from 'vitest';

import { MAX_RECORRIDOS, TITULO_REPETIR_RECORRIDO, recorridoSinEscribir, recorridosRecientes } from './viaje-recorridos';

const viaje = (origen: string, destino: string) => ({ origen, destino });
/** Solo lo que se muestra (y lo que se completa al tocar). */
const pares = (viajes: Array<{ origen: string; destino: string }>) =>
  recorridosRecientes(viajes).map(({ origen, destino }) => [origen, destino]);

describe('textos y tope', () => {
  it('el título y como máximo 3 recorridos', () => {
    expect(TITULO_REPETIR_RECORRIDO).toBe('Repetir un recorrido');
    expect(MAX_RECORRIDOS).toBe(3);
  });
});

describe('recorridosRecientes', () => {
  it('sin viajes no hay recorridos', () => {
    expect(recorridosRecientes([])).toEqual([]);
  });

  it('los 3 primeros recorridos distintos, en el orden en que vienen (del más nuevo al más viejo)', () => {
    expect(
      pares([
        viaje('Ciudad Norte', 'Puerto Sur'),
        viaje('Villa Ejemplo', 'Campo Modelo'),
        viaje('Paraje Ejemplo', 'Ciudad Norte'),
        viaje('Puerto Sur', 'Villa Ejemplo'),
      ]),
    ).toEqual([
      ['Ciudad Norte', 'Puerto Sur'],
      ['Villa Ejemplo', 'Campo Modelo'],
      ['Paraje Ejemplo', 'Ciudad Norte'],
    ]);
  });

  it('con menos de 3, los que haya', () => {
    expect(pares([viaje('Ciudad Norte', 'Puerto Sur'), viaje('Ciudad Norte', 'Puerto Sur')])).toEqual([['Ciudad Norte', 'Puerto Sur']]);
  });

  it('los repetidos no ocupan lugar: el tope se cuenta sobre los distintos', () => {
    const repetido = viaje('Ciudad Norte', 'Puerto Sur');
    expect(pares([repetido, repetido, repetido, repetido, viaje('Villa Ejemplo', 'Campo Modelo'), repetido, viaje('Paraje Ejemplo', 'Puerto Sur')])).toEqual([
      ['Ciudad Norte', 'Puerto Sur'],
      ['Villa Ejemplo', 'Campo Modelo'],
      ['Paraje Ejemplo', 'Puerto Sur'],
    ]);
  });

  it('la ida y la vuelta son recorridos distintos', () => {
    expect(pares([viaje('Ciudad Norte', 'Puerto Sur'), viaje('Puerto Sur', 'Ciudad Norte')])).toEqual([
      ['Ciudad Norte', 'Puerto Sur'],
      ['Puerto Sur', 'Ciudad Norte'],
    ]);
  });

  it('mismo origen con otro destino (o al revés) es otro recorrido', () => {
    expect(
      pares([viaje('Ciudad Norte', 'Puerto Sur'), viaje('Ciudad Norte', 'Villa Ejemplo'), viaje('Campo Modelo', 'Puerto Sur')]),
    ).toHaveLength(3);
  });

  it.each([
    ['mayúsculas', 'CIUDAD NORTE', 'puerto sur'],
    ['acentos', 'Ciudád Nórte', 'Puérto Súr'],
    ['diéresis', 'Ciüdad Norte', 'Puerto Sür'],
    ['espacios a los costados', '  Ciudad Norte ', ' Puerto Sur  '],
    ['espacios de más en el medio', 'Ciudad    Norte', 'Puerto  Sur'],
    ['tabulación y espacio duro', 'Ciudad\tNorte', `Puerto${String.fromCharCode(160)}Sur`],
    ['acentos descompuestos (como los pega algún teclado)', 'Ciudád Nórte'.normalize('NFD'), 'Puérto Súr'.normalize('NFD')],
  ])('no distingue %s: es el mismo recorrido y queda la grafía del más reciente', (_nombre, origen, destino) => {
    expect(pares([viaje('Ciudad Norte', 'Puerto Sur'), viaje(origen, destino)])).toEqual([['Ciudad Norte', 'Puerto Sur']]);
    // Al revés: la grafía que manda es la del primero de la lista (el más reciente), sin los espacios de los costados.
    expect(pares([viaje(origen, destino), viaje('Ciudad Norte', 'Puerto Sur')])).toEqual([[origen.trim(), destino.trim()]]);
  });

  it('con la diferencia en un solo lado también se reconoce el mismo recorrido', () => {
    expect(pares([viaje('Ciudad Norte', 'Puerto Sur'), viaje('ciudad norte', 'Puerto Sur'), viaje('Ciudad Norte', 'PUERTO SUR')])).toHaveLength(1);
  });

  it('la «ñ» no es un acento: «Peña» y «Pena» son lugares distintos', () => {
    expect(pares([viaje('Villa Peña', 'Puerto Sur'), viaje('Villa Pena', 'Puerto Sur')])).toHaveLength(2);
    expect(pares([viaje('Ciudad Norte', 'La Cañada'), viaje('Ciudad Norte', 'La Canada')])).toHaveLength(2);
  });

  it('la «ñ» sí se reconoce en mayúscula y escrita en dos partes', () => {
    expect(pares([viaje('Villa Peña', 'Puerto Sur'), viaje('VILLA PEÑA', 'Puerto Sur'), viaje('Villa Peña'.normalize('NFD'), 'Puerto Sur')])).toHaveLength(1);
  });

  it('espacios de más no es lo mismo que pegar o separar palabras', () => {
    expect(pares([viaje('Ciudad Norte', 'Puerto Sur'), viaje('CiudadNorte', 'Puerto Sur')])).toHaveLength(2);
  });

  it.each([
    ['origen vacío', '', 'Puerto Sur'],
    ['destino vacío', 'Ciudad Norte', ''],
    ['origen en blanco', '   ', 'Puerto Sur'],
    ['destino en blanco', 'Ciudad Norte', ' \t '],
    ['los dos vacíos', '', ''],
  ])('un viaje con %s no cuenta ni ocupa lugar', (_nombre, origen, destino) => {
    const validos = [viaje('Ciudad Norte', 'Puerto Sur'), viaje('Villa Ejemplo', 'Campo Modelo'), viaje('Paraje Ejemplo', 'Puerto Sur')];
    expect(pares([viaje(origen, destino)])).toEqual([]);
    expect(pares([viaje(origen, destino), ...validos])).toHaveLength(3);
  });

  it('un separador dentro del nombre no junta dos recorridos distintos', () => {
    expect(pares([viaje('A → B', 'C'), viaje('A', 'B → C')])).toHaveLength(2);
    expect(pares([viaje('A|B', 'C'), viaje('A', 'B|C')])).toHaveLength(2);
    expect(pares([viaje('A","B', 'C'), viaje('A', 'B","C')])).toHaveLength(2);
  });

  it('cada recorrido tiene una clave propia (para la lista en pantalla), aunque cambie la grafía', () => {
    const recorridos = recorridosRecientes([viaje('Ciudad Norte', 'Puerto Sur'), viaje('Puerto Sur', 'Ciudad Norte'), viaje('Villa Ejemplo', 'Campo Modelo')]);
    expect(new Set(recorridos.map((r) => r.clave)).size).toBe(3);
  });

  it('no modifica los viajes que recibe', () => {
    const viajes = Object.freeze([Object.freeze(viaje('  Ciudad Norte ', 'Puerto Sur'))]);
    expect(recorridosRecientes(viajes)[0]!.origen).toBe('Ciudad Norte');
    expect(viajes[0]!.origen).toBe('  Ciudad Norte ');
  });
});

describe('recorridoSinEscribir: solo con Origen Y Destino vacíos', () => {
  it.each([
    ['', '', true],
    ['   ', '', true],
    ['', ' \t', true],
    ['  ', '  ', true],
    ['C', '', false],
    ['', 'P', false],
    ['Ciudad Norte', 'Puerto Sur', false],
    ['  x  ', '', false],
  ])('origen %j y destino %j -> %s', (origen, destino, esperado) => {
    expect(recorridoSinEscribir({ origen, destino })).toBe(esperado);
  });
});
