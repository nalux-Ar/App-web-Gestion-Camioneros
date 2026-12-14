import { ExternalLink } from 'lucide-react';

import { useScrollToTopOnMount } from '@/lib/use-scroll-to-top';
import { leerLegalConfig, type LegalConfig } from './legal-config';
import { aTrozos } from './legal-relleno';
import { FECHA_LEGAL, type Bloque, type Documento } from './legal-textos';

/** Un texto con sus marcadores resueltos y la negrita puesta. */
export function TextoLegal({ texto, config }: { texto: string; config: LegalConfig }) {
  return (
    <>
      {aTrozos(texto, config).map((trozo, i) =>
        trozo.negrita ? (
          <strong key={i} className="font-semibold">
            {trozo.texto}
          </strong>
        ) : (
          <span key={i}>{trozo.texto}</span>
        ),
      )}
    </>
  );
}

function BloqueLegal({ bloque, config }: { bloque: Bloque; config: LegalConfig }) {
  if (bloque.tipo === 'ul') {
    return (
      <ul className="list-disc space-y-2 pl-6">
        {bloque.items.map((item) => (
          <li key={item} className="[overflow-wrap:anywhere]">
            <TextoLegal texto={item} config={config} />
          </li>
        ))}
      </ul>
    );
  }
  if (bloque.tipo === 'enlace') {
    return (
      <p className="[overflow-wrap:anywhere]">
        {bloque.texto}{' '}
        {/* Enlace externo: se abre en otra pestaña y la página de destino no recibe el control de ésta. */}
        <a
          href={bloque.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-1 break-all text-primary underline underline-offset-4 hover:no-underline"
        >
          {bloque.href}
          <ExternalLink className="size-4 shrink-0" aria-hidden="true" />
          <span className="sr-only"> (se abre en otra pestaña)</span>
        </a>
      </p>
    );
  }
  return (
    <p className="[overflow-wrap:anywhere]">
      <TextoLegal texto={bloque.texto} config={config} />
    </p>
  );
}

/** Una política o unos términos: título, fecha de actualización y secciones, con letra de 16 px y ancho de lectura limitado por el marco. */
export function DocumentoLegal({ documento }: { documento: Documento }) {
  useScrollToTopOnMount();
  const config = leerLegalConfig();
  return (
    <article className="space-y-6 text-base leading-relaxed">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold leading-tight tracking-tight">{documento.titulo}</h1>
        <p className="text-muted-foreground">
          <strong className="font-semibold">Última actualización:</strong> {FECHA_LEGAL}
        </p>
      </header>
      {documento.secciones.map((seccion) => (
        <section key={seccion.titulo} className="space-y-3">
          <h2 className="text-xl font-semibold leading-tight tracking-tight">{seccion.titulo}</h2>
          {seccion.bloques.map((bloque, i) => (
            <BloqueLegal key={i} bloque={bloque} config={config} />
          ))}
        </section>
      ))}
    </article>
  );
}
