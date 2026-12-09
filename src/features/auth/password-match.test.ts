import { describe, expect, it } from 'vitest';

import { getPasswordMatchState } from './password-match';

// Cuándo las dos contraseñas de una pantalla de contraseña NUEVA «están bien» (verde), «no coinciden» o no hay nada que decir.
describe('getPasswordMatchState', () => {
  it('segundo campo vacío: nada que decir (aunque el primero esté escrito)', () => {
    expect(getPasswordMatchState('', '')).toBe('idle');
    expect(getPasswordMatchState('ClaveDePrueba1', '')).toBe('idle');
  });

  it('coinciden y cumplen los requisitos (8 o más, una letra, un número): `match`', () => {
    expect(getPasswordMatchState('ClaveDePrueba1', 'ClaveDePrueba1')).toBe('match');
    expect(getPasswordMatchState('abcdefg1', 'abcdefg1')).toBe('match'); // justo 8
  });

  it('coinciden pero NO cumplen los requisitos: neutro (la lista de requisitos ya dice qué falta)', () => {
    expect(getPasswordMatchState('abc', 'abc')).toBe('idle'); // corta
    expect(getPasswordMatchState('abcdefgh', 'abcdefgh')).toBe('idle'); // sin número
    expect(getPasswordMatchState('12345678', '12345678')).toBe('idle'); // sin letra
    expect(getPasswordMatchState('abcdefg', 'abcdefg')).toBe('idle'); // 7 caracteres
  });

  it('el segundo campo tiene texto y no es igual: `mismatch`, en vivo (también mientras todavía se está escribiendo)', () => {
    expect(getPasswordMatchState('ClaveDePrueba1', 'C')).toBe('mismatch');
    expect(getPasswordMatchState('ClaveDePrueba1', 'ClaveDePrueba')).toBe('mismatch');
    expect(getPasswordMatchState('ClaveDePrueba1', 'ClaveDePrueba12')).toBe('mismatch');
  });

  it('distingue mayúsculas y espacios (son contraseñas, no texto)', () => {
    expect(getPasswordMatchState('ClaveDePrueba1', 'clavedeprueba1')).toBe('mismatch');
    expect(getPasswordMatchState('ClaveDePrueba1', 'ClaveDePrueba1 ')).toBe('mismatch');
  });

  it('con el primero vacío y algo en el segundo: no coinciden', () => {
    expect(getPasswordMatchState('', 'ClaveDePrueba1')).toBe('mismatch');
  });
});
