import { ErrorBase, ErrorRed } from './errores.ts';
import { esObjeto, pedir, type Presupuesto } from './http.ts';
import type { FetchFn, Modo } from './tipos.ts';

// Cliente de la base por PostgREST (`/rest/v1/rpc/<fn>`), con la llave SECRETA en el
// encabezado `apikey` y NADA en `Authorization`: las llaves nuevas no son JWT, y si se
// mandara el token de la persona la función correría como `authenticated` (42501).

export interface ClienteBase {
  rpc(fn: string, args: Record<string, unknown>): Promise<unknown>;
}

// Errores de Postgres que se resuelven solos al reintentar (serialización, interbloqueo, lock_timeout).
const CODIGOS_TRANSITORIOS = new Set(['40001', '40P01', '55P03']);

export function crearClienteBase(
  cfg: { supabaseUrl: string; llaveSecreta: string },
  f: FetchFn,
  presupuesto: Presupuesto,
): ClienteBase {
  return {
    async rpc(fn, args) {
      if (!/^[a-z_]{1,60}$/.test(fn)) throw new Error('nombre de función inválido');
      const r = await pedir(
        f,
        'base',
        `${cfg.supabaseUrl}/rest/v1/rpc/${fn}`,
        {
          method: 'POST',
          headers: { apikey: cfg.llaveSecreta, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(args),
        },
        presupuesto.plazo('base'),
      );
      if (r.estado >= 200 && r.estado < 300) return r.cuerpo;
      const cuerpo = esObjeto(r.cuerpo) ? r.cuerpo : {};
      const codigo = typeof cuerpo.code === 'string' ? cuerpo.code : null;
      const mensaje = typeof cuerpo.message === 'string' && /^[a-z_]{1,40}$/.test(cuerpo.message) ? cuerpo.message : null;
      const negocio = codigo !== null && codigo.startsWith('PT');
      if (r.estado === 429 || (r.estado >= 500 && !negocio) || (codigo !== null && CODIGOS_TRANSITORIOS.has(codigo))) {
        throw new ErrorRed('base', r.estado, codigo ?? 'http');
      }
      throw new ErrorBase(r.estado, codigo, mensaje);
    },
  };
}

// ---- Tipos de lo que devuelven las funciones de la 023 ----

export interface Preparado {
  monto: number;
  modo: Modo;
  mpPlanId: string | null;
}
export interface PlanGuardado {
  mpPlanId: string;
  guardado: boolean;
}
export type ResultadoCobro = 'registrado' | 'actualizado' | 'sin_cambios' | 'ignorado_viejo' | 'ignorado_final' | 'plan_desconocido';
export interface CobroRegistrado {
  resultado: ResultadoCobro;
  accion: 'cancelar_en_mp' | 'ninguna';
  transportistaId: string | null;
  estado: string;
  esDuplicado: boolean;
  cuentaExiste: boolean;
  otroCobroId: string | null;
}
export type ResultadoPago = 'sumado' | 'ya_sumado' | 'no_suma' | 'ignorado_viejo' | 'cobro_desconocido';
export interface PagoRegistrado {
  resultado: ResultadoPago;
  sumoMes: boolean;
  motivo: string | null;
  transportistaId: string | null;
}
export interface DatosPago {
  pagoId: string;
  cobroId: string;
  monto: number;
  moneda: string;
  estado: string;
  modo: Modo;
  modificado: string;
  pagadoAt: string | null;
}

function invalida(): never {
  throw new ErrorRed('base', 200, 'respuesta_invalida');
}

function fila(x: unknown): Record<string, unknown> {
  const f = Array.isArray(x) ? x[0] : x;
  return esObjeto(f) ? f : invalida();
}
const texto = (v: unknown): string => (typeof v === 'string' ? v : invalida());
const textoONulo = (v: unknown): string | null => (v === null || v === undefined ? null : typeof v === 'string' ? v : invalida());
const booleano = (v: unknown): boolean => (typeof v === 'boolean' ? v : invalida());
const numero = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : invalida();
};
const modo = (v: unknown): Modo => (v === 'prueba' || v === 'real' ? v : invalida());
function uno<T extends string>(v: unknown, validos: readonly T[]): T {
  return typeof v === 'string' && (validos as readonly string[]).includes(v) ? (v as T) : invalida();
}

/** Envoltorio tipado de las seis funciones del servidor de la migración 023. */
export function crearBaseCobro(c: ClienteBase) {
  return {
    async preparar(userId: string): Promise<Preparado> {
      const f = fila(await c.rpc('cobro_preparar', { p_user_id: userId }));
      const monto = numero(f.monto);
      if (monto <= 0) invalida();
      return { monto, modo: modo(f.modo), mpPlanId: textoONulo(f.mp_plan_id) };
    },
    async guardarPlan(userId: string, monto: number, modoPlan: Modo, mpPlanId: string): Promise<PlanGuardado> {
      const f = fila(
        await c.rpc('cobro_guardar_plan', { p_user_id: userId, p_monto: monto, p_modo: modoPlan, p_mp_plan_id: mpPlanId }),
      );
      return { mpPlanId: texto(f.mp_plan_id), guardado: booleano(f.guardado) };
    },
    async retirarPlan(mpPlanId: string): Promise<boolean> {
      return booleano(await c.rpc('cobro_retirar_plan', { p_mp_plan_id: mpPlanId }));
    },
    async paraCancelar(userId: string): Promise<string | null> {
      return textoONulo(await c.rpc('cobro_para_cancelar', { p_user_id: userId }));
    },
    async registrarCobro(cobroId: string, planId: string, estado: string, modificado: string): Promise<CobroRegistrado> {
      const f = fila(
        await c.rpc('cobro_registrar_cobro', {
          p_mp_cobro_id: cobroId,
          p_mp_plan_id: planId,
          p_estado: estado,
          p_mp_modificado_at: modificado,
        }),
      );
      return {
        resultado: uno(f.resultado, ['registrado', 'actualizado', 'sin_cambios', 'ignorado_viejo', 'ignorado_final', 'plan_desconocido'] as const),
        accion: uno(f.accion, ['cancelar_en_mp', 'ninguna'] as const),
        transportistaId: textoONulo(f.transportista_id),
        estado: texto(f.estado),
        esDuplicado: booleano(f.es_duplicado),
        cuentaExiste: booleano(f.cuenta_existe),
        otroCobroId: textoONulo(f.otro_cobro_id),
      };
    },
    async registrarPago(p: DatosPago): Promise<PagoRegistrado> {
      const f = fila(
        await c.rpc('cobro_registrar_pago', {
          p_mp_pago_id: p.pagoId,
          p_mp_cobro_id: p.cobroId,
          p_monto: p.monto,
          p_moneda: p.moneda,
          p_estado: p.estado,
          p_modo: p.modo,
          p_mp_modificado_at: p.modificado,
          p_mp_pagado_at: p.pagadoAt,
        }),
      );
      return {
        resultado: uno(f.resultado, ['sumado', 'ya_sumado', 'no_suma', 'ignorado_viejo', 'cobro_desconocido'] as const),
        sumoMes: booleano(f.sumo_mes),
        motivo: textoONulo(f.motivo),
        transportistaId: textoONulo(f.transportista_id),
      };
    },
  };
}
export type BaseCobro = ReturnType<typeof crearBaseCobro>;
