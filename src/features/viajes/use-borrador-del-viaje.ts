import { useEffect, useLayoutEffect, useRef } from 'react';

import type { ContenidoDelBorrador, EscritorDeBorrador } from '@/features/borrador/borrador-escritor';
import type { Borrador, ClavesDelBorrador } from '@/features/borrador/borrador-sobre';
import type { MotivoSinEnvio } from '@/features/gastos/gasto-borrador-envio';
import { hayAlgoEscrito, type DatosDelBorradorDeViaje } from './viaje-borrador';

/** Cómo termina un alta que NO se guardó desde este formulario y hay que contarlo en otra pantalla. */
export type ResolucionDelBorrador =
  | { tipo: 'ya-estaba'; datos: DatosDelBorradorDeViaje; /** 'YYYY-MM-DD' del mes a revisar. */ fecha: string }
  | { tipo: 'salida'; motivo: MotivoSinEnvio };

/** Lo que «Nuevo viaje» (solo el ALTA) recibe para su borrador. Editar no lo recibe: nunca lee, escribe ni borra. */
export interface BorradorEnElViaje {
  escritor: EscritorDeBorrador<DatosDelBorradorDeViaje>;
  /** El formulario dice acá cómo leer lo que tiene ahora: el escritor lo pide en el momento de escribir. */
  registrar: (leer: () => ContenidoDelBorrador<DatosDelBorradorDeViaje>) => void;
  /** Lo que devolvió `tomar` al tocar «Seguir» (el formulario queda en modo conservador), o `null` si es un viaje nuevo. */
  recuperado: Borrador<DatosDelBorradorDeViaje> | null;
  /** El formulario reemplazó a la pregunta: tiene que tomar el foco. */
  enfocarAlAbrir: boolean;
  /** ¿Hay un borrador vigente guardado (el propio o el que otra ventana tomó)? */
  hayBorradorGuardado: () => boolean;
  alResolver: (resolucion: ResolucionDelBorrador) => void;
  /** Otra ventana tomó o quitó lo guardado de este formulario: lo que se escriba desde acá ya no se guarda ni se envía. */
  perdido: boolean;
  /** Dejar este formulario y volver a abrir con lo que haya guardado ahora. */
  onReabrir: () => void;
}

/**
 * Registra el contenido vigente y avisa cada cambio al escritor. Al abrir no avisa nada: solo lo que cambia después (así abrir un viaje
 * recuperado no renueva su hora). `leerClaves` se llama recién cuando el escritor escribe.
 */
export function useBorradorDelViaje(
  borrador: BorradorEnElViaje | undefined,
  datos: DatosDelBorradorDeViaje,
  leerClaves: () => ClavesDelBorrador,
): void {
  // De layout: corre antes que el efecto de abajo, así el escritor siempre lee lo del último dibujo. No se des-registra al salir de la
  // pantalla: el último guardado (al desmontarse) todavía tiene que poder leerlo.
  useLayoutEffect(() => {
    borrador?.registrar(() => ({ hayAlgo: hayAlgoEscrito(datos), claves: leerClaves(), datos }));
  });

  // Al editar no hay borrador: ni se arma la firma (con muchas entregas largas sería trabajo de más en cada tecla).
  const firma = borrador === undefined ? '' : JSON.stringify(datos);
  const anterior = useRef(firma);
  const escritor = borrador?.escritor;
  useEffect(() => {
    if (anterior.current === firma) return;
    anterior.current = firma;
    escritor?.guardarLuego();
  }, [firma, escritor]);
}
