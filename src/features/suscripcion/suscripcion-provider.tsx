import type { ReactNode } from 'react';

import { SoloLecturaContext } from './solo-lectura';
import { useMiSuscripcion } from './use-mi-suscripcion';

/** Pone `useSoloLectura()` al alcance de toda la app logueada. Va dentro de `AppShell` (donde ya hay miembro). */
export function SuscripcionProvider({ children }: { children: ReactNode }) {
  const { suscripcion } = useMiSuscripcion();
  return <SoloLecturaContext.Provider value={suscripcion?.situacion === 'solo_lectura'}>{children}</SoloLecturaContext.Provider>;
}
