import { DocumentoLegal } from './documento-legal';
import { POLITICA_DE_PRIVACIDAD } from './legal-textos';

export function PrivacidadPage() {
  return <DocumentoLegal documento={POLITICA_DE_PRIVACIDAD} />;
}
