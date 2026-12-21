// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { respuestaBase } from './pruebas-ayuda.ts';
import {
  avisar, eventos, filaCobro, montar, OTRO, PLAN, PRE, preapproval, revisarInesperados, TID, U_PRE, U_RPC, type Aviso, type W,
} from './pruebas-webhook.ts';

afterEach(revisarInesperados);

const registrarEstados = (w: W) => w.mundo.rpc('cobro_registrar_cobro').map((v) => (v.cuerpo as Record<string, string>).p_estado);
const puts = (w: W) => w.mundo.vistos.filter((v) => v.metodo === 'PUT');

describe('firma y entrada', () => {
  it('firma buena: se procesa', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()));
    expect((await avisar(w)).status).toBe(200);
    expect(w.mundo.rpc('cobro_registrar_cobro')).toHaveLength(1);
  });

  it.each([
    ['firma mala', { firma: 'ts=1704908010,v1=' + '0'.repeat(64) }],
    ['firma ausente', { firma: null }],
    ['largo distinto', { firma: 'ts=1704908010,v1=abcd' }],
    ['id cambiado después de firmar', { firmaId: '999999' }],
    ['secreto ajeno', { secreto: 'otro-secreto' }],
    ['sin ts', { firma: 'v1=' + '1'.repeat(64) }],
  ] as Array<[string, Aviso]>)('401 y NINGÚN pedido saliente con %s', async (_n, a) => {
    const w = montar();
    for (const tipo of ['subscription_preapproval', 'subscription_authorized_payment', 'payment']) {
      expect((await avisar(w, { ...a, tipo })).status).toBe(401);
    }
    expect(w.mundo.vistos).toEqual([]);
  });

  it('una firma mala se registra, pero sin nivel de error (cualquiera puede provocarla)', async () => {
    const w = montar();
    await avisar(w, { firma: null });
    expect(eventos(w, 'webhook_firma_invalida')).toHaveLength(1);
    expect(eventos(w, 'webhook_firma_invalida')[0]?.nivel).toBeUndefined();
  });

  it('el id en mayúsculas de la URL se consulta en minúsculas (el firmado)', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE('abc123def456'), { estado: 200, cuerpo: preapproval() });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()));
    expect((await avisar(w, { id: 'ABC123DEF456' })).status).toBe(200);
  });

  it('sin request-id la firma se arma sin esa parte', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()));
    expect((await avisar(w, { requestId: null })).status).toBe(200);
  });

  it('firma válida pero sin data.id en la URL: 400 y log, sin pedidos', async () => {
    const w = montar();
    expect((await avisar(w, { id: null, firmaId: null })).status).toBe(400);
    expect(eventos(w, 'webhook_sin_id')).toHaveLength(1);
    expect(w.mundo.vistos).toEqual([]);
  });

  it('un id con formato raro (firmado) no arma ninguna URL: 200 y log', async () => {
    const w = montar();
    expect((await avisar(w, { id: '..%2Fv1%2Fusers' })).status).toBe(200);
    expect((await avisar(w, { id: 'a/b' })).status).toBe(200);
    expect((await avisar(w, { id: 'x'.repeat(101) })).status).toBe(200);
    expect(w.mundo.vistos).toEqual([]);
    expect(eventos(w, 'webhook_id_invalido')).toHaveLength(3);
  });

  it('solo POST', async () => {
    const w = montar();
    expect((await avisar(w, { metodo: 'GET' })).status).toBe(405);
    expect(w.mundo.vistos).toEqual([]);
  });

  it('un tipo que no manejamos: 200 sin pedidos', async () => {
    const w = montar();
    expect((await avisar(w, { tipo: 'subscription_preapproval_plan' })).status).toBe(200);
    expect((await avisar(w, { tipo: null })).status).toBe(200);
    expect(w.mundo.vistos).toEqual([]);
  });

  it('el tipo puede venir en el cuerpo si falta en la URL', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()));
    expect((await avisar(w, { tipo: null, cuerpo: { type: 'subscription_preapproval' } })).status).toBe(200);
  });

  it('falta una variable: 500 genérico, el log nombra la variable y no hay pedidos', async () => {
    const w = montar({ MP_ACCESS_TOKEN: undefined });
    const r = await avisar(w);
    expect(r.status).toBe(500);
    expect(await r.text()).not.toContain('MP_ACCESS_TOKEN');
    expect(eventos(w, 'webhook_config_invalida')[0]?.variable).toBe('MP_ACCESS_TOKEN');
    expect(w.mundo.vistos).toEqual([]);
  });

  it('MP_MODO inválido es error de configuración', async () => {
    const w = montar({ MP_MODO: 'produccion' });
    expect((await avisar(w)).status).toBe(500);
    expect(eventos(w, 'webhook_config_invalida')[0]?.variable).toBe('MP_MODO');
  });
});

