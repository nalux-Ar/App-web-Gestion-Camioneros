import { AlertTriangle } from 'lucide-react';

import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { formatMoney } from '@/lib/numbers';
import {
  PAGO_NO_SUMO_MES,
  PAGO_SUMO_MES,
  PROBLEMAS_DESCRIPCION,
  PROBLEMAS_ERROR,
  PROBLEMAS_TITULO,
  PROBLEMA_EN_PALABRAS,
  cuentaDelProblema,
} from './suscripcion-cobro-textos';
import { fechaEnEspanol } from './suscripcion-textos';
import { useCobrosConProblemas } from './use-cuentas';

/**
 * Los pagos de Mercado Pago con problemas (rechazados, devueltos, con monto raro…), para la dueña. SOLO LECTURA: nada se cambia desde
 * acá. Si no hay ninguno no dibuja nada; si no se pueden ver, un aviso chico y el resto del panel sigue andando.
 */
export function CobrosConProblemas() {
  const problemas = useCobrosConProblemas(true);
  if (problemas.isError) {
    return (
      <p role="status" className="flex items-start gap-2 text-base text-muted-foreground">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{PROBLEMAS_ERROR}</span>
      </p>
    );
  }
  const lista = problemas.data;
  if (lista === undefined || lista.length === 0) return null;
  return (
    <Card data-cobros-con-problemas>
      <CardHeader>
        <h2 className="text-xl font-semibold leading-tight tracking-tight">{PROBLEMAS_TITULO}</h2>
        <CardDescription>{PROBLEMAS_DESCRIPCION}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {lista.map((p) => (
            <li key={`${p.mp_pago_id}-${p.tipo_problema}`} className="space-y-1 rounded-lg border border-border p-3 text-base">
              <p className="break-words font-semibold">{cuentaDelProblema(p)}</p>
              <p>
                {fechaEnEspanol(p.creado_at)}
                {p.monto !== null ? ` · ${formatMoney(p.monto)}` : ''}
              </p>
              <p className="break-words">{PROBLEMA_EN_PALABRAS[p.tipo_problema]}</p>
              {p.tipo_problema === 'sin_cobro' ? null : (
                <p className="text-muted-foreground">{p.sumo_mes ? PAGO_SUMO_MES : PAGO_NO_SUMO_MES}</p>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
