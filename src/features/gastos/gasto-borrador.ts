import {
  leerBooleano,
  leerFechaOVacia,
  leerLista,
  leerObjeto,
  leerOpcion,
  leerTexto,
  leerUuid,
  leerUuidOVacio,
} from '@/features/borrador/borrador-lectores';
import {
  MAX_CLAVES_BORRADOR,
  type ClavesDelBorrador,
  type DefinicionDeBorrador,
} from '@/features/borrador/borrador-sobre';
import { isValidDateString } from '@/lib/dates';
import { MAX_GASTOS_POR_CARGA, METODO_PAGO_ORDER } from './constants';
import type { TanqueLlenoChoice } from './gasto-form';
import {
  SIN_CATEGORIA,
  bloqueDe,
  bloqueEstaVacio,
  type CamposDelBloque,
  type CargaDeGastos,
} from './gasto-varios-estado';

/**
 * El borrador de «Nuevo gasto» (solo el ALTA). Lógica PURA: qué se guarda, cómo se lee de vuelta y qué se deduce de las claves.
 *
 * Se guarda lo escrito y los ids elegidos; nunca etiquetas de viaje, nombres de categorías, patentes, mensajes ni el viaje desde el
 * que se llegó. Las claves de idempotencia y las ya intentadas van en el sobre (`borrador-sobre.ts`), no acá.
 */

/** Topes holgados: lo que el formulario deja escribir tiene que poder leerse de vuelta. Un número no pasa de 20 caracteres. */
export const MAX_TEXTO_NUMERO = 200;
/** La descripción admite 2000 al guardar, pero el campo no corta lo pegado. */
export const MAX_TEXTO_DESCRIPCION = 20_000;
/** Un bloque por categoría y el de «sin categoría». */
const MAX_BLOQUES = MAX_CLAVES_BORRADOR + 1;

export interface BloqueGuardado extends CamposDelBloque {
  /** El id de la categoría, o `SIN_CATEGORIA`. */
  categoriaId: string;
}

export interface CombustibleGuardado {
  /** El camión que se VEÍA en pantalla ('' = ninguno). */
  camionId: string;
  litros: string;
  kmOdometro: string;
  tanqueLleno: TanqueLlenoChoice;
}

/** Los datos del borrador. Solo JSON (sin `Map` ni `Set`). */
export interface DatosDelBorradorDeGasto {
  /** Las categorías marcadas. */
  elegidas: string[];
  bloques: BloqueGuardado[];
  /** 'YYYY-MM-DD', o '' si el campo quedó vacío. */
  fecha: string;
  /** La persona cambió la fecha (la que viene puesta no cuenta como algo escrito). */
  eligioFecha: boolean;
  viajeId: string;
  /** La persona eligió el viaje (el que llega preseleccionado no cuenta). */
  eligioViaje: boolean;
  combustible: CombustibleGuardado;
}

function sinRepetidos(valores: readonly string[]): boolean {
  return new Set(valores.map((valor) => valor.toLowerCase())).size === valores.length;
}

function leerBloque(crudo: unknown): BloqueGuardado | null {
  const objeto = leerObjeto(crudo);
  if (objeto === null) return null;
  const categoriaId = leerUuidOVacio(objeto.categoriaId);
  const monto = leerTexto(objeto.monto, MAX_TEXTO_NUMERO);
  const descripcion = leerTexto(objeto.descripcion, MAX_TEXTO_DESCRIPCION);
  const metodoPago = leerOpcion(objeto.metodoPago, ['', ...METODO_PAGO_ORDER] as const);
  if (categoriaId === null || monto === null || descripcion === null || metodoPago === null) return null;
  return { categoriaId, monto, descripcion, metodoPago };
}

function leerCombustible(crudo: unknown): CombustibleGuardado | null {
  const objeto = leerObjeto(crudo);
  if (objeto === null) return null;
  const camionId = leerUuidOVacio(objeto.camionId);
  const litros = leerTexto(objeto.litros, MAX_TEXTO_NUMERO);
  const kmOdometro = leerTexto(objeto.kmOdometro, MAX_TEXTO_NUMERO);
  const tanqueLleno = leerOpcion(objeto.tanqueLleno, ['', 'si', 'no'] as const);
  if (camionId === null || litros === null || kmOdometro === null || tanqueLleno === null) return null;
  return { camionId, litros, kmOdometro, tanqueLleno };
}

