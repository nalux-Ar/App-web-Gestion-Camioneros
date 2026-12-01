import { generateUuid, isUuid } from '@/lib/uuid';
import {
  PREFIJO_BORRADOR,
  analizarSobre,
  claveDeBorrador,
  idGuardado,
  type Borrador,
  type DefinicionDeBorrador,
  type SobreDeBorrador,
  type TipoDeBorrador,
} from './borrador-sobre';

/**
 * El acceso a `localStorage` de los borradores. Nada de acá tira ni escribe en la consola: sin storage (modo privado, cuota llena,
 * políticas del navegador) la app funciona igual, solo que sin borrador. Lo guardado y los errores nunca se registran.
 */

function almacen(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** `ok: false` = no se pudo leer (distinto de «no hay nada»). */
export type Lectura = { ok: true; valor: string | null } | { ok: false };

export function leerEntrada(clave: string): Lectura {
  try {
    const storage = almacen();
    return storage ? { ok: true, valor: storage.getItem(clave) } : { ok: false };
  } catch {
    return { ok: false };
  }
}

export function escribirEntrada(clave: string, valor: string): boolean {
  try {
    const storage = almacen();
    if (!storage) return false;
    storage.setItem(clave, valor);
    return true;
  } catch {
    return false;
  }
}

export function borrarEntrada(clave: string): boolean {
  try {
    const storage = almacen();
    if (!storage) return false;
    storage.removeItem(clave);
    return true;
  } catch {
    return false;
  }
}

/** Todas las claves de borrador que hay, de cualquier versión. Se juntan antes de borrar (borrar corre los índices). */
export function clavesDeBorrador(): string[] {
  try {
    const storage = almacen();
    if (!storage) return [];
    const claves: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const clave = storage.key(i);
      if (clave?.startsWith(PREFIJO_BORRADOR)) claves.push(clave);
    }
    return claves;
  } catch {
    return [];
  }
}

/**
 * La clave donde supabase-js guarda la sesión cuando no se le pasa `storageKey` (es el caso de `src/lib/supabase.ts`):
 * `sb-<primer tramo del host>-auth-token`. Las claves auxiliares (`…-user`, `…-code-verifier`) no cuentan.
 */
const CLAVE_DE_SESION = /^sb-.+-auth-token$/;

/**
 * ¿Puede haber una sesión guardada? `true` también si no se puede saber. Con el storage lleno al arrancar, auth-js trabaja en memoria y
 * `getSession()` da `null` sin error aunque la sesión siga guardada: eso no es un cierre de sesión.
 */
export function puedeHaberSesionGuardada(): boolean {
  try {
    const storage = almacen();
    if (!storage) return true;
    for (let i = 0; i < storage.length; i++) {
      if (CLAVE_DE_SESION.test(storage.key(i) ?? '')) return true;
    }
    return false;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// La «época»
// ---------------------------------------------------------------------------

/**
 * Marca que cambia con cada limpieza. Un escritor la recuerda al nacer y la compara justo antes (y justo después) de cada escritura: si
 * cambió, se cierra y no vuelve a crear nada. Está FUERA del prefijo que se borra. Guarda `<dueño>|<uuid>` (dueño vacío = nadie).
 *
 * Va acompañada de un contador en memoria: protege a los escritores de ESTA pestaña aunque el storage no deje escribirla.
 */
export const CLAVE_EPOCA = 'elan:epoca-borrador';

let generacion = 0;
let duenoEnMemoria: string | null = null;

/** Cuántas veces cambió la época desde ESTA pestaña. Se sabe aunque el storage no se pueda leer. */
export function limpiezasEnEstaPestana(): number {
  return generacion;
}

/** La marca de ahora; `null` si no se puede leer (y entonces no se escribe: no se sabe si hubo una limpieza). */
export function marcaDeEpoca(): string | null {
  const guardada = leerEntrada(CLAVE_EPOCA);
  return guardada.ok ? `${generacion}|${guardada.valor ?? ''}` : null;
}

/** ¿La época ya es de esta persona? (así volver a verla no cierra sus propios escritores). */
export function laEpocaEsDe(userId: string): boolean {
  const guardada = leerEntrada(CLAVE_EPOCA);
  if (guardada.ok && guardada.valor !== null) return guardada.valor.split('|')[0] === userId;
  return duenoEnMemoria === userId;
}

/** Empieza una época nueva. Si no se puede guardar, se intenta al menos quitar la anterior (otras pestañas ven el cambio). */
export function marcarEpoca(dueno: string): boolean {
  generacion += 1;
  duenoEnMemoria = dueno;
  if (escribirEntrada(CLAVE_EPOCA, `${dueno}|${generateUuid()}`)) return true;
  borrarEntrada(CLAVE_EPOCA);
  return false;
}

// ---------------------------------------------------------------------------
// Leer y quitar un borrador
// ---------------------------------------------------------------------------

export interface PedidoDeBorrador<D> {
  definicion: DefinicionDeBorrador<D>;
  userId: string;
  /** El del miembro en `ready`. */
  transportistaId: string;
  ahora?: number;
}

/** Un texto guardado, si es un borrador vigente de esta persona y cuenta y el formulario acepta sus datos. */
export function analizarBorrador<D>(
  crudo: string,
  { definicion, userId, transportistaId, ahora = Date.now() }: PedidoDeBorrador<D>,
): { sobre: SobreDeBorrador; datos: D } | null {
  const sobre = analizarSobre(crudo, { userId, transportistaId, ahora });
  if (sobre === null) return null;
  const datos = leerDatosSeguro(definicion, sobre.datos);
  return datos === null ? null : { sobre, datos };
}

/** El lector del formulario, sin dejar que un error suyo salga (ni se registre: podría traer lo escrito). */
export function leerDatosSeguro<D>(definicion: DefinicionDeBorrador<D>, crudo: unknown): D | null {
  try {
    return definicion.leerDatos(crudo) ?? null;
  } catch {
    return null;
  }
}

/**
 * El borrador vigente de esta persona para ese formulario, o `null`. Lo que hay guardado y no se puede ofrecer (vencido, roto, de otra
 * versión o cuenta, rechazado por el lector) se elimina. Solo lee: para seguirlo hay que tomarlo con el escritor (`tomar`).
 */
export function leerBorrador<D>(pedido: PedidoDeBorrador<D>): Borrador<D> | null {
  // Sin saber de quién es no se puede juzgar lo guardado: ni se ofrece ni se borra (p. ej. el miembro todavía sin cargar).
  if (!isUuid(pedido.userId) || !isUuid(pedido.transportistaId)) return null;
  const clave = claveDeBorrador(pedido.userId, pedido.definicion.tipo);
  const lectura = leerEntrada(clave);
  if (!lectura.ok || lectura.valor === null) return null;
  const vigente = analizarBorrador(lectura.valor, pedido);
  if (vigente === null) {
    borrarEntrada(clave);
    return null;
  }
  const { id, guardadoEn, claves, intentadas } = vigente.sobre;
  return { id, guardadoEn, claves, intentadas, datos: vigente.datos };
}

/**
 * Quita el borrador guardado solo si es el que se indica (para «Descartar» sin haberlo tomado, y tras guardar bien). Si otro ocupó su
 * lugar, no se toca.
 */
export function eliminarBorrador(userId: string, tipo: TipoDeBorrador, id: string): void {
  const clave = claveDeBorrador(userId, tipo);
  const lectura = leerEntrada(clave);
  if (lectura.ok && lectura.valor !== null && idGuardado(lectura.valor) === id) borrarEntrada(clave);
}
