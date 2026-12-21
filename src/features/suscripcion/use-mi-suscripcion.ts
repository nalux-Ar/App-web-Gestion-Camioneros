import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useTenantId } from '@/features/member/use-tenant-id';
import { leerMiSuscripcion } from './suscripcion-api';
import { suscripcionKeys } from './suscripcion-keys';
import type { MiSuscripcion } from './suscripcion-tipos';

const FRESCA_MS = 60_000;
const REFRESCO_MS = 5 * 60_000;
/** Cuánto espera como mucho `refrescar` antes de darse por terminado. */
export const ESPERA_REFRESCO_MS = 10_000;

export interface EstadoSuscripcion {
  /** La situación de la cuenta, o `null` si no se sabe (todavía cargando, la función no existe, 0 filas o falló). */
  suscripcion: MiSuscripcion | null;
  cargando: boolean;
  /**
   * Vuelve a pedirla ahora. Estable entre renders y NUNCA tira: si falla (sin señal), se conserva lo último que se supo. Termina a los
   * `ESPERA_REFRESCO_MS` como mucho aunque la respuesta no haya llegado (si llega después, igual se usa): nadie queda en «Cancelando…».
   */
  refrescar: () => Promise<void>;
}

/**
 * La situación de la cuenta frente al cobro (`mi_suscripcion()`).
 *
 * FALLA ABIERTA: si la llamada falla (p. ej. la función todavía no existe en la base) o devuelve 0 filas, el resultado es
 * `suscripcion: null` («no se sabe»): no se muestra ningún aviso y NADA se desactiva. La que decide de verdad es la base (un
 * guardado de una cuenta vencida da `PT402`); esto es solo para avisar con tiempo.
 * Si una actualización posterior falla (p. ej. sin señal), se conserva lo último que se supo: mejor que apagar el aviso.
 *
 * Se refresca al volver a la pestaña y cada 5 minutos. Un `PT402` de cualquier guardado la invalida (`query-client.ts`).
 * No reintenta sola: una consulta que falla tres veces seguidas no aporta nada y la base ya tiene la última palabra.
 */
export function useMiSuscripcion(): EstadoSuscripcion {
  const tenantId = useTenantId();
  const queryClient = useQueryClient();
  const refrescar = useCallback(
    () =>
      new Promise<void>((listo) => {
        const reloj = setTimeout(listo, ESPERA_REFRESCO_MS);
        void queryClient.refetchQueries({ queryKey: suscripcionKeys.mia(tenantId), exact: true }).finally(() => {
          clearTimeout(reloj);
          listo();
        });
      }),
    [queryClient, tenantId],
  );
  const consulta = useQuery({
    queryKey: suscripcionKeys.mia(tenantId),
    queryFn: ({ signal }) => leerMiSuscripcion(signal),
    staleTime: FRESCA_MS,
    refetchInterval: REFRESCO_MS,
    refetchOnWindowFocus: true,
    retry: false,
  });
  return { suscripcion: consulta.data ?? null, cargando: consulta.isPending, refrescar };
}
