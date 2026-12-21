import { describe, expect, it } from 'vitest';

import { accesoHasta, cobroAndando, hayCobroVivo, ofrecePagar, precioDeLaBase, puedePagarAutomatico, vistaDeCobro } from './suscripcion-cobro';
import { suscripcionDeEjemplo } from './suscripcion-simulacion';
import type { MiSuscripcion } from './suscripcion-tipos';

const base = (cambios: Partial<MiSuscripcion> = {}): MiSuscripcion => ({ ...suscripcionDeEjemplo('prueba'), ...cambios });
const APAGADO = { precio_mensual: null, puede_pagar_automatico: false, cobro_automatico: false, cobro_estado: null, intento_de_pago: false } as const;

describe('vistaDeCobro: qué pantalla de cobro le toca', () => {
  it('apagado (lo de hoy en producción): sin precio y los tres booleanos en false → «apagado»', () => {
    expect(vistaDeCobro(base(APAGADO))).toBe('apagado');
  });

  it('sin datos de la suscripción → «apagado»', () => {
    expect(vistaDeCobro(null)).toBe('apagado');
  });

  it('la base no manda los campos nuevos (una base vieja) → «apagado»', () => {
    const vieja = { ...base() } as Partial<MiSuscripcion>;
    for (const campo of ['precio_mensual', 'puede_pagar_automatico', 'cobro_automatico', 'cobro_estado', 'intento_de_pago'] as const) delete vieja[campo];
    expect(vistaDeCobro(vieja as MiSuscripcion)).toBe('apagado');
  });

  it('puede pagar pero SIN precio válido → «apagado» (no se muestra un botón sin saber cuánto cuesta)', () => {
    for (const precio of [null, 0, -5, Number.NaN]) {
      expect(vistaDeCobro(base({ ...APAGADO, puede_pagar_automatico: true, precio_mensual: precio }))).toBe('apagado');
    }
  });

  it('puede pagar con precio → «puede_pagar»; con un intento reciente → «intento»', () => {
    expect(vistaDeCobro(base({ ...APAGADO, precio_mensual: 1234, puede_pagar_automatico: true }))).toBe('puede_pagar');
    expect(vistaDeCobro(base({ ...APAGADO, precio_mensual: 1234, puede_pagar_automatico: true, intento_de_pago: true }))).toBe('intento');
  });

  it.each([
    ['authorized', 'activo'],
    ['paused', 'pausado'],
    ['pending', 'pendiente'],
    [null, 'vivo'],
  ] as const)('cobro vivo en estado %s → «%s»', (estado, vista) => {
    expect(vistaDeCobro(base({ ...APAGADO, cobro_automatico: true, cobro_estado: estado }))).toBe(vista);
  });

  it('un estado raro que no conocemos con cobro vivo → «vivo» (solo se puede cancelar)', () => {
    expect(vistaDeCobro(base({ ...APAGADO, cobro_automatico: true, cobro_estado: 'cancelled' as never }))).toBe('vivo');
  });

  it('con el cobro vivo, el intento de pago no cambia la vista', () => {
    expect(vistaDeCobro(base({ ...APAGADO, cobro_automatico: true, cobro_estado: 'authorized', intento_de_pago: true }))).toBe('activo');
  });

  it('un cobro vivo se ve aunque el cobro esté apagado en la base (precio null): se tiene que poder cancelar', () => {
    expect(vistaDeCobro(base({ ...APAGADO, cobro_automatico: true, cobro_estado: 'authorized' }))).toBe('activo');
  });
});

describe('ayudas', () => {
  it('ofrecePagar: solo si la base deja pagar (principal, intento, o pendiente que se puede seguir)', () => {
    const puede = base({ ...APAGADO, precio_mensual: 10, puede_pagar_automatico: true });
    expect(ofrecePagar('puede_pagar', puede)).toBe(true);
    expect(ofrecePagar('intento', puede)).toBe(true);
    expect(ofrecePagar('pendiente', puede)).toBe(true);
    expect(ofrecePagar('pendiente', base({ ...APAGADO, cobro_automatico: true, cobro_estado: 'pending' }))).toBe(false);
    expect(ofrecePagar('activo', puede)).toBe(false);
    expect(ofrecePagar('pausado', puede)).toBe(false);
    expect(ofrecePagar('apagado', puede)).toBe(false);
  });

  it('precioDeLaBase solo vale si es un número positivo', () => {
    expect(precioDeLaBase(base({ precio_mensual: 1500 }))).toBe(1500);
    expect(precioDeLaBase(base({ precio_mensual: 0 }))).toBeNull();
    expect(precioDeLaBase(base({ precio_mensual: null }))).toBeNull();
    expect(precioDeLaBase(null)).toBeNull();
    expect(puedePagarAutomatico(null)).toBe(false);
  });

  it('hayCobroVivo y cobroAndando', () => {
    expect(hayCobroVivo(base({ cobro_automatico: true }))).toBe(true);
    expect(hayCobroVivo(base({ cobro_automatico: false }))).toBe(false);
    expect(hayCobroVivo(null)).toBe(false);
    expect(cobroAndando(base({ cobro_automatico: true, cobro_estado: 'authorized' }))).toBe(true);
    expect(cobroAndando(base({ cobro_automatico: true, cobro_estado: 'paused' }))).toBe(false);
    expect(cobroAndando(base({ cobro_automatico: false, cobro_estado: 'authorized' }))).toBe(false);
  });

  it('accesoHasta: lo pagado, o el vencimiento (el fin de la prueba) si no pagó', () => {
    expect(accesoHasta({ situacion: 'al_dia', pagado_hasta: '2027-02-10T00:00:00Z', vence_el: '2027-01-01T00:00:00Z' })).toBe('2027-02-10T00:00:00Z');
    expect(accesoHasta({ situacion: 'prueba', pagado_hasta: null, vence_el: '2027-01-01T00:00:00Z' })).toBe('2027-01-01T00:00:00Z');
  });

  it.each(['gracia', 'solo_lectura'] as const)('accesoHasta con la cuenta vencida (%s): null, esa fecha ya pasó', (situacion) => {
    expect(accesoHasta({ situacion, pagado_hasta: '2026-01-10T00:00:00Z', vence_el: '2026-01-10T00:00:00Z' })).toBeNull();
  });
});
