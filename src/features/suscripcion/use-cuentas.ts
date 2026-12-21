import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useTenantId } from '@/features/member/use-tenant-id';
import { leerSoyAdmin, listarCobrosConProblemas, listarCuentas, sumarMes } from './suscripcion-api';
import { suscripcionKeys } from './suscripcion-keys';
import type { CuentaSuscripcion } from './suscripcion-tipos';

/**
 * ¿Es la dueña de la plataforma? Falla CERRADA (al revés que la situación de la cuenta): si no se sabe, no lo es y no se
 * muestra nada de su panel. `esperando` es true solo mientras se averigua por primera vez. La base vuelve a decidirlo en
 * cada `admin_*` (`42501` para cualquiera que no sea ella).
 */
export function useSoyAdmin(): { esAdmin: boolean; esperando: boolean } {
  const tenantId = useTenantId();
  const consulta = useQuery({
    queryKey: suscripcionKeys.admin(tenantId),
    queryFn: ({ signal }) => leerSoyAdmin(signal),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return { esAdmin: consulta.data === true, esperando: consulta.isPending };
}

/** La lista de cuentas del panel. Solo se pide si `habilitada` (o sea, ya se sabe que es la dueña). */
export function useCuentas(habilitada: boolean) {
  const tenantId = useTenantId();
  return useQuery({
    queryKey: suscripcionKeys.cuentas(tenantId),
    queryFn: ({ signal }) => listarCuentas(signal),
    enabled: habilitada,
    staleTime: 0,
    retry: false,
  });
}

/**
 * Los pagos con problemas (`admin_cobros_con_problemas`). Solo se piden si `habilitada` (ya se sabe que es la dueña). Si falla, el panel
 * de cuentas sigue andando: esta lista muestra su propio aviso chico.
 */
export function useCobrosConProblemas(habilitada: boolean) {
  const tenantId = useTenantId();
  return useQuery({
    queryKey: suscripcionKeys.problemas(tenantId),
    queryFn: ({ signal }) => listarCobrosConProblemas(signal),
    enabled: habilitada,
    staleTime: 0,
    retry: false,
  });
}

/**
 * «Sumar 1 mes» a una cuenta. Sin actualización optimista: la fila que se muestra es la que devuelve la base. El `client_ref`
 * (uuid) es uno POR INTENTO: lo pone quien llama y lo conserva si reintenta (así una respuesta perdida no suma dos meses).
 */
export function useSumarMes() {
  const tenantId = useTenantId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ transportistaId, clientRef }: { transportistaId: string; clientRef: string }) => sumarMes(transportistaId, clientRef),
    onSuccess: (fila) => {
      // La fila de `admin_sumar_mes` NO trae `cobro_automatico`: se mezcla con la que ya estaba para no perder esa marca.
      queryClient.setQueryData<CuentaSuscripcion[]>(suscripcionKeys.cuentas(tenantId), (lista) =>
        lista?.map((c) => (c.transportista_id === fila.transportista_id ? { ...c, ...fila } : c)),
      );
    },
  });
}

