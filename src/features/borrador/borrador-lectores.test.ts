import { describe, expect, it } from 'vitest';

import {
  leerBooleano,
  leerFecha,
  leerFechaOVacia,
  leerLista,
  leerObjeto,
  leerOpcion,
  leerTexto,
  leerUuid,
  leerUuidOVacio,
} from './borrador-lectores';

const ID = 'a0000000-0000-4000-8000-000000000001';

describe('lectores del borrador', () => {
  it('leerObjeto: solo objetos simples', () => {
    const objeto = { a: 1 };
    expect(leerObjeto(objeto)).toBe(objeto);
    for (const otro of [null, undefined, [], 'texto', 3, true]) expect(leerObjeto(otro)).toBeNull();
  });

  it('leerTexto: texto de hasta el tope, contando caracteres como la base; el largo se rechaza entero', () => {
    expect(leerTexto('', 3)).toBe('');
    expect(leerTexto('abc', 3)).toBe('abc');
    expect(leerTexto('🚚🚚🚚', 3)).toBe('🚚🚚🚚'); // 3 caracteres, 6 unidades UTF-16
    expect(leerTexto('abcd', 3)).toBeNull();
    expect(leerTexto('🚚🚚🚚🚚', 3)).toBeNull();
    for (const otro of [null, undefined, 3, ['a'], { length: 1 }]) expect(leerTexto(otro, 3)).toBeNull();
  });

  it('leerBooleano: solo true o false', () => {
    expect(leerBooleano(true)).toBe(true);
    expect(leerBooleano(false)).toBe(false);
    for (const otro of [0, 1, 'true', null, undefined]) expect(leerBooleano(otro)).toBeNull();
  });

  it('leerUuid y leerUuidOVacio', () => {
    expect(leerUuid(ID)).toBe(ID);
    expect(leerUuid('')).toBeNull();
    expect(leerUuidOVacio('')).toBe('');
    expect(leerUuidOVacio(ID)).toBe(ID);
    for (const otro of ['x', `${ID} `, `${ID}0`, null, 5]) {
      expect(leerUuid(otro)).toBeNull();
      expect(leerUuidOVacio(otro)).toBeNull();
    }
  });

  it('leerFecha y leerFechaOVacia: solo fechas que existen', () => {
    expect(leerFecha('2026-02-28')).toBe('2026-02-28');
    expect(leerFechaOVacia('2028-02-29')).toBe('2028-02-29');
    expect(leerFecha('')).toBeNull();
    expect(leerFechaOVacia('')).toBe('');
    for (const otra of ['2026-02-30', '2026-13-01', '26-01-01', '2026-1-1', 'hoy', 20260101, null]) {
      expect(leerFecha(otra)).toBeNull();
      expect(leerFechaOVacia(otra)).toBeNull();
    }
  });

  it('leerOpcion: solo un valor de la lista, también el vacío', () => {
    const opciones = ['', 'si', 'no'] as const;
    expect(leerOpcion('', opciones)).toBe('');
    expect(leerOpcion('si', opciones)).toBe('si');
    for (const otro of ['SI', 'tal vez', null, undefined, 0]) expect(leerOpcion(otro, opciones)).toBeNull();
  });

  it('leerLista: todo o nada, con tope (no recorta)', () => {
    expect(leerLista([], 2, leerUuid)).toEqual([]);
    expect(leerLista([ID, ID], 2, leerUuid)).toEqual([ID, ID]);
    expect(leerLista([ID, ID, ID], 2, leerUuid)).toBeNull();
    expect(leerLista([ID, 'x'], 2, leerUuid)).toBeNull();
    for (const otro of [null, 'a', { 0: ID, length: 1 }]) expect(leerLista(otro, 2, leerUuid)).toBeNull();
  });
});
