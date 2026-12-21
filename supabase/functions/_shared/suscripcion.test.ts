// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import {
  armarDeps, BASE, CORREO, crearMundo, errorBase, LLAVE_PUBLICABLE, LLAVE_SECRETA, MP, respuestaBase, TOKEN_MP, TOKEN_USUARIO,
  USER_ID, textoDeSalida, type Mundo,
} from './pruebas-ayuda.ts';
import { manejarSuscripcion } from './suscripcion.ts';
import type { Dependencias } from './tipos.ts';

const PLAN_NUEVO = 'planNuevo1';
const PLAN_VIEJO = 'planViejo2';
const COBRO_A = 'cobroaaa111';
const COBRO_B = 'cobrobbb222';
const FECHA = '2026-02-01T10:00:00.000-03:00';
const ENLACE = (p: string) => `https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_plan_id=${p}`;

const U_AUTH = `${BASE}/auth/v1/user`;
const U_RPC = (fn: string) => `${BASE}/rest/v1/rpc/${fn}`;
const U_PLAN = (id = '') => `${MP}/preapproval_plan${id ? `/${id}` : ''}`;
const U_PRE = (id: string) => `${MP}/preapproval/${id}`;

const plan = (id: string, o: Record<string, unknown> = {}) => ({
  id, status: 'active', init_point: ENLACE(id),
  auto_recurring: { transaction_amount: 1234.5, currency_id: 'ARS', frequency: 1, frequency_type: 'months' }, ...o,
});
const preparado = (mpPlanId: string | null = null, o: Record<string, unknown> = {}) => respuestaBase({ monto: 1234.5, modo: 'prueba', mp_plan_id: mpPlanId, ...o });
const guardado = (id: string, g = true) => respuestaBase({ mp_plan_id: id, guardado: g });
const pre = (id: string, status: string, o: Record<string, unknown> = {}) => ({ id, status, preapproval_plan_id: 'planX', last_modified: FECHA, ...o });
const filaCobro = (o: Record<string, unknown> = {}) => ({
  resultado: 'actualizado', accion: 'ninguna', transportista_id: USER_ID, estado: 'cancelled', es_duplicado: false, cuenta_existe: true, otro_cobro_id: null, ...o,
});

let mundos: Mundo[] = [];
afterEach(() => {
  const ms = mundos;
  mundos = [];
  for (const m of ms) expect(m.inesperados).toEqual([]);
});

function montar(entorno: Record<string, string | undefined> = {}, tiempos?: Dependencias['tiempos']) {
  const mundo = crearMundo();
  mundos.push(mundo);
  return { mundo, ...armarDeps(mundo, entorno, tiempos) };
}
type W = ReturnType<typeof montar>;

interface Pedido {
  metodo?: string;
  origen?: string | null;
  auth?: string | null;
  cuerpo?: unknown;
  cuerpoCrudo?: string;
}
function llamar(w: W, p: Pedido = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  const origen = p.origen === undefined ? 'https://app.test' : p.origen;
  if (origen) headers.origin = origen;
  const auth = p.auth === undefined ? `Bearer ${TOKEN_USUARIO}` : p.auth;
  if (auth) headers.authorization = auth;
  const metodo = p.metodo ?? 'POST';
  const body = p.cuerpoCrudo ?? JSON.stringify(p.cuerpo ?? { accion: 'crear' });
  return manejarSuscripcion(
    new Request('https://funcion.test/suscripcion', { method: metodo, headers, body: metodo === 'POST' ? body : undefined }),
    w.deps,
  );
}
const conSesion = (w: W) => w.mundo.en('GET', U_AUTH, { estado: 200, cuerpo: { id: USER_ID, email: CORREO } });
const codigo = async (r: Response) => ((await r.json()) as { codigo: string }).codigo;
const eventos = (w: W, nombre: string) => w.registros.filter((r) => r.evento === nombre);
const puts = (w: W) => w.mundo.vistos.filter((v) => v.metodo === 'PUT');

