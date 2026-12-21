import { Navigate } from 'react-router';

import { InlineError } from '@/components/shared/inline-error';
import { ListSkeleton } from '@/components/shared/list-skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { Spinner } from '@/components/shared/spinner';
import { classifyDataError, mapDataError } from '@/lib/data-errors';
import { useScrollToTopOnMount } from '@/lib/use-scroll-to-top';
import { CobrosConProblemas } from './cobros-con-problemas';
import { CuentaFila } from './cuenta-fila';
import { SIN_CUENTAS, TITULO_CUENTAS } from './suscripcion-textos';
import { useCuentas, useSoyAdmin } from './use-cuentas';

/**
 * El panel de la dueña de la plataforma (`/cuentas`): todas las cuentas, cómo están y «Sumar 1 mes» a mano cuando llega un pago.
 * SOLO si `soy_admin_elan()` da true: si da false, o falla, redirige a Inicio sin mostrar nada (ni siquiera que existe). La base
 * vuelve a decidirlo en cada función (`42501` para cualquiera que no sea ella): esto no es la defensa, es la cortesía.
 */
export function CuentasPage() {
  useScrollToTopOnMount();
  const { esAdmin, esperando } = useSoyAdmin();
  const cuentas = useCuentas(esAdmin);

  if (esperando) {
    return (
      <div className="flex justify-center py-16" role="status" aria-live="polite">
        <Spinner className="size-8 text-primary" />
        <span className="sr-only">Cargando…</span>
      </div>
    );
  }
  if (!esAdmin || (cuentas.isError && classifyDataError(cuentas.error) === 'permission')) return <Navigate to="/" replace />;

  const lista = cuentas.data;
  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader title={TITULO_CUENTAS} />
      <CobrosConProblemas />
      {lista === undefined ? (
        cuentas.isError ? (
          <InlineError message={mapDataError(cuentas.error)} onRetry={() => void cuentas.refetch()} retrying={cuentas.isFetching} />
        ) : (
          <ListSkeleton rows={3} />
        )
      ) : lista.length === 0 ? (
        <p className="text-muted-foreground">{SIN_CUENTAS}</p>
      ) : (
        <ul className="space-y-3">
          {lista.map((cuenta) => (
            <CuentaFila key={cuenta.transportista_id} cuenta={cuenta} />
          ))}
        </ul>
      )}
    </div>
  );
}
