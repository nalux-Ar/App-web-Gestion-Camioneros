// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import {
  BASE, errorBase, LLAVE_PUBLICABLE, LLAVE_SECRETA, MP, respuestaBase, SECRETO_WEBHOOK, TOKEN_MP, textoDeSalida,
} from './pruebas-ayuda.ts';
import {
  avisar, avisoCuota, avisoPago, cuota, eventos, filaCobro, filaPago, flujoCuota, montar, pago, PAGO, PRE, preapproval,
  revisarInesperados, U_CUOTA, U_PAGO, U_PRE, U_RPC,
} from './pruebas-webhook.ts';

afterEach(revisarInesperados);

const argsPago = (w: ReturnType<typeof montar>, n = 0) => w.mundo.rpc('cobro_registrar_pago')[n]?.cuerpo as Record<string, unknown>;

describe('subscription_authorized_payment', () => {
  it('el pago sale de /v1/payments y su id, no el de la cuota', async () => {
    const w = montar();
    flujoCuota(w);
    expect((await avisoCuota(w)).status).toBe(200);
    expect(argsPago(w)).toEqual({
      p_mp_pago_id: PAGO, p_mp_cobro_id: PRE, p_monto: 1234.5, p_moneda: 'ARS', p_estado: 'approved', p_modo: 'prueba',
      p_mp_modificado_at: '2026-01-10T13:00:00.000Z', p_mp_pagado_at: '2026-01-10T13:00:00.000Z',
    });
  });

  it('cuota processed con pago rejected: se manda rejected, no processed', async () => {
    const w = montar();
    flujoCuota(w, { pago: { status: 'rejected' }, resultadoPago: { resultado: 'no_suma', sumo_mes: false, motivo: 'estado_no_aprobado' } });
    expect((await avisoCuota(w)).status).toBe(200);
    expect(argsPago(w).p_estado).toBe('rejected');
    expect(eventos(w, 'pago_aprobado_sin_sumar')).toHaveLength(0);
  });

  it.each(['pending', 'in_process', 'authorized', 'in_mediation', 'rejected', 'cancelled', 'refunded', 'charged_back'])(
    'estado de pago %s: se manda tal cual y no se llama «error»',
    async (estado) => {
      const w = montar();
      flujoCuota(w, { pago: { status: estado }, resultadoPago: { resultado: 'no_suma', sumo_mes: false, motivo: 'estado_no_aprobado' } });
      expect((await avisoCuota(w)).status).toBe(200);
      expect(argsPago(w).p_estado).toBe(estado);
      expect(eventos(w, 'pago_aprobado_sin_sumar')).toHaveLength(0);
    },
  );

  it('approved que suma: sin log de error', async () => {
    const w = montar();
    flujoCuota(w);
    await avisoCuota(w);
    expect(eventos(w, 'pago_aprobado_sin_sumar')).toHaveLength(0);
    expect(eventos(w, 'webhook_ok')[0]?.resultado).toBe('sumado');
  });

  it('approved que NO suma: log de error con ids', async () => {
    const w = montar();
    flujoCuota(w, { resultadoPago: { resultado: 'no_suma', sumo_mes: false, motivo: 'monto_distinto' } });
    expect((await avisoCuota(w)).status).toBe(200);
    expect(eventos(w, 'pago_aprobado_sin_sumar')[0]).toMatchObject({ nivel: 'error', pago_id: PAGO, cobro_id: PRE, motivo: 'monto_distinto' });
  });

  it('desorden: ignorado_viejo con un approved que no sumó también queda en el log', async () => {
    const w = montar();
    flujoCuota(w, { resultadoPago: { resultado: 'ignorado_viejo', sumo_mes: false, motivo: 'estado_no_aprobado' } });
    expect((await avisoCuota(w)).status).toBe(200);
    expect(eventos(w, 'pago_aprobado_sin_sumar')).toHaveLength(1);
  });

  it('aviso repetido del mismo pago: los dos llegan a la base, que dice ya_sumado', async () => {
    const w = montar();
    w.mundo.en('GET', U_CUOTA(), { estado: 200, cuerpo: cuota() }, { estado: 200, cuerpo: cuota() });
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago() }, { estado: 200, cuerpo: pago() });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago()), respuestaBase(filaPago({ resultado: 'ya_sumado' })));
    expect((await avisoCuota(w)).status).toBe(200);
    expect((await avisoCuota(w)).status).toBe(200);
    expect(eventos(w, 'pago_aprobado_sin_sumar')).toHaveLength(0);
  });

  it('cuota sin pago todavía (scheduled/recycling): 200 sin sumar ni consultar pagos', async () => {
    const w = montar();
    w.mundo.en('GET', U_CUOTA(), { estado: 200, cuerpo: cuota({ status: 'scheduled', payment: undefined }) }, { estado: 200, cuerpo: cuota({ status: 'recycling', payment: {} }) });
    expect((await avisoCuota(w)).status).toBe(200);
    expect((await avisoCuota(w)).status).toBe(200);
    expect(w.mundo.rpc('cobro_registrar_pago')).toHaveLength(0);
    expect(w.mundo.veces('GET', U_PAGO())).toHaveLength(0);
  });

  it('404 que después aparece: reintenta con pausas de 3 s', async () => {
    const w = montar();
    w.mundo.en('GET', U_CUOTA(), { estado: 404 }, { estado: 404 }, { estado: 200, cuerpo: cuota() });
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago() });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago()));
    expect((await avisoCuota(w)).status).toBe(200);
    expect(w.reloj.pausas).toEqual([3000, 3000]);
  });

  it('404 definitivo: 4 intentos, 3 pausas y 500 para que Mercado Pago reintente', async () => {
    const w = montar();
    w.mundo.en('GET', U_CUOTA(), { estado: 404 }, { estado: 404 }, { estado: 404 }, { estado: 404 });
    expect((await avisoCuota(w)).status).toBe(500);
    expect(w.reloj.pausas).toEqual([3000, 3000, 3000]);
    expect(w.mundo.veces('GET', U_CUOTA())).toHaveLength(4);
  });

  it('el reintento respeta el presupuesto total: con poco tiempo no se espera de más', async () => {
    const w = montar({}, { totalMs: 10_000 });
    w.mundo.en('GET', U_CUOTA(), { estado: 404 });
    expect((await avisoCuota(w)).status).toBe(500);
    expect(w.reloj.pausas).toEqual([]);
  });

  it('una llamada que se cuelga se corta por tiempo y da 500', async () => {
    const w = montar({}, { porLlamadaMs: 20 });
    w.mundo.en('GET', U_CUOTA(), 'colgar');
    expect((await avisoCuota(w)).status).toBe(500);
    expect(eventos(w, 'webhook_fallo')[0]).toMatchObject({ error: 'red', origen: 'mp' });
  });

  it('el presupuesto agotado corta antes de la próxima llamada', async () => {
    const w = montar({}, { totalMs: 1000 });
    w.mundo.en('GET', U_CUOTA(), async () => {
      w.reloj.t += 2000;
      return { estado: 200, cuerpo: cuota() };
    });
    expect((await avisoCuota(w)).status).toBe(500);
    expect(w.mundo.veces('GET', U_PAGO())).toHaveLength(0);
  });

  it('la cuota existe pero el pago da 404: 500 (la cuota dice que existe)', async () => {
    const w = montar();
    w.mundo.en('GET', U_CUOTA(), { estado: 200, cuerpo: cuota() });
    w.mundo.en('GET', U_PAGO(), { estado: 404 });
    expect((await avisoCuota(w)).status).toBe(500);
  });
});

