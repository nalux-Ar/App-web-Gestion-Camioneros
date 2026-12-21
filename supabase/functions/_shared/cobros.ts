import type { BaseCobro, CobroRegistrado } from './base.ts';
import { ErrorRed } from './errores.ts';
import { idMpValido, leerPreapproval, type ClienteMp, type Preapproval } from './mercadopago.ts';
import type { Registrar } from './tipos.ts';

// Lógica común a las dos funciones: leer un débito (preapproval) de Mercado Pago, anotarlo
// en la base y ejecutar lo que la base pida (cancelar duplicados, cuentas borradas, etc.).

export interface ContextoCobro {
  mp: ClienteMp;
  base: BaseCobro;
  registrar: Registrar;
}

export type ConsultaPreapproval = { tipo: 'ok'; pre: Preapproval } | { tipo: 'no_existe' } | { tipo: 'invalido' };

export async function consultarPreapproval(ctx: ContextoCobro, id: string): Promise<ConsultaPreapproval> {
  if (!idMpValido(id)) return { tipo: 'invalido' };
  const r = await ctx.mp.solicitar('GET', `/preapproval/${id}`);
  if (r.estado === 404) return { tipo: 'no_existe' };
  if (r.estado !== 200) return { tipo: 'invalido' };
  const pre = leerPreapproval(r.cuerpo, id);
  return pre ? { tipo: 'ok', pre } : { tipo: 'invalido' };
}

export type ResultadoCancelar = 'cancelado' | 'no_existe' | 'no_confirmado';

/**
 * Cancela un débito en Mercado Pago y lo da por cancelado SOLO si el GET posterior lo
 * confirma (un PUT «ok» no alcanza). Recién ahí lo anota en la base. Es idempotente: si ya
 * estaba cancelado, el PUT puede dar error y el GET igual lo confirma.
 *
 * 'no_existe' (404): NO se toma como cancelado. Pasa, por ejemplo, con un cobro de prueba
 * y credenciales reales. Se destraba a mano marcándolo cancelado en la base (ver el
 * encabezado de la migración 023, «Pasar cobro_config.modo de prueba a real»).
 */
export async function cancelarEnMp(ctx: ContextoCobro, id: string): Promise<ResultadoCancelar> {
  if (!idMpValido(id)) return 'no_confirmado';
  const put = await ctx.mp.solicitar('PUT', `/preapproval/${id}`, { status: 'cancelled' });
  if (put.estado === 404) return 'no_existe';
  const g = await consultarPreapproval(ctx, id);
  if (g.tipo === 'no_existe') return 'no_existe';
  if (g.tipo !== 'ok' || g.pre.status !== 'cancelled' || g.pre.planId === null) {
    ctx.registrar('cancelacion_no_confirmada', { nivel: 'error', cobro_id: id, put_estado: put.estado, get: g.tipo === 'ok' ? g.pre.status : g.tipo });
    return 'no_confirmado';
  }
  const r = await ctx.base.registrarCobro(g.pre.id, g.pre.planId, g.pre.status, g.pre.modificado);
  if (r.resultado === 'ignorado_viejo' || r.resultado === 'plan_desconocido') {
    ctx.registrar('cancelacion_no_registrada', { nivel: 'error', cobro_id: id, resultado: r.resultado });
    return 'no_confirmado';
  }
  ctx.registrar('cobro_cancelado', { cobro_id: id });
  return 'cancelado';
}

/**
 * Anota el estado actual del débito y ejecuta la acción que devuelva la base.
 * null = no es nuestro (suscripción sin plan).
 */
export async function aplicarCobro(ctx: ContextoCobro, pre: Preapproval): Promise<CobroRegistrado | null> {
  if (pre.planId === null) {
    ctx.registrar('cobro_sin_plan', { cobro_id: pre.id });
    return null;
  }
  const res = await registrar(ctx, pre, pre.planId);
  if (res.resultado === 'plan_desconocido' || res.accion !== 'cancelar_en_mp') return res;
  return resolverCancelacion(ctx, pre, pre.planId, res);
}

async function registrar(ctx: ContextoCobro, pre: Preapproval, planId: string): Promise<CobroRegistrado> {
  const res = await ctx.base.registrarCobro(pre.id, planId, pre.status, pre.modificado);
  ctx.registrar('cobro_registrado', {
    cobro_id: pre.id,
    estado: res.estado,
    resultado: res.resultado,
    accion: res.accion,
    es_duplicado: res.esDuplicado,
    cuenta_existe: res.cuentaExiste,
  });
  return res;
}

async function resolverCancelacion(ctx: ContextoCobro, pre: Preapproval, planId: string, inicial: CobroRegistrado): Promise<CobroRegistrado> {
  let res = inicial;

  // Duplicado: antes de cancelar nada, se vuelve a mirar el OTRO débito (puede haberse
  // cancelado mientras tanto y entonces este deja de ser duplicado).
  if (res.esDuplicado && res.cuentaExiste && res.otroCobroId !== null) {
    const o = await consultarPreapproval(ctx, res.otroCobroId);
    if (o.tipo === 'no_existe') {
      // No se puede comparar: cancelar a ciegas podría matar el débito bueno. No se toca nada.
      ctx.registrar('duplicado_otro_404', { nivel: 'error', cobro_id: pre.id, otro_cobro_id: res.otroCobroId });
      return res;
    }
    if (o.tipo !== 'ok' || o.pre.planId === null) throw new ErrorRed('mp', 0, 'otro_cobro_ilegible');
    await registrar(ctx, o.pre, o.pre.planId);
    res = await registrar(ctx, pre, planId);
    if (res.accion !== 'cancelar_en_mp') return res;
    // Sigue duplicado. Si el otro está PAUSADO y este autorizado, es mejor quedarse con el
    // que cobra: se cancela el pausado y este queda como el vigente.
    if (o.pre.status === 'paused' && pre.status === 'authorized') {
      // Si no quedó cancelado NO se sigue con el autorizado: se reintenta todo.
      if ((await cancelarEnMp(ctx, o.pre.id)) !== 'cancelado') throw new ErrorRed('mp', 0, 'cancelacion_pausado_no_confirmada');
      res = await registrar(ctx, pre, planId);
      if (res.accion !== 'cancelar_en_mp') return res;
    }
  }

  const c = await cancelarEnMp(ctx, pre.id);
  if (c === 'no_existe') {
    ctx.registrar('cancelacion_404', { nivel: 'error', cobro_id: pre.id });
    return res;
  }
  if (c === 'no_confirmado') throw new ErrorRed('mp', 0, 'cancelacion_no_confirmada');
  return res;
}
