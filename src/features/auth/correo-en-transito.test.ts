import { describe, expect, it } from 'vitest';

import { MAX_CORREO_LENGTH, estadoConCorreo, leerCorreoDeState } from './correo-en-transito';

// El largo máximo va como número literal (no la constante del código): si alguien la cambia, estas pruebas tienen que fallar.
const MAXIMO = 254;
const correoDeLargo = (largo: number) => `${'a'.repeat(largo - 12)}@ejemplo.com`;

// El correo viaja entre «Ingresar» y «¿Olvidaste tu contraseña?» por el `state` del enrutador. Quien lo recibe no confía en lo que
// trae: solo un texto, sin espacios en los bordes, de 1 a 254 caracteres. Todo lo demás se ignora.
const CORREO = 'persona@ejemplo.com';

describe('MAX_CORREO_LENGTH', () => {
  it('es 254: el máximo de una dirección de correo', () => {
    expect(MAX_CORREO_LENGTH).toBe(254);
  });
});

describe('leerCorreoDeState', () => {
  it('lee el correo de un state { correo: texto }', () => {
    expect(leerCorreoDeState({ correo: CORREO })).toBe(CORREO);
  });

  it('le saca los espacios de los bordes', () => {
    expect(leerCorreoDeState({ correo: `  ${CORREO}\n` })).toBe(CORREO);
  });

  it('acepta justo 254 caracteres y rechaza 255', () => {
    const justo = correoDeLargo(MAXIMO);
    expect(justo).toHaveLength(254);
    expect(leerCorreoDeState({ correo: justo })).toBe(justo);
    expect(leerCorreoDeState({ correo: correoDeLargo(255) })).toBe('');
  });

  it('el largo se mide DESPUÉS de sacar los espacios', () => {
    const justo = correoDeLargo(254);
    expect(leerCorreoDeState({ correo: `   ${justo}   ` })).toBe(justo);
  });

  it.each<[string, unknown]>([
    ['undefined (no vino state)', undefined],
    ['null', null],
    ['un texto suelto', CORREO],
    ['un número', 42],
    ['un arreglo', [CORREO]],
    ['un objeto sin `correo`', {}],
    ['otra clave', { email: CORREO }],
    ['correo numérico', { correo: 123 }],
    ['correo nulo', { correo: null }],
    ['correo arreglo', { correo: [CORREO] }],
    ['correo objeto', { correo: { valor: CORREO } }],
    ['correo vacío', { correo: '' }],
    ['correo de solo espacios', { correo: '   ' }],
    ['correo demasiado largo', { correo: 'a'.repeat(255) }],
  ])('ignora %s', (_nombre, state) => {
    expect(leerCorreoDeState(state)).toBe('');
  });
});

describe('estadoConCorreo', () => {
  it('con un correo devuelve { correo } (sin espacios en los bordes)', () => {
    expect(estadoConCorreo(CORREO)).toEqual({ correo: CORREO });
    expect(estadoConCorreo(`  ${CORREO} `)).toEqual({ correo: CORREO });
  });

  it('con el correo vacío no manda nada (undefined, no un objeto)', () => {
    expect(estadoConCorreo('')).toBeUndefined();
    expect(estadoConCorreo('   ')).toBeUndefined();
  });

  it('un correo demasiado largo tampoco se manda', () => {
    expect(estadoConCorreo(correoDeLargo(255))).toBeUndefined();
    expect(estadoConCorreo(correoDeLargo(254))).toEqual({ correo: correoDeLargo(254) });
  });

  it('lo que se manda es lo que el otro lado lee', () => {
    expect(leerCorreoDeState(estadoConCorreo(` ${CORREO} `))).toBe(CORREO);
  });
});
