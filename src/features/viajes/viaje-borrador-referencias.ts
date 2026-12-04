import type { CamionDeLista } from '@/features/camiones/camion';
import { CAMION_QUE_YA_NO_ESTA, clienteQuitado } from './viaje-borrador-textos';
import type { EntregaFormRow } from './viaje-form';

/**
 * Lo que un viaje recuperado nombra y ya no está. Lógica PURA. Solo cuenta con confirmación POSITIVA: una lista que todavía se está
 * pidiendo, que falló o que vino cortada llega como `null` y no se quita nada (que un cliente no esté en una lista cortada NO prueba
 * que no exista).
 *
 * Se quita la REFERENCIA, no lo escrito: de una entrega cuyo cliente ya no existe se vacía el cliente y se conservan sus problemas o
 * novedades; la persona elige otro.
 */

export interface ReferenciasQueFaltan {
  /** Las `key` de las entregas recuperadas cuyo cliente no existe. */
  entregas: string[];
  /** El camión recuperado ya no se puede usar. */
  camion: boolean;
}

interface Revision {
  /** El camión que vino en el borrador. */
  camionRecuperado: string;
  /** El cliente que vino en el borrador de cada entrega, por su `key`. */
  clientesRecuperados: ReadonlyMap<string, string>;
  /** Lo que el formulario tiene ahora. */
  actual: { entregas: readonly Pick<EntregaFormRow, 'key' | 'clienteId'>[]; camionId: string };
  /** Los clientes conocidos; `null` mientras no esté confirmada la lista. */
  clientes: readonly { id: string }[] | null;
  /** Los camiones; `null` mientras no esté confirmada la lista. */
  camiones: readonly CamionDeLista[] | null;
}

/** ¿Esa fila todavía tiene el cliente que vino en el borrador? (si la persona ya eligió otro, ese no se revisa). */
function conElClienteRecuperado(fila: Pick<EntregaFormRow, 'key' | 'clienteId'>, recuperados: ReadonlyMap<string, string>): boolean {
  return fila.clienteId !== '' && recuperados.get(fila.key) === fila.clienteId;
}

export function referenciasQueFaltan({ camionRecuperado, clientesRecuperados, actual, clientes, camiones }: Revision): ReferenciasQueFaltan {
  return {
    entregas:
      clientes === null
        ? []
        : actual.entregas
            .filter((fila) => conElClienteRecuperado(fila, clientesRecuperados) && !clientes.some((cliente) => cliente.id === fila.clienteId))
            .map((fila) => fila.key),
    camion:
      camiones !== null &&
      camionRecuperado !== '' &&
      actual.camionId === camionRecuperado &&
      !camiones.some((camion) => camion.id === camionRecuperado && camion.activa),
  };
}

export function faltaAlgo({ entregas, camion }: ReferenciasQueFaltan): boolean {
  return entregas.length > 0 || camion;
}

/**
 * Las `key` de las entregas que todavía muestran el cliente recuperado y ese cliente no está en la lista que tenemos (se está
 * pidiendo, falló, vino cortada, o ya se sabe que no existe y todavía no se quitó). Sirve para el selector: sin una opción para
 * ese cliente se vería «Elige un cliente» con el cliente todavía puesto, y no habría cómo saberlo.
 */
export function entregasSinRevisar(
  entregas: readonly Pick<EntregaFormRow, 'key' | 'clienteId'>[],
  clientesRecuperados: ReadonlyMap<string, string>,
  clientes: readonly { id: string }[] | null,
): Set<string> {
  return new Set(
    entregas
      .filter((fila) => conElClienteRecuperado(fila, clientesRecuperados) && !(clientes ?? []).some((cliente) => cliente.id === fila.clienteId))
      .map((fila) => fila.key),
  );
}

/** Vacía el cliente de esas entregas y deja todo lo demás tal cual (aplicarlo dos veces da lo mismo). */
export function quitarClientes(entregas: readonly EntregaFormRow[], keys: readonly string[]): EntregaFormRow[] {
  return entregas.map((fila) => (keys.includes(fila.key) && fila.clienteId !== '' ? { ...fila, clienteId: '' } : fila));
}

/** Lo que se le avisa a la persona de lo que se quitó (la entrega se nombra por su número de ahora en la lista). */
export function avisosDeLoQuitado(faltan: ReferenciasQueFaltan, entregas: readonly Pick<EntregaFormRow, 'key'>[]): string[] {
  const avisos = faltan.entregas.flatMap((key) => {
    const posicion = entregas.findIndex((fila) => fila.key === key);
    return posicion < 0 ? [] : [clienteQuitado(posicion + 1)];
  });
  if (faltan.camion) avisos.push(CAMION_QUE_YA_NO_ESTA);
  return avisos;
}

/** Suma avisos sin repetir; devuelve la misma lista si no hay nada nuevo. */
export function sumarAvisos(previos: readonly string[], nuevos: readonly string[]): readonly string[] {
  const agregados = Array.from(new Set(nuevos)).filter((aviso) => !previos.includes(aviso));
  return agregados.length === 0 ? previos : [...previos, ...agregados];
}
