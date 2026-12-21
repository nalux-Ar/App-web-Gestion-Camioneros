/**
 * SIMULACIÓN SOLO PARA DESARROLLO: para mirar en el navegador cada estado del cobro sin que la base tenga la migración.
 *
 * Este es el ÚNICO módulo con datos fabricados. Solo se importa desde `suscripcion-api.ts`, siempre dentro de un
 * `if (import.meta.env.DEV)` (con una importación dinámica): en el build de producción esa condición vale `false`, la rama se
 * descarta y este archivo no entra en el bundle. Lo asegura `suscripcion-simulacion-aislada.test.ts`.
 *
 * Cómo se activa (en la consola del navegador, y recargar):
 *   localStorage.setItem('elan:simular-suscripcion', 'prueba')       // o 'al_dia', 'gracia', 'solo_lectura'
 *                                                                    // o 'sin_prueba' (solo para mirar: su correo ya usó la prueba)
 *   localStorage.setItem('elan:simular-admin', '1')                  // la cuenta pasa a ser la de la dueña (panel /cuentas)
 *   localStorage.setItem('elan:simular-cobro', 'puede_pagar')        // el cobro automático (migración 023), ver abajo
 * Se desactiva con `localStorage.removeItem(...)`. Los datos son inventados.
 *
 * El cobro automático (`elan:simular-cobro`) toma uno de estos valores y se suma a la situación simulada (si no hay una, usa
 * `prueba`; para `activo` y `pausado`, `al_dia`):
 *   puede_pagar  la base deja pagar con Mercado Pago (precio de ejemplo: $ 1.234)
 *   intento      abrió el pago hace poco y todavía no hay noticias (el botón pasa a ser secundario)
 *   activo       cobro automático andando (authorized)         pausado   pausado en Mercado Pago (paused)
 *   pendiente    empezó un pago y no lo terminó (pending)
 *   volviendo    para probar `/suscripcion?volvio=1`: las 2 primeras lecturas dan «intento» y de la 3.ª en adelante «activo»
 * Las acciones también se simulan, SOLO en memoria (se pierden al recargar):
 *   - «Pagar con Mercado Pago» NO navega a ningún Mercado Pago (ni real ni falso): marca el estado «intento», como si ya hubieras
 *     abierto el pago, y la pantalla se queda donde está.
 *   - «Cancelar la suscripción» tarda un instante, contesta `{ cancelada: true }` y pasa al estado `puede_pagar`. Si no había
 *     nada vivo contesta `{ cancelada: false }`.
 *   - Con `elan:simular-admin` y `elan:simular-cobro` a la vez, `/cuentas` muestra tres pagos con problemas de ejemplo.
 */
import {
  esSituacion,
  type CuentaSuscripcion,
  type CobroConProblema,
  type FilaSumada,
  type MiSuscripcion,
  type Situacion,
} from './suscripcion-tipos';

export const CLAVE_SIMULAR_SUSCRIPCION = 'elan:simular-suscripcion';
export const CLAVE_SIMULAR_ADMIN = 'elan:simular-admin';
/** Valor extra de la clave de arriba: «solo para mirar», pero porque el correo ya había usado la prueba gratis. */
export const SIMULAR_SIN_PRUEBA = 'sin_prueba';
export const CLAVE_SIMULAR_COBRO = 'elan:simular-cobro';
export const ESTADOS_DE_COBRO_SIMULADOS = ['puede_pagar', 'intento', 'activo', 'pausado', 'pendiente', 'volviendo'] as const;
export type CobroSimulado = (typeof ESTADOS_DE_COBRO_SIMULADOS)[number];
/** Precio de ejemplo, evidente: no es ningún precio real. */
export const PRECIO_DE_EJEMPLO = 1234;

const DIA_MS = 24 * 60 * 60 * 1000;

function leerClave(clave: string): string | null {
  try {
    return window.localStorage.getItem(clave);
  } catch {
    return null;
  }
}

const enDias = (ahora: Date, dias: number) => new Date(ahora.getTime() + dias * DIA_MS).toISOString();

