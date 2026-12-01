import { useEffect, useLayoutEffect, useRef } from 'react';

import type { ContenidoDelBorrador, EscritorDeBorrador } from '@/features/borrador/borrador-escritor';
import type { Borrador, ClavesDelBorrador } from '@/features/borrador/borrador-sobre';
import { hayAlgoEscrito, type DatosDelBorradorDeGasto } from './gasto-borrador';
import type { MotivoSinEnvio } from './gasto-borrador-envio';

/** Cómo termina un alta que NO se guardó desde este formulario y hay que contarlo en otra pantalla. */
export type ResolucionDelBorrador =
  | { tipo: 'ya-estaba'; datos: DatosDelBorradorDeGasto; /** 'YYYY-MM-DD' del mes a revisar. */ fecha: string }
  | { tipo: 'salida'; motivo: MotivoSinEnvio };

/** Lo que «Nuevo gasto» (solo el ALTA) recibe para su borrador. Editar no lo recibe: nunca lee, escribe ni borra. */
export interface BorradorEnElFormulario {
  escritor: EscritorDeBorrador<DatosDelBorradorDeGasto>;
  /** El formulario dice acá cómo leer lo que tiene ahora: el escritor lo pide en el momento de escribir. */
  registrar: (leer: () => ContenidoDelBorrador<DatosDelBorradorDeGasto>) => void;
  /** Lo que devolvió `tomar` al tocar «Seguir» (el formulario queda en modo conservador), o `null` si es un gasto nuevo. */
  recuperado: Borrador<DatosDelBorradorDeGasto> | null;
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
 * Registra el contenido vigente y avisa cada cambio al escritor. Al abrir no avisa nada: solo lo que cambia después (así abrir un gasto
 * recuperado no renueva su hora). `leerClaves` se llama recién cuando el escritor escribe.
 */
export function useBorradorEnElFormulario(
  borrador: BorradorEnElFormulario | undefined,
  datos: DatosDelBorradorDeGasto,
  leerClaves: () => ClavesDelBorrador,
): void {
  // De layout: corre antes que el efecto de abajo, así el escritor siempre lee lo del último dibujo. No se des-registra al salir de la
  // pantalla: el último guardado (al desmontarse) todavía tiene que poder leerlo.
  useLayoutEffect(() => {
    borrador?.registrar(() => ({ hayAlgo: hayAlgoEscrito(datos), claves: leerClaves(), datos }));
  });

  const firma = JSON.stringify(datos);
  const anterior = useRef(firma);
  const escritor = borrador?.escritor;
  useEffect(() => {
    if (anterior.current === firma) return;
    anterior.current = firma;
    escritor?.guardarLuego();
  }, [firma, escritor]);
}
