import { isUuid } from '@/lib/uuid';
import { leerLista, leerObjeto, leerUuid } from './borrador-lectores';

/**
 * El «sobre» de un borrador de formulario: lo que se guarda en `localStorage` alrededor de lo que escribió la persona. Lógica PURA (no
 * toca el storage).
 *
 * Qué lleva: versión, de quién es (`userId`, `transportistaId`), la hora del último cambio, el id del borrador, el token del escritor
 * (pestaña) dueño, las claves de idempotencia (`client_ref`), las claves que YA se intentaron guardar y los datos del formulario.
 * Nunca: las huellas de lo enviado (`sent`), el bloqueo ni el «sin salida» (se derivan de las claves intentadas).
 */

/** Prefijo de TODAS las claves de borrador, de cualquier versión: es lo que barre y borra la limpieza. */
export const PREFIJO_BORRADOR = 'elan:borrador:';

export const VERSION_BORRADOR = 1;

/** Un borrador vence a las 48 h de su último cambio. */
export const VIGENCIA_BORRADOR_MS = 48 * 60 * 60 * 1000;

/**
 * Cuánto puede estar en el futuro la hora de un borrador y seguir valiendo: el reloj del teléfono se puede corregir hacia atrás, y quien
 * lee puede haber fijado su «ahora» unos milisegundos antes de la última escritura.
 */
export const TOLERANCIA_RELOJ_MS = 5 * 60_000;

/**
 * Tope de un borrador guardado, en unidades UTF-16 (`length`). Se comprueba ANTES de `JSON.parse` y antes de guardar. Es holgado para
 * el peor caso legítimo (un viaje con 100 entregas de 2.000 caracteres cada una ronda los 420.000).
 */
export const MAX_CARACTERES_BORRADOR = 1_000_000;

/** Tope defensivo de cada lista de claves del sobre (en uso real no pasan de una docena). */
export const MAX_CLAVES_BORRADOR = 100;

export type TipoDeBorrador = 'gasto' | 'viaje';

const TIPOS: readonly string[] = ['gasto', 'viaje'] satisfies TipoDeBorrador[];

/**
 * Lee los datos de UN formulario desde lo guardado: devuelve el objeto armado campo por campo, o `null` si algo no vale (y entonces el
 * borrador entero se descarta). Tiene que aceptar un formulario vacío (un borrador con un intento se guarda aunque se vacíe).
 */
export type LectorDeDatos<D> = (crudo: unknown) => D | null;

/** Lo que cada formulario le dice a la capa del borrador. Los datos (`D`) tienen que ser JSON: sin `Map` ni `Set`. */
export interface DefinicionDeBorrador<D> {
  tipo: TipoDeBorrador;
  leerDatos: LectorDeDatos<D>;
}

/** Las claves de idempotencia (`client_ref`) del alta que se está escribiendo. */
export interface ClavesDelBorrador {
  /** La del registro cuando se guarda uno solo. */
  unica: string;
  /** La de cada categoría cuando se guardan varios gastos de una vez (vacío en un viaje). */
  porCategoria: ReadonlyMap<string, string>;
}

/** Un borrador ya leído y comprobado: lo que se le ofrece al formulario. */
export interface Borrador<D> {
  id: string;
  /** Hora (ms) del último cambio. */
  guardadoEn: number;
  claves: ClavesDelBorrador;
  /** Claves con las que ya se intentó guardar: pudieron haber llegado a la base. */
  intentadas: readonly string[];
  datos: D;
}

/** El sobre completo. `datos` sigue sin comprobar: lo lee el lector de cada formulario. */
export interface SobreDeBorrador extends Borrador<unknown> {
  userId: string;
  transportistaId: string;
  /** El token del escritor que lo tiene. */
  pestana: string;
}

export function claveDeBorrador(userId: string, tipo: TipoDeBorrador): string {
  return `${PREFIJO_BORRADOR}v${VERSION_BORRADOR}:${userId}:${tipo}`;
}

/** Las partes de una clave de borrador de ESTA versión, o `null` (otra versión u otro formato). */
export function partesDeLaClave(clave: string): { userId: string; tipo: TipoDeBorrador } | null {
  const [, , version, userId, tipo, ...resto] = clave.split(':');
  if (!clave.startsWith(PREFIJO_BORRADOR) || version !== `v${VERSION_BORRADOR}` || resto.length > 0) return null;
  if (!isUuid(userId) || tipo === undefined || !TIPOS.includes(tipo)) return null;
  return { userId, tipo: tipo as TipoDeBorrador };
}

/** El dueño que dice la clave, sea de la versión que sea (`elan:borrador:<versión>:<userId>:…`); `undefined` si no lo dice. */
export function duenoDeLaClave(clave: string): string | undefined {
  return clave.split(':')[3];
}

function leerParDeClaves(valor: unknown): [string, string] | null {
  if (!Array.isArray(valor) || valor.length !== 2) return null;
  const categoriaId = leerUuid(valor[0]);
  const clientRef = leerUuid(valor[1]);
  return categoriaId !== null && clientRef !== null ? [categoriaId, clientRef] : null;
}

/**
 * Las claves, sin categorías repetidas y sin una misma clave para dos gastos (comparando sin distinguir mayúsculas, como la base): con
 * una repetida, guardar daría «ya estaba guardado» sin haber guardado nada.
 */
