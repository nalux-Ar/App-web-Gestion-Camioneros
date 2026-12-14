/** Las rutas de las páginas legales (públicas: se abren con y sin sesión) y cómo se llaman sus enlaces. */
export const RUTA_PRIVACIDAD = '/privacidad';
export const RUTA_TERMINOS = '/terminos';
export const RUTA_ARREPENTIMIENTO = '/arrepentimiento';
export const RUTA_BAJA = '/baja';

export const ENLACE_PRIVACIDAD = 'Privacidad';
export const ENLACE_TERMINOS_CORTO = 'Términos';
export const ENLACE_ARREPENTIMIENTO = 'Botón de arrepentimiento';
export const ENLACE_BAJA = 'Botón de baja';

export interface EnlaceLegal {
  ruta: string;
  texto: string;
}

export const ENLACES_PRIVACIDAD: EnlaceLegal = { ruta: RUTA_PRIVACIDAD, texto: ENLACE_PRIVACIDAD };
export const ENLACES_TERMINOS: EnlaceLegal = { ruta: RUTA_TERMINOS, texto: ENLACE_TERMINOS_CORTO };
export const ENLACES_ARREPENTIMIENTO: EnlaceLegal = { ruta: RUTA_ARREPENTIMIENTO, texto: ENLACE_ARREPENTIMIENTO };
export const ENLACES_BAJA: EnlaceLegal = { ruta: RUTA_BAJA, texto: ENLACE_BAJA };

/** Los cuatro, en el orden en que se muestran (Ingresar y Configuración). */
export const ENLACES_LEGALES: readonly EnlaceLegal[] = [ENLACES_PRIVACIDAD, ENLACES_TERMINOS, ENLACES_ARREPENTIMIENTO, ENLACES_BAJA];
