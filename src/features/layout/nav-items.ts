import { BarChart3, CreditCard, Home, Package, Settings, Truck, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /**
   * El `data-ayuda` del ítem: el mismo en la barra de abajo y en la lateral. Ya ningún paso del recorrido señala un ítem suelto
   * (señala la barra de abajo o la lista de la lateral, `data-ayuda="nav"`); `nav-viajes` sigue porque el disparador del recorrido lo usa como señal de
   * que Inicio ya dibujó (`SENALES_DE_INICIO`).
   */
  ayuda?: string;
}

/** Las 5 secciones de uso diario: van en la barra inferior en mobile y
 *  arriba en la barra lateral de escritorio. */
export const PRIMARY_NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Inicio', icon: Home },
  { to: '/viajes', label: 'Viajes', icon: Truck, ayuda: 'nav-viajes' },
  { to: '/gastos', label: 'Gastos', icon: Package, ayuda: 'nav-gastos' },
  { to: '/clientes', label: 'Clientes', icon: Users, ayuda: 'nav-clientes' },
  { to: '/resumen', label: 'Resumen', icon: BarChart3, ayuda: 'nav-resumen' },
];

/**
 * Configuración no entra en la barra inferior de mobile: "Configuración"
 * (13 caracteres) no entra legible junto a otros 5 ítems en 360px de
 * ancho sin truncarse o partirse en dos líneas, y es una acción mucho
 * menos frecuente que las 5 de arriba (un camionero carga viajes/gastos
 * todos los días; entra a Configuración de vez en cuando). Se resuelve
 * con un botón en el header en mobile, y como sexto ítem en la barra
 * lateral de escritorio (ahí sí hay lugar de sobra). Ver Header/SidebarNav.
 */
export const CONFIGURACION_ITEM: NavItem = { to: '/configuracion', label: 'Configuración', icon: Settings, ayuda: 'nav-configuracion' };

/**
 * «Suscripción» (el cobro): igual que Configuración, no entra en la barra de abajo. En el celular va como botón del header, AL LADO
 * del engranaje (ver Header); en escritorio, como ítem de la barra lateral, justo antes de Configuración. Sin `data-ayuda`: ningún
 * paso del recorrido la señala.
 */
export const SUSCRIPCION_ITEM: NavItem = { to: '/suscripcion', label: 'Suscripción', icon: CreditCard };

export const ALL_NAV_ITEMS: readonly NavItem[] = [...PRIMARY_NAV_ITEMS, SUSCRIPCION_ITEM, CONFIGURACION_ITEM];
