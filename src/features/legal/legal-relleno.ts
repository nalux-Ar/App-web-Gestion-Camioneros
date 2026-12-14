import { CORREO_NO_DISPONIBLE, RESPONSABLE_POR_DEFECTO, type LegalConfig } from './legal-config';

/** Un trozo de texto ya resuelto: normal o en negrita. */
export interface Trozo {
  texto: string;
  negrita: boolean;
}

/** Reemplaza `{RESPONSABLE}` y `{CORREO}` (sin tocar nada más). Sin responsable dice «el equipo de Elan»; sin correo, el aviso. */
export function rellenar(texto: string, { responsable, correo }: LegalConfig): string {
  return texto
    .replaceAll('{RESPONSABLE}', () => responsable ?? RESPONSABLE_POR_DEFECTO)
    .replaceAll('{CORREO}', () => correo ?? CORREO_NO_DISPONIBLE);
}

/**
 * Parte un texto con `**negrita**` en trozos y rellena los marcadores. Primero se parte y DESPUÉS se rellena: así un valor
 * configurado que tuviera `*` no puede abrir ni cerrar una negrita.
 */
export function aTrozos(texto: string, config: LegalConfig): Trozo[] {
  return texto
    .split(/\*\*(.+?)\*\*/)
    .map((parte, i) => ({ texto: rellenar(parte, config), negrita: i % 2 === 1 }))
    .filter((trozo) => trozo.texto !== '');
}