/** Los datos de una cuenta inventada en esa situación. */
export function suscripcionDeEjemplo(situacion: Situacion, ahora: Date = new Date(), sinPrueba = false): MiSuscripcion {
  const base = {
    ahora: ahora.toISOString(),
    puede_escribir: situacion !== 'solo_lectura',
    sin_prueba: sinPrueba && situacion === 'solo_lectura',
    // Cobro automático apagado (lo de hoy en producción). `suscripcionSimuladaConCobro` lo prende.
    precio_mensual: null,
    puede_pagar_automatico: false,
    cobro_automatico: false,
    cobro_estado: null,
    intento_de_pago: false,
  };
  switch (situacion) {
    case 'prueba':
      return {
        ...base,
        situacion,
        estado: 'prueba',
        fin_prueba: enDias(ahora, 12),
        pagado_hasta: null,
        vence_el: enDias(ahora, 12),
        fin_gracia: enDias(ahora, 19),
        dias_restantes: 12,
        dias_gracia_restantes: 19,
      };
    case 'al_dia':
      return {
        ...base,
        situacion,
        estado: 'pagada',
        fin_prueba: enDias(ahora, -40),
        pagado_hasta: enDias(ahora, 18),
        vence_el: enDias(ahora, 18),
        fin_gracia: enDias(ahora, 25),
        dias_restantes: 18,
        dias_gracia_restantes: 25,
      };
    case 'gracia':
      return {
        ...base,
        situacion,
        estado: 'pagada',
        fin_prueba: enDias(ahora, -60),
        pagado_hasta: enDias(ahora, -2),
        vence_el: enDias(ahora, -2),
        fin_gracia: enDias(ahora, 5),
        dias_restantes: -2,
        dias_gracia_restantes: 5,
      };
    case 'solo_lectura':
      return {
        ...base,
        situacion,
        estado: 'pagada',
        fin_prueba: enDias(ahora, -90),
        pagado_hasta: enDias(ahora, -12),
        vence_el: enDias(ahora, -12),
        fin_gracia: enDias(ahora, -5),
        dias_restantes: -12,
        dias_gracia_restantes: 0,
      };
  }
}

/** Si `localStorage['elan:simular-suscripcion']` tiene una situación válida (o `sin_prueba`), los datos de esa situación; si no, `null`. */
export function suscripcionSimulada(): MiSuscripcion | null {
  const valor = leerClave(CLAVE_SIMULAR_SUSCRIPCION);
  if (valor === SIMULAR_SIN_PRUEBA) return suscripcionDeEjemplo('solo_lectura', new Date(), true);
  return esSituacion(valor) ? suscripcionDeEjemplo(valor) : null;
}

function esCobroSimulado(valor: unknown): valor is CobroSimulado {
  return typeof valor === 'string' && (ESTADOS_DE_COBRO_SIMULADOS as readonly string[]).includes(valor);
}

/** Lo que cambiaron las acciones simuladas (crear, cancelar). Solo en memoria: recargar la página lo borra. */
let cobroEnMemoria: CobroSimulado | null = null;
/** Cuántas veces se leyó la suscripción con `volviendo` (para que pase de «intento» a «activo»). */
let lecturasVolviendo = 0;

/** Solo para las pruebas: deja la memoria como al cargar la página. */
export function reiniciarCobroSimulado(): void {
  cobroEnMemoria = null;
  lecturasVolviendo = 0;
  cuentas = null;
}

function cobroActual(): CobroSimulado | null {
  if (cobroEnMemoria !== null) return cobroEnMemoria;
  const valor = leerClave(CLAVE_SIMULAR_COBRO);
  return esCobroSimulado(valor) ? valor : null;
}

/** Aplica un estado de cobro a una fila de suscripción de ejemplo. */
function conCobro(base: MiSuscripcion, cobro: CobroSimulado): MiSuscripcion {
  const efectivo: Exclude<CobroSimulado, 'volviendo'> =
    cobro === 'volviendo' ? (++lecturasVolviendo > 2 ? 'activo' : 'intento') : cobro;
  const conPrecio = { ...base, precio_mensual: PRECIO_DE_EJEMPLO };
  switch (efectivo) {
    case 'puede_pagar':
      return { ...conPrecio, puede_pagar_automatico: true };
    case 'intento':
      return { ...conPrecio, puede_pagar_automatico: true, intento_de_pago: true };
    case 'activo':
      return { ...conPrecio, cobro_automatico: true, cobro_estado: 'authorized' };
    case 'pausado':
      return { ...conPrecio, cobro_automatico: true, cobro_estado: 'paused' };
    case 'pendiente':
      return { ...conPrecio, puede_pagar_automatico: true, cobro_automatico: true, cobro_estado: 'pending' };
  }
}

/**
 * La suscripción simulada con el cobro automático ya aplicado, o `null` si no hay nada simulado. Con una situación (`elan:simular-
 * suscripcion`) la respeta; si solo hay cobro, toma una situación que tenga sentido para ese cobro.
 */
export function suscripcionSimuladaConCobro(): MiSuscripcion | null {
  const cobro = cobroActual();
  const base = suscripcionSimulada();
  if (cobro === null) return base;
  const sinSituacion = cobro === 'activo' || cobro === 'pausado' ? 'al_dia' : 'prueba';
  return conCobro(base ?? suscripcionDeEjemplo(sinSituacion), cobro);
}

const esperar = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** «Pagar con Mercado Pago» simulado: NO hay enlace ni navegación; el estado pasa a «intento». */
export async function crearPagoSimulado(): Promise<void> {
  await esperar(600);
  cobroEnMemoria = 'intento';
}

/** «Cancelar la suscripción» simulado. `false` si no había ningún cobro vivo. */
export async function cancelarSimulado(): Promise<{ cancelada: boolean }> {
  await esperar(900);
  const s = suscripcionSimuladaConCobro();
  const habia = s !== null && s.cobro_automatico;
  if (habia) cobroEnMemoria = 'puede_pagar';
  return { cancelada: habia };
}

