import { useState } from 'react';
import { Link } from 'react-router';
import { Copy, Mail } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/use-auth';
import { useScrollToTopOnMount } from '@/lib/use-scroll-to-top';
import { AVISO_CORREO_NO_DISPONIBLE, CORREO_NO_DISPONIBLE, leerLegalConfig } from './legal-config';
import { armarMailto } from './legal-mailto';
import { RUTA_TERMINOS } from './legal-rutas';
import {
  AVISO_CORREO_COPIADO,
  AVISO_NO_SE_COPIO,
  BOTON_COPIAR_CORREO,
  BOTON_ENVIAR_PEDIDO,
  ENLACE_TERMINOS,
  PEDIDOS,
  TEXTO_COMO_ENVIAR,
  TEXTO_RESPUESTA,
  type TipoDePedido,
} from './legal-textos';

type Copia = 'nada' | 'copiado' | 'fallo';

/**
 * La pantalla de «Botón de arrepentimiento» y «Botón de baja» (la misma, con otro texto y otro asunto): qué hace, el botón que
 * abre el correo ya armado, el correo a la vista con «Copiar correo» y el plazo de respuesta. Sin correo configurado, el botón
 * queda desactivado y lo dice (mismo criterio que el botón de pago sin link).
 */
export function PedidoPorCorreo({ tipo }: { tipo: TipoDePedido }) {
  useScrollToTopOnMount();
  const { user } = useAuth();
  const { correo } = leerLegalConfig();
  const [copia, setCopia] = useState<Copia>('nada');
  const textos = PEDIDOS[tipo];

  async function copiar() {
    if (correo === null) return;
    try {
      // Sin portapapeles (página no segura, navegador viejo) o con el permiso negado: no se rompe, se avisa.
      if (!navigator.clipboard?.writeText) throw new Error('sin portapapeles');
      await navigator.clipboard.writeText(correo);
      setCopia('copiado');
    } catch {
      setCopia('fallo');
    }
  }

  return (
    <article className="space-y-6 text-base leading-relaxed">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold leading-tight tracking-tight">{textos.titulo}</h1>
        {textos.explicacion.map((linea) => (
          <p key={linea}>{linea}</p>
        ))}
        <p>{TEXTO_COMO_ENVIAR}</p>
      </header>

      <div className="space-y-2">
        {correo !== null ? (
          <Button asChild size="lg" className="h-auto min-h-14 w-full whitespace-normal py-2 text-center">
            <a href={armarMailto(tipo, correo, user?.email)}>
              <Mail aria-hidden="true" /> {BOTON_ENVIAR_PEDIDO}
            </a>
          </Button>
        ) : (
          <>
            <Button type="button" size="lg" disabled className="h-auto min-h-14 w-full whitespace-normal py-2 text-center">
              <Mail aria-hidden="true" /> {BOTON_ENVIAR_PEDIDO}
            </Button>
            <p role="status" className="text-muted-foreground">
              {AVISO_CORREO_NO_DISPONIBLE}
            </p>
          </>
        )}
      </div>

      <section className="space-y-3" aria-labelledby={`correo-${tipo}`}>
        <h2 id={`correo-${tipo}`} className="text-xl font-semibold leading-tight tracking-tight">
          Nuestro correo
        </h2>
        <p className="font-medium [overflow-wrap:anywhere]">{correo ?? CORREO_NO_DISPONIBLE}</p>
        <Button type="button" variant="outline" disabled={correo === null} onClick={() => void copiar()}>
          <Copy aria-hidden="true" /> {BOTON_COPIAR_CORREO}
        </Button>
        <p role="status" className={copia === 'fallo' ? 'text-destructive-text' : 'text-muted-foreground'}>
          {copia === 'copiado' ? AVISO_CORREO_COPIADO : copia === 'fallo' ? AVISO_NO_SE_COPIO : ''}
        </p>
      </section>

      <p>{TEXTO_RESPUESTA}</p>

      <p>
        <Link
          to={RUTA_TERMINOS}
          className="inline-flex min-h-11 items-center text-primary underline underline-offset-4 hover:no-underline"
        >
          {ENLACE_TERMINOS}
        </Link>
      </p>
    </article>
  );
}
