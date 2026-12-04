import { supabase } from '@/lib/supabase';
import {
  DataRequestError,
  RecordNotFoundError,
  UserMessageError,
  isRetryableDataError,
  mapDataError,
} from '@/lib/data-errors';
import { unwrap, updatePayload, writeTimeoutSignal } from '@/lib/db';
import type { Database } from '@/lib/database.types';
import { acotarLista, type ListaAcotada } from '@/lib/lista-acotada';
import { isUuid } from '@/lib/uuid';
import { ELIMINAR_VIAJE_CONTEXT, LIST_LIMIT, RECIENTES_LIMIT } from './constants';
import { textoBorradoIncompleto, textoConteoCambiado, type ConteosDelViaje } from './eliminar-viaje-textos';
import type { ViajeOpcion } from './viaje-opciones';
import type { ActualizarViajeArgs, CrearViajeArgs, ViajeWriteIO } from './viaje-save';
import { aViajeDeLista, type FilaViajeDeLista, type ViajeDeLista } from './viajes-list';

/**
 * Acceso a datos de Viajes. Reglas (src/lib/db.ts):
 *  - LECTURAS: `.abortSignal(signal)` con la señal de TanStack; `unwrap()` para que un error no quede
 *    cacheado como éxito.
 *  - ESCRITURAS: `.abortSignal(writeTimeoutSignal())` (20 s). Alta y edición van por las funciones de la
 *    base (una sola transacción para el viaje y sus entregas): el cliente nunca manda `transportista_id` ni
 *    el `id` de una fila nueva. El borrado es un DELETE por id.
 *  - El filtro por tenant lo hace la base (RLS), no el front.
 */

// ---------------------------------------------------------------------------
// Lecturas
// ---------------------------------------------------------------------------

/**
 * Solo las columnas que usa la lista + la cantidad de entregas con un embed `entregas(count)`: sale en la
 * MISMA consulta, sin pedir nada por viaje. PostgREST devuelve `entregas: [{ count: n }]`.
 * OJO: el conteo embebido depende del soporte de agregados de PostgREST de la base; ver `aViajeDeLista`.
 * `camion_id` va solo: la patente se muestra desde la lista de camiones ya cargada, sin embeber `camiones(...)`.
 */
const LIST_COLUMNS =
  'id, camion_id, fecha, origen, destino, km_inicial, km_final, km_recorridos, ingreso, created_at, entregas(count)' as const;

export interface FetchViajesArgs {
  /** 'YYYY-MM-DD' inclusive. */
  desde: string;
  /** 'YYYY-MM-DD' EXCLUSIVO (primer día del mes siguiente). */
  hasta: string;
  signal: AbortSignal;
}