describe('identidad, entrada y CORS', () => {
  it('sin Authorization: 401 sin_sesion y ningún pedido saliente', async () => {
    const w = montar();
    const r = await llamar(w, { auth: null });
    expect(r.status).toBe(401);
    expect(await codigo(r)).toBe('sin_sesion');
    expect(w.mundo.vistos).toEqual([]);
  });

  it('sesión inválida (Auth da 401): 401 y no se toca la base ni Mercado Pago', async () => {
    const w = montar();
    w.mundo.en('GET', U_AUTH, { estado: 401, cuerpo: { msg: 'invalid' } });
    const r = await llamar(w);
    expect(r.status).toBe(401);
    expect(w.mundo.vistos).toHaveLength(1);
  });

  it('Auth caído: 503 no_disponible', async () => {
    const w = montar();
    w.mundo.en('GET', U_AUTH, { estado: 502 });
    const r = await llamar(w);
    expect([r.status, await codigo(r)]).toEqual([503, 'no_disponible']);
  });

  it('una respuesta de Auth sin id válido no sirve de identidad', async () => {
    const w = montar();
    w.mundo.en('GET', U_AUTH, { estado: 200, cuerpo: { id: 'no-es-uuid' } });
    expect((await llamar(w)).status).toBe(401);
  });

  it('a Auth van la llave PUBLICABLE y el token de la persona; nunca la secreta', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_para_cancelar'), { estado: 200, cuerpo: null });
    await llamar(w, { cuerpo: { accion: 'cancelar' } });
    const a = w.mundo.vistos[0]!;
    expect(a.cabeceras.apikey).toBe(LLAVE_PUBLICABLE);
    expect(a.cabeceras.authorization).toBe(`Bearer ${TOKEN_USUARIO}`);
    expect(JSON.stringify(a)).not.toContain(LLAVE_SECRETA);
  });

  it.each([
    ['método GET', { metodo: 'GET' }, 405, 'metodo_no_permitido'],
    ['cuerpo vacío', { cuerpoCrudo: '' }, 400, 'solicitud_invalida'],
    ['cuerpo que no es JSON', { cuerpoCrudo: 'hola' }, 400, 'solicitud_invalida'],
    ['acción desconocida', { cuerpo: { accion: 'borrar' } }, 400, 'solicitud_invalida'],
    ['acción que no es texto', { cuerpo: { accion: ['crear'] } }, 400, 'solicitud_invalida'],
    ['cuerpo gigante', { cuerpoCrudo: JSON.stringify({ accion: 'crear', x: 'a'.repeat(5000) }) }, 400, 'solicitud_invalida'],
  ] as Array<[string, Pedido, number, string]>)('%s', async (_n, p, estado, cod) => {
    const w = montar();
    if (estado === 400) conSesion(w);
    const r = await llamar(w, p);
    expect([r.status, await codigo(r)]).toEqual([estado, cod]);
  });

  it('origen ajeno: 403 y SIN cabeceras de permiso; ningún pedido saliente', async () => {
    const w = montar();
    for (const metodo of ['POST', 'OPTIONS']) {
      const r = await llamar(w, { origen: 'https://malo.test', metodo });
      expect(r.status).toBe(403);
      expect(r.headers.get('access-control-allow-origin')).toBeNull();
    }
    expect(w.mundo.vistos).toEqual([]);
  });

  it('origen de la app: el permiso es exactamente ese origen, nunca *', async () => {
    const w = montar();
    const r = await llamar(w, { origen: 'https://app.test', metodo: 'OPTIONS' });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBe('https://app.test');
    expect(r.headers.get('vary')).toBe('Origin');
    expect(w.mundo.vistos).toEqual([]);
  });

  it('las respuestas reales también llevan el permiso del origen', async () => {
    const w = montar();
    const r = await llamar(w, { auth: null });
    expect(r.headers.get('access-control-allow-origin')).toBe('https://app.test');
  });

  it('un origen extra de desarrollo se acepta solo si está en APP_ORIGENES_EXTRA', async () => {
    const w = montar({ APP_ORIGENES_EXTRA: 'http://localhost:3000' });
    expect((await llamar(w, { origen: 'http://localhost:3000', metodo: 'OPTIONS' })).status).toBe(204);
    expect((await llamar(w, { origen: 'http://localhost:3001', metodo: 'OPTIONS' })).status).toBe(403);
    // un subdominio o el mismo host con otro esquema tampoco
    expect((await llamar(w, { origen: 'http://app.test', metodo: 'OPTIONS' })).status).toBe(403);
    expect((await llamar(w, { origen: 'https://app.test.malo.test', metodo: 'OPTIONS' })).status).toBe(403);
  });

  it('configuración rota: 500 genérico y el log nombra la variable', async () => {
    for (const v of ['MP_ACCESS_TOKEN', 'APP_URL', 'SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_SECRET_KEYS', 'MP_MODO']) {
      const w = montar({ [v]: undefined });
      const r = await llamar(w);
      expect(r.status).toBe(500);
      expect(await codigo(r)).toBe('error_interno');
      expect(eventos(w, 'suscripcion_config_invalida')[0]?.variable).toBe(v);
      expect(w.mundo.vistos).toEqual([]);
    }
  });
});