describe('payment', () => {
  it.each([
    [true, 'real', 'real'],
    [true, 'prueba', 'prueba'],
    [false, 'real', 'prueba'],
    [undefined, 'real', 'prueba'],
    ['true', 'real', 'prueba'],
  ])('live_mode %s con MP_MODO %s -> p_modo %s', async (live, mpModo, esperado) => {
    const w = montar({ MP_MODO: mpModo });
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago({ live_mode: live }) });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago()));
    expect((await avisoPago(w)).status).toBe(200);
    expect(argsPago(w).p_modo).toBe(esperado);
  });

  it('el monto puede venir en texto o en número', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago({ transaction_amount: '1234.50' }) }, { estado: 200, cuerpo: pago({ transaction_amount: 1234.5 }) });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago()), respuestaBase(filaPago({ resultado: 'ya_sumado' })));
    await avisoPago(w);
    await avisoPago(w);
    expect([argsPago(w, 0).p_monto, argsPago(w, 1).p_monto]).toEqual([1234.5, 1234.5]);
  });

  it('monto basura: se ignora sin tocar la base', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago({ transaction_amount: 'abc' }) }, { estado: 200, cuerpo: pago({ transaction_amount: null }) });
    expect((await avisoPago(w)).status).toBe(200);
    expect((await avisoPago(w)).status).toBe(200);
    expect(w.mundo.rpc('cobro_registrar_pago')).toHaveLength(0);
  });

  it('un pago que no es de una suscripción se ignora', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago({ point_of_interaction: undefined }) });
    expect((await avisoPago(w)).status).toBe(200);
    expect(w.mundo.rpc('cobro_registrar_pago')).toHaveLength(0);
  });

  it('SUPUESTO: también reconoce metadata.preapproval_id', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago({ point_of_interaction: undefined, metadata: { preapproval_id: PRE } }) });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago()));
    expect((await avisoPago(w)).status).toBe(200);
    expect(argsPago(w).p_mp_cobro_id).toBe(PRE);
  });

  it('404 de un pago ajeno o simulado: 200 y log', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 404 });
    expect((await avisoPago(w)).status).toBe(200);
    expect(eventos(w, 'pago_no_encontrado')).toHaveLength(1);
  });

  it('una respuesta con otro id que el firmado no se usa', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago({ id: 5 }) });
    expect((await avisoPago(w)).status).toBe(200);
    expect(w.mundo.rpc('cobro_registrar_pago')).toHaveLength(0);
  });

  it('cobro desconocido: se consulta y anota el débito y se reintenta una vez', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago() });
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago({ resultado: 'cobro_desconocido', sumo_mes: false })), respuestaBase(filaPago()));
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()));
    expect((await avisoPago(w)).status).toBe(200);
    expect(w.mundo.rpc('cobro_registrar_pago')).toHaveLength(2);
    expect(eventos(w, 'webhook_ok')[0]?.resultado).toBe('sumado');
  });

  it('cobro desconocido que sigue desconocido: 500', async () => {
    const w = montar();
    const desconocido = respuestaBase(filaPago({ resultado: 'cobro_desconocido', sumo_mes: false }));
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago() });
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), desconocido, desconocido);
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()));
    expect((await avisoPago(w)).status).toBe(500);
  });

  it('cobro desconocido de un plan que no es nuestro: 200 y no se reintenta', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago() });
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago({ resultado: 'cobro_desconocido', sumo_mes: false })));
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro({ resultado: 'plan_desconocido' })));
    expect((await avisoPago(w)).status).toBe(200);
    expect(w.mundo.rpc('cobro_registrar_pago')).toHaveLength(1);
  });

  it('pago aprobado sin suscripción: 200 pero queda el error con el id del pago', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago({ point_of_interaction: undefined }) });
    expect((await avisoPago(w)).status).toBe(200);
    expect(eventos(w, 'pago_aprobado_sin_cobro')[0]).toMatchObject({ nivel: 'error', pago_id: PAGO });
  });

  it('diagnóstico temporal: sin suscripción deja los nombres de los campos y solo los valores con forma de id permitidos', async () => {
    const w = montar();
    const cuerpo = pago({
      point_of_interaction: { type: 'CHECKOUT', transaction_data: { subscription_id: null } },
      metadata: { suscripcion_ref: 'pre123abc', nota: 'texto libre con espacios', dni: '30111222', payer: { phone: '1155550000' }, numero: '20123456' },
      external_reference: 'ref-777',
      operation_type: 'regular_payment',
      order: { id: 4455, type: 'mercadopago' },
      payer: { email: 'alguien@ejemplo.com', identification: { number: '12345678' }, id: 'pagador99' },
      card: { last_four_digits: '1234', cardholder: { name: 'APRO' } },
      description: 'Plan de prueba',
    });
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo });
    expect((await avisoPago(w)).status).toBe(200);
    const [forma] = eventos(w, 'pago_sin_cobro_forma');
    expect(forma).toMatchObject({ pago_id: PAGO, estado: 'approved' });
    const campos = String(forma?.campos);
    const valores = String(forma?.valores);
    for (const c of ['payer.email', 'payer.identification.number', 'card.last_four_digits', 'metadata.suscripcion_ref', 'transaction_amount']) {
      expect(campos).toContain(c);
    }
    expect(valores).toContain('metadata.suscripcion_ref=pre123abc');
    expect(valores).toContain('metadata.numero=(solo dígitos, no se registra)');
    expect(campos).toContain('metadata.payer.phone');
    expect(valores).toContain('external_reference=ref-777');
    expect(valores).toContain('operation_type=regular_payment');
    expect(valores).toContain('order.id=4455');
    expect(valores).toContain('point_of_interaction.type=CHECKOUT');
    expect(valores).toContain('point_of_interaction.transaction_data.subscription_id=(vacío)');
    // Nada de la persona, la tarjeta, montos ni texto libre.
    for (const v of ['30111222', '1155550000', '20123456', 'alguien', '12345678', 'pagador99', '1234.5', 'APRO', 'texto libre', 'Plan de prueba']) {
      expect(valores).not.toContain(v);
      expect(campos).not.toContain(v);
    }
  });

  it('pago NO aprobado sin suscripción: se ignora sin error', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago({ point_of_interaction: undefined, status: 'pending' }) });
    expect((await avisoPago(w)).status).toBe(200);
    expect(eventos(w, 'pago_aprobado_sin_cobro')).toHaveLength(0);
  });

  it('monto negativo: se ignora sin tocar la base', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago({ transaction_amount: -5 }) }, { estado: 200, cuerpo: pago({ transaction_amount: '-5' }) });
    expect((await avisoPago(w)).status).toBe(200);
    expect((await avisoPago(w)).status).toBe(200);
    expect(w.mundo.rpc('cobro_registrar_pago')).toHaveLength(0);
  });

  it('cuenta inexistente y el cobro da 404: 200 y el error queda en el log', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago() });
    w.mundo.en('GET', U_PRE(), { estado: 404 });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago({ resultado: 'no_suma', sumo_mes: false, motivo: 'cuenta_inexistente' })));
    expect((await avisoPago(w)).status).toBe(200);
    expect(eventos(w, 'cuenta_inexistente_cobro_404')[0]).toMatchObject({ nivel: 'error', cobro_id: PRE });
  });

  it('cuenta inexistente y el cobro es ilegible: 500 para reintentar', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago() });
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: { id: 'otro' } });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago({ resultado: 'no_suma', sumo_mes: false, motivo: 'cuenta_inexistente' })));
    expect((await avisoPago(w)).status).toBe(500);
    expect(eventos(w, 'webhook_fallo')[0]).toMatchObject({ error: 'red', motivo: 'cobro_ilegible' });
    expect(w.mundo.vistos.filter((v) => v.metodo === 'PUT')).toEqual([]);
  });

  it('cobro desconocido y la consulta del débito es ilegible: 500 para reintentar, no se da por ajeno', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago() });
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: { id: 'otro' } });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago({ resultado: 'cobro_desconocido', sumo_mes: false })));
    expect((await avisoPago(w)).status).toBe(500);
    expect(eventos(w, 'webhook_fallo')[0]).toMatchObject({ error: 'red', motivo: 'cobro_ilegible' });
  });

  it('cuenta inexistente: se registra el aviso y se cancela el débito en Mercado Pago', async () => {
    const w = montar();
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago() });
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() }, { estado: 200, cuerpo: preapproval({ status: 'cancelled' }) });
    w.mundo.en('PUT', U_PRE(), { estado: 200, cuerpo: {} });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago({ resultado: 'no_suma', sumo_mes: false, motivo: 'cuenta_inexistente' })));
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro({ resultado: 'sin_cambios', accion: 'cancelar_en_mp', cuenta_existe: false })), respuestaBase(filaCobro({ estado: 'cancelled' })));
    expect((await avisoPago(w)).status).toBe(200);
    expect(w.mundo.vistos.filter((v) => v.metodo === 'PUT')).toHaveLength(1);
  });
});

