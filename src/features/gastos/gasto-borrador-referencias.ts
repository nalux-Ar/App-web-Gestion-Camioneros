import type { CamionDeLista } from '@/features/camiones/camion';
import { formatMoney, validateRequiredNumber } from '@/lib/numbers';
import { nombreParaMostrar, type Categoria } from './categorias';
import type { DatosDelBorradorDeGasto } from './gasto-borrador';
import {
  CAMION_QUE_YA_NO_ESTA,
  PARA_ELEGIR_OTRA_CATEGORIA,
  VIAJE_QUE_YA_NO_EXISTE,
  categoriaQuitada,
} from './gasto-borrador-textos';
import { alternarCategoria, bloqueDe, type CargaDeGastos } from './gasto-varios-estado';

/**
 * Lo que un gasto recuperado nombra y ya no está. Lógica PURA. Solo cuenta con confirmación POSITIVA: una lista que todavía se está
 * pidiendo o que falló llega como `null` y no se quita nada. Quitar una categoría NO quita su clave (las claves viven en el envío).
 */

export interface ReferenciasQueFaltan {
  /** Categorías marcadas que no existen o están inactivas. */
  categorias: string[];
  /** El viaje recuperado ya no existe. */
  viaje: boolean;
  /** El camión recuperado ya no se puede usar. */
  camion: boolean;
}

export function categoriaDisponible(categorias: readonly Categoria[], categoriaId: string): boolean {
  return categorias.some((categoria) => categoria.id === categoriaId && categoria.activa);
}

interface Revision {
  /** Lo que vino en el borrador. */
  recuperado: DatosDelBorradorDeGasto;
  /** Lo que el formulario tiene ahora. */
  actual: { elegidas: readonly string[]; viajeId: string; camionId: string };
  /** `null` mientras no esté confirmada. */
  categorias: readonly Categoria[] | null;
  /** La consulta por id contestó que el viaje recuperado no existe. */
  viajeInexistente: boolean;
  /** `null` mientras no esté confirmada, y también cuando el camión no se elige (sin combustible, o va el del viaje). */
  camiones: readonly CamionDeLista[] | null;
}

export function referenciasQueFaltan({ recuperado, actual, categorias, viajeInexistente, camiones }: Revision): ReferenciasQueFaltan {
  const camionId = recuperado.combustible.camionId;
  return {
    categorias: categorias === null ? [] : actual.elegidas.filter((id) => !categoriaDisponible(categorias, id)),
    viaje: viajeInexistente && recuperado.viajeId !== '' && actual.viajeId === recuperado.viajeId,
    camion:
      camiones !== null &&
      camionId !== '' &&
      actual.camionId === camionId &&
      !camiones.some((camion) => camion.id === camionId && camion.activa),
  };
}

export function faltaAlgo({ categorias, viaje, camion }: ReferenciasQueFaltan): boolean {
  return categorias.length > 0 || viaje || camion;
}

/** Desmarca esas categorías (las que ya no estén marcadas se saltean: aplicarlo dos veces da lo mismo). */
export function quitarCategorias(carga: CargaDeGastos, categoriaIds: readonly string[]): CargaDeGastos {
  return categoriaIds.reduce(
    (previa, id) => (previa.elegidas.includes(id) ? alternarCategoria(previa, id) : previa),
    carga,
  );
}

/** Lo que se le avisa a la persona de lo que se quitó. */
export function avisosDeLoQuitado(
  faltan: ReferenciasQueFaltan,
  { categorias, carga, categoriasFijas }: { categorias: readonly Categoria[]; carga: CargaDeGastos; categoriasFijas: boolean },
): string[] {
  const avisos = faltan.categorias.map((id) => {
    const categoria = categorias.find((candidata) => candidata.id === id);
    const monto = validateRequiredNumber(bloqueDe(carga, id).monto, 'dinero');
    // El nombre sin «(inactiva)»: el aviso ya lo dice.
    const nombre = categoria ? nombreParaMostrar({ ...categoria, activa: true }) : null;
    return categoriaQuitada(nombre, monto.ok ? formatMoney(monto.value) : null);
  });
  if (faltan.categorias.length > 0 && categoriasFijas) avisos.push(PARA_ELEGIR_OTRA_CATEGORIA);
  if (faltan.viaje) avisos.push(VIAJE_QUE_YA_NO_EXISTE);
  if (faltan.camion) avisos.push(CAMION_QUE_YA_NO_ESTA);
  return avisos;
}

/** Suma avisos sin repetir; devuelve la misma lista si no hay nada nuevo. */
export function sumarAvisos(previos: readonly string[], nuevos: readonly string[]): readonly string[] {
  const agregados = nuevos.filter((aviso) => !previos.includes(aviso));
  return agregados.length === 0 ? previos : [...previos, ...agregados];
}
