import { cuandoSeAnoto } from '@/features/gastos/gasto-borrador-resumen';
import { formatDateShort, formatDateWithYear, isValidDateString } from '@/lib/dates';
import { formatMoney, toDbNumber, validateOptionalNumber } from '@/lib/numbers';
import type { DatosDelBorradorDeViaje } from './viaje-borrador';
import {
  MONTO_POR_REVISAR,
  ROTULO_COBRASTE,
  ROTULO_ENTREGAS,
  ROTULO_FECHA,
  ROTULO_RECORRIDO,
  SIN_DESTINO,
  SIN_ENTREGAS,
  SIN_FECHA,
  SIN_MONTO,
  SIN_ORIGEN,
  SIN_RECORRIDO,
} from './viaje-borrador-textos';

/**
 * Lo que se le cuenta a la persona de lo que tenía anotado. Lógica PURA. Solo lo que ella escribió (el recorrido, la fecha, lo que
 * cobró y cuántas entregas): nunca el nombre de un cliente ni de un camión.
 */

export { cuandoSeAnoto };

export interface LineaDelResumen {
  clave: 'recorrido' | 'fecha' | 'cobraste' | 'entregas';
  rotulo: string;
  valor: string;
}

export interface ResumenDeLoAnotado {
  lineas: LineaDelResumen[];
}

/** Lo más que se muestra de un lugar: lo pegado puede ser larguísimo y no tiene que romper la pantalla. */
const MAX_LUGAR_EN_PANTALLA = 60;

function acortar(texto: string): string {
  const letras = Array.from(texto.trim());
  return letras.length <= MAX_LUGAR_EN_PANTALLA ? letras.join('') : `${letras.slice(0, MAX_LUGAR_EN_PANTALLA).join('')}…`;
}

/** «Ciudad Norte → Puerto Sur», «sin origen → Puerto Sur» o «sin anotar». */
export function recorridoParaMostrar(origen: string, destino: string): string {
  const de = origen.trim();
  const a = destino.trim();
  if (de === '' && a === '') return SIN_RECORRIDO;
  return `${de === '' ? SIN_ORIGEN : acortar(de)} → ${a === '' ? SIN_DESTINO : acortar(a)}`;
}

/** Lo cobrado como se muestra: «$ 1.500», «sin monto» o «monto por revisar». */
export function cobradoParaMostrar(texto: string): string {
  if (texto.trim() === '') return SIN_MONTO;
  const leido = validateOptionalNumber(texto, 'dinero', { allowZero: true });
  return leido.ok && leido.value !== null ? formatMoney(toDbNumber(leido.value, 'dinero')) : MONTO_POR_REVISAR;
}

function fechaParaMostrar(fecha: string, ahora: Date): string {
  if (!isValidDateString(fecha)) return SIN_FECHA;
  return fecha.slice(0, 4) === String(ahora.getFullYear()) ? formatDateShort(fecha) : formatDateWithYear(fecha);
}

/** Cuatro líneas, siempre las mismas: el recorrido, la fecha, lo cobrado y cuántas entregas. */
export function resumenDelBorrador(datos: DatosDelBorradorDeViaje, ahora: Date = new Date()): ResumenDeLoAnotado {
  return {
    lineas: [
      { clave: 'recorrido', rotulo: ROTULO_RECORRIDO, valor: recorridoParaMostrar(datos.origen, datos.destino) },
      { clave: 'fecha', rotulo: ROTULO_FECHA, valor: fechaParaMostrar(datos.fecha, ahora) },
      { clave: 'cobraste', rotulo: ROTULO_COBRASTE, valor: cobradoParaMostrar(datos.ingreso) },
      { clave: 'entregas', rotulo: ROTULO_ENTREGAS, valor: datos.entregas.length === 0 ? SIN_ENTREGAS : String(datos.entregas.length) },
    ],
  };
}
