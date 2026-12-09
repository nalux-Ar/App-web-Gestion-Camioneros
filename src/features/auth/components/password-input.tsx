import { useId } from 'react';
import { Eye, EyeOff } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePasswordVisibility, type PasswordVisibility } from '../use-password-visibility';

interface PasswordInputProps {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  disabled?: boolean;
  /** Si la contraseña se ve de entrada. Ingreso: no (por defecto). Contraseña NUEVA: sí. Solo cuenta al montar y si no se pasa
   *  `visibility`. */
  initialVisible?: boolean;
  /** Visibilidad compartida con otro campo (ver `usePasswordVisibility`): manda sobre el estado propio. */
  visibility?: PasswordVisibility;
  /** Pinta el borde de verde (las dos contraseñas coinciden). El color nunca va solo: quien lo usa muestra además un texto. */
  success?: boolean;
}

/**
 * Campo de contraseña con un BOTÓN DE TEXTO para ver/ocultar («Ver contraseña» / «Ocultar contraseña», con el ícono al lado) y
 * `autoComplete` explícito para que el navegador ofrezca autocompletar/guardar según corresponda.
 *
 * El botón va DEBAJO del campo, a la derecha (donde estaba el ojito), y no encima de él ni adentro: adentro taparía lo que se
 * escribe (el texto del botón ocupa ~150 px de un campo de ~240 px a 320 px de ancho); a la altura de la etiqueta no entra a 320 px
 * con la letra al 130 %. En su propia fila mide 48 px de alto, puede partir el texto en dos líneas (`whitespace-normal`) sin
 * cortarse, y el pulgar lo alcanza justo debajo del campo.
 *
 * El nombre accesible del botón es su texto visible (no se pisa con un `aria-label` distinto: WCAG 2.5.3) y `aria-pressed` dice si
 * la contraseña se está viendo.
 *
 * `autoCapitalize`/`autoCorrect`/`spellCheck` apagados: el teclado del celular no debe poner mayúscula inicial, «corregir» ni
 * subrayar una contraseña, y menos filtrarla a un diccionario.
 */
export function PasswordInput({
  id,
  label,
  value,
  onChange,
  autoComplete,
  disabled,
  initialVisible = false,
  visibility,
  success = false,
}: PasswordInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const own = usePasswordVisibility(initialVisible);
  const { visible, toggle } = visibility ?? own;

  return (
    <div className="space-y-1.5">
      <Label htmlFor={inputId}>{label}</Label>
      <Input
        id={inputId}
        type={visible ? 'text' : 'password'}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className={success ? 'border-success' : undefined}
      />
      <div className="flex justify-end">
        <Button
          type="button"
          variant="ghost"
          className="h-auto min-h-12 max-w-full whitespace-normal px-3 py-2 text-center"
          onClick={toggle}
          disabled={disabled}
          aria-pressed={visible}
          aria-controls={inputId}
        >
          {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          {visible ? 'Ocultar contraseña' : 'Ver contraseña'}
        </Button>
      </div>
    </div>
  );
}
