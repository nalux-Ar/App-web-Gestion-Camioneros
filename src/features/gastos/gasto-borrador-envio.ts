import type { EscritorDeBorrador } from '@/features/borrador/borrador-escritor';
import { UserMessageError, classifyDataError, isRetryableDataError, mapDataError } from '@/lib/data-errors';
import { NO_PUDIMOS_REVISAR, SENAL_LENTA_AL_REVISAR, SIN_SENAL_AL_REVISAR } from './gasto-borrador-textos';
import type { GastoYaGuardado } from './gastos-api';

/** Lo que pasa entre «los datos valen» y «se manda» en un ALTA con borrador. Sin React: la consulta se inyecta. */

/** Por qué un formulario no puede enviar y hay que salir de él. */
export type MotivoSinEnvio = 'otra-ventana' | 'desaparecio' | 'cerrado';

/** No se manda: o ya estaba guardado (`fecha` = la del gasto encontrado, si se sabe), o este formulario ya no puede enviar. */
export type Freno = { tipo: 'ya-estaba'; fecha: string | null } | { tipo: 'salida'; motivo: MotivoSinEnvio };

/** El error de la revisión, con un mensaje que deja claro que NO se envió. */
export function errorAlRevisar(error: unknown): UserMessageError {
  const clase = classifyDataError(error);
  const mensaje =
    clase === 'network'
      ? SIN_SENAL_AL_REVISAR
      : clase === 'timeout'
        ? SENAL_LENTA_AL_REVISAR
        : `${NO_PUDIMOS_REVISAR} ${mapDataError(error)}`;
  return new UserMessageError(mensaje, { retryable: isRetryableDataError(error), cause: error });
}

/** Consulta (solo lectura) si alguna de esas claves ya tiene un gasto. Si no se puede consultar, tira: no se envía. */
export async function consultarYaGuardados(
  claves: readonly string[],
  buscar: (claves: readonly string[]) => Promise<GastoYaGuardado[]>,
): Promise<Freno | null> {
  let encontrados: GastoYaGuardado[];
  try {
    encontrados = await buscar(claves);
  } catch (error) {
    throw errorAlRevisar(error);
  }
  return encontrados.length > 0 ? { tipo: 'ya-estaba', fecha: encontrados[0]!.fecha } : null;
}

interface Anotacion {
  escritor: Pick<EscritorDeBorrador<unknown>, 'antesDeEnviar'>;
  /** Las claves que realmente se van a mandar. */
  claves: readonly string[];
  /** Ya se consultó recién (un gasto recuperado): no hace falta repetirlo. */
  yaConsultado: boolean;
  hayBorradorGuardado: () => boolean;
  consultar: () => Promise<Freno | null>;
}

/** Anota el intento justo antes de enviar. `null` = se puede mandar (también sin borrador: sin storage la app funciona igual). */
export async function anotarIntento({
  escritor,
  claves,
  yaConsultado,
  hayBorradorGuardado,
  consultar,
}: Anotacion): Promise<Freno | null> {
  const paso = escritor.antesDeEnviar(claves);
  if (paso === 'anotado' || paso === 'sin-borrador') return null;
  if (paso === 'cerrado') return { tipo: 'salida', motivo: 'cerrado' };
  // Perdido: o lo tomó otra ventana, o ya no está (quizás porque allá se guardó).
  if (hayBorradorGuardado()) return { tipo: 'salida', motivo: 'otra-ventana' };
  const encontrado = yaConsultado ? null : await consultar();
  return encontrado ?? { tipo: 'salida', motivo: 'desaparecio' };
}
