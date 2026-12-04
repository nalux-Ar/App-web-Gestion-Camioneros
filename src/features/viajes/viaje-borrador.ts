import {
  leerBooleano,
  leerFechaOVacia,
  leerLista,
  leerObjeto,
  leerOpcion,
  leerTexto,
  leerUuidOVacio,
} from '@/features/borrador/borrador-lectores';
import type { ClavesDelBorrador, DefinicionDeBorrador } from '@/features/borrador/borrador-sobre';
import { isValidDateString } from '@/lib/dates';
import { MAX_ENTREGAS } from './constants';
import { newEntregaRow, type KmModo, type ViajeFormValues } from './viaje-form';
import { hayTexto } from './viaje-pliegue';

/**
 * El borrador de «Nuevo viaje» (solo el ALTA). Lógica PURA: qué se guarda, cómo se lee de vuelta y qué se deduce de las claves.
 *
 * Se guarda lo escrito y los ids elegidos; nunca etiquetas de camión (patentes), nombres de clientes, mensajes ni el estado de
 * navegación (`desdeViaje`, `volver`). Un cliente que se estaba creando en línea y todavía no existe no se guarda: solo su id si ya
 * existe. La clave de idempotencia (`client_ref`) y las claves ya intentadas van en el sobre (`borrador-sobre.ts`), no acá.
 */

// Topes holgados: lo que el formulario deja escribir tiene que poder leerse de vuelta (el campo no corta lo pegado).

/** Un número no pasa de 20 caracteres. */
export const MAX_TEXTO_NUMERO = 200;
/** Origen y destino admiten 200 al guardar (con aviso), pero el campo no corta lo pegado. */
export const MAX_TEXTO_LUGAR = 2_000;
/**
 * La nota y los problemas de una entrega admiten 2000 al guardar, pero el campo no corta lo pegado: un texto pegado de más (aunque sean
 * decenas de miles de caracteres) tiene que poder guardarse y leerse de vuelta, no frenar el borrador entero sin avisar. Un campo con este
 * tope entra holgado en lo que se guarda en total (`MAX_CARACTERES_BORRADOR`, 1.000.000).
 */
export const MAX_TEXTO_LARGO = 100_000;

const KM_MODOS = ['inicial-final', 'recorridos'] as const satisfies readonly KmModo[];

/** Una entrega tal como se guarda: solo el cliente (su id) y lo escrito. Sin `key` ni `id`: se arman de nuevo al abrir. */
export interface EntregaGuardada {
  /** '' = todavía no eligió cliente. */
  clienteId: string;
  incidencias: string;
}

/** Los datos del borrador. Solo JSON (sin `Map` ni `Set`). */
export interface DatosDelBorradorDeViaje {
  /** 'YYYY-MM-DD', o '' si el campo quedó vacío o no era una fecha. */
  fecha: string;
  /** La persona cambió la fecha (la que viene puesta no cuenta como algo escrito). */
  eligioFecha: boolean;
  origen: string;
  destino: string;
  /** El camión que se VEÍA en pantalla ('' = ninguno). No cuenta como algo escrito. */
  camionId: string;
  ingreso: string;
  kmModo: KmModo;
  kmInicial: string;
  kmFinal: string;
  kmRecorridos: string;
  observaciones: string;
  entregas: EntregaGuardada[];
}

function leerEntrega(crudo: unknown): EntregaGuardada | null {
  const objeto = leerObjeto(crudo);
  if (objeto === null) return null;
  const clienteId = leerUuidOVacio(objeto.clienteId);
  const incidencias = leerTexto(objeto.incidencias, MAX_TEXTO_LARGO);
  if (clienteId === null || incidencias === null) return null;
  return { clienteId, incidencias };
}

/**
 * Lee lo guardado campo por campo; `null` si algo no vale. No depende de ninguna lista cargada y acepta el formulario vacío. Un mismo
 * cliente en dos entregas es válido (un viaje puede entregar dos veces al mismo cliente): las filas se distinguen por su `key`, que se
 * arma de nuevo al abrir.
 */