describe('crear', () => {
  it('sin plan guardado: crea el plan, lo guarda y devuelve el enlace', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 201, cuerpo: plan(PLAN_NUEVO) });
    w.mundo.en('POST', U_RPC('cobro_guardar_plan'), guardado(PLAN_NUEVO));
    const r = await llamar(w);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ enlace: ENLACE(PLAN_NUEVO) });
    const crear = w.mundo.veces('POST', U_PLAN())[0]!;
    expect(crear.cuerpo).toEqual({
      reason: 'Elan, suscripción mensual',
      auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: 1234.5, currency_id: 'ARS' },
      back_url: 'https://app.test/suscripcion?volvio=1',
    });
    // La doc de Mercado Pago no contempla idempotencia para este recurso: no se inventa.
    expect(crear.cabeceras['x-idempotency-key']).toBeUndefined();
    expect(w.mundo.vistos.some((v) => v.url.includes('/preapproval?') || v.clave.endsWith('/preapproval'))).toBe(false);
    expect(w.mundo.rpc('cobro_guardar_plan')[0]?.cuerpo).toEqual({ p_user_id: USER_ID, p_monto: 1234.5, p_modo: 'prueba', p_mp_plan_id: PLAN_NUEVO });
  });

  it('la cuenta, el monto y el modo salen de la sesión y la base, nunca del cuerpo', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 201, cuerpo: plan(PLAN_NUEVO) });
    w.mundo.en('POST', U_RPC('cobro_guardar_plan'), guardado(PLAN_NUEVO));
    const r = await llamar(w, {
      cuerpo: { accion: 'crear', user_id: 'otra-persona', transportista_id: 'otra', monto: 1, plan: 'planAjeno', modo: 'real', email: 'x@y.test' },
    });
    expect(r.status).toBe(200);
    expect(w.mundo.rpc('cobro_preparar')[0]?.cuerpo).toEqual({ p_user_id: USER_ID });
    expect(JSON.stringify(w.mundo.vistos.slice(1))).not.toMatch(/otra-persona|planAjeno|x@y\.test/);
    expect((w.mundo.veces('POST', U_PLAN())[0]?.cuerpo as { auto_recurring: { transaction_amount: number } }).auto_recurring.transaction_amount).toBe(1234.5);
  });

  it('con un plan guardado que sigue sirviendo: solo lo comprueba y devuelve su enlace', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado(PLAN_VIEJO));
    w.mundo.en('GET', U_PLAN(PLAN_VIEJO), { estado: 200, cuerpo: plan(PLAN_VIEJO, { auto_recurring: { transaction_amount: '1234.50', currency_id: 'ARS', frequency: 1, frequency_type: 'months' } }) });
    const r = await llamar(w);
    expect(await r.json()).toEqual({ enlace: ENLACE(PLAN_VIEJO) });
    expect(w.mundo.veces('POST', U_PLAN())).toHaveLength(0);
  });

  it.each([
    ['no existe más (404)', { estado: 404 }, false],
    ['está cancelado', { estado: 200, cuerpo: plan(PLAN_VIEJO, { status: 'cancelled' }) }, false],
    ['está activo pero cambió el monto', { estado: 200, cuerpo: plan(PLAN_VIEJO, { auto_recurring: { transaction_amount: 999, currency_id: 'ARS', frequency: 1, frequency_type: 'months' } }) }, true],
    ['está activo pero cambió la moneda', { estado: 200, cuerpo: plan(PLAN_VIEJO, { auto_recurring: { transaction_amount: 1234.5, currency_id: 'USD', frequency: 1, frequency_type: 'months' } }) }, true],
    ['está activo pero cambió la frecuencia', { estado: 200, cuerpo: plan(PLAN_VIEJO, { auto_recurring: { transaction_amount: 1234.5, currency_id: 'ARS', frequency: 12, frequency_type: 'months' } }) }, true],
  ] as const)('plan guardado que %s: se retira y se crea otro (se apaga en Mercado Pago solo si estaba activo)', async (_n, resp, apagar) => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado(PLAN_VIEJO), preparado());
    w.mundo.en('GET', U_PLAN(PLAN_VIEJO), resp);
    w.mundo.en('POST', U_RPC('cobro_retirar_plan'), { estado: 200, cuerpo: true });
    if (apagar) w.mundo.en('PUT', U_PLAN(PLAN_VIEJO), { estado: 200, cuerpo: {} });
    w.mundo.en('POST', U_PLAN(), { estado: 201, cuerpo: plan(PLAN_NUEVO) });
    w.mundo.en('POST', U_RPC('cobro_guardar_plan'), guardado(PLAN_NUEVO));
    const r = await llamar(w);
    expect(await r.json()).toEqual({ enlace: ENLACE(PLAN_NUEVO) });
    expect(w.mundo.rpc('cobro_retirar_plan')[0]?.cuerpo).toEqual({ p_mp_plan_id: PLAN_VIEJO });
    expect(puts(w).map((p) => [p.url, p.cuerpo])).toEqual(apagar ? [[U_PLAN(PLAN_VIEJO), { status: 'cancelled' }]] : []);
  });

  it.each([
    ['sin auto_recurring', { id: PLAN_VIEJO, status: 'active', init_point: ENLACE(PLAN_VIEJO) }],
    ['con un estado desconocido', plan(PLAN_VIEJO, { status: 'rarisimo' })],
    ['con otro id', plan('otroPlan')],
    ['que no es un objeto', 'hola'],
  ])('plan guardado con una respuesta ilegible (%s): no se retira ni se apaga nada, 502', async (_n, cuerpo) => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado(PLAN_VIEJO));
    w.mundo.en('GET', U_PLAN(PLAN_VIEJO), { estado: 200, cuerpo });
    const r = await llamar(w);
    expect([r.status, await codigo(r)]).toEqual([502, 'mercado_pago_no_responde']);
    expect(w.mundo.rpc('cobro_retirar_plan')).toHaveLength(0);
    expect(puts(w)).toEqual([]);
  });

  it.each([
    ['monto distinto', plan(PLAN_NUEVO, { auto_recurring: { transaction_amount: 1, currency_id: 'ARS', frequency: 1, frequency_type: 'months' } })],
    ['sin auto_recurring', { id: PLAN_NUEVO, status: 'active', init_point: ENLACE(PLAN_NUEVO) }],
    ['no activo', plan(PLAN_NUEVO, { status: 'cancelled' })],
  ])('el plan recién creado vuelve con %s: se apaga, no se guarda y no_disponible', async (_n, cuerpo) => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 201, cuerpo });
    w.mundo.en('PUT', U_PLAN(PLAN_NUEVO), { estado: 200, cuerpo: {} });
    const r = await llamar(w);
    expect([r.status, await codigo(r)]).toEqual([503, 'no_disponible']);
    expect(w.mundo.rpc('cobro_guardar_plan')).toHaveLength(0);
    expect(puts(w)).toHaveLength(1);
    expect(eventos(w, 'plan_creado_no_sirve')).toHaveLength(1);
  });

  it('carrera: gana el plan que guardó la base y el nuestro se desactiva (mejor esfuerzo)', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 201, cuerpo: plan(PLAN_NUEVO) });
    w.mundo.en('POST', U_RPC('cobro_guardar_plan'), guardado(PLAN_VIEJO, false));
    w.mundo.en('PUT', U_PLAN(PLAN_NUEVO), { estado: 200, cuerpo: {} });
    w.mundo.en('GET', U_PLAN(PLAN_VIEJO), { estado: 200, cuerpo: plan(PLAN_VIEJO) });
    const r = await llamar(w);
    expect(await r.json()).toEqual({ enlace: ENLACE(PLAN_VIEJO) });
    expect(puts(w).map((p) => [p.url, p.cuerpo])).toEqual([[U_PLAN(PLAN_NUEVO), { status: 'cancelled' }]]);
  });

  it('carrera: si desactivar el plan sobrante falla, igual se responde bien', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 201, cuerpo: plan(PLAN_NUEVO) });
    w.mundo.en('POST', U_RPC('cobro_guardar_plan'), guardado(PLAN_VIEJO, false));
    w.mundo.en('PUT', U_PLAN(PLAN_NUEVO), 'red');
    w.mundo.en('GET', U_PLAN(PLAN_VIEJO), { estado: 200, cuerpo: plan(PLAN_VIEJO) });
    expect((await llamar(w)).status).toBe(200);
    expect(eventos(w, 'plan_desactivado_fallo')).toHaveLength(1);
  });

  it('el modo de la base no coincide con las credenciales: 503 no_disponible, sin tocar Mercado Pago', async () => {
    const w = montar({ MP_MODO: 'real' });
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado()); // la base dice «prueba»
    const r = await llamar(w);
    expect([r.status, await codigo(r)]).toEqual([503, 'no_disponible']);
    expect(w.mundo.vistos.some((v) => v.url.startsWith(MP))).toBe(false);
    expect(eventos(w, 'modo_no_coincide')).toHaveLength(1);
  });

  it.each([
    ['PT404', 'sin_cuenta', 404, 'sin_cuenta'],
    ['PT503', 'cobro_apagado', 503, 'cobro_apagado'],
    ['PT423', 'cobro_en_prueba', 423, 'cobro_en_prueba'],
    ['PT409', 'cobro_vivo', 409, 'cobro_vivo'],
  ])('error de la base %s -> %s', async (pg, mensaje, estado, cod) => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), errorBase(estado, pg, mensaje));
    const r = await llamar(w);
    expect([r.status, await codigo(r)]).toEqual([estado, cod]);
    expect(w.mundo.vistos.some((v) => v.url.startsWith(MP))).toBe(false);
  });

  it('un código de base que no conocemos no se filtra: 500 error_interno', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), errorBase(400, '42P01', 'relation "elan_privado.x" does not exist'));
    const r = await llamar(w);
    const texto = await r.text();
    expect(r.status).toBe(500);
    expect(texto).not.toMatch(/elan_privado|relation/);
  });

  it('base caída: 503 no_disponible', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), 'red');
    const r = await llamar(w);
    expect([r.status, await codigo(r)]).toEqual([503, 'no_disponible']);
  });

  it('Mercado Pago caído al crear el plan: 502 mercado_pago_no_responde', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 500, cuerpo: { message: 'detalle interno de MP' } });
    const r = await llamar(w);
    expect([r.status, await codigo(r.clone())]).toEqual([502, 'mercado_pago_no_responde']);
    expect(await r.text()).not.toContain('detalle interno');
  });

  it('Mercado Pago rechaza el pedido (400): no_disponible, sin filtrar su respuesta', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 400, cuerpo: { message: 'detalle interno de MP' } });
    const r = await llamar(w);
    expect([r.status, await codigo(r.clone())]).toEqual([503, 'no_disponible']);
    expect(await r.text()).not.toContain('detalle interno');
  });

  it('tiempo agotado hablando con Mercado Pago: 502', async () => {
    const w = montar({}, { porLlamadaMs: 20 });
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), 'colgar');
    expect((await llamar(w)).status).toBe(502);
  });

  it.each([
    'https://mercadopago.com.ar.malo.com/checkout',
    'https://malo.com/mercadopago.com.ar',
    'http://www.mercadopago.com.ar/checkout',
    'https://www.mercadopago.com.ar@malo.com/x',
    'javascript:alert(1)',
  ])('enlace falso %s: nunca se devuelve', async (falso) => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 201, cuerpo: plan(PLAN_NUEVO, { init_point: falso }) });
    w.mundo.en('PUT', U_PLAN(PLAN_NUEVO), { estado: 200, cuerpo: {} });
    const r = await llamar(w);
    const texto = await r.text();
    expect(r.status).toBe(503);
    expect(texto).not.toContain('malo.com');
    expect(texto).not.toContain('enlace');
  });

  it('el plan guardado devuelve un enlace falso: tampoco se devuelve', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado(PLAN_VIEJO));
    w.mundo.en('GET', U_PLAN(PLAN_VIEJO), { estado: 200, cuerpo: plan(PLAN_VIEJO, { init_point: 'https://mercadopago.com.ar.malo.com/x' }) });
    expect((await llamar(w)).status).toBe(503);
  });

  it('si la base falla al guardar el plan (con respuesta), el plan sobrante se desactiva', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 201, cuerpo: plan(PLAN_NUEVO) });
    w.mundo.en('POST', U_RPC('cobro_guardar_plan'), errorBase(400, '22023', 'Monto inválido'));
    w.mundo.en('PUT', U_PLAN(PLAN_NUEVO), { estado: 200, cuerpo: {} });
    expect((await llamar(w)).status).toBe(500);
    expect(puts(w)).toHaveLength(1);
  });

  it('si se corta la red al guardar el plan NO se desactiva (puede haberse guardado) y queda en el log', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 201, cuerpo: plan(PLAN_NUEVO) });
    w.mundo.en('POST', U_RPC('cobro_guardar_plan'), 'red');
    expect((await llamar(w)).status).toBe(503);
    expect(puts(w)).toHaveLength(0);
    expect(eventos(w, 'plan_sin_guardar')[0]?.plan_id).toBe(PLAN_NUEVO);
  });
});

