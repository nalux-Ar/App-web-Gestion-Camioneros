import { formatDateShort, formatDateWithYear, toLocalDateString } from '@/lib/dates';
import { formatMoney, roundToScale, toDbNumber, validateRequiredNumber } from '@/lib/numbers';
import { nombreParaMostrar, sortCategorias, type Categoria } from './categorias';
import type { DatosDelBorradorDeGasto } from './gasto-borrador';
import {
  CATEGORIA_QUE_YA_NO_ESTA,
  ES_DE_OTRO_VIAJE,
  MONTO_POR_REVISAR,
  NO_TIENE_VIAJE,
  SIN_CATEGORIA_EN_EL_RESUMEN,
  SIN_MONTO,
} from './gasto-borrador-textos';
import { SIN_CATEGORIA } from './gasto-varios-estado';

/** Lo que se le cuenta a la persona de lo que tenía anotado. Lógica PURA. */

export interface LineaDelResumen {
  clave: string;
  nombre: string;
  monto: string;
}

export interface ResumenDeLoAnotado {
  lineas: LineaDelResumen[];
  /** Solo con dos o más categorías y algún monto que se entienda; ya en formato de la app. */
  total: string | null;
}

/** El monto de un texto del formulario, o `null` si todavía no es un número que se pueda guardar. */
function montoDe(texto: string): number | null {
  const leido = validateRequiredNumber(texto, 'dinero');
  return leido.ok ? toDbNumber(leido.value, 'dinero') : null;
}

/** El monto como se muestra: «$ 1.500», «sin monto» o «monto por revisar». */
export function montoParaMostrar(texto: string): string {
  if (texto.trim() === '') return SIN_MONTO;
  const monto = montoDe(texto);
  return monto === null ? MONTO_POR_REVISAR : formatMoney(monto);
}

/** Una línea por categoría marcada (en el orden de la pantalla); sin ninguna marcada, la del monto escrito sin categoría. */
export function resumenDelBorrador(
  { elegidas, bloques }: DatosDelBorradorDeGasto,
  categorias: readonly Categoria[],
): ResumenDeLoAnotado {
  const montoEscrito = (clave: string) => bloques.find((bloque) => bloque.categoriaId === clave)?.monto ?? '';

  if (elegidas.length === 0) {
    const texto = montoEscrito(SIN_CATEGORIA);
    const lineas =
      texto.trim() === '' ? [] : [{ clave: SIN_CATEGORIA, nombre: SIN_CATEGORIA_EN_EL_RESUMEN, monto: montoParaMostrar(texto) }];
    return { lineas, total: null };
  }

  const conocidas = sortCategorias(categorias).filter((categoria) => elegidas.includes(categoria.id));
  const desconocidas = elegidas.filter((id) => !categorias.some((categoria) => categoria.id === id));
  const marcadas = [
    ...conocidas.map((categoria) => ({ clave: categoria.id, nombre: nombreParaMostrar(categoria) })),
    ...desconocidas.map((id) => ({ clave: id, nombre: CATEGORIA_QUE_YA_NO_ESTA })),
  ];
  const lineas = marcadas.map(({ clave, nombre }) => ({ clave, nombre, monto: montoParaMostrar(montoEscrito(clave)) }));

  const montos = elegidas.map((clave) => montoDe(montoEscrito(clave))).filter((monto): monto is number => monto !== null);
  const total =
    elegidas.length >= 2 && montos.length > 0
      ? formatMoney(roundToScale(montos.reduce((suma, monto) => suma + monto, 0), 'dinero'))
      : null;
  return { lineas, total };
}

function dosCifras(valor: number): string {
  return String(valor).padStart(2, '0');
}

/** «de hoy a las 10:32», «de ayer a las 22:05» o «del 28 nov a las 08:00», con la hora local del teléfono. */
export function cuandoSeAnoto(guardadoEn: number, ahora: number = Date.now()): string {
  const momento = new Date(guardadoEn);
  const hora = `${dosCifras(momento.getHours())}:${dosCifras(momento.getMinutes())}`;
  const dia = toLocalDateString(momento);
  const hoy = new Date(ahora);
  // El día anterior del calendario (no «hace 24 horas»).
  const ayer = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 1);
  if (dia === toLocalDateString(hoy)) return `de hoy a las ${hora}`;
  if (dia === toLocalDateString(ayer)) return `de ayer a las ${hora}`;
  const fecha = momento.getFullYear() === hoy.getFullYear() ? formatDateShort(dia) : formatDateWithYear(dia);
  return `del ${fecha} a las ${hora}`;
}

/** Si se llegó desde un viaje y lo anotado es de otro (o de ninguno), lo que hay que decir. */
export function notaDelViaje(viajeAnotado: string, viajeDeLlegada: string | null): string | null {
  if (viajeDeLlegada === null || viajeAnotado.toLowerCase() === viajeDeLlegada.toLowerCase()) return null;
  return viajeAnotado === '' ? NO_TIENE_VIAJE : ES_DE_OTRO_VIAJE;
}
