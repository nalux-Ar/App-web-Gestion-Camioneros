import { Check } from 'lucide-react';

import type { PasswordMatchState } from '../password-match';

export const PASSWORDS_MATCH_TEXT = 'Las contraseñas coinciden';
export const PASSWORDS_MISMATCH_TEXT = 'Las contraseñas no coinciden.';

/**
 * Lo que se le dice debajo del campo «Repite la contraseña»: coinciden (verde, con ícono: nunca solo por color) o no coinciden
 * (rojo, con texto). La región `role="status"` existe siempre (vacía cuando no hay nada que decir) para que el lector de pantalla
 * anuncie el cambio; como el texto de «no coinciden» no cambia mientras se sigue escribiendo, no se repite en cada tecla.
 */
export function PasswordMatchMessage({ state }: { state: PasswordMatchState }) {
  return (
    <div role="status" data-slot="password-match">
      {state === 'match' && (
        <p className="flex items-center gap-2 text-base text-success-text">
          <Check className="size-4 shrink-0" aria-hidden="true" />
          <span>{PASSWORDS_MATCH_TEXT}</span>
        </p>
      )}
      {state === 'mismatch' && <p className="text-base text-destructive-text">{PASSWORDS_MISMATCH_TEXT}</p>}
    </div>
  );
}