describe('cancelar', () => {
  const cancelar = (w: W) => llamar(w, { cuerpo: { accion: 'cancelar' } });
  const registrarEstados = (w: W) => w.mundo.rpc('cobro_registrar_cobro').map((v) => (v.cuerpo as Record<string, string>).p_estado);

  it('sin ningún cobro vivo: éxito con cancelada false y nada hacia Mercado Pago', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_para_cancelar'), { estado: 200, cuerpo: null });
    const r = await cancelar(w);
    expect([r.status, await r.json()]).toEqual([200, { cancelada: false }]);
    expect(w.mundo.vistos.some((v) => v.url.startsWith(MP))).toBe(false);
    expect(w.mundo.rpc('cobro_para_cancelar')[0]?.cuerpo).toEqual({ p_user_id: USER_ID });
  });

  it('un cobro: PUT, GET que confirma y recién ahí se anota', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_para_cancelar'), { estado: 200, cuerpo: COBRO_A }, { estado: 200, cuerpo: null });
    w.mundo.en('PUT', U_PRE(COBRO_A), { estado: 200, cuerpo: {} });
    w.mundo.en('GET', U_PRE(COBRO_A), { estado: 200, cuerpo: pre(COBRO_A, 'cancelled') });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()));
    const r = await cancelar(w);
    expect(await r.json()).toEqual({ cancelada: true });
    expect(puts(w)[0]?.cuerpo).toEqual({ status: 'cancelled' });
    expect(registrarEstados(w)).toEqual(['cancelled']);
  });

  it('dos cobros vivos: los cancela a los dos', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_para_cancelar'), { estado: 200, cuerpo: COBRO_A }, { estado: 200, cuerpo: COBRO_B }, { estado: 200, cuerpo: null });
    for (const id of [COBRO_A, COBRO_B]) {
      w.mundo.en('PUT', U_PRE(id), { estado: 200, cuerpo: {} });
      w.mundo.en('GET', U_PRE(id), { estado: 200, cuerpo: pre(id, 'cancelled') });
    }
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()), respuestaBase(filaCobro()));
    const r = await cancelar(w);
    expect(await r.json()).toEqual({ cancelada: true });
    expect(puts(w).map((p) => p.url)).toEqual([U_PRE(COBRO_A), U_PRE(COBRO_B)]);
  });

  it('el PUT salió bien pero el GET todavía dice authorized: error, y NO se anota cancelado', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_para_cancelar'), { estado: 200, cuerpo: COBRO_A });
    w.mundo.en('PUT', U_PRE(COBRO_A), { estado: 200, cuerpo: {} });
    w.mundo.en('GET', U_PRE(COBRO_A), { estado: 200, cuerpo: pre(COBRO_A, 'authorized') });
    const r = await cancelar(w);
    expect([r.status, await codigo(r)]).toEqual([502, 'no_se_pudo_cancelar']);
    expect(w.mundo.rpc('cobro_registrar_cobro')).toHaveLength(0);
  });

  it('404 de Mercado Pago NO es cancelado: error claro, log, y no se anota nada', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_para_cancelar'), { estado: 200, cuerpo: COBRO_A });
    w.mundo.en('PUT', U_PRE(COBRO_A), { estado: 404, cuerpo: { message: 'x' } });
    const r = await cancelar(w);
    expect([r.status, await codigo(r)]).toEqual([502, 'no_se_pudo_cancelar']);
    expect(w.mundo.rpc('cobro_registrar_cobro')).toHaveLength(0);
    expect(eventos(w, 'cancelar_fallo')[0]).toMatchObject({ cobro_id: COBRO_A, motivo: 'no_existe' });
    expect(w.mundo.veces('GET', U_PRE(COBRO_A))).toHaveLength(0);
    expect(w.mundo.rpc('cobro_para_cancelar')).toHaveLength(1);
  });

  it('PUT con error pero el GET dice cancelled (ya estaba cancelado): éxito idempotente', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_para_cancelar'), { estado: 200, cuerpo: COBRO_A }, { estado: 200, cuerpo: null });
    w.mundo.en('PUT', U_PRE(COBRO_A), { estado: 400, cuerpo: { message: 'already cancelled' } });
    w.mundo.en('GET', U_PRE(COBRO_A), { estado: 200, cuerpo: pre(COBRO_A, 'cancelled') });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()));
    expect(await (await cancelar(w)).json()).toEqual({ cancelada: true });
  });

  it('doble toque: el segundo ya no encuentra nada vivo', async () => {
    const w = montar();
    w.mundo.en('GET', U_AUTH, { estado: 200, cuerpo: { id: USER_ID } }, { estado: 200, cuerpo: { id: USER_ID } });
    w.mundo.en('POST', U_RPC('cobro_para_cancelar'), { estado: 200, cuerpo: COBRO_A }, { estado: 200, cuerpo: null }, { estado: 200, cuerpo: null });
    w.mundo.en('PUT', U_PRE(COBRO_A), { estado: 200, cuerpo: {} });
    w.mundo.en('GET', U_PRE(COBRO_A), { estado: 200, cuerpo: pre(COBRO_A, 'cancelled') });
    w.mundo.en('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()));
    expect(await (await cancelar(w)).json()).toEqual({ cancelada: true });
    expect(await (await cancelar(w)).json()).toEqual({ cancelada: false });
  });

  it('tope de vueltas: si la base sigue devolviendo cobros, se corta con error', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_para_cancelar'), ...[0, 1, 2, 3, 4, 5].map((i) => ({ estado: 200, cuerpo: `cobro${i}x` })));
    for (let i = 0; i < 5; i++) {
      w.mundo.en('PUT', U_PRE(`cobro${i}x`), { estado: 200, cuerpo: {} });
      w.mundo.en('GET', U_PRE(`cobro${i}x`), { estado: 200, cuerpo: pre(`cobro${i}x`, 'cancelled') });
    }
    w.mundo.siempre('POST', U_RPC('cobro_registrar_cobro'), respuestaBase(filaCobro()));
    const r = await cancelar(w);
    expect([r.status, await codigo(r)]).toEqual([502, 'no_se_pudo_cancelar']);
    expect(puts(w)).toHaveLength(5);
    expect(eventos(w, 'cancelar_demasiadas_vueltas')).toHaveLength(1);
  });
});