/** Viajes del rango, del más nuevo al más viejo (fecha desc, luego created_at desc), con tope. */
export async function fetchViajesDelRango({ desde, hasta, signal }: FetchViajesArgs): Promise<ListaAcotada<ViajeDeLista>> {
  const rows: FilaViajeDeLista[] = unwrap(
    await supabase
      .from('viajes')
      .select(LIST_COLUMNS)
      .gte('fecha', desde)
      .lt('fecha', hasta)
      .order('fecha', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(LIST_LIMIT + 1) // uno de más: así se sabe si se alcanzó el tope
      .abortSignal(signal),
  );
  const acotada = acotarLista(rows, LIST_LIMIT);
  return { items: acotada.items.map(aViajeDeLista), truncado: acotada.truncado };
}

/** Columnas del formulario de edición. Incluye `camion_id`: el formulario arranca con el camión que el viaje ya tenía
 *  (la edición es un reemplazo completo: un `null` lo borraría) y no incluye `client_ref` (solo se usa al crear). Las
 *  entregas vienen embebidas. */
const DETAIL_COLUMNS =
  'id, camion_id, fecha, origen, destino, km_inicial, km_final, km_recorridos, ingreso, observaciones, entregas(id, cliente_id, incidencias, created_at)' as const;

export interface EntregaDetalle {
  id: string;
  cliente_id: string;
  incidencias: string | null;
  created_at: string;
}

export interface ViajeDetalle {
  id: string;
  camion_id: string | null;
  fecha: string;
  origen: string;
  destino: string;
  km_inicial: number | null;
  km_final: number | null;
  km_recorridos: number | null;
  ingreso: number | null;
  observaciones: string | null;
  /** En el orden en que se cargaron: `(created_at, id)`. */
  entregas: EntregaDetalle[];
}

/**
 * Un viaje por id con sus entregas, o `null` si no existe (o no es de este transportista: la base no
 * distingue). Una sola consulta: las entregas van embebidas y ordenadas por `(created_at, id)`, que es
 * el orden de carga (la base no tiene columna de orden).
 */
export async function fetchViaje(id: string, signal: AbortSignal): Promise<ViajeDetalle | null> {
  return unwrap(
    await supabase
      .from('viajes')
      .select(DETAIL_COLUMNS)
      .eq('id', id)
      .order('created_at', { ascending: true, referencedTable: 'entregas' })
      .order('id', { ascending: true, referencedTable: 'entregas' })
      .abortSignal(signal)
      .maybeSingle(),
  );
}

/** Lo que necesita el selector "Viaje" del formulario de gastos (y nada más: es una consulta liviana). Con el camión del
 *  viaje: una carga de combustible de ese viaje va con ESE camión (la base exige que coincidan). */
const OPCION_COLUMNS = 'id, fecha, origen, destino, camion_id' as const;

/**
 * Los viajes más recientes del transportista (fecha desc, luego created_at desc), hasta `RECIENTES_LIMIT`,
 * para el selector del formulario de gastos. Sin filtro de mes: el gasto puede ser de un viaje de cualquier fecha.
 */
export async function fetchViajesRecientes(signal: AbortSignal): Promise<ViajeOpcion[]> {
  return unwrap(
    await supabase
      .from('viajes')
      .select(OPCION_COLUMNS)
      .order('fecha', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(RECIENTES_LIMIT)
      .abortSignal(signal),
  );
}

/** Un viaje por id para el selector (el que llega preseleccionado por `?viaje=` y no está entre los recientes),
 *  o `null` si no existe o no es de este transportista: la base no distingue. */
export async function fetchViajeOpcion(id: string, signal: AbortSignal): Promise<ViajeOpcion | null> {
  return unwrap(await supabase.from('viajes').select(OPCION_COLUMNS).eq('id', id).abortSignal(signal).maybeSingle());
}

/**
 * Columnas de la pantalla de solo lectura de un viaje. Las entregas vienen embebidas con el nombre del cliente
 * (`clientes(nombre)`, por la FK compuesta `entregas_cliente_fk`: PostgREST devuelve un objeto, o `null`) y con su
 * `cliente_id`: el formulario de devoluciones lo usa para ofrecer primero los clientes de las entregas del viaje.
 * Con `camion_id` (la fila "Camión"; la patente sale de la lista de camiones, sin embed). No incluye `client_ref`.
 */
const VISTA_COLUMNS =
  'id, camion_id, fecha, origen, destino, km_inicial, km_final, km_recorridos, ingreso, observaciones, entregas(id, cliente_id, incidencias, created_at, clientes(nombre))' as const;

export interface EntregaVista {
  id: string;
  cliente_id: string;
  incidencias: string | null;
  created_at: string;
  clientes: { nombre: string } | null;
}

export interface ViajeVista {
  id: string;
  camion_id: string | null;
  fecha: string;
  origen: string;
  destino: string;
  km_inicial: number | null;
  km_final: number | null;
  km_recorridos: number | null;
  ingreso: number | null;
  observaciones: string | null;
  /** En el orden en que se cargaron: `(created_at, id)`. */
  entregas: EntregaVista[];
}

/** Un viaje por id con sus entregas y los clientes, o `null` si no existe (o no es de este transportista: la base
 *  no distingue). Una sola consulta; las entregas van ordenadas por `(created_at, id)`, el orden de carga. */
export async function fetchViajeVista(id: string, signal: AbortSignal): Promise<ViajeVista | null> {
  return unwrap(
    await supabase
      .from('viajes')
      .select(VISTA_COLUMNS)
      .eq('id', id)
      .order('created_at', { ascending: true, referencedTable: 'entregas' })
      .order('id', { ascending: true, referencedTable: 'entregas' })
      .abortSignal(signal)
      .maybeSingle(),
  );
}

/**
 * Con `count: 'exact'` siempre viene un número; otra cosa es una respuesta inesperada (el llamador la trata como
 * "no se pudo contar").
 */
function numeroDeConteo(count: number | null, que: 'gastos' | 'devoluciones'): number {
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
    throw new DataRequestError({ message: `Respuesta inesperada del conteo de ${que} del viaje` });
  }
  return count;
}

/**
 * Cuántos gastos tiene vinculados un viaje, sin traer las filas (`count: 'exact'` + `head: true`). Lo usa la
 * confirmación de borrar el viaje.
 */
export async function contarGastosDelViaje(viajeId: string, signal: AbortSignal): Promise<number> {
  const { count, error, status } = await supabase
    .from('gastos')
    .select('id', { count: 'exact', head: true })
    .eq('viaje_id', viajeId)
    .abortSignal(signal);
  if (error !== null) throw new DataRequestError(error, status);
  return numeroDeConteo(count, 'gastos');
}

/**
 * Cuántas devoluciones tiene un viaje, sin traer las filas (`count: 'exact'` + `head: true`). Se borran en
 * cascada con el viaje: la confirmación de borrarlo las cuenta para decirlo.
 */
export async function contarDevolucionesDelViaje(viajeId: string, signal: AbortSignal): Promise<number> {
  const { count, error, status } = await supabase
    .from('devoluciones')
    .select('id', { count: 'exact', head: true })
    .eq('viaje_id', viajeId)
    .abortSignal(signal);
  if (error !== null) throw new DataRequestError(error, status);
  return numeroDeConteo(count, 'devoluciones');
}

/**
 * Los DOS conteos que pide la confirmación de borrar un viaje (y el recuento justo antes de desvincular), pedidos a
 * la vez. Si cualquiera falla, falla todo: el llamador lo trata como "no se pudo contar" (nunca se muestra un número
 * a medias).
 */
export async function contarDelViaje(viajeId: string, signal: AbortSignal): Promise<ConteosDelViaje> {
  const [gastos, devoluciones] = await Promise.all([
    contarGastosDelViaje(viajeId, signal),
    contarDevolucionesDelViaje(viajeId, signal),
  ]);
  return { gastos, devoluciones };
}

// ---------------------------------------------------------------------------
// Escrituras
// ---------------------------------------------------------------------------

type RpcArgs<Nombre extends 'crear_viaje_con_entregas' | 'actualizar_viaje_con_entregas'> =
  Database['public']['Functions'][Nombre]['Args'];

/**
 * Los tipos generados (`database.types.ts`) no admiten `null` en los parámetros opcionales de
 * `crear_viaje_con_entregas` ni en los de `actualizar_viaje_con_entregas` (que son obligatorios y tienen
 * que poder vaciarse con `null`), aunque la base sí los acepta. Por eso `CrearViajeArgs` y
 * `ActualizarViajeArgs` (viaje-save.ts) están tipados a mano y acá se convierten a lo que espera
 * `supabase.rpc`: este es el ÚNICO lugar donde se afloja el tipo, y solo para esa diferencia de `null`.
 * Los nombres de los parámetros no se pueden equivocar sin que falle algo: una prueba compara las claves
 * con las generadas, y la base falla fuerte (PGRST202) con un nombre desconocido.
 */
function comoArgsDeCrear(args: CrearViajeArgs): RpcArgs<'crear_viaje_con_entregas'> {
  return args as RpcArgs<'crear_viaje_con_entregas'>;
}

function comoArgsDeActualizar(args: ActualizarViajeArgs): RpcArgs<'actualizar_viaje_con_entregas'> {
  return args as RpcArgs<'actualizar_viaje_con_entregas'>;
}

/** Las dos funciones de guardado para `crearViaje` / `actualizarViaje` (src/features/viajes/viaje-save.ts). */
export const viajeWriteIO: ViajeWriteIO = {
  async crear(args) {
    const rows = unwrap(
      await supabase.rpc('crear_viaje_con_entregas', comoArgsDeCrear(args)).abortSignal(writeTimeoutSignal()),
    );
    // La función devuelve UNA fila `{ viaje_id, creado }`. Otra forma de respuesta es inesperada: se tira como un error
    // genérico y reintentable (reintentar es seguro: el `client_ref` hace el alta idempotente).
    const fila = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    if (!fila || typeof fila.viaje_id !== 'string' || typeof fila.creado !== 'boolean') {
      throw new DataRequestError({ message: 'Respuesta inesperada de crear_viaje_con_entregas' });
    }
    return { viajeId: fila.viaje_id, creado: fila.creado };
  },
  async actualizar(args) {
    unwrap(await supabase.rpc('actualizar_viaje_con_entregas', comoArgsDeActualizar(args)).abortSignal(writeTimeoutSignal()));
  },
};

/** Un viaje que ya existe con alguna de las claves consultadas. */
export interface ViajeYaGuardado {
  id: string;
  /** 'YYYY-MM-DD' */
  fecha: string;
}

/**
 * ¿Ya hay algún viaje con alguna de estas claves de idempotencia (`client_ref`, migración 007)? SOLO LECTURA (el filtro por tenant lo
 * pone la base con RLS). Se llama antes de enviar un viaje recuperado de un borrador: lleva el timeout de las escrituras porque de ella
 * depende el guardado y no puede quedar colgada. Sin claves, con alguna que no es uuid o con una respuesta que no es una lista, tira:
 * quien llama no manda nada si no pudo comprobarlo. No devuelve nada más que el id y la fecha, y nunca el texto del servidor.
 */
export async function buscarViajesPorClaves(clientRefs: readonly string[]): Promise<ViajeYaGuardado[]> {
  if (clientRefs.length === 0 || !clientRefs.every((ref) => isUuid(ref))) {
    throw new DataRequestError({ message: 'Claves inválidas para la consulta', code: '22023' });
  }
  const filas = unwrap(
    await supabase
      .from('viajes')
      .select('id, fecha')
      .in('client_ref', [...clientRefs])
      .abortSignal(writeTimeoutSignal()),
  );
  if (!Array.isArray(filas)) throw new DataRequestError({ message: 'Respuesta inesperada al consultar por claves' });
  return filas;
}

/**
 * Borrado por id. Borrar un viaje borra en cascada sus entregas y devoluciones. 0 filas = el viaje ya no
 * existe → `RecordNotFoundError` (para un borrado es lo mismo que éxito: el llamador lo trata así). Con
 * gastos vinculados la base responde 23503 (`gastos_viaje_fk`, RESTRICT): como el borrado desde la pantalla
 * pasa siempre por `eliminarViajeDesvinculandoGastos`, solo puede ser una carrera; se traduce por el
 * contexto del borrado (`ELIMINAR_VIAJE_CONTEXT`).
 */
export async function eliminarViaje(id: string): Promise<void> {
  const rows = unwrap(await supabase.from('viajes').delete().eq('id', id).select('id').abortSignal(writeTimeoutSignal()));
  if (rows.length === 0) throw new RecordNotFoundError();
}

/**
 * Paso 1 de borrar un viaje: `update gastos set viaje_id = null where viaje_id = <id>`. Los gastos se
 * CONSERVAN, solo pierden el vínculo. Idempotente: sin gastos vinculados no toca nada. La base no puede
 * hacerlo sola (`gastos_viaje_fk` es ON DELETE RESTRICT: un SET NULL en una FK compuesta anularía también
 * `transportista_id`), así que lo hace el cliente justo antes del DELETE.
 */
export async function desvincularGastosDelViaje(id: string): Promise<number> {
  const rows = unwrap(
    await supabase
      .from('gastos')
      .update(updatePayload<'gastos'>({ viaje_id: null }))
      .eq('viaje_id', id)
      .select('id')
      .abortSignal(writeTimeoutSignal()),
  );
  return rows.length;
}

/**
 * Borrar un viaje, SIEMPRE en dos pasos (sin importar cuántos gastos tenga): (1) desvincular sus gastos y
 * (2) borrar el viaje. Los dos son idempotentes: si se corta entre uno y otro el viaje sigue existiendo (con sus
 * gastos ya sin vínculo) y reintentar completa el borrado sin duplicar nada. Un 23503 en el paso 2 solo
 * puede ser una carrera (alguien vinculó un gasto entre los dos pasos): repetir los dos pasos lo resuelve.
 *
 * Las DEVOLUCIONES del viaje no tienen paso propio: la base las borra en cascada con el viaje
 * (`devoluciones_viaje_fk`, ON DELETE CASCADE). Lo único que se hace con ellas es contarlas y decirlo.
 *
 * `conteosMostrados`: los números que la confirmación le mostró al usuario (null si no se pudo contar alguno).
 * Justo antes del paso 1 se vuelve a contar AMBOS, SIEMPRE:
 *  - Con números mostrados: si cualquiera ya no coincide, no se toca nada (`UserMessageError` con los números
 *    nuevos): así se desvincula (y se borra) lo que el usuario vio, aunque la confirmación haya quedado abierta mucho
 *    tiempo.
 *  - Sin números mostrados (el conteo de la confirmación falló): si el recuento encuentra DEVOLUCIONES, tampoco se
 *    toca nada y se avisa con los números de ahora, porque las devoluciones se borran sin vuelta atrás y el usuario
 *    no vio cuántas eran. Sin devoluciones se sigue (desvincular gastos no destruye nada). Si el recuento también
 *    falla, el error se propaga y no se toca nada.
 * Queda una ventana entre ese recuento y el DELETE: son uno o dos viajes de ida y vuelta (el UPDATE de los gastos y
 * el DELETE, cada uno con su timeout), que con mala señal pueden ser segundos. Un gasto vinculado justo ahí también
 * se desvincula (se conserva, solo pierde el vínculo) y una devolución cargada justo ahí desde otro dispositivo se
 * borra con el viaje. Cerrarla del todo exigiría una función de base que haga recuento, desvinculación y borrado en
 * una transacción con el viaje bloqueado (ver las notas de la Etapa 4 en PLAN.md).
 *
 * Si el paso 1 desvinculó gastos y el paso 2 falla, el error lo dice ("los N gastos ya quedaron sin viaje, pero
 * el viaje no se borró"), con el mismo "Reintentar" que tenía el error original. Las devoluciones siguen
 * intactas: nada las tocó.
 */
export async function eliminarViajeDesvinculandoGastos(id: string, conteosMostrados: ConteosDelViaje | null): Promise<void> {
  const ahora = await contarDelViaje(id, writeTimeoutSignal());
  const cambio =
    conteosMostrados !== null
      ? ahora.gastos !== conteosMostrados.gastos || ahora.devoluciones !== conteosMostrados.devoluciones
      : ahora.devoluciones > 0;
  if (cambio) throw new UserMessageError(textoConteoCambiado(ahora), { retryable: true });

  const desvinculados = await desvincularGastosDelViaje(id);
  try {
    await eliminarViaje(id);
  } catch (error) {
    if (error instanceof RecordNotFoundError || desvinculados === 0) throw error;
    throw new UserMessageError(textoBorradoIncompleto(desvinculados, mapDataError(error, ELIMINAR_VIAJE_CONTEXT)), {
      retryable: isRetryableDataError(error, ELIMINAR_VIAJE_CONTEXT),
      cause: error,
    });
  }
}
