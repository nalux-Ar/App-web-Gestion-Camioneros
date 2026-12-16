/** Textos fijos del cobro. Español neutro, de «tú», palabras simples (el público es gente grande, con letra grande). */

import { DIAS_DE_PRUEBA } from './suscripcion-config';
import { esCuentaSinPrueba, type MiSuscripcion, type Situacion } from './suscripcion-tipos';

export const RUTA_SUSCRIPCION = '/suscripcion';
export const RUTA_CUENTAS = '/cuentas';

export const NOMBRE_MENU = 'Suscripción';
export const ENLACE_VER_SUSCRIPCION = 'Ver suscripción';
export const BOTON_PAGAR = 'Pagar';
export const BOTON_PAGAR_MERCADO_PAGO = 'Pagar con Mercado Pago';
export const SE_ABRE_EN_OTRA_PESTANA = '(se abre en otra pestaña)';
export const PAGO_NO_DISPONIBLE = 'El pago todavía no está disponible.';

/** «1 día» / «12 días». */
export function diasTexto(n: number): string {
  return n === 1 ? '1 día' : `${n} días`;
}

const sinNegativos = (n: number) => Math.max(0, Math.trunc(n));

/** Aviso de arriba durante la prueba gratis. Con 0 días: «Hoy es tu último día gratis.»; con 1: «Te queda 1 día.». */
export function textoAvisoPrueba(diasRestantes: number): string {
  const n = sinNegativos(diasRestantes);
  const inicio = `Estás usando Elan gratis por ${DIAS_DE_PRUEBA} días.`;
  if (n === 0) return `${inicio} Hoy es tu último día gratis.`;
  return `${inicio} ${n === 1 ? 'Te queda 1 día.' : `Te quedan ${n} días.`}`;
}

/** El aviso de arriba cuando venció hace poco: título (según de qué venció) y detalle con los días de gracia que quedan. */
export function textosAvisoGracia(estado: MiSuscripcion['estado'], diasDeGraciaRestantes: number): { titulo: string; detalle: string } {
  const n = sinNegativos(diasDeGraciaRestantes);
  const base = 'Para seguir cargando datos, paga la suscripción.';
  return {
    titulo: estado === 'prueba' ? 'Tu prueba gratis terminó' : 'Tu mes pagado venció',
    detalle: n === 0 ? `${base} Hoy es el último día.` : `${base} Tienes ${diasTexto(n)} más.`,
  };
}

export const AVISO_SOLO_LECTURA = 'Elan quedó solo para mirar. Para volver a cargar datos, paga la suscripción.';

/**
 * Lo mismo, pero para la cuenta que nació sin prueba gratis porque su correo ya la había usado (migración 021, `sin_prueba`): en lugar
 * de «Elan quedó solo para mirar…» (que suena a que algo venció), dice por qué. Va en el aviso de arriba y en la pantalla Suscripción.
 */
export const AVISO_SIN_PRUEBA = 'Ya usaste la prueba gratis con este correo. Para cargar datos tienes que pagar la suscripción.';

/** La explicación corta que va donde se desactiva algo (botón «Nuevo…», «Guardar», «Eliminar»…). Lleva al pago. */
export const NOTA_SOLO_PARA_MIRAR = 'Solo para mirar: paga la suscripción para cargar datos.';

/** El panel que reemplaza a un formulario de carga con la cuenta «solo para mirar» (`SoloSiPuedeCargar`). */
export const PANEL_SOLO_PARA_MIRAR_TITULO = 'Solo para mirar';
export const PANEL_SOLO_PARA_MIRAR_TEXTO =
  'Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar la suscripción.';
export const BOTON_VOLVER_A_INICIO = 'Volver a Inicio';

/** El mensaje del error `PT402` (guardado rechazado por la base porque la suscripción venció). Lo usa `mapDataError`. */
export const MENSAJE_SUSCRIPCION_VENCIDA =
  'Tu suscripción venció. Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar la suscripción.';

// --- Pantalla /suscripcion ---
export const TITULO_PANTALLA = 'Suscripción';

export const ESTADO_EN_PALABRAS: Record<Situacion, string> = {
  prueba: 'Estás en la prueba gratis',
  al_dia: 'Tu suscripción está al día',
  gracia: 'Tu suscripción venció',
  solo_lectura: 'Solo para mirar',
};
export const ESTADO_DESCONOCIDO = 'No pudimos ver tu suscripción ahora.';

