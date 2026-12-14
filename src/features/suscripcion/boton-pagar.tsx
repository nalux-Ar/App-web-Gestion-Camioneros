import { ExternalLink } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { BOTON_PAGAR_MERCADO_PAGO, PAGO_NO_DISPONIBLE, SE_ABRE_EN_OTRA_PESTANA } from './suscripcion-textos';

/**
 * El botón GRANDE «Pagar con Mercado Pago». `linkDePago` ya viene validado (`validarLinkDePago`: https y de Mercado Pago) o es
 * `null`. Con link: un enlace que abre el pago en otra pestaña (`noopener noreferrer`: la página de pago no recibe el control de
 * esta). Sin link (vacío o no válido): un botón desactivado y, a la vista, «El pago todavía no está disponible.».
 */
export function BotonPagar({ linkDePago }: { linkDePago: string | null }) {
  if (linkDePago === null) {
    return (
      <div className="space-y-2">
        <Button type="button" size="lg" disabled className="h-auto min-h-14 w-full whitespace-normal py-2 text-center">
          {BOTON_PAGAR_MERCADO_PAGO}
        </Button>
        <p role="status" className="text-base text-muted-foreground">
          {PAGO_NO_DISPONIBLE}
        </p>
      </div>
    );
  }
  return (
    <Button asChild size="lg" className="h-auto min-h-14 w-full whitespace-normal py-2 text-center">
      <a href={linkDePago} target="_blank" rel="noopener noreferrer">
        {BOTON_PAGAR_MERCADO_PAGO}
        <ExternalLink aria-hidden="true" />
        <span className="sr-only"> {SE_ABRE_EN_OTRA_PESTANA}</span>
      </a>
    </Button>
  );
}
