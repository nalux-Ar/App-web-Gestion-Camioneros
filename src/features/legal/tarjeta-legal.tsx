import { Link } from 'react-router';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ENLACES_LEGALES } from './legal-rutas';

/** La tarjeta «Privacidad y términos» de Configuración: los cuatro enlaces legales (de lectura: nunca se desactivan). */
export function TarjetaLegal() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Privacidad y términos</CardTitle>
        <CardDescription>Cómo cuidamos tus datos, las reglas del servicio y cómo pedir la devolución o la baja.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-3 sm:grid-cols-2">
          {ENLACES_LEGALES.map((enlace) => (
            <li key={enlace.ruta}>
              <Button asChild variant="outline" className="h-auto min-h-12 w-full whitespace-normal py-2 text-center">
                <Link to={enlace.ruta}>{enlace.texto}</Link>
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