describe('subscription_preapproval', () => {
  it('anota el débito con los datos que dijo Mercado Pago (no los del aviso)', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval({ status: 'pending' }) });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro({ estado: 'pending' })));
    await avisar(w, { cuerpo: { data: { id: 'otra-cosa' }, status: 'authorized' } });
    expect(w.mundo.rpc('cobro_registrar_cobro')[0]?.cuerpo).toEqual({
      p_mp_cobro_id: PRE, p_mp_plan_id: PLAN, p_estado: 'pending', p_mp_modificado_at: '2026-01-10T13:00:00.000Z',
    });
  });

  it('aviso repetido: los dos dan 200 y la base decide (sin_cambios)', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() }, { estado: 200, cuerpo: preapproval() });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()), respuestaBase(filaCobro({ resultado: 'sin_cambios' })));
    expect((await avisar(w)).status).toBe(200);
    expect((await avisar(w)).status).toBe(200);
  });

  it('404 definitivo (id ajeno o simulado): 200, log, sin tocar la base', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 404, cuerpo: { message: 'not found' } });
    expect((await avisar(w)).status).toBe(200);
    expect(eventos(w, 'cobro_no_encontrado')).toHaveLength(1);
    expect(w.mundo.rpc('cobro_registrar_cobro')).toHaveLength(0);
  });

  it('suscripción sin plan, o con un plan que no es nuestro: 200 y nada que cancelar', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval({ preapproval_plan_id: undefined }) }, { estado: 200, cuerpo: preapproval() });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro({ resultado: 'plan_desconocido', accion: 'ninguna' })));
    expect((await avisar(w)).status).toBe(200);
    expect((await avisar(w)).status).toBe(200);
    expect(puts(w)).toEqual([]);
  });

  it('respuesta de Mercado Pago con otro id o estado raro: se ignora', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval({ id: 'otroid' }) }, { estado: 200, cuerpo: preapproval({ status: 'rarisimo' }) });
    expect((await avisar(w)).status).toBe(200);
    expect((await avisar(w)).status).toBe(200);
    expect(w.mundo.rpc('cobro_registrar_cobro')).toHaveLength(0);
  });

  describe('duplicados', () => {
    const dup = () => filaCobro({ accion: 'cancelar_en_mp', es_duplicado: true, otro_cobro_id: OTRO });
    const cancelado = () => preapproval({ status: 'cancelled', last_modified: '2026-01-10T11:00:00.000-03:00' });

    it('el otro sigue activo: se cancela el duplicado, pero solo después de volver a mirar al otro', async () => {
      const w = montar();
      w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() }, { estado: 200, cuerpo: cancelado() });
      w.mundo.en('GET', U_PRE(OTRO), { estado: 200, cuerpo: preapproval({ id: OTRO }) });
      w.mundo.en('PUT', U_PRE(), { estado: 200, cuerpo: {} });
      w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(dup()), respuestaBase(filaCobro()), respuestaBase(dup()), respuestaBase(filaCobro({ estado: 'cancelled', resultado: 'actualizado' })));
      expect((await avisar(w)).status).toBe(200);
      expect(puts(w).map((p) => [p.url, p.cuerpo])).toEqual([[U_PRE(), { status: 'cancelled' }]]);
      expect(registrarEstados(w)).toEqual(['authorized', 'authorized', 'authorized', 'cancelled']);
      expect(w.mundo.veces('GET', U_PRE(OTRO))).toHaveLength(1);
    });

    it('el otro ya estaba cancelado: este deja de ser duplicado y no se cancela nada', async () => {
      const w = montar();
      w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
      w.mundo.en('GET', U_PRE(OTRO), { estado: 200, cuerpo: preapproval({ id: OTRO, status: 'cancelled' }) });
      w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(dup()), respuestaBase(filaCobro({ estado: 'cancelled' })), respuestaBase(filaCobro({ resultado: 'sin_cambios' })));
      expect((await avisar(w)).status).toBe(200);
      expect(puts(w)).toEqual([]);
    });

    it('el otro está PAUSADO y este autorizado: se cancela el pausado y se queda el nuevo', async () => {
      const w = montar();
      w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
      w.mundo.en('GET', U_PRE(OTRO), { estado: 200, cuerpo: preapproval({ id: OTRO, status: 'paused' }) }, { estado: 200, cuerpo: preapproval({ id: OTRO, status: 'cancelled' }) });
      w.mundo.en('PUT', U_PRE(OTRO), { estado: 200, cuerpo: {} });
      w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(dup()), respuestaBase(filaCobro()), respuestaBase(dup()), respuestaBase(filaCobro({ estado: 'cancelled' })), respuestaBase(filaCobro({ resultado: 'sin_cambios' })));
      expect((await avisar(w)).status).toBe(200);
      expect(puts(w).map((p) => p.url)).toEqual([U_PRE(OTRO)]);
    });

    it('los dos pausados: se cancela el nuevo (el duplicado)', async () => {
      const w = montar();
      w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval({ status: 'paused' }) }, { estado: 200, cuerpo: cancelado() });
      w.mundo.en('GET', U_PRE(OTRO), { estado: 200, cuerpo: preapproval({ id: OTRO, status: 'paused' }) });
      w.mundo.en('PUT', U_PRE(), { estado: 200, cuerpo: {} });
      w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(dup()), respuestaBase(filaCobro()), respuestaBase(dup()), respuestaBase(filaCobro({ estado: 'cancelled' })));
      expect((await avisar(w)).status).toBe(200);
      expect(puts(w).map((p) => p.url)).toEqual([U_PRE()]);
    });

    it('el otro da 404: NO se cancela nada (podría ser el bueno), queda el error en el log y 200', async () => {
      const w = montar();
      w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
      w.mundo.en('GET', U_PRE(OTRO), { estado: 404 });
      w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(dup()));
      expect((await avisar(w)).status).toBe(200);
      expect(puts(w)).toEqual([]);
      expect(eventos(w, 'duplicado_otro_404')[0]).toMatchObject({ nivel: 'error', cobro_id: PRE, otro_cobro_id: OTRO });
    });

    it.each([
      ['respuesta ilegible', { estado: 200, cuerpo: { id: 'otroid' } }],
      ['un error 400', { estado: 400 }],
      ['sin plan', { estado: 200, cuerpo: preapproval({ id: OTRO, preapproval_plan_id: undefined }) }],
    ])('el otro da %s: 500 para reintentar y ningún PUT', async (_n, resp) => {
      const w = montar();
      w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
      w.mundo.en('GET', U_PRE(OTRO), resp);
      w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(dup()));
      expect((await avisar(w)).status).toBe(500);
      expect(puts(w)).toEqual([]);
    });

    it.each([
      ['el PUT da 404', { estado: 404 }, { estado: 200, cuerpo: preapproval({ id: OTRO, status: 'paused' }) }],
      ['el GET todavía dice paused', { estado: 200, cuerpo: {} }, { estado: 200, cuerpo: preapproval({ id: OTRO, status: 'paused' }) }],
    ])('no se pudo cancelar el pausado (%s): 500 y NUNCA se toca el autorizado', async (_n, put, otroGet) => {
      const w = montar();
      w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
      w.mundo.en('GET', U_PRE(OTRO), { estado: 200, cuerpo: preapproval({ id: OTRO, status: 'paused' }) }, otroGet);
      w.mundo.en('PUT', U_PRE(OTRO), put);
      w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(dup()), respuestaBase(filaCobro()), respuestaBase(dup()));
      expect((await avisar(w)).status).toBe(500);
      expect(puts(w).map((p) => p.url)).toEqual([U_PRE(OTRO)]);
    });
  });

  it('cuenta borrada: se cancela el débito y se anota recién cuando Mercado Pago lo confirma', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() }, { estado: 200, cuerpo: preapproval({ status: 'cancelled' }) });
    w.mundo.en('PUT', U_PRE(), { estado: 200, cuerpo: {} });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro({ accion: 'cancelar_en_mp', cuenta_existe: false, transportista_id: TID })), respuestaBase(filaCobro({ estado: 'cancelled' })));
    expect((await avisar(w)).status).toBe(200);
    expect(registrarEstados(w)).toEqual(['authorized', 'cancelled']);
  });

  it('ignorado_final (MP lo informa vivo pero acá estaba cancelado): se vuelve a cancelar en MP', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() }, { estado: 200, cuerpo: preapproval({ status: 'cancelled' }) });
    w.mundo.en('PUT', U_PRE(), { estado: 200, cuerpo: {} });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro({ resultado: 'ignorado_final', accion: 'cancelar_en_mp', estado: 'cancelled' })), respuestaBase(filaCobro({ resultado: 'sin_cambios', estado: 'cancelled' })));
    expect((await avisar(w)).status).toBe(200);
    expect(puts(w)).toHaveLength(1);
  });

  it('el PUT salió bien pero el GET todavía dice authorized: NO se anota cancelado y se pide reintento (500)', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() }, { estado: 200, cuerpo: preapproval() });
    w.mundo.en('PUT', U_PRE(), { estado: 200, cuerpo: {} });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro({ accion: 'cancelar_en_mp', cuenta_existe: false })));
    expect((await avisar(w)).status).toBe(500);
    expect(w.mundo.rpc('cobro_registrar_cobro')).toHaveLength(1);
    expect(eventos(w, 'cancelacion_no_confirmada')).toHaveLength(1);
  });

  it('cancelar con 404 no es «cancelado»: queda el error y no se registra nada', async () => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
    w.mundo.en('PUT', U_PRE(), { estado: 404, cuerpo: { message: 'x' } });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro({ accion: 'cancelar_en_mp', cuenta_existe: false })));
    expect((await avisar(w)).status).toBe(200);
    expect(eventos(w, 'cancelacion_404')).toHaveLength(1);
    expect(w.mundo.rpc('cobro_registrar_cobro')).toHaveLength(1);
  });
});
