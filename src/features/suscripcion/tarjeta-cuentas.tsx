import { Link } from 'react-router';
import { Users } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  RUTA_CUENTAS,
  TARJETA_CUENTAS_BOTON,
  TARJETA_CUENTAS_DESCRIPCION,
  TARJETA_CUENTAS_TITULO,
} from './suscripcion-textos';
import { useSoyAdmin } from './use-cuentas';

/**
 * La tarjeta que lleva al panel de cuentas (`/cuentas`). SOLO la ve la dueña de la plataforma (`soy_admin_elan()`): para cualquier
 * otra cuenta, o si la consulta falla o todavía no terminó, no dibuja nada. Va en Suscripción y en Configuración.
 */
export function TarjetaCuentas() {
  const { esAdmin } = useSoyAdmin();
  if (!esAdmin) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{TARJETA_CUENTAS_TITULO}</CardTitle>
        <CardDescription>{TARJETA_CUENTAS_DESCRIPCION}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button asChild variant="outline" className="w-full sm:w-auto">
          <Link to={RUTA_CUENTAS}>
            <Users aria-hidden="true" /> {TARJETA_CUENTAS_BOTON}
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}
