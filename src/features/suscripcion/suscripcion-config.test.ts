import { afterEach, describe, expect, it, vi } from 'vitest';

import { DIAS_DE_GRACIA, DIAS_DE_PRUEBA, leerSuscripcionConfig, validarLinkDePago, validarPrecioMensual } from './suscripcion-config';

afterEach(() => vi.unstubAllEnvs());

describe('validarLinkDePago: solo https y de Mercado Pago', () => {
  it.each([
    'https://mpago.la/1abcDEF',
    'https://mpago.li/2xyz',
    'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-abc',
    'https://mercadopago.com/pagar',
    'https://pago.sub.mercadopago.com.ar/algo',
    'HTTPS://MPAGO.LA/abc', // mayúsculas: el navegador las normaliza
  ])('acepta %s', (link) => {
    expect(validarLinkDePago(link)).not.toBeNull();
  });

  it.each([
    '', // vacío
    '   ',
    'mpago.la/abc', // sin esquema
    'http://mpago.la/abc', // sin https
    'javascript:alert(1)',
    'data:text/html,hola',
    'https://evilmercadopago.com/abc', // termina igual pero NO es subdominio
    'https://mercadopago.com.ar.evil.com/abc', // el dominio está al principio, no al final
    'https://example.com/?u=https://mpago.la/abc',
    'https://usuario:clave@mpago.la/abc', // credenciales en la dirección
    'https://mpago.la:8443/abc', // puerto raro
    'esto no es un link',
  ])('rechaza %j (cuenta como vacío)', (link) => {
    expect(validarLinkDePago(link)).toBeNull();
  });

  it('lo que no es texto cuenta como vacío', () => {
    expect(validarLinkDePago(undefined)).toBeNull();
    expect(validarLinkDePago(42)).toBeNull();
  });
});

describe('validarPrecioMensual: entero positivo', () => {
  it.each([
    ['12345', 12345],
    [' 1500 ', 1500],
    ['1', 1],
  ])('acepta %j', (crudo, esperado) => {
    expect(validarPrecioMensual(crudo)).toBe(esperado);
  });

  it.each(['', '0', '-5', '12.5', '12,5', '12.345', '$12345', '1e3', 'abc', '99999999999'])('rechaza %j (se oculta la línea del precio)', (crudo) => {
    expect(validarPrecioMensual(crudo)).toBeNull();
  });

  it('lo que no es texto cuenta como vacío', () => {
    expect(validarPrecioMensual(undefined)).toBeNull();
  });
});

describe('leerSuscripcionConfig', () => {
  it('lee las dos variables al llamar (no al cargar el módulo)', () => {
    vi.stubEnv('VITE_SUSCRIPCION_LINK_PAGO', 'https://mpago.la/abc');
    vi.stubEnv('VITE_SUSCRIPCION_PRECIO_MENSUAL', '12345');
    expect(leerSuscripcionConfig()).toEqual({ linkDePago: 'https://mpago.la/abc', precioMensual: 12345 });
  });

  it('sin variables, o con valores inválidos, las dos quedan en null', () => {
    vi.stubEnv('VITE_SUSCRIPCION_LINK_PAGO', 'http://otro.sitio/pagar');
    vi.stubEnv('VITE_SUSCRIPCION_PRECIO_MENSUAL', 'gratis');
    expect(leerSuscripcionConfig()).toEqual({ linkDePago: null, precioMensual: null });
  });
});

it('los días de prueba y de gracia son los de los textos', () => {
  expect(DIAS_DE_PRUEBA).toBe(30);
  expect(DIAS_DE_GRACIA).toBe(7);
});
