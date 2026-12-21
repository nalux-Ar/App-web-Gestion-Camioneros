// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { enlaceMercadoPago } from './enlaces.ts';

describe('enlaceMercadoPago', () => {
  it.each([
    'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_plan_id=abc',
    'https://mercadopago.com.ar/algo',
    'https://a.b.mercadopago.com.ar/x',
  ])('acepta %s', (u) => {
    expect(enlaceMercadoPago(u)).not.toBeNull();
  });

  it.each([
    'https://mercadopago.com.ar.malo.com/x',
    'https://malo.com/mercadopago.com.ar',
    'https://malo.com/?u=https://www.mercadopago.com.ar',
    'https://www.mercadopago.com.ar@malo.com/x',
    'https://usuario:clave@www.mercadopago.com.ar/x',
    'https://evilmercadopago.com.ar/x',
    'https://mercadopago.com.ar:8443/x',
    'http://www.mercadopago.com.ar/x',
    'javascript:alert(1)',
    '//www.mercadopago.com.ar/x',
    'https://www.mercadopago.com/x',
    '',
  ])('rechaza %s', (u) => {
    expect(enlaceMercadoPago(u)).toBeNull();
  });

  it('rechaza lo que no es texto', () => {
    expect(enlaceMercadoPago(null)).toBeNull();
    expect(enlaceMercadoPago(42)).toBeNull();
    expect(enlaceMercadoPago({})).toBeNull();
  });
});