describe('fallas transitorias y salida', () => {
  it.each([
    ['Mercado Pago 500', { estado: 500 }],
    ['Mercado Pago 429', { estado: 429 }],
    ['Mercado Pago 401 (credenciales)', { estado: 401 }],
    ['Mercado Pago sin red', 'red'],
  ] as const)('%s: 500', async (_n, resp) => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), resp);
    expect((await avisar(w)).status).toBe(500);
  });

  it.each([
    ['base caída (503 sin código)', { estado: 503, cuerpo: { message: 'x' } }],
    ['base sin red', 'red'],
    ['base con interbloqueo', errorBase(409, '40P01', 'deadlock detected')],
    ['base con error de datos', errorBase(400, '22023', 'Id inválido')],
    ['base con una forma inesperada', { estado: 200, cuerpo: [{ resultado: 'inventado' }] }],
  ] as const)('%s: 500 para que se reintente', async (_n, resp) => {
    const w = montar();
    w.mundo.en('GET', U_PRE(), { estado: 200, cuerpo: preapproval() });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), resp);
    expect((await avisar(w)).status).toBe(500);
  });

  it('los secretos viajan solo adonde corresponde', async () => {
    const w = montar();
    flujoCuota(w);
    await avisoCuota(w);
    for (const v of w.mundo.vistos) {
      const u = new URL(v.url);
      if (u.origin === MP) {
        expect(v.cabeceras.authorization).toBe(`Bearer ${TOKEN_MP}`);
        expect(v.cabeceras.apikey).toBeUndefined();
      } else {
        expect(u.origin).toBe(BASE);
        expect(v.cabeceras.apikey).toBe(LLAVE_SECRETA);
        // Las llaves nuevas no son JWT: nada en Authorization (si no, corre como `authenticated`).
        expect(v.cabeceras.authorization).toBeUndefined();
      }
      const todo = JSON.stringify({ u: v.url, c: v.cuerpo, h: v.cabeceras });
      expect(todo).not.toContain(SECRETO_WEBHOOK);
      if (u.origin === MP) expect(todo).not.toContain(LLAVE_SECRETA);
      else expect(todo).not.toContain(TOKEN_MP);
    }
    expect(w.mundo.vistos.some((v) => new URL(v.url).origin === MP)).toBe(true);
    expect(w.mundo.vistos.some((v) => new URL(v.url).origin === BASE)).toBe(true);
  });

  it('ni las respuestas ni los logs tienen secretos, firmas ni correos', async () => {
    const w = montar();
    const respuestas: string[] = [];
    flujoCuota(w);
    respuestas.push(await (await avisoCuota(w)).text());
    respuestas.push(await (await avisar(w, { firma: 'ts=1,v1=' + 'a'.repeat(64) })).text());
    w.mundo.en('GET', U_PRE(), { estado: 500 });
    respuestas.push(await (await avisar(w)).text());
    w.mundo.en('GET', U_PAGO(), { estado: 200, cuerpo: pago({ payer: { email: 'alguien@correo.test' } }) });
    w.mundo.en('POST', U_RPC('cobro_registrar_pago'), respuestaBase(filaPago({ resultado: 'no_suma', sumo_mes: false, motivo: 'monto_distinto' })));
    respuestas.push(await (await avisoPago(w)).text());
    const salida = textoDeSalida(w.registros, respuestas);
    for (const prohibido of [TOKEN_MP, SECRETO_WEBHOOK, LLAVE_SECRETA, LLAVE_PUBLICABLE, 'a'.repeat(64), '@', 'x-signature']) {
      expect(salida).not.toContain(prohibido);
    }
  });
});
