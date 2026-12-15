import { describe, expect, it } from 'vitest';

import { AVISO_CUENTA_BORRADA, estadoCuentaBorrada, leerCuentaBorradaDeState } from './cuenta-borrada-en-transito';

describe('el aviso «Tu cuenta se borró.» en tránsito', () => {
  it('el texto es el acordado', () => {
    expect(AVISO_CUENTA_BORRADA).toBe('Tu cuenta se borró.');
  });

  it('lo que se manda se lee de vuelta', () => {
    expect(estadoCuentaBorrada()).toEqual({ cuentaBorrada: true });
    expect(leerCuentaBorradaDeState(estadoCuentaBorrada())).toBe(true);
  });

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['un texto', 'cuentaBorrada'],
    ['true suelto', true],
    ['un arreglo', [true]],
    ['la clave con otro tipo', { cuentaBorrada: 'true' }],
    ['la clave en false', { cuentaBorrada: false }],
    ['otra clave', { correo: 'persona@ejemplo.com' }],
  ])('solo el `true` exacto vale: %s → no', (_nombre, state) => {
    expect(leerCuentaBorradaDeState(state)).toBe(false);
  });

  it('un state con el correo Y el aviso sigue siendo válido para cada lector', () => {
    expect(leerCuentaBorradaDeState({ correo: 'persona@ejemplo.com', cuentaBorrada: true })).toBe(true);
  });
});
