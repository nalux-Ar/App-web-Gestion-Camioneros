import { DocumentoLegal } from './documento-legal';
import { TERMINOS_DE_USO } from './legal-textos';

export function TerminosPage() {
  return <DocumentoLegal documento={TERMINOS_DE_USO} />;
}