/** Lee lo guardado campo por campo; `null` si algo no vale. No depende de ninguna lista cargada y acepta el formulario vacío. */
export function leerDatosDelGasto(crudo: unknown): DatosDelBorradorDeGasto | null {
  const objeto = leerObjeto(crudo);
  if (objeto === null) return null;
  const elegidas = leerLista(objeto.elegidas, MAX_GASTOS_POR_CARGA, leerUuid);
  const bloques = leerLista(objeto.bloques, MAX_BLOQUES, leerBloque);
  const fecha = leerFechaOVacia(objeto.fecha);
  const eligioFecha = leerBooleano(objeto.eligioFecha);
  const viajeId = leerUuidOVacio(objeto.viajeId);
  const eligioViaje = leerBooleano(objeto.eligioViaje);
  const combustible = leerCombustible(objeto.combustible);
  if (elegidas === null || bloques === null || fecha === null || viajeId === null || combustible === null) return null;
  if (eligioFecha === null || eligioViaje === null) return null;
  if (!sinRepetidos(elegidas) || !sinRepetidos(bloques.map((bloque) => bloque.categoriaId))) return null;
  return { elegidas, bloques, fecha, eligioFecha, viajeId, eligioViaje, combustible };
}

export const BORRADOR_DE_GASTO: DefinicionDeBorrador<DatosDelBorradorDeGasto> = { tipo: 'gasto', leerDatos: leerDatosDelGasto };

interface EstadoDelFormulario {
  carga: CargaDeGastos;
  fecha: string;
  eligioFecha: boolean;
  viajeId: string;
  eligioViaje: boolean;
  combustible: CombustibleGuardado;
}

/**
 * Los datos a guardar, siempre en el mismo orden (así lo mismo escrito no cuenta como un cambio). De una categoría desmarcada se
 * guarda lo escrito (se recupera al volver a marcarla); un bloque vacío de una desmarcada no.
 */
export function datosDelBorrador({
  carga,
  fecha,
  eligioFecha,
  viajeId,
  eligioViaje,
  combustible,
}: EstadoDelFormulario): DatosDelBorradorDeGasto {
  const bloques = Object.keys(carga.bloques)
    .sort()
    .filter((clave) => carga.elegidas.includes(clave) || !bloqueEstaVacio(bloqueDe(carga, clave)))
    .map((clave) => {
      const { monto, descripcion, metodoPago } = bloqueDe(carga, clave);
      return { categoriaId: clave, monto, descripcion, metodoPago };
    });
  const { camionId, litros, kmOdometro, tanqueLleno } = combustible;
  return {
    elegidas: [...carga.elegidas],
    bloques,
    fecha: isValidDateString(fecha) ? fecha : '',
    eligioFecha,
    viajeId,
    eligioViaje,
    combustible: { camionId, litros, kmOdometro, tanqueLleno },
  };
}

/** ¿La persona escribió o eligió algo? Lo que viene puesto de entrada (la fecha, el viaje preseleccionado, el camión) no cuenta. */
export function hayAlgoEscrito({ elegidas, bloques, eligioFecha, eligioViaje, combustible }: DatosDelBorradorDeGasto): boolean {
  return (
    elegidas.length > 0 ||
    bloques.some((bloque) => !bloqueEstaVacio(bloque)) ||
    eligioFecha ||
    eligioViaje ||
    combustible.litros !== '' ||
    combustible.kmOdometro !== '' ||
    combustible.tanqueLleno !== ''
  );
}

/** Las categorías marcadas y lo escrito en cada una, tal como quedaron guardados. */
export function cargaDesdeDatos({ elegidas, bloques }: DatosDelBorradorDeGasto): CargaDeGastos {
  return {
    elegidas: [...elegidas],
    bloques: Object.fromEntries(
      bloques.map(({ categoriaId = SIN_CATEGORIA, monto, descripcion, metodoPago }) => [categoriaId, { monto, descripcion, metodoPago }]),
    ),
  };
}

// ---------------------------------------------------------------------------
// Lo que se deduce de las claves
// ---------------------------------------------------------------------------

/** Qué quedó limitado en las categorías por un intento: ver `GastoFormulario`. */
export type BloqueoDeCategorias = 'una' | 'varias' | null;

/** ¿Alguna de las claves por categoría ya se intentó? (se guardaron, o se quisieron guardar, varios a la vez). */
export function huboIntentoDeVarios(porCategoria: ReadonlyMap<string, string>, intentadas: readonly string[]): boolean {
  const refs = new Set(intentadas.map((ref) => ref.toLowerCase()));
  return Array.from(porCategoria.values()).some((ref) => refs.has(ref.toLowerCase()));
}

export function bloqueoDeLasIntentadas(porCategoria: ReadonlyMap<string, string>, intentadas: readonly string[]): BloqueoDeCategorias {
  if (intentadas.length === 0) return null;
  return huboIntentoDeVarios(porCategoria, intentadas) ? 'varias' : 'una';
}

/** TODAS las claves con las que algo de este gasto pudo haberse guardado: `única ∪ porCategoria ∪ intentadas`. */
export function clavesParaConsultar({ unica, porCategoria }: ClavesDelBorrador, intentadas: readonly string[]): string[] {
  return Array.from(new Set([unica, ...porCategoria.values(), ...intentadas].map((ref) => ref.toLowerCase())));
}
