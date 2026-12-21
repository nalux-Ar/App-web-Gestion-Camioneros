import { tenantKey } from '@/lib/query-keys';

/** Los segmentos de las keys del cobro (después de `['tenant', id]`). `query-client.ts` invalida `RECURSO` ante un `PT402`. */
export const RECURSO_SUSCRIPCION = 'suscripcion';

export const suscripcionKeys = {
  /** Todo lo del cobro de esta cuenta. */
  all: (tenantId: string) => tenantKey(tenantId, RECURSO_SUSCRIPCION),
  mia: (tenantId: string) => tenantKey(tenantId, RECURSO_SUSCRIPCION, 'mia'),
  admin: (tenantId: string) => tenantKey(tenantId, RECURSO_SUSCRIPCION, 'admin'),
  cuentas: (tenantId: string) => tenantKey(tenantId, RECURSO_SUSCRIPCION, 'cuentas'),
  problemas: (tenantId: string) => tenantKey(tenantId, RECURSO_SUSCRIPCION, 'problemas'),
};
