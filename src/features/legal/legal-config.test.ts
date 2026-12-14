import { afterEach, describe, expect, it, vi } from 'vitest';

import { leerLegalConfig, validarCorreo, validarResponsable } from './legal-config';

afterEach(() => vi.unstubAllEnvs());

describe('validarResponsable', () => {
  it('acepta un nombre y lo recorta', () => {
    expect(validarResponsable('Transportes Ejemplo')).toBe('Transportes Ejemplo');
    expect(validarResponsable('   Transportes Ejemplo \t')).toBe('Transportes Ejemplo');
  });

  it.each([
    ['vacío', ''],
    ['solo espacios', '   '],
    ['con salto de línea', 'Transportes\nEjemplo'],
    ['con tabulación en el medio', 'Transportes\tEjemplo'],
    ['con carácter nulo', 'Transportes\u0000Ejemplo'],
    ['con carácter de dirección de escritura', 'Transportes\u202EEjemplo'],
    ['de 81 caracteres', 'a'.repeat(81)],
    ['que no es texto', undefined],
    ['que no es texto (número)', 42],
  ])('devuelve null si es %s', (_, valor) => {
    expect(validarResponsable(valor)).toBeNull();
  });

  it('acepta 80 caracteres justos', () => {
    expect(validarResponsable('a'.repeat(80))).toBe('a'.repeat(80));
  });
});

describe('validarCorreo', () => {
  it.each(['contacto@ejemplo.com', '  contacto@ejemplo.com  ', 'ayuda.elan+pedidos@mail.ejemplo.com.ar', 'a_b-c@ejemplo.org'])('acepta %j', (valor) => {
    expect(validarCorreo(valor)).toBe(valor.trim());
  });

  it.each([
    ['vacío', ''],
    ['solo espacios', '   '],
    ['sin @', 'contactoejemplo.com'],
    ['con dos @', 'contacto@@ejemplo.com'],
    ['con dos @ separadas', 'a@b@ejemplo.com'],
    ['sin punto en el dominio', 'contacto@ejemplo'],
    ['con punto al final', 'contacto@ejemplo.com.'],
    ['con guion al borde de una etiqueta', 'contacto@-ejemplo.com'],
    ['con espacio en el medio', 'conta cto@ejemplo.com'],
    ['con salto de línea', 'contacto@ejemplo.com\nBcc: otra@ejemplo.com'],
    ['con ?', 'contacto@ejemplo.com?subject=x'],
    ['con &', 'contacto@ejemplo.com&cc=otra@ejemplo.com'],
    ['con #', 'contacto@ejemplo.com#x'],
    ['con %', 'contacto%40ejemplo.com'],
    ['con <', '<contacto@ejemplo.com>'],
    ['con comillas dobles', '"contacto"@ejemplo.com'],
    ['con comilla simple', "con'tacto@ejemplo.com"],
    ['con coma (dos destinatarios)', 'a@ejemplo.com,b@ejemplo.com'],
    ['con punto y coma', 'a@ejemplo.com;b@ejemplo.com'],
    ['sin parte local', '@ejemplo.com'],
    ['con parte local de 65 caracteres', `${'a'.repeat(65)}@ejemplo.com`],
    ['demasiado largo', `a@${'b'.repeat(250)}.com`],
    ['que no es texto', null],
  ])('devuelve null si es %s', (_, valor) => {
    expect(validarCorreo(valor)).toBeNull();
  });
});

describe('leerLegalConfig: lee las variables al llamar', () => {
  it('con las dos variables válidas', () => {
    vi.stubEnv('VITE_LEGAL_RESPONSABLE', ' Transportes Ejemplo ');
    vi.stubEnv('VITE_LEGAL_CORREO', ' contacto@ejemplo.com ');
    expect(leerLegalConfig()).toEqual({ responsable: 'Transportes Ejemplo', correo: 'contacto@ejemplo.com' });
  });

  it('vacías: las dos en null', () => {
    vi.stubEnv('VITE_LEGAL_RESPONSABLE', '');
    vi.stubEnv('VITE_LEGAL_CORREO', '');
    expect(leerLegalConfig()).toEqual({ responsable: null, correo: null });
  });

  it('inválidas: cada una cae sola a null sin arrastrar a la otra', () => {
    vi.stubEnv('VITE_LEGAL_RESPONSABLE', 'Transportes Ejemplo');
    vi.stubEnv('VITE_LEGAL_CORREO', 'contacto@ejemplo.com?subject=x');
    expect(leerLegalConfig()).toEqual({ responsable: 'Transportes Ejemplo', correo: null });
  });
});
