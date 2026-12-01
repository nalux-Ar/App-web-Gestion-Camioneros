import { generateUuid } from '@/lib/uuid';
import {
  analizarBorrador,
  borrarEntrada,
  eliminarBorrador,
  escribirEntrada,
  leerDatosSeguro,
  leerEntrada,
  limpiezasEnEstaPestana,
  marcaDeEpoca,
} from './borrador-almacen';
import {
  claveDeBorrador,
  huellaDeContenido,
  serializarSobre,
  type Borrador,
  type ClavesDelBorrador,
  type DefinicionDeBorrador,
} from './borrador-sobre';

/** El guardado diferido: como mucho esto después de un cambio. */
export const DEMORA_GUARDADO_MS = 500;

/** Lo que el formulario tiene AHORA: se pide en el momento de escribir, nunca antes (así van las claves vigentes). */
export interface ContenidoDelBorrador<D> {
  /** ¿La persona escribió o eligió algo? Sin nada (y sin intentos) no hay borrador. */
  hayAlgo: boolean;
  claves: ClavesDelBorrador;
  datos: D;
}

/**
 * - `activo`: guarda.
 * - `perdido`: otro escritor (otra pestaña) tomó su borrador, o el borrador ya no está. No escribe más; el formulario tiene que pasar
 *   al modo conservador. Solo «tomarlo» de nuevo (una decisión de la persona) lo reactiva.
 * - `cerrado`: se guardó bien, se descartó, hubo una limpieza (cierre de sesión) o falló la escritura previa al envío. Definitivo: para
 *   un formulario nuevo hace falta otro escritor. Por qué se cerró lo distingue `antesDeEnviar` (ver `ResultadoAntesDeEnviar`).
 */
export type EstadoDelEscritor = 'activo' | 'perdido' | 'cerrado';

/**
 * Lo que pasó al anotar un intento, antes de enviar. El escritor NO frena el envío: es el formulario quien decide qué hacer con esto.
 * - `anotado`: el borrador guardado ya dice que esas claves se intentaron.
 * - `sin-borrador`: no se pudo guardar (sin storage, cuota, o el lugar lo ocupa el borrador de otra pestaña): se intentó eliminar el
 *   propio y el escritor quedó cerrado. Se puede enviar igual. Los reintentos siguen respondiendo esto (anotando sus claves en memoria)
 *   mientras no haya una limpieza ni se llame a `exito` o `descartar`.
 * - `perdido`: ver `EstadoDelEscritor`.
 * - `cerrado`: cualquier otro cierre (guardado confirmado, descartado, limpieza): ese formulario ya no tiene que enviar.
 */
export type ResultadoAntesDeEnviar = 'anotado' | 'sin-borrador' | 'perdido' | 'cerrado';

export interface OpcionesDelEscritor<D> {
  definicion: DefinicionDeBorrador<D>;
  userId: string;
  /** El del miembro en `ready`. */
  transportistaId: string;
  /** El contenido vigente, o `null` si el formulario todavía no puede darlo (no se toca nada). */
  leerContenido: () => ContenidoDelBorrador<D> | null;
  /** Se llama una vez cada vez que el escritor pierde su borrador. */
  alPerder?: () => void;
}

export interface EscritorDeBorrador<D> {
  /** Algo cambió: se guarda dentro de `DEMORA_GUARDADO_MS`. */
  guardarLuego(): void;
  /** Guarda YA lo que esté pendiente (al ocultarse o cerrarse la página, o al salir de la pantalla). Sin pendientes no hace nada. */
  flush(): void;
  /** Justo antes de enviar: anota esas claves como intentadas y lo escribe en el acto. */
  antesDeEnviar(claves: readonly string[]): ResultadoAntesDeEnviar;
  /**
   * «Seguir»: se queda con el borrador de ese id y devuelve lo que dice AHORA (no lo que se mostró antes). `null` si ya no está, si es
   * otro o si no se pudo tomar. Quien lo tenía lo va a notar y pierde.
   */
  tomar(id: string): Borrador<D> | null;
  /** Guardado confirmado: cierra y quita el borrador si el id guardado es el suyo. Llamarlo aunque la pantalla ya no esté. */
  exito(): void;
  /** Cierra y quita el borrador propio (si otro lo tomó, no se toca). */
  descartar(): void;
  /** «Empezar de nuevo» (el formulario ya cambió sus claves): olvida los intentos y guarda lo vigente como un borrador nuevo. */
  empezarDeNuevo(): void;
  estado(): EstadoDelEscritor;
  /** Las claves intentadas que conoce este escritor (aunque no haya podido guardarlas). */
  intentadas(): readonly string[];
}

