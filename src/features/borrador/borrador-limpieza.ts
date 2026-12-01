import { borrarEntrada, clavesDeBorrador, laEpocaEsDe, leerEntrada, marcarEpoca } from './borrador-almacen';
import { analizarSobre, duenoDeLaClave, partesDeLaClave } from './borrador-sobre';

/**
 * Cuándo se borran los borradores. Un teléfono puede ser compartido: lo escrito por una persona no puede quedar para la siguiente. Pero
 * tampoco se puede perder por un corte de señal, así que cada función se llama SOLO ante un hecho confirmado (ver `AuthProvider` y
 * `MemberProvider`). Ninguna tira.
 */

/** Cambia la época ANTES de borrar: un escritor que escriba en el medio lo nota y deshace lo suyo. Si no se pudo, se repite después. */
function borrarConEpocaNueva(dueno: string, debeBorrarse: (clave: string) => boolean): void {
  const marcada = marcarEpoca(dueno);
  clavesDeBorrador().filter(debeBorrarse).forEach(borrarEntrada);
  if (!marcada) marcarEpoca(dueno);
}

/**
 * Se cerró la sesión (evento `SIGNED_OUT`, cierre manual logrado, o arranque sin sesión, sin error y sin sesión guardada): no queda
 * ningún borrador.
 */
export function borrarTodosLosBorradores(): void {
  borrarConEpocaNueva('', () => true);
}

/**
 * Hay una persona adentro: se quitan los borradores de cualquier otra y NUNCA los suyos. La época cambia solo si antes era de otra
 * persona (o de nadie): se llama muchas veces con la misma y eso no puede cerrar sus propios escritores.
 */
export function borrarBorradoresDeOtros(userId: string): void {
  const esDeOtro = (clave: string) => duenoDeLaClave(clave) !== userId;
  if (laEpocaEsDe(userId)) clavesDeBorrador().filter(esDeOtro).forEach(borrarEntrada);
  else borrarConEpocaNueva(userId, esDeOtro);
}

/** Esta persona ya no tiene cuenta (miembro `no-member`): se quitan los suyos. */
export function borrarBorradoresDeUsuario(userId: string): void {
  borrarConEpocaNueva(userId, (clave) => duenoDeLaClave(clave) === userId);
}

/**
 * Al arrancar: quita toda entrada de borrador (de cualquier versión) vencida o que no se pueda usar. No mira los datos de cada
 * formulario (eso se comprueba al leerlo) y no toca ninguna otra clave.
 */
export function barrerBorradores(ahora: number = Date.now()): void {
  for (const clave of clavesDeBorrador()) {
    const partes = partesDeLaClave(clave);
    if (partes !== null) {
      const lectura = leerEntrada(clave);
      // Sin poder leerla no se sabe si sirve: queda para la próxima.
      if (!lectura.ok || lectura.valor === null) continue;
      if (analizarSobre(lectura.valor, { userId: partes.userId, ahora }) !== null) continue;
    }
    borrarEntrada(clave);
  }
}
