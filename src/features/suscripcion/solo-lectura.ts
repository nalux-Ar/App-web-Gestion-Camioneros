import { createContext, useContext } from 'react';

/**
 * ¿La cuenta está «solo para mirar» (situación `solo_lectura`)? Lo calcula `SuscripcionProvider` (dentro de `AppShell`) UNA vez
 * y las pantallas lo leen de acá, sin pedir nada a la base. Fuera del provider (pantallas de ingreso, pruebas sueltas) vale
 * `false`: nada se desactiva. Con la situación desconocida también `false` (falla abierta).
 */
export const SoloLecturaContext = createContext<boolean>(false);

export function useSoloLectura(): boolean {
  return useContext(SoloLecturaContext);
}
