import { useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { CheckCircle2, Info, ListChecks, ListMinus, Pencil, Plus, X } from 'lucide-react';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { FixedActionBar } from '@/components/shared/fixed-action-bar';
import { InlineError } from '@/components/shared/inline-error';
import { ListSkeleton } from '@/components/shared/list-skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { VolverLink } from '@/components/shared/volver-link';
import { AYUDA_VIAJE_DETALLE } from '@/features/ayuda/ayuda-pantallas';
import { BotonDeCarga, NotaSoloLectura } from '@/features/suscripcion/solo-lectura-ui';
import { LIMITE_ALCANZADO_MESSAGE, SIN_DEVOLUCIONES_MESSAGE } from '@/features/devoluciones/constants';
import { DevolucionItem } from '@/features/devoluciones/devolucion-item';
import { useDevolucionesDelViaje } from '@/features/devoluciones/use-devoluciones';
import type { Categoria } from '@/features/gastos/categorias';
import { GastoItem } from '@/features/gastos/gasto-item';
import { LIST_LIMIT as GASTOS_LIST_LIMIT } from '@/features/gastos/constants';
import { sumMontos } from '@/features/gastos/gastos-list';
import { BOTON_ENTRADA_QUITAR_GASTOS } from '@/features/gastos/quitar-gastos-textos';
import { BOTON_ENTRADA_SUMAR_GASTOS } from '@/features/gastos/sumar-gastos-textos';
import { useCategorias, useGastosDelViaje } from '@/features/gastos/use-gastos';
import { buscarCamion, etiquetaCamion, type CamionDeLista } from '@/features/camiones/camion';
import { useCamiones } from '@/features/camiones/use-camiones';
import {
  estadoDesdeCliente,
  leerDesdeCliente,
  rutaDelCliente,
  type DesdeCliente,
} from '@/features/clientes/cliente-navegacion';
import { AVISO_AUTOCIERRE_MS } from '@/lib/avisos';
import { mapDataError } from '@/lib/data-errors';
import { formatDateWithYear } from '@/lib/dates';
import { formatMoney, formatNumber } from '@/lib/numbers';
import { useScrollToTopOnMount } from '@/lib/use-scroll-to-top';
import { isUuid } from '@/lib/uuid';
import { useViajeVista } from './use-viajes';
import {
  estadoDesdeViaje,
  mensajeDelAvisoDetalle,
  rutaNuevaDevolucion,
  rutaQuitarGastos,
  rutaSumarGastos,
} from './viaje-navegacion';
import { ViajeNoEncontrado } from './viaje-no-encontrado';
import type { ViajeVista } from './viajes-api';
import { sanitizeVolver } from './viajes-filters';
import { kmDelViaje } from './viajes-list';

/** "Rosario → Córdoba": la flecha es decorativa y el lector de pantalla oye "a" entre origen y destino. */
function Recorrido({ origen, destino }: { origen: string; destino: string }) {
  return (
    <>
      {origen} <span aria-hidden="true">→</span>
      <span className="sr-only"> a </span> {destino}
    </>
  );
}

function textoCantidadGastos(cantidad: number, truncado: boolean): string {
  if (cantidad === 1) return '1 gasto';
  return truncado ? `${cantidad} gastos (los más recientes)` : `${cantidad} gastos`;
}

/**
 * Detalle de un viaje (`/viajes/:id`), de SOLO LECTURA: datos del viaje, sus entregas con el nombre del cliente y sus
 * incidencias, sus devoluciones y los gastos vinculados con su total. NO calcula un "resultado" (ingreso menos gastos):
 * eso queda para el Resumen. Desde acá se carga un gasto de este viaje (acción principal), se carga una devolución
 * (acción secundaria; las devoluciones se ven y se cargan SOLO desde acá) o se edita el viaje.
 *
 * Volver: a la lista de Viajes (con su mes) o, si el detalle se abrió desde el detalle de un cliente (`desdeCliente`, un
 * uuid validado), a ESE cliente. El cliente pasa a todas las pantallas que se abren desde acá (editar el viaje, cargar o
 * editar un gasto o una devolución), que lo devuelven al volver: así este enlace sigue diciendo "Cliente".
 *
 * Qué NO hace: navegar a algo que venga del estado o de la URL. El `volver` (el mes de la lista) se sanea con
 * `sanitizeVolver`, el cliente con `leerDesdeCliente`, el aviso es una lista blanca y a los formularios se les pasa un
 * dato validado (`estadoDesdeViaje`), nunca una ruta.
 */
export function ViajeDetallePage() {
  useScrollToTopOnMount();
  const params = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const estadoNavegacion: unknown = location.state;
  const volver = sanitizeVolver((estadoNavegacion as { volver?: unknown } | null)?.volver);
  const desdeCliente = leerDesdeCliente(estadoNavegacion);
  // Un id que no es uuid no se consulta: es "no encontrado" sin pedir nada.
  const id = isUuid(params.id) ? params.id.toLowerCase() : null;

  const viajeQuery = useViajeVista(id);
  const gastosQuery = useGastosDelViaje(id);
  const devolucionesQuery = useDevolucionesDelViaje(id);
  const categoriasQuery = useCategorias();
  // La patente del camión sale de la lista de camiones (en caché, sin embed). Si no cargó, la fila "Camión" no se muestra.
  const camiones = useCamiones().data?.items;
  const categorias = categoriasQuery.data;
  const categoriasPorId = useMemo(() => new Map((categorias ?? []).map((categoria) => [categoria.id, categoria])), [categorias]);

  // Aviso de "Gasto guardado / eliminado" o "Viaje guardado" que llega desde el formulario en `location.state`.
  // El texto ya validado (lista blanca; «Guardaste N gastos.» con la cantidad del estado validada), o null si no hay aviso.
  const aviso = mensajeDelAvisoDetalle(location.state);
  const cerrarAviso = useCallback(() => {
    // Se conservan el `volver` y el cliente (releídos y saneados del estado de ahora): sin ellos, el enlace de volver
    // perdería el mes de la lista o el cliente.
    const volverActual = sanitizeVolver((estadoNavegacion as { volver?: unknown } | null)?.volver);
    const clienteActual = leerDesdeCliente(estadoNavegacion);
    navigate(
      { pathname: location.pathname, search: location.search },
      { replace: true, state: { volver: volverActual, ...estadoDesdeCliente(clienteActual) } },
    );
  }, [navigate, location.pathname, location.search, estadoNavegacion]);
  // El plazo para cerrarse solo corre recién con el viaje A LA VISTA. Cargando, sin señal, con error o sin encontrarlo, el
  // aviso queda hasta cerrarlo con la X: tras anotar un viaje, ver solo «No hay señal» haría pensar que no se guardó (y
  // anotarlo otra vez). Se mira solo SI HAY viaje: un refresco, salga bien o mal, no reinicia ni frena el plazo.
  const viajeALaVista = Boolean(viajeQuery.data);
  useEffect(() => {
    if (!aviso || !viajeALaVista) return;
    const timeoutId = window.setTimeout(cerrarAviso, AVISO_AUTOCIERRE_MS);
    return () => window.clearTimeout(timeoutId);
  }, [aviso, viajeALaVista, cerrarAviso]);

  const viaje = viajeQuery.data ?? null;

  // El mismo botón se ofrece en el encabezado (desde `md`) y fijo abajo (celular), como en Gastos y Viajes.
  const cargarGasto = viaje ? (
    <BotonDeCarga to={`/gastos/nuevo?viaje=${viaje.id}`} state={estadoDesdeViaje(viaje.id, volver, desdeCliente)} size="lg">
      <Plus aria-hidden="true" /> Anotar gasto de este viaje
    </BotonDeCarga>
  ) : null;

  let contenido;
  if (id === null) {
    contenido = <ViajeNoEncontrado volver={volver} />;
  } else if (viajeQuery.isError && viajeQuery.data === undefined) {
    // Solo si NO hay datos: un refresco fallido con el viaje ya a la vista no lo reemplaza por el error.
    contenido = (
      <InlineError
        message={mapDataError(viajeQuery.error)}
        onRetry={() => void viajeQuery.refetch()}
        retrying={viajeQuery.isFetching}
      />
    );
  } else if (viajeQuery.isPending) {
    contenido = <ListSkeleton rows={4} />;
  } else if (viaje === null) {
    contenido = <ViajeNoEncontrado volver={volver} />;
  } else {
    contenido = (
      <>
        <DatosDelViaje viaje={viaje} volver={volver} desdeCliente={desdeCliente} camiones={camiones} />
        <EntregasDelViaje viaje={viaje} />
        <DevolucionesDelViaje
          viajeId={viaje.id}
          volver={volver}
          desdeCliente={desdeCliente}
          devolucionesQuery={devolucionesQuery}
        />
        <GastosDelViaje
          viajeId={viaje.id}
          volver={volver}
          desdeCliente={desdeCliente}
          gastosQuery={gastosQuery}
          categoriasPorId={categoriasPorId}
          errorCategorias={
            categoriasQuery.isError && categorias === undefined ? (
              <InlineError
                message={`No pudimos cargar las categorías. ${mapDataError(categoriasQuery.error)}`}
                onRetry={() => void categoriasQuery.refetch()}
                retrying={categoriasQuery.isFetching}
              />
            ) : null
          }
        />
      </>
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        {/* Al cliente desde el que se abrió (ruta armada en el código con su uuid validado) o a la lista de Viajes. */}
        <VolverLink
          to={desdeCliente ? rutaDelCliente(desdeCliente.id) : `/viajes${volver}`}
          state={desdeCliente ? { volver: desdeCliente.volver } : undefined}
          destino={desdeCliente ? 'al cliente' : 'a Viajes'}
        />
        <PageHeader
          title={viaje ? <Recorrido origen={viaje.origen} destino={viaje.destino} /> : 'Viaje'}
          ayuda={AYUDA_VIAJE_DETALLE}
          action={cargarGasto}
          actionDesktopOnly
        />
      </div>

      {/* Con la cuenta «solo para mirar»: los botones de anotar, editar, sumar y quitar quedan desactivados y esto explica por qué. */}
      {viaje ? <NotaSoloLectura /> : null}

      {aviso ? (
        <Alert role="status" className="border-primary/50 bg-primary/10">
          <CheckCircle2 aria-hidden="true" className="text-primary" />
          <div className="flex items-center gap-2">
            <AlertDescription className="flex-1 font-medium">{aviso}</AlertDescription>
            <button
              type="button"
              onClick={cerrarAviso}
              aria-label="Cerrar aviso"
              className="-my-3 -mr-2 flex h-12 w-12 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </div>
        </Alert>
      ) : null}

      {contenido}

      {/* En el celular el botón queda fijo abajo (en escritorio vive en el encabezado). Último hijo de la pantalla. */}
      {cargarGasto ? <FixedActionBar>{cargarGasto}</FixedActionBar> : null}
    </div>
  );
}

interface DatosDelViajeProps {
  viaje: ViajeVista;
  volver: string;
  desdeCliente: DesdeCliente | null;
  /** Los camiones del tenant (undefined si la lista no cargó). */
  camiones: readonly CamionDeLista[] | undefined;
}

/**
 * Fecha, camión, kilometraje, ingreso y la nota, y el acceso a editar el viaje. La fila "Camión" solo aparece si la
 * cuenta tiene camiones: con el del viaje (su patente, "(archivado)" si lo está) o "Sin asignar" si el viaje no tiene.
 */
function DatosDelViaje({ viaje, volver, desdeCliente, camiones }: DatosDelViajeProps) {
  const km = kmDelViaje(viaje);

  return (
    <section aria-labelledby="viaje-datos-titulo" className="space-y-4 rounded-lg border border-border bg-card p-4">
      <h2 id="viaje-datos-titulo" className="sr-only">
        Datos del viaje
      </h2>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
        <div>
          <dt className="text-base text-muted-foreground">Fecha</dt>
          <dd className="text-base font-semibold">{formatDateWithYear(viaje.fecha)}</dd>
        </div>
        <div>
          <dt className="text-base text-muted-foreground">Lo que cobraste</dt>
          <dd className="text-base font-semibold tabular-nums [overflow-wrap:anywhere]">
            {viaje.ingreso !== null ? formatMoney(viaje.ingreso) : 'Sin anotar'}
          </dd>
        </div>
        {camiones !== undefined && camiones.length > 0 ? (
          <div className="col-span-2">
            <dt className="text-base text-muted-foreground">Camión</dt>
            <dd className="text-base font-semibold">
              {viaje.camion_id ? etiquetaCamion(buscarCamion(camiones, viaje.camion_id)) : 'Sin asignar'}
            </dd>
          </div>
        ) : null}
        <div className="col-span-2">
          <dt className="text-base text-muted-foreground">Kilometraje</dt>
          <dd className="text-base font-semibold tabular-nums">
            {km.tipo === 'km'
              ? `${formatNumber(km.km, { decimales: 1, fijos: false })} km`
              : km.tipo === 'sin-final'
                ? 'Falta el km de llegada.'
                : 'Sin anotar'}
          </dd>
        </div>
        {viaje.observaciones ? (
          <div className="col-span-2">
            <dt className="text-base text-muted-foreground">Nota</dt>
            <dd className="whitespace-pre-line break-words text-base">{viaje.observaciones}</dd>
          </div>
        ) : null}
      </dl>

      <BotonDeCarga
        to={`/viajes/${viaje.id}/editar`}
        state={estadoDesdeViaje(viaje.id, volver, desdeCliente)}
        variant="outline"
        className="w-full sm:w-auto"
      >
        <Pencil aria-hidden="true" /> Editar viaje
      </BotonDeCarga>
    </section>
  );
}

/** Las entregas en el orden en que se anotaron, con el nombre del cliente y sus problemas o novedades. */
function EntregasDelViaje({ viaje }: { viaje: ViajeVista }) {
  const cantidad = viaje.entregas.length;

  return (
    <section aria-labelledby="viaje-entregas-titulo" className="space-y-3">
      <h2 id="viaje-entregas-titulo" className="text-lg font-semibold">
        {cantidad > 0 ? `Entregas (${cantidad})` : 'Entregas'}
      </h2>
      {cantidad === 0 ? (
        <p className="text-muted-foreground">Este viaje no tiene entregas anotadas.</p>
      ) : (
        <ul className="space-y-2">
          {viaje.entregas.map((entrega) => (
            <li key={entrega.id} className="rounded-lg border border-border bg-card px-4 py-3">
              <p className="break-words font-medium">{entrega.clientes?.nombre ?? 'Cliente'}</p>
              {entrega.incidencias ? (
                <p className="whitespace-pre-line break-words text-base text-muted-foreground">
                  Problemas o novedades: {entrega.incidencias}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface DevolucionesDelViajeProps {
  viajeId: string;
  volver: string;
  desdeCliente: DesdeCliente | null;
  devolucionesQuery: ReturnType<typeof useDevolucionesDelViaje>;
}

/**
 * Las devoluciones del viaje (de la más nueva a la más vieja), entre las entregas y los gastos. Cada una enlaza a su
 * edición. El botón "Anotar devolución" es SECUNDARIO (la acción primaria de la pantalla sigue siendo anotar un gasto) y
 * lleva a `/viajes/<id>/devoluciones/nueva` con el mes de la lista (y el cliente, si el detalle se abrió desde uno) como
 * únicos datos en el state.
 */
function DevolucionesDelViaje({ viajeId, volver, desdeCliente, devolucionesQuery }: DevolucionesDelViajeProps) {
  const items = devolucionesQuery.data?.items ?? [];
  const truncado = devolucionesQuery.data?.truncado ?? false;

  // Si falla (red, servidor) se avisa con "Reintentar"; si ya había una lista cargada se la sigue mostrando debajo.
  const errorLista = devolucionesQuery.isError ? (
    <InlineError
      message={mapDataError(devolucionesQuery.error)}
      onRetry={() => void devolucionesQuery.refetch()}
      retrying={devolucionesQuery.isFetching}
    />
  ) : null;

  let contenido;
  if (devolucionesQuery.data === undefined) {
    contenido = errorLista ?? <ListSkeleton rows={2} />;
  } else if (items.length === 0) {
    contenido = (
      <>
        {errorLista}
        <p className="text-muted-foreground">{SIN_DEVOLUCIONES_MESSAGE}</p>
      </>
    );
  } else {
    contenido = (
      <>
        {errorLista}
        {truncado ? (
          <Alert>
            <Info aria-hidden="true" />
            <AlertDescription>{LIMITE_ALCANZADO_MESSAGE}</AlertDescription>
          </Alert>
        ) : null}
        <ul className="space-y-2">
          {items.map((devolucion) => (
            <DevolucionItem
              key={devolucion.id}
              devolucion={devolucion}
              viajeId={viajeId}
              volver={volver}
              desdeCliente={desdeCliente}
            />
          ))}
        </ul>
      </>
    );
  }

  return (
    <section aria-labelledby="viaje-devoluciones-titulo" className="space-y-3">
      <h2 id="viaje-devoluciones-titulo" className="text-lg font-semibold">
        {items.length > 0 ? `Devoluciones (${items.length}${truncado ? '+' : ''})` : 'Devoluciones'}
      </h2>
      {contenido}
      <BotonDeCarga
        to={rutaNuevaDevolucion(viajeId)}
        state={{ volver, ...estadoDesdeCliente(desdeCliente) }}
        variant="outline"
        className="w-full sm:w-auto"
      >
        <Plus aria-hidden="true" /> Anotar devolución
      </BotonDeCarga>
    </section>
  );
}

interface GastosDelViajeProps {
  viajeId: string;
  volver: string;
  desdeCliente: DesdeCliente | null;
  gastosQuery: ReturnType<typeof useGastosDelViaje>;
  categoriasPorId: ReadonlyMap<string, Categoria>;
  errorCategorias: ReactNode;
}

/**
 * Los gastos del viaje (del más nuevo al más viejo) con su total, sumado en centavos enteros. Cada uno enlaza a su edición. Debajo,
 * SIEMPRE (también con el viaje sin gastos, cargando o con un error de lectura: no depende de lo que haya llegado), el botón
 * secundario «Sumar gastos que ya cargué», que lleva a `/viajes/<id>/sumar-gastos` con el mes de la lista (y el cliente, si el
 * detalle se abrió desde uno) como únicos datos en el state, igual que «Anotar devolución».
 *
 * Justo después, SOLO si el viaje tiene al menos un gasto a la vista, el botón secundario «Quitar gastos del viaje» (a
 * `/viajes/<id>/quitar-gastos`, con el mismo state): con el viaje sin gastos, cargando o con un error de lectura no hay nada que
 * quitar y no se muestra (ni apagado). Los dos botones van en un contenedor propio: en pantalla ancha quedan lado a lado, con aire.
 */
function GastosDelViaje({ viajeId, volver, desdeCliente, gastosQuery, categoriasPorId, errorCategorias }: GastosDelViajeProps) {
  const items = gastosQuery.data?.items ?? [];
  const truncado = gastosQuery.data?.truncado ?? false;
  const total = sumMontos(items);

  // Si falla (red, servidor) se avisa con "Reintentar"; si ya había una lista cargada se la sigue mostrando debajo.
  const errorLista = gastosQuery.isError ? (
    <InlineError
      message={mapDataError(gastosQuery.error)}
      onRetry={() => void gastosQuery.refetch()}
      retrying={gastosQuery.isFetching}
    />
  ) : null;

  let contenido;
  if (gastosQuery.data === undefined) {
    contenido = errorLista ?? <ListSkeleton rows={2} />;
  } else if (items.length === 0) {
    contenido = (
      <>
        {errorLista}
        <p className="text-muted-foreground">Todavía no hay gastos anotados en este viaje.</p>
      </>
    );
  } else {
    contenido = (
      <>
        {errorLista}
        <div className="rounded-lg border border-border bg-card p-4">
          <p className="text-base font-medium text-muted-foreground">Total de gastos del viaje</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums [overflow-wrap:anywhere]">
            {formatMoney(total)}
          </p>
          <p className="mt-1 text-base text-muted-foreground">{textoCantidadGastos(items.length, truncado)}</p>
        </div>

        {truncado ? (
          <Alert>
            <Info aria-hidden="true" />
            <AlertDescription>
              Hay más de {GASTOS_LIST_LIMIT} gastos en este viaje. Se muestran los {GASTOS_LIST_LIMIT} más recientes y el
              total solo suma esos.
            </AlertDescription>
          </Alert>
        ) : null}

        {errorCategorias}

        <ul className="space-y-2">
          {items.map((gasto) => (
            <GastoItem
              key={gasto.id}
              gasto={gasto}
              categoria={categoriasPorId.get(gasto.categoria_id)}
              desdeViaje={desdeCliente ? { id: viajeId, volver, cliente: desdeCliente } : { id: viajeId, volver }}
            />
          ))}
        </ul>
      </>
    );
  }

  return (
    <section aria-labelledby="viaje-gastos-titulo" className="space-y-3">
      <h2 id="viaje-gastos-titulo" className="text-lg font-semibold">
        Gastos del viaje
      </h2>
      {contenido}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <BotonDeCarga
          to={rutaSumarGastos(viajeId)}
          state={{ volver, ...estadoDesdeCliente(desdeCliente) }}
          variant="outline"
          className="w-full sm:w-auto"
        >
          <ListChecks aria-hidden="true" /> {BOTON_ENTRADA_SUMAR_GASTOS}
        </BotonDeCarga>
        {items.length > 0 ? (
          <BotonDeCarga
            to={rutaQuitarGastos(viajeId)}
            state={{ volver, ...estadoDesdeCliente(desdeCliente) }}
            variant="outline"
            className="w-full sm:w-auto"
          >
            <ListMinus aria-hidden="true" /> {BOTON_ENTRADA_QUITAR_GASTOS}
          </BotonDeCarga>
        ) : null}
      </div>
    </section>
  );
}
