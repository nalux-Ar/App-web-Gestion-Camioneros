import { Link } from 'react-router';
import { Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { RUTA_BORRAR_CUENTA } from './borrar-cuenta';

export const TITULO_TARJETA_BORRAR = 'Borrar mi cuenta';
export const DESCRIPCION_TARJETA_BORRAR = 'Borra tu cuenta y todo lo que cargaste. No se puede deshacer.';

/**
 * La «zona de peligro» al final de Configuración: solo lleva a la pantalla donde se borra (`/configuracion/borrar-cuenta`), que explica
 * qué se pierde y pide la palabra y la contraseña. Borde y texto con los colores del tema para lo destructivo (nunca un color fijo).
 *
 * De lectura: NO se apaga con la cuenta «solo para mirar» (no usa `useSoloLectura`): borrar la cuenta no es cargar datos y tiene que
 * poder hacerse siempre.
 */
export function BorrarCuentaCard() {
  return (
    <Card className="border-destructive/50">
      <CardHeader>
        <CardTitle className="text-destructive-text">{TITULO_TARJETA_BORRAR}</CardTitle>
        <CardDescription>{DESCRIPCION_TARJETA_BORRAR}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button asChild variant="outline" size="lg" className="w-full border-destructive/50 text-destructive-text sm:w-auto">
          <Link to={RUTA_BORRAR_CUENTA}>
            <Trash2 aria-hidden="true" /> {TITULO_TARJETA_BORRAR}
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}