export const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/**
 * «12 de enero» (con el año, «12 de enero de 2027», si no es el actual). Acepta un día suelto («2026-01-12», que se toma como
 * día local, sin correrse por la zona horaria) o un instante («2026-01-12T03:00:00Z», que se pasa a la hora local). Un texto que
 * no es una fecha se devuelve tal cual (no rompe la pantalla).
 */
export function fechaEnEspanol(valor: string, ahora: Date = new Date()): string {
  const solaFecha = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor);
  const fecha = solaFecha ? new Date(Number(solaFecha[1]), Number(solaFecha[2]) - 1, Number(solaFecha[3])) : new Date(valor);
  if (Number.isNaN(fecha.getTime())) return valor;
  const base = `${fecha.getDate()} de ${MESES[fecha.getMonth()]}`;
  return fecha.getFullYear() === ahora.getFullYear() ? base : `${base} de ${fecha.getFullYear()}`;
}

/** Los días o la fecha que se muestran debajo del estado. */
export function detalleDelEstado(s: MiSuscripcion): string {
  const dias = Math.trunc(s.dias_restantes);
  switch (s.situacion) {
    case 'prueba':
      return dias <= 0 ? 'Hoy es tu último día gratis.' : `Te ${dias === 1 ? 'queda' : 'quedan'} ${diasTexto(dias)} de prueba.`;
    case 'al_dia':
      return `Pagado hasta el ${fechaEnEspanol(s.pagado_hasta ?? s.vence_el)}.`;
    case 'gracia': {
      const g = sinNegativos(s.dias_gracia_restantes);
      const resto = g === 0 ? 'Hoy es el último día para pagar.' : `Tienes ${diasTexto(g)} más para pagar y seguir cargando datos.`;
      return `Venció el ${fechaEnEspanol(s.vence_el)}. ${resto}`;
    }
    case 'solo_lectura':
      // Sin prueba: no «venció» nada (la fecha de la base es ficticia, de hace días): se dice por qué.
      if (esCuentaSinPrueba(s)) return AVISO_SIN_PRUEBA;
      return `Venció el ${fechaEnEspanol(s.vence_el)}. Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar.`;
  }
}

export const PASOS_PARA_PAGAR = [
  'Toca «Pagar con Mercado Pago».',
  'Paga en Mercado Pago.',
  'Cuando veamos tu pago, activamos tu mes.',
] as const;
export const TITULO_PASOS = 'Cómo pagar';
/** Al lado del botón de pago, ANTES de pagar: no hay devoluciones (decisión de la responsable, 2026-12-16). */
export const AVISO_SIN_DEVOLUCION =
  'Una vez pagada la suscripción, no se devuelve el dinero. Para eso está la prueba gratis de 30 días: para que veas si Elan te sirve antes de pagar.';

// --- Panel de la dueña ---
export const TARJETA_CUENTAS_TITULO = 'Cuentas';
export const TARJETA_CUENTAS_DESCRIPCION = 'Mira quién pagó y suma meses a mano.';
export const TARJETA_CUENTAS_BOTON = 'Ver las cuentas';
export const TITULO_CUENTAS = 'Cuentas';
export const SIN_CUENTAS = 'Todavía no hay cuentas.';
export const BOTON_SUMAR_MES = 'Sumar 1 mes';
export const BOTON_SUMAR_MES_CONFIRMAR = 'Sí, sumar 1 mes';
export const BOTON_CANCELAR = 'Cancelar';
export const SUMANDO_MES = 'Sumando…';
export const preguntaSumarMes = (nombre: string) => `¿Sumar 1 mes a ${nombre}?`;
export const SIN_PERMISO_CUENTAS = 'No tienes permiso para esto.';

export const SITUACION_EN_PALABRAS: Record<Situacion, string> = {
  prueba: 'Prueba gratis',
  al_dia: 'Al día',
  gracia: 'Venció hace poco',
  solo_lectura: 'Solo para mirar',
};

/** «Vence el 12 de enero · en 18 días», «Venció el 12 de enero · hace 2 días». */
export function lineaDeVencimiento(vence: string, dias: number, ahora: Date = new Date()): string {
  const d = Math.trunc(dias);
  const fecha = fechaEnEspanol(vence, ahora);
  if (d > 0) return `Vence el ${fecha} (en ${diasTexto(d)})`;
  if (d === 0) return `Vence el ${fecha} (hoy)`;
  return `Venció el ${fecha} (hace ${diasTexto(-d)})`;
}
