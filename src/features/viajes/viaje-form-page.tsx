import { useLocation, useParams } from 'react-router';

import { InlineError } from '@/components/shared/inline-error';
import { ListSkeleton } from '@/components/shared/list-skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { VolverLink } from '@/components/shared/volver-link';
import { AYUDA_VIAJE_FORM } from '@/features/ayuda/ayuda-pantallas';
import { useCamiones } from '@/features/camiones/use-camiones';
import { estadoDesdeCliente } from '@/features/clientes/cliente-navegacion';
import { useClientes } from '@/features/clientes/use-clientes';
import { mapDataError } from '@/lib/data-errors';
import { useScrollToTopOnMount } from '@/lib/use-scroll-to-top';
import { isUuid } from '@/lib/uuid';
import { useViaje, useViajesRecientes } from './use-viajes';
import { ViajeFormulario } from './viaje-formulario';
import { leerDesdeViaje, rutaDelViaje } from './viaje-navegacion';
import { ViajeNoEncontrado } from './viaje-no-encontrado';
import { ViajeNuevo } from './viaje-nuevo';
import { sanitizeVolver } from './viajes-filters';

interface ViajeFormPageProps {
  modo: 'nuevo' | 'editar';
}

/**
 * Pantalla de alta (`/viajes/nuevo`) y de edición (`/viajes/:id/editar`). Al editar, carga el viaje con
 * sus entregas antes de mostrar el formulario, así el formulario se inicializa UNA vez con datos
 * completos y nunca se pisa lo que el usuario tipea. Los clientes los pide el propio formulario: su
 * carga no bloquea la pantalla (si falla, el error con "Reintentar" va dentro de la sección de entregas).
 *
 * El ALTA pasa por `ViajeNuevo` (si hay un viaje sin guardar, primero pregunta [Seguir] [Descartar]); la edición no lee, escribe ni
 * borra ningún borrador.
 *
 * Volver: a la lista de Viajes con su mes (`state.volver`, saneado) o, si la edición se abrió desde el detalle de
 * ESTE viaje (`state.desdeViaje`, un uuid validado que además tiene que coincidir con el id de la URL), al detalle (con el
 * cliente desde el que se había abierto ese detalle, si lo hubo). Nunca se navega a algo que venga del estado o de la URL:
 * la ruta se arma acá con un uuid.
 */
export function ViajeFormPage({ modo }: ViajeFormPageProps) {
  useScrollToTopOnMount();
  const params = useParams();
  const location = useLocation();

  // Un id que no es uuid no se consulta: es "no encontrado" sin pedir nada.
  const id = modo === 'editar' && isUuid(params.id) ? params.id : null;
  const idInvalido = modo === 'editar' && id === null;

  // ¿Se llegó desde el detalle de ESTE viaje? Con el mismo id que la URL: un estado viejo de otro viaje no cuenta.
  const desdeViaje = leerDesdeViaje(location.state);
  const desdeDetalle = id !== null && desdeViaje !== null && desdeViaje.id === id.toLowerCase();
  // La lista a la que volver (su `search`, con el mes): del estado, o el que el detalle ya traía.
  const volver = desdeDetalle ? desdeViaje.volver : sanitizeVolver((location.state as { volver?: unknown } | null)?.volver);
  // Si el detalle se había abierto desde un cliente, vuelve con él (así el detalle sigue ofreciendo "volver al cliente").
  const desdeCliente = desdeDetalle ? (desdeViaje.cliente ?? null) : null;

  const viaje = useViaje(id);
  // Los clientes los usa el formulario (comparte esta misma consulta): pedirlos acá los trae EN PARALELO con el
  // viaje en vez de después, que con mala señal ahorra una espera entera. No bloquea la pantalla ni se espera.
  useClientes({ enabled: !idInvalido });
  // Lo mismo con los camiones (el formulario los necesita para el camión del viaje); `fresca`: igual que en el formulario.
  useCamiones({ enabled: !idInvalido, fresca: true });
  // Y los viajes recientes, solo para un viaje NUEVO: de ahí salen los recorridos para repetir (al editar no se piden).
  useViajesRecientes({ enabled: modo === 'nuevo' });

  const titulo = modo === 'nuevo' ? 'Nuevo viaje' : 'Editar viaje';

  let contenido;
  if (idInvalido) {
    contenido = <ViajeNoEncontrado volver={volver} />;
  } else if (modo === 'editar' && viaje.isError && viaje.data === undefined) {
    // Solo si NO hay datos: un refresco fallido con el formulario ya abierto no lo desmonta (se llevaría lo tipeado).
    contenido = (
      <InlineError message={mapDataError(viaje.error)} onRetry={() => void viaje.refetch()} retrying={viaje.isFetching} />
    );
  } else if (modo === 'editar' && viaje.isPending) {
    contenido = <ListSkeleton rows={5} />;
  } else if (modo === 'editar' && viaje.data === null) {
    contenido = <ViajeNoEncontrado volver={volver} />;
  } else if (modo === 'editar' && viaje.data) {
    contenido = (
      <ViajeFormulario
        key={viaje.data.id}
        viaje={viaje.data}
        volver={volver}
        desdeDetalle={desdeDetalle}
        desdeCliente={desdeCliente}
      />
    );
  } else {
    // El ALTA pasa por `ViajeNuevo` (si hay un viaje sin guardar, primero pregunta); la edición no toca ningún borrador.
    contenido = <ViajeNuevo volver={volver} />;
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <VolverLink
          to={desdeDetalle && id !== null ? rutaDelViaje(id.toLowerCase()) : `/viajes${volver}`}
          state={desdeDetalle ? { volver, ...estadoDesdeCliente(desdeCliente) } : undefined}
          destino={desdeDetalle ? 'al viaje' : 'a Viajes'}
        />
        <PageHeader title={titulo} ayuda={AYUDA_VIAJE_FORM} />
      </div>
      {contenido}
    </div>
  );
}
