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
 * Se desactiva con `localStorage.removeItem(...)`. Los datos son inventados.
 */
import { esSituacion, type CuentaSuscripcion, type MiSuscripcion, type Situacion } from './suscripcion-tipos';

export const CLAVE_SIMULAR_SUSCRIPCION = 'elan:simular-suscripcion';
export const CLAVE_SIMULAR_ADMIN = 'elan:simular-admin';
/** Valor extra de la clave de arriba: «solo para mirar», pero porque el correo ya había usado la prueba gratis. */
export const SIMULAR_SIN_PRUEBA = 'sin_prueba';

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
  };
}

/** La lista en memoria: sumar un mes la cambia hasta que se recarga la página. */
let cuentas: CuentaSuscripcion[] | null = null;

function cuentasSimuladas(): CuentaSuscripcion[] {
  if (cuentas === null) {
    const ahora = new Date();
    cuentas = [
      cuentaDeEjemplo('00000000-0000-4000-8000-0000000000a1', 'Transportes Demo Uno', 'uno@ejemplo.test', 'al_dia', 18, ahora),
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
export async function sumarMesSimulado(transportistaId: string): Promise<CuentaSuscripcion> {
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
  return { ...fila };
}