/** ¿Está activada la cuenta de la dueña simulada? */
export function adminSimulado(): boolean {
  return leerClave(CLAVE_SIMULAR_ADMIN) === '1';
}

function cuentaDeEjemplo(
  id: string,
  nombre: string,
  email: string | null,
  situacion: Situacion,
  diasRestantes: number,
  ahora: Date,
  cobroAutomatico = false,
): CuentaSuscripcion {
  const vence = enDias(ahora, diasRestantes);
  return {
    transportista_id: id,
    nombre,
    email,
    estado: situacion === 'prueba' ? 'prueba' : 'pagada',
    situacion,
    fin_prueba: situacion === 'prueba' ? vence : enDias(ahora, -60),
    pagado_hasta: situacion === 'prueba' ? null : vence,
    vence_el: vence,
    dias_restantes: diasRestantes,
    cobro_automatico: cobroAutomatico,
  };
}

/** La lista en memoria: sumar un mes la cambia hasta que se recarga la página. */
let cuentas: CuentaSuscripcion[] | null = null;

function cuentasSimuladas(): CuentaSuscripcion[] {
  if (cuentas === null) {
    const ahora = new Date();
    cuentas = [
      cuentaDeEjemplo('00000000-0000-4000-8000-0000000000a1', 'Transportes Demo Uno', 'uno@ejemplo.test', 'al_dia', 18, ahora, true),
      cuentaDeEjemplo('00000000-0000-4000-8000-0000000000a2', 'Fletes Demo Dos', null, 'gracia', -2, ahora),
      cuentaDeEjemplo('00000000-0000-4000-8000-0000000000a3', 'Camiones Demo Tres', 'tres@ejemplo.test', 'solo_lectura', -12, ahora),
    ];
  }
  return cuentas;
}

export async function listaSimulada(): Promise<CuentaSuscripcion[]> {
  return cuentasSimuladas().map((c) => ({ ...c }));
}

/** Suma un mes a la cuenta (desde hoy si ya venció, desde su vencimiento si no) y devuelve la fila nueva. Solo en memoria. */
export async function sumarMesSimulado(transportistaId: string): Promise<FilaSumada> {
  const lista = cuentasSimuladas();
  const i = lista.findIndex((c) => c.transportista_id === transportistaId);
  if (i === -1) throw Object.assign(new Error('simulada: cuenta inexistente'), { code: 'P0002' });
  const ahora = new Date();
  const actual = lista[i]!;
  const vencimiento = new Date(actual.vence_el);
  const desde = vencimiento.getTime() > ahora.getTime() ? vencimiento : ahora;
  const nuevo = new Date(desde);
  nuevo.setMonth(nuevo.getMonth() + 1);
  const dias = Math.ceil((nuevo.getTime() - ahora.getTime()) / DIA_MS);
  const fila: CuentaSuscripcion = {
    ...actual,
    estado: 'pagada',
    situacion: 'al_dia',
    pagado_hasta: nuevo.toISOString(),
    vence_el: nuevo.toISOString(),
    dias_restantes: dias,
  };
  lista[i] = fila;
  // Como la función real `admin_sumar_mes`: la fila que devuelve NO trae `cobro_automatico` (quien la usa mezcla con la que ya tenía).
  return Object.fromEntries(Object.entries(fila).filter(([campo]) => campo !== 'cobro_automatico')) as FilaSumada;
}

/** Tres pagos con problemas inventados para `/cuentas`; solo si además está activada la simulación del cobro. */
export function problemasSimulados(): CobroConProblema[] {
  if (cobroActual() === null) return [];
  const ahora = new Date();
  const hace = (dias: number) => new Date(ahora.getTime() - dias * DIA_MS).toISOString();
  return [
    {
      mp_pago_id: 'SIMULADO-0001',
      tipo_problema: 'rechazado',
      estado: 'rejected',
      motivo: null,
      monto: PRECIO_DE_EJEMPLO,
      moneda: 'ARS',
      modo: 'real',
      transportista_id: '00000000-0000-4000-8000-0000000000a2',
      nombre: 'Fletes Demo Dos',
      cuenta_existe: true,
      sumo_mes: false,
      creado_at: hace(1),
    },
    {
      mp_pago_id: 'SIMULADO-0002',
      tipo_problema: 'sin_cuenta',
      estado: 'approved',
      motivo: null,
      monto: PRECIO_DE_EJEMPLO,
      moneda: 'ARS',
      modo: 'real',
      transportista_id: '00000000-0000-4000-8000-0000000000ff',
      nombre: null,
      cuenta_existe: false,
      sumo_mes: false,
      creado_at: hace(4),
    },
    {
      mp_pago_id: 'SIMULADO-0003',
      tipo_problema: 'monto_raro',
      estado: 'approved',
      motivo: 'monto_distinto',
      monto: 99,
      moneda: 'ARS',
      modo: 'real',
      transportista_id: '00000000-0000-4000-8000-0000000000a1',
      nombre: 'Transportes Demo Uno',
      cuenta_existe: true,
      sumo_mes: false,
      creado_at: hace(9),
    },
  ];
}
