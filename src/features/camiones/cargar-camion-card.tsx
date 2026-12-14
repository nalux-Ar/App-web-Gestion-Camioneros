import { Truck } from 'lucide-react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useMember } from '@/features/member/use-member';
import { BotonDeCarga, NotaSoloLectura } from '@/features/suscripcion/solo-lectura-ui';
import { RUTA_NUEVO_CAMION } from './camion-navegacion';
import { useCamiones } from './use-camiones';

/**
 * Tarjeta "Agrega tu camión" de Inicio: aparece SOLO mientras la cuenta no tiene ningún camión (contando archivados) y solo
 * para el administrador (es el único que puede agregarlo). Así el camión se agrega antes de llegar a una carga de
 * combustible con litros, que lo exige. Mientras la lista carga, o si falla, no se muestra nada.
 */
export function CargarCamionCard() {
  const { member } = useMember();
  const esAdmin = member?.rol === 'admin';
  const camiones = useCamiones({ enabled: esAdmin });

  if (!esAdmin || camiones.data === undefined || camiones.data.items.length > 0) return null;

  return (
    <Card data-ayuda="camion" className="border-primary/50">
      <CardHeader>
        <CardTitle>Agrega tu camión</CardTitle>
        <CardDescription>
          Con tu camión agregado, cada carga de combustible queda asociada a él y se puede calcular el rendimiento.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <BotonDeCarga to={RUTA_NUEVO_CAMION} size="lg" className="w-full sm:w-auto">
          <Truck aria-hidden="true" /> Agregar camión
        </BotonDeCarga>
        <NotaSoloLectura className="mt-3" />
      </CardContent>
    </Card>
  );
}