describe('CORS: cabeceras del SDK', () => {
  it('permite exactamente las cabeceras que manda el SDK instalado', async () => {
    const { readFileSync } = await import('node:fs');
    const fuente = readFileSync('node_modules/@supabase/supabase-js/dist/cors.mjs', 'utf8');
    const bloque = /const SUPABASE_HEADERS = \[([\s\S]*?)\]/.exec(fuente)?.[1] ?? '';
    const delSdk = [...bloque.matchAll(/"([^"]+)"/g)].map((m) => m[1]!).sort();
    expect(delSdk.length).toBeGreaterThan(3);
    const w = montar();
    const r = await llamar(w, { metodo: 'OPTIONS' });
    const nuestras = (r.headers.get('access-control-allow-headers') ?? '').split(',').map((s) => s.trim()).sort();
    expect(nuestras).toEqual(delSdk);
  });
});

describe('secretos', () => {
  it('el token de la persona no va a la base ni a Mercado Pago; la llave secreta no va a Mercado Pago ni a Auth', async () => {
    const w = montar();
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 201, cuerpo: plan(PLAN_NUEVO) });
    w.mundo.en('POST', U_RPC('cobro_guardar_plan'), guardado(PLAN_NUEVO));
    expect((await llamar(w)).status).toBe(200);
    for (const v of w.mundo.vistos) {
      const u = new URL(v.url);
      const todo = JSON.stringify({ u: v.url, c: v.cuerpo, h: v.cabeceras });
      if (u.origin === MP) {
        expect(v.cabeceras.authorization).toBe(`Bearer ${TOKEN_MP}`);
        expect(todo).not.toContain(TOKEN_USUARIO);
        expect(todo).not.toContain(LLAVE_SECRETA);
      } else if (u.pathname.startsWith('/auth/')) {
        expect(todo).not.toContain(LLAVE_SECRETA);
        expect(todo).not.toContain(TOKEN_MP);
      } else {
        expect(v.cabeceras.apikey).toBe(LLAVE_SECRETA);
        expect(v.cabeceras.authorization).toBeUndefined();
        expect(todo).not.toContain(TOKEN_USUARIO);
        expect(todo).not.toContain(TOKEN_MP);
      }
    }
  });

  it('ni las respuestas ni los logs tienen secretos ni correos', async () => {
    const w = montar();
    const respuestas: string[] = [];
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), preparado());
    w.mundo.en('POST', U_PLAN(), { estado: 500, cuerpo: { message: `error con ${CORREO} y ${TOKEN_MP}` } });
    respuestas.push(await (await llamar(w)).text());
    conSesion(w);
    w.mundo.en('POST', U_RPC('cobro_preparar'), errorBase(409, 'PT409', 'cobro_vivo'));
    respuestas.push(await (await llamar(w)).text());
    respuestas.push(await (await llamar(w, { auth: null })).text());
    respuestas.push(await (await llamar(w, { origen: 'https://malo.test' })).text());
    const salida = textoDeSalida(w.registros, respuestas);
    for (const prohibido of [TOKEN_MP, TOKEN_USUARIO, LLAVE_SECRETA, LLAVE_PUBLICABLE, CORREO, '@']) {
      expect(salida).not.toContain(prohibido);
    }
  });
});