function leerClaves(unica: unknown, pares: unknown): ClavesDelBorrador | null {
  if (!isUuid(unica)) return null;
  const lista = leerLista(pares, MAX_CLAVES_BORRADOR, leerParDeClaves);
  if (lista === null) return null;
  const categorias = new Set(lista.map(([categoriaId]) => categoriaId.toLowerCase()));
  const refs = new Set([unica, ...lista.map(([, clientRef]) => clientRef)].map((ref) => ref.toLowerCase()));
  if (categorias.size !== lista.length || refs.size !== lista.length + 1) return null;
  return { unica, porCategoria: new Map(lista) };
}

interface Esperado {
  userId: string;
  /** Solo se compara cuando se sabe cuál es (el miembro está listo); el barrido del arranque no lo sabe. */
  transportistaId?: string;
  ahora: number;
}

/**
 * Lee y comprueba un sobre guardado: `null` si es demasiado grande, no es JSON, es de otra versión, de otra persona o cuenta, está
 * vencido, tiene una hora futura (más allá de `TOLERANCIA_RELOJ_MS`) o algún campo no vale. Arma el resultado campo por campo.
 */
export function analizarSobre(crudo: string, { userId, transportistaId, ahora }: Esperado): SobreDeBorrador | null {
  if (crudo.length > MAX_CARACTERES_BORRADOR) return null;
  let leido: unknown;
  try {
    leido = JSON.parse(crudo);
  } catch {
    return null;
  }

  const sobre = leerObjeto(leido);
  if (sobre === null || sobre.v !== VERSION_BORRADOR) return null;
  if (!isUuid(sobre.userId) || sobre.userId !== userId) return null;
  if (!isUuid(sobre.transportistaId)) return null;
  if (transportistaId !== undefined && sobre.transportistaId !== transportistaId) return null;

  const guardadoEn = sobre.guardadoEn;
  if (typeof guardadoEn !== 'number' || !Number.isFinite(guardadoEn)) return null;
  if (guardadoEn - ahora > TOLERANCIA_RELOJ_MS || ahora - guardadoEn >= VIGENCIA_BORRADOR_MS) return null;

  if (!isUuid(sobre.id) || !isUuid(sobre.pestana)) return null;
  const claves = leerClaves(sobre.clave, sobre.clavesPorCategoria);
  const intentadas = leerLista(sobre.intentadas, MAX_CLAVES_BORRADOR, leerUuid);
  const datos = leerObjeto(sobre.datos);
  if (claves === null || intentadas === null || datos === null) return null;

  return {
    userId: sobre.userId,
    transportistaId: sobre.transportistaId,
    guardadoEn,
    id: sobre.id,
    pestana: sobre.pestana,
    claves,
    intentadas,
    datos,
  };
}

/** El id de lo guardado, aunque el resto no se pueda usar (vencido, por ejemplo): para borrar solo si es ESE borrador. */
export function idGuardado(crudo: string): string | null {
  if (crudo.length > MAX_CARACTERES_BORRADOR) return null;
  try {
    return leerUuid(leerObjeto(JSON.parse(crudo))?.id);
  } catch {
    return null;
  }
}

/** Un `Map` o un `Set` se guardaría como `{}` sin avisar: se rechaza. */
function rechazarColecciones(valor: unknown): void {
  if (valor instanceof Map || valor instanceof Set) throw new TypeError('El borrador solo admite datos JSON.');
}

/**
 * El texto a guardar, junto con el sobre tal como se va a volver a leer; `null` si no se podría leer de vuelta (claves o ids que no
 * valen, datos que no son JSON, demasiado grande). Nunca se guarda algo que después se descartaría.
 */
export function serializarSobre(sobre: SobreDeBorrador): { crudo: string; releido: SobreDeBorrador } | null {
  try {
    const crudo = JSON.stringify(
      {
        v: VERSION_BORRADOR,
        userId: sobre.userId,
        transportistaId: sobre.transportistaId,
        guardadoEn: sobre.guardadoEn,
        id: sobre.id,
        pestana: sobre.pestana,
        clave: sobre.claves.unica,
        clavesPorCategoria: Array.from(sobre.claves.porCategoria),
        intentadas: Array.from(sobre.intentadas),
        datos: sobre.datos,
      },
      (_campo, valor: unknown) => {
        rechazarColecciones(valor);
        return valor;
      },
    );
    // Se relee con la hora del propio sobre: acá se comprueba la FORMA, no si venció.
    const releido = analizarSobre(crudo, { userId: sobre.userId, transportistaId: sobre.transportistaId, ahora: sobre.guardadoEn });
    return releido === null ? null : { crudo, releido };
  } catch {
    return null;
  }
}

function porTexto([a]: [string, unknown], [b]: [string, unknown]): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Huella del contenido (datos, claves y claves intentadas), sin la hora, el id ni el token, y sin que importe el orden de los campos o
 * de las claves: si no cambió, no se reescribe y la hora no se renueva. `null` si los datos no son JSON.
 */
export function huellaDeContenido(claves: ClavesDelBorrador, intentadas: Iterable<string>, datos: unknown): string | null {
  try {
    return JSON.stringify(
      [claves.unica, Array.from(claves.porCategoria).sort(porTexto), Array.from(intentadas).sort(), datos],
      (_campo, valor: unknown) => {
        rechazarColecciones(valor);
        if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return valor;
        return Object.fromEntries(Object.entries(valor).sort(porTexto));
      },
    );
  } catch {
    return null;
  }
}
