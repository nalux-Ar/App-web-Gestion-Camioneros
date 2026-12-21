// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { leerConfigSuscripcion, leerConfigWebhook } from './config.ts';
import { ErrorConfig } from './errores.ts';
import { ENTORNO_BASE } from './pruebas-ayuda.ts';

const leer = (extra: Record<string, string | undefined> = {}) => {
  const e = { ...ENTORNO_BASE, ...extra };
  return (n: string) => e[n];
};

function variableQueFalla(f: () => unknown): string | null {
  try {
    f();
    return null;
  } catch (e) {
    return e instanceof ErrorConfig ? e.variable : 'otro error';
  }
}

describe('configuración', () => {
  it('lee con trim y usa la llave default', () => {
    const c = leerConfigSuscripcion(leer({ APP_URL: ' https://app.test/ ' }));
    expect(c.mpAccessToken).toBe(ENTORNO_BASE.MP_ACCESS_TOKEN!.trim());
    expect(c.appUrl).toBe('https://app.test');
    expect(c.origenesPermitidos).toEqual(['https://app.test']);
  });

  it.each(['MP_ACCESS_TOKEN', 'MP_WEBHOOK_SECRET', 'MP_MODO', 'SUPABASE_URL', 'SUPABASE_SECRET_KEYS'])('si falta %s, nombra la variable en el webhook', (v) => {
    expect(variableQueFalla(() => leerConfigWebhook(leer({ [v]: undefined })))).toBe(v);
    expect(variableQueFalla(() => leerConfigWebhook(leer({ [v]: '   ' })))).toBe(v);
  });

  it.each(['APP_URL', 'SUPABASE_PUBLISHABLE_KEYS'])('si falta %s, nombra la variable en suscripcion', (v) => {
    expect(variableQueFalla(() => leerConfigSuscripcion(leer({ [v]: undefined })))).toBe(v);
  });

  it('MP_MODO solo acepta prueba o real', () => {
    expect(variableQueFalla(() => leerConfigWebhook(leer({ MP_MODO: 'Real' })))).toBe('MP_MODO');
    expect(variableQueFalla(() => leerConfigWebhook(leer({ MP_MODO: 'produccion' })))).toBe('MP_MODO');
    expect(leerConfigWebhook(leer({ MP_MODO: 'real' })).mpModo).toBe('real');
  });

  it('las llaves JSON sin default o rotas son error de configuración', () => {
    expect(variableQueFalla(() => leerConfigWebhook(leer({ SUPABASE_SECRET_KEYS: '{"otra":"x"}' })))).toBe('SUPABASE_SECRET_KEYS');
    expect(variableQueFalla(() => leerConfigWebhook(leer({ SUPABASE_SECRET_KEYS: 'no es json' })))).toBe('SUPABASE_SECRET_KEYS');
  });

  it('APP_URL y los orígenes extra: nada de comodín, rutas ni http fuera de localhost', () => {
    expect(variableQueFalla(() => leerConfigSuscripcion(leer({ APP_URL: 'https://app.test/ruta' })))).toBe('APP_URL');
    expect(variableQueFalla(() => leerConfigSuscripcion(leer({ APP_URL: 'http://app.test' })))).toBe('APP_URL');
    expect(variableQueFalla(() => leerConfigSuscripcion(leer({ APP_ORIGENES_EXTRA: '*' })))).toBe('APP_ORIGENES_EXTRA');
    const c = leerConfigSuscripcion(leer({ APP_ORIGENES_EXTRA: 'http://localhost:3000, http://[::1]:3000' }));
    expect(c.origenesPermitidos).toEqual(['https://app.test', 'http://localhost:3000', 'http://[::1]:3000']);
  });

  it('el error de configuración no lleva el valor', () => {
    try {
      leerConfigWebhook(leer({ MP_MODO: 'valor-secreto-raro' }));
    } catch (e) {
      expect(String(e)).not.toContain('valor-secreto-raro');
    }
  });
});
