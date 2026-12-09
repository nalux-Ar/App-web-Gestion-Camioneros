import { useCallback, useState } from 'react';
import { flushSync } from 'react-dom';

/** Lo que necesita `PasswordInput` para mostrar/ocultar: si se ve y cómo se alterna. */
export interface PasswordVisibility {
  visible: boolean;
  toggle: () => void;
}

export interface PasswordVisibilityControl extends PasswordVisibility {
  /**
   * Para llamar justo ANTES de mandar el formulario: los campos vuelven a `type="password"` (ya aplicado en el DOM cuando esto
   * devuelve) y se devuelve la función que restaura lo que se veía. Se llama solo si el envío falla; si sale bien la pantalla
   * se cierra. Motivo: el administrador de contraseñas del navegador (Chrome/Android) ofrece guardar la contraseña nueva solo si
   * en el momento del envío el campo es de tipo contraseña; con la contraseña a la vista era un campo de texto.
   */
  hideForSubmit: () => () => void;
}

/**
 * Estado de visibilidad compartido por los campos de contraseña de una pantalla (la contraseña nueva y su repetición se ven o se
 * ocultan juntas: son el mismo secreto y no tiene sentido ver una y no la otra). `initiallyVisible`: contraseña NUEVA = `true`
 * (se ve de entrada, para poder revisarla mientras se escribe); ingreso = `false`.
 */
export function usePasswordVisibility(initiallyVisible: boolean): PasswordVisibilityControl {
  const [visible, setVisible] = useState(initiallyVisible);
  const toggle = useCallback(() => setVisible((current) => !current), []);

  function hideForSubmit(): () => void {
    const before = visible;
    // `flushSync`: el DOM tiene que tener `type="password"` cuando se hace el pedido, no recién en el próximo render.
    flushSync(() => setVisible(false));
    return () => setVisible(before);
  }

  return { visible, toggle, hideForSubmit };
}