export function leerDatosDelViaje(crudo: unknown): DatosDelBorradorDeViaje | null {
  const objeto = leerObjeto(crudo);
  if (objeto === null) return null;
  const fecha = leerFechaOVacia(objeto.fecha);
  const eligioFecha = leerBooleano(objeto.eligioFecha);
  const origen = leerTexto(objeto.origen, MAX_TEXTO_LUGAR);
  const destino = leerTexto(objeto.destino, MAX_TEXTO_LUGAR);
  const camionId = leerUuidOVacio(objeto.camionId);
  const ingreso = leerTexto(objeto.ingreso, MAX_TEXTO_NUMERO);
  const kmModo = leerOpcion(objeto.kmModo, KM_MODOS);
  const kmInicial = leerTexto(objeto.kmInicial, MAX_TEXTO_NUMERO);
  const kmFinal = leerTexto(objeto.kmFinal, MAX_TEXTO_NUMERO);
  const kmRecorridos = leerTexto(objeto.kmRecorridos, MAX_TEXTO_NUMERO);
  const observaciones = leerTexto(objeto.observaciones, MAX_TEXTO_LARGO);
  const entregas = leerLista(objeto.entregas, MAX_ENTREGAS, leerEntrega);
  if (fecha === null || eligioFecha === null || origen === null || destino === null || camionId === null) return null;
  if (ingreso === null || kmModo === null || kmInicial === null || kmFinal === null || kmRecorridos === null) return null;
  if (observaciones === null || entregas === null) return null;
  return {
    fecha,
    eligioFecha,
    origen,
    destino,
    camionId,
    ingreso,
    kmModo,
    kmInicial,
    kmFinal,
    kmRecorridos,
    observaciones,
    entregas,
  };
}

export const BORRADOR_DE_VIAJE: DefinicionDeBorrador<DatosDelBorradorDeViaje> = { tipo: 'viaje', leerDatos: leerDatosDelViaje };

interface EstadoDelFormulario {
  values: ViajeFormValues;
  eligioFecha: boolean;
  /** El camión que se VE (el precompletado, el único activo o el elegido), '' si ninguno. */
  camionId: string;
}

/** Los datos a guardar, siempre en el mismo orden de campos (así lo mismo escrito no cuenta como un cambio). */
export function datosDelBorradorDeViaje({ values, eligioFecha, camionId }: EstadoDelFormulario): DatosDelBorradorDeViaje {
  return {
    fecha: isValidDateString(values.fecha) ? values.fecha : '',
    eligioFecha,
    origen: values.origen,
    destino: values.destino,
    camionId,
    ingreso: values.ingreso,
    kmModo: values.kmModo,
    kmInicial: values.kmInicial,
    kmFinal: values.kmFinal,
    kmRecorridos: values.kmRecorridos,
    observaciones: values.observaciones,
    entregas: values.entregas.map(({ clienteId, incidencias }) => ({ clienteId, incidencias })),
  };
}

/**
 * ¿La persona escribió o eligió algo? Lo que viene puesto de entrada (la fecha de hoy, el camión precompletado) no cuenta, ni cambiar
 * la forma de anotar los km sin anotar nada. Una entrega agregada sí cuenta (aunque no tenga cliente todavía); quitarla otra vez, no.
 */
export function hayAlgoEscrito(datos: DatosDelBorradorDeViaje): boolean {
  return (
    datos.eligioFecha ||
    datos.entregas.length > 0 ||
    [datos.origen, datos.destino, datos.ingreso, datos.kmInicial, datos.kmFinal, datos.kmRecorridos, datos.observaciones].some(hayTexto)
  );
}

/** Los valores del formulario a partir de lo guardado. Las entregas reciben una `key` nueva y ningún `id` (todavía no existen). */
export function valoresDesdeDatos(datos: DatosDelBorradorDeViaje): ViajeFormValues {
  return {
    fecha: datos.fecha,
    origen: datos.origen,
    destino: datos.destino,
    camionId: datos.camionId,
    kmModo: datos.kmModo,
    kmInicial: datos.kmInicial,
    kmFinal: datos.kmFinal,
    kmRecorridos: datos.kmRecorridos,
    ingreso: datos.ingreso,
    observaciones: datos.observaciones,
    entregas: datos.entregas.map(({ clienteId, incidencias }) => ({ ...newEntregaRow(), clienteId, incidencias })),
  };
}

// ---------------------------------------------------------------------------
// Lo que se deduce de las claves
// ---------------------------------------------------------------------------

const SIN_CLAVES_POR_CATEGORIA: ReadonlyMap<string, string> = new Map();

/** Las claves de un viaje: una sola (`client_ref`), sin categorías. */
export function clavesDelViaje(clientRef: string): ClavesDelBorrador {
  return { unica: clientRef, porCategoria: SIN_CLAVES_POR_CATEGORIA };
}

/** TODAS las claves con las que este viaje pudo haberse guardado: la de ahora y las ya intentadas. */
export function clavesParaConsultar(clientRef: string, intentadas: readonly string[]): string[] {
  return Array.from(new Set([clientRef, ...intentadas].map((ref) => ref.toLowerCase())));
}
