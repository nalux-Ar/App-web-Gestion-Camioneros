import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';

import { estadoDesdeViaje, type DesdeViaje } from '@/features/viajes/viaje-navegacion';
import { formatDateShort } from '@/lib/dates';
import { formatMoney, formatNumber } from '@/lib/numbers';
import { isCombustible, nombreParaMostrar, type Categoria } from './categorias';
import type { GastoDeFila, ViajeDeGasto } from './gastos-api';

interface GastoItemProps {
  /** Una fila de la lista de un mes (con el viaje embebido) o de la lista de un viaje (sin él). */
  gasto: GastoDeFila & { viajes?: ViajeDeGasto | null };
  /** La categoría, si ya se cargaron las categorías (si no, se muestra un nombre genérico). */
  categoria: Categoria | undefined;
  /** `search` de la lista actual: viaja a la edición para volver con los mismos filtros. Sin él (o con `desdeViaje`) la edición vuelve a la lista sin filtros. */
  volver?: string;
  /**
   * Solo cuando la fila está en el detalle de un viaje: la edición vuelve a ESE viaje (en vez de a Gastos) y la fila no
   * repite el recorrido del viaje, que ya es el título de la pantalla. Es un dato ya validado, no una ruta.
   */
  desdeViaje?: DesdeViaje;
  /** El camión de la carga ("AB 123 CD"), solo si la cuenta tiene 2 o más camiones. */
  camion?: string;
}

/**
 * Una fila de la lista: toda es un enlace a editar (área táctil ≥ 64 px). Categoría y monto son lo
 * principal; si es combustible y tiene litros, se muestran junto a la fecha; si el gasto está vinculado
 * a un viaje, su recorrido va en una línea discreta. La categoría, la descripción y el recorrido ocupan
 * hasta dos líneas (`line-clamp-2`; sin clases de `display`, que lo anularían).
 * El monto lleva «$» ("$ 5.000", `formatMoney`); los litros, no.
 *
 * EL ACOMODO (el mismo de las filas de viajes: `flex-wrap`, sin cortes en px): el monto va a la derecha mientras al texto
 * le queden al menos 9 rem; si no (pantalla angosta O letra del teléfono grande, porque `rem` crece con la letra), baja
 * debajo, sigue alineado a la derecha y el texto usa todo el ancho. Al lado, el texto se queda con casi todo el espacio
 * libre (`grow-[999]`); solo en su renglón, el monto se estira (`flex-auto`). `break-words` + `min-w-0`: una palabra o
 * una cifra más ancha que la fila se parte en vez de salirse.
 */
export function GastoItem({ gasto, categoria, volver = '', desdeViaje, camion }: GastoItemProps) {
  const nombre = categoria ? nombreParaMostrar(categoria) : 'Gasto';
  // Los litros solo se guardan en combustible; si todavía no llegaron las categorías, `litros != null` ya lo implica.
  const mostrarLitros = gasto.litros !== null && (categoria === undefined || isCombustible(categoria));
  const detalle = [formatDateShort(gasto.fecha), mostrarLitros ? `${formatNumber(gasto.litros, { decimales: 3, fijos: false })} L` : null, camion]
    .filter(Boolean)
    .join(' · ');
  const viaje = desdeViaje ? null : (gasto.viajes ?? null);

  return (
    <li>
      <Link
        to={`/gastos/${gasto.id}/editar`}
        state={desdeViaje ? estadoDesdeViaje(desdeViaje.id, desdeViaje.volver, desdeViaje.cliente) : { volver }}
        className="flex min-h-16 items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <div className="min-w-0 grow-[999] basis-[9rem] break-words">
            <p className="line-clamp-2 break-words font-medium">{nombre}</p>
            {gasto.descripcion ? <p className="line-clamp-2 break-words text-base text-muted-foreground">{gasto.descripcion}</p> : null}
            <p className="text-base text-muted-foreground">{detalle}</p>
            {viaje ? (
              <p className="line-clamp-2 break-words text-base text-muted-foreground">
                Viaje: {viaje.origen} <span aria-hidden="true">→</span>
                <span className="sr-only"> a </span> {viaje.destino}
              </p>
            ) : null}
          </div>
          <p className="min-w-0 flex-auto break-words text-right text-base font-semibold tabular-nums">
            {formatMoney(gasto.monto)}
          </p>
        </div>
        <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
}