type Escritura = 'guardado' | 'igual' | 'vacio' | 'sin-contenido' | 'ocupado' | 'perdido' | 'cerrado' | 'fallo';

/**
 * El ÚNICO que escribe un borrador. Un escritor vive lo que vive una carga en un formulario.
 *
 * Antes de cada escritura comprueba, en este orden y sin ceder el hilo: que siga activo; que no haya habido una limpieza (la época); y
 * que en su clave esté exactamente lo que él dejó (si no, lo perdió). Si nunca escribió y el lugar tiene un borrador vigente de otro,
 * no lo pisa.
 */
export function crearEscritorDeBorrador<D>({
  definicion,
  userId,
  transportistaId,
  leerContenido,
  alPerder,
}: OpcionesDelEscritor<D>): EscritorDeBorrador<D> {
  const clave = claveDeBorrador(userId, definicion.tipo);
  const pestana = generateUuid();
  const epoca = marcaDeEpoca();
  const limpiezasAlNacer = limpiezasEnEstaPestana();

  let estado: EstadoDelEscritor = 'activo';
  /** Cerrado porque no pudo anotar un intento (y desde entonces no lo cerró otra cosa). */
  let cerradoSinBorrador = false;
  /** Su borrador: el id, el texto EXACTO que dejó guardado y la huella del contenido. `null` = no tiene. */
  let propio: { id: string; crudo: string; huella: string } | null = null;
  const intentadas = new Set<string>();
  let renovarId = false;
  let pendiente = false;
  let temporizador: ReturnType<typeof setTimeout> | null = null;

  function frenarTemporizador() {
    if (temporizador !== null) clearTimeout(temporizador);
    temporizador = null;
  }

  function dejarDeEscribir(nuevoEstado: 'perdido' | 'cerrado') {
    estado = nuevoEstado;
    cerradoSinBorrador = false;
    pendiente = false;
    frenarTemporizador();
  }

  /** Quita su borrador, salvo que en la clave ya haya otra cosa (entonces no es suyo). Si no se puede leer, intenta quitarlo igual. */
  function quitarPropio(): boolean {
    if (propio === null) return true;
    const actual = leerEntrada(clave);
    if (actual.ok && actual.valor !== propio.crudo) {
      propio = null;
      return true;
    }
    if (!borrarEntrada(clave)) return false;
    propio = null;
    return true;
  }

  /** Escribe y vuelve a mirar la época: una limpieza de otra pestaña pudo caer en el medio, y entonces se deshace. */
  function guardarComprobando(crudo: string): 'guardado' | 'cerrado' | 'fallo' {
    if (!escribirEntrada(clave, crudo)) return 'fallo';
    if (marcaDeEpoca() === epoca) return 'guardado';
    borrarEntrada(clave);
    dejarDeEscribir('cerrado');
    return 'cerrado';
  }

  function pedirContenido(): ContenidoDelBorrador<D> | null {
    try {
      return leerContenido();
    } catch {
      return null;
    }
  }

  /** Antes de tocar nada: ¿hubo una limpieza desde que nació? Si la hubo, queda cerrado. */
  function mirarLaEpoca(): 'vigente' | 'cerrado' | 'fallo' {
    const marca = marcaDeEpoca();
    // Las de esta pestaña se saben aunque la marca no se pueda leer.
    if (limpiezasEnEstaPestana() === limpiezasAlNacer) {
      if (marca === null) return 'fallo';
      if (marca === epoca) return 'vigente';
    }
    dejarDeEscribir('cerrado');
    return 'cerrado';
  }

  function escribir(): Escritura {
    if (estado !== 'activo') return estado;
    const vigencia = mirarLaEpoca();
    if (vigencia !== 'vigente') return vigencia;

    const actual = leerEntrada(clave);
    if (!actual.ok) return 'fallo';
    const ahora = Date.now();
    if (propio !== null) {
      if (actual.valor !== propio.crudo) {
        dejarDeEscribir('perdido');
        alPerder?.();
        return 'perdido';
      }
    } else if (actual.valor !== null && analizarBorrador(actual.valor, { definicion, userId, transportistaId, ahora }) !== null) {
      return 'ocupado';
    }

    const contenido = pedirContenido();
    if (contenido === null) return 'sin-contenido';
    // Un borrador con intentos no se quita por quedar vacío: recuerda que algo pudo haberse guardado.
    if (!contenido.hayAlgo && intentadas.size === 0) return quitarPropio() ? 'vacio' : 'fallo';

    const huella = huellaDeContenido(contenido.claves, intentadas, contenido.datos);
    if (huella === null) return 'fallo';
    // Sin cambios reales no se reescribe: la hora (y con ella el vencimiento) no se renueva.
    if (propio !== null && !renovarId && huella === propio.huella) return 'igual';

    const id = propio === null || renovarId ? generateUuid() : propio.id;
    const serial = serializarSobre({
      userId,
      transportistaId,
      guardadoEn: ahora,
      id,
      pestana,
      claves: contenido.claves,
      intentadas: [...intentadas],
      datos: contenido.datos,
    });
    // Lo que el lector rechazaría no reemplaza a la versión anterior, que sí se puede leer.
    if (serial === null || leerDatosSeguro(definicion, serial.releido.datos) === null) return 'fallo';

    const resultado = guardarComprobando(serial.crudo);
    if (resultado !== 'guardado') return resultado;
    propio = { id, crudo: serial.crudo, huella };
    renovarId = false;
    return 'guardado';
  }

  function flush() {
    frenarTemporizador();
    if (!pendiente) return;
    const resultado = escribir();
    // Lo que no se pudo guardar queda pendiente: lo reintenta el próximo cambio o el próximo flush.
    pendiente = resultado === 'fallo' || resultado === 'sin-contenido';
  }

  function guardarLuego() {
    if (estado !== 'activo') return;
    pendiente = true;
    // No se reinicia con cada tecla: escribiendo sin parar igual se guarda cada medio segundo.
    temporizador ??= setTimeout(() => {
      temporizador = null;
      flush();
    }, DEMORA_GUARDADO_MS);
  }

  return {
    guardarLuego,
    flush,

    antesDeEnviar(claves) {
      claves.forEach((ref) => intentadas.add(ref));
      // Un reintento tras quedar sin borrador responde lo mismo, salvo que desde entonces haya habido una limpieza.
      if (cerradoSinBorrador) return mirarLaEpoca() === 'cerrado' ? 'cerrado' : 'sin-borrador';
      if (estado !== 'activo') return estado;
      frenarTemporizador();
      pendiente = false;
      // Con las claves ya anotadas se escribe aunque el formulario esté vacío. Sin claves no hay nada que anotar: es un fallo.
      const resultado = claves.length > 0 ? escribir() : 'fallo';
      if (resultado === 'guardado' || resultado === 'igual') return 'anotado';
      if (resultado === 'perdido' || resultado === 'cerrado') return resultado;
      // Un borrador que no dice que se intentó guardar es peor que ninguno: se quita y no se vuelve a escribir.
      quitarPropio();
      dejarDeEscribir('cerrado');
      cerradoSinBorrador = true;
      return 'sin-borrador';
    },

    tomar(id) {
      if (estado === 'cerrado' || mirarLaEpoca() !== 'vigente') return null;
      const actual = leerEntrada(clave);
      if (!actual.ok || actual.valor === null) return null;
      const vigente = analizarBorrador(actual.valor, { definicion, userId, transportistaId });
      if (vigente === null || vigente.sobre.id !== id) return null;

      const { guardadoEn, claves } = vigente.sobre;
      const todas = new Set([...intentadas, ...vigente.sobre.intentadas]);
      const huella = huellaDeContenido(claves, todas, vigente.datos);
      // La hora se conserva: tomarlo no es un cambio.
      const serial = serializarSobre({ ...vigente.sobre, pestana, intentadas: [...todas] });
      if (huella === null || serial === null || guardarComprobando(serial.crudo) !== 'guardado') return null;

      frenarTemporizador();
      pendiente = false;
      renovarId = false;
      todas.forEach((ref) => intentadas.add(ref));
      propio = { id, crudo: serial.crudo, huella };
      estado = 'activo';
      return { id, guardadoEn, claves, intentadas: [...todas], datos: vigente.datos };
    },

    exito() {
      dejarDeEscribir('cerrado');
      // Por id y no por texto: si otra pestaña lo tomó, lo que dice ya está guardado igual.
      if (propio !== null) eliminarBorrador(userId, definicion.tipo, propio.id);
      propio = null;
    },

    descartar() {
      quitarPropio();
      dejarDeEscribir('cerrado');
    },

    empezarDeNuevo() {
      intentadas.clear();
      if (estado !== 'activo') return;
      // Id nuevo: si un envío viejo (de otra pantalla) se confirma tarde, no se lleva este borrador.
      renovarId = true;
      pendiente = true;
      flush();
    },

    estado: () => estado,
    intentadas: () => [...intentadas],
  };
}
