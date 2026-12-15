import { useParams } from 'react-router';

import { InlineError } from '@/components/shared/inline-error';
import { ListSkeleton } from '@/components/shared/list-skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { VolverLink } from '@/components/shared/volver-link';
import { AYUDA_CAMION_FORM } from '@/features/ayuda/ayuda-pantallas';
import { useMember } from '@/features/member/use-member';
import { useSoloLectura } from '@/features/suscripcion/solo-lectura';
import { mapDataError } from '@/lib/data-errors';
import { useScrollToTopOnMount } from '@/lib/use-scroll-to-top';
import { isUuid } from '@/lib/uuid';
import { CamionFormulario } from './camion-formulario';
import { RUTA_CAMIONES } from './camion-navegacion';
import { CamionNoEncontrado } from './camion-no-encontrado';
import { SOLO_ADMIN_CAMIONES_MESSAGE } from './constants';
import { useCamionParaEditar, useCamiones } from './use-camiones';

interface CamionFormPageProps {
  modo: 'nuevo' | 'editar';
}

/**
 * Pantalla de alta (`/camiones/nuevo`) y de edición (`/camiones/:id/editar`). Carga lo que el formulario necesita (la lista
 * de camiones, para saber si es el primero y si es el único activo, y al editar, el camión) antes de mostrarlo: así el
 * formulario se inicializa UNA vez con datos completos. Los errores de carga solo ocupan la pantalla si NO hay datos.
 *
 * Solo el administrador escribe camiones (la base lo exige: `crear_camion` da 42501 y un UPDATE afecta 0 filas). A un
 * chofer que llega por la URL se le explica, sin formulario y sin pedir nada.
 */
export function CamionFormPage({ modo }: CamionFormPageProps) {
  useScrollToTopOnMount();
  const params = useParams();
  const { member } = useMember();
  const esAdmin = member?.rol === 'admin';

  // Un id que no es uuid no se consulta: es "no encontrado" sin pedir nada.
  const id = modo === 'editar' && isUuid(params.id) ? params.id.toLowerCase() : null;
  const idInvalido = modo === 'editar' && id === null;

  const camiones = useCamiones({ enabled: esAdmin && !idInvalido });
  const camion = useCamionParaEditar(esAdmin ? id : null);

  // Solo para mirar: la edición pasa a ser «Ver» (el formulario se muestra en modo lectura).
  const soloLectura = useSoloLectura();
  const titulo = modo === 'nuevo' ? 'Nuevo camión' : soloLectura ? 'Ver camión' : 'Editar camión';

  let contenido;
  if (!esAdmin) {
    contenido = <p className="text-muted-foreground">{SOLO_ADMIN_CAMIONES_MESSAGE}</p>;
  } else if (idInvalido) {
    contenido = <CamionNoEncontrado />;
  } else if (camiones.isError && camiones.data === undefined) {
    contenido = (
      <InlineError
        message={`No pudimos cargar tus camiones. ${mapDataError(camiones.error)}`}
        onRetry={() => void camiones.refetch()}
        retrying={camiones.isFetching}
      />
    );
  } else if (modo === 'editar' && camion.isError && camion.data === undefined) {
    contenido = <InlineError message={mapDataError(camion.error)} onRetry={() => void camion.refetch()} retrying={camion.isFetching} />;
  } else if (camiones.data === undefined || (modo === 'editar' && camion.isPending)) {
    contenido = <ListSkeleton rows={4} />;
  } else if (modo === 'editar' && camion.data === null) {
    contenido = <CamionNoEncontrado />;
  } else if (modo === 'editar' && camion.data) {
    contenido = <CamionFormulario key={camion.data.id} camion={camion.data} camiones={camiones.data.items} />;
  } else {
    contenido = <CamionFormulario camiones={camiones.data.items} />;
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <VolverLink to={RUTA_CAMIONES} destino="a Camiones" />
        <PageHeader title={titulo} ayuda={AYUDA_CAMION_FORM} />
      </div>
      {contenido}
    </div>
  );
}
