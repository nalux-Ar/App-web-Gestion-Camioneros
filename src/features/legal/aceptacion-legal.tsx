import { EnlaceLegal } from './enlaces-legales';
import { ENLACES_PRIVACIDAD, ENLACES_TERMINOS } from './legal-rutas';

/** La frase de «Crear cuenta», arriba del botón de crear. Los enlaces ocupan 44 px de alto: la frase se acomoda en más renglones. */
export function AceptacionLegal() {
  return (
    <p className="text-center text-base text-muted-foreground">
      Al crear tu cuenta aceptas los{' '}
      <EnlaceLegal enlace={{ ...ENLACES_TERMINOS, texto: 'Términos de uso' }} className="px-1" /> y la{' '}
      <EnlaceLegal enlace={{ ...ENLACES_PRIVACIDAD, texto: 'Política de privacidad' }} className="px-1" />.
    </p>
  );
}
