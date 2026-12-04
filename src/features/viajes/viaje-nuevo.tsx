import { useState } from 'react';
import { useNavigate } from 'react-router';

import { useAuth } from '@/features/auth/use-auth';
import { eliminarBorrador, leerBorrador, type PedidoDeBorrador } from '@/features/borrador/borrador-almacen';
import type { ContenidoDelBorrador } from '@/features/borrador/borrador-escritor';
import type { Borrador } from '@/features/borrador/borrador-sobre';
import { useEscritorDeBorrador } from '@/features/borrador/use-escritor-borrador';
import { useTenantId } from '@/features/member/use-tenant-id';
import type { BorradorEnElViaje } from './use-borrador-del-viaje';
import { BORRADOR_DE_VIAJE, type DatosDelBorradorDeViaje } from './viaje-borrador';
import { PreguntaDeBorrador, SalidaDelBorrador, YaEstabaGuardado } from './viaje-borrador-pantallas';
import { cuandoSeAnoto, resumenDelBorrador } from './viaje-borrador-resumen';
import type { SALIDAS } from './viaje-borrador-textos';
import { ViajeFormulario } from './viaje-formulario';
import { searchDelMesDeFecha } from './viajes-filters';

interface ViajeNuevoProps {
  /** `search` de la lista a la que volver ('' o '?mes=...'), ya validado. */
  volver: string;
}

/** Qué ocupa la pantalla. */
type Fase =
  | { tipo: 'pregunta'; borrador: Borrador<DatosDelBorradorDeViaje> }
  | { tipo: 'formulario'; recuperado: Borrador<DatosDelBorradorDeViaje> | null; enfocar: boolean }
  | { tipo: 'ya-estaba'; datos: DatosDelBorradorDeViaje; fecha: string }
  | { tipo: 'salida'; motivo: keyof typeof SALIDAS };

/** Dónde el formulario deja dicho cómo leer lo que tiene: el escritor lo pide recién al escribir. */
function crearRegistro() {
  let leer: (() => ContenidoDelBorrador<DatosDelBorradorDeViaje>) | null = null;
  return {
    registrar(nuevo: () => ContenidoDelBorrador<DatosDelBorradorDeViaje>) {
      leer = nuevo;
    },
    leer: () => leer?.() ?? null,
  };
}

/**
 * «Nuevo viaje» con su borrador (solo el ALTA). Si hay algo sin guardar, primero pregunta [Seguir] [Descartar]; si no, el formulario de
 * siempre. Salir sin elegir lo conserva. Para empezar otra vez (con un escritor nuevo y volviendo a mirar lo guardado) se vuelve a
 * montar todo. Es la misma forma que `GastoNuevo`.
 */
export function ViajeNuevo(props: ViajeNuevoProps) {
  const [vuelta, setVuelta] = useState(0);
  return <SesionDeViajeNuevo key={vuelta} {...props} onReabrir={() => setVuelta((anterior) => anterior + 1)} />;
}

/** Un escritor y lo que pasa con él, desde que se abre la pantalla. */
function SesionDeViajeNuevo({ volver, onReabrir }: ViajeNuevoProps & { onReabrir: () => void }) {
  const navigate = useNavigate();
  const userId = useAuth().user?.id ?? '';
  const tenantId = useTenantId();
  const pedido: PedidoDeBorrador<DatosDelBorradorDeViaje> = { definicion: BORRADOR_DE_VIAJE, userId, transportistaId: tenantId };

  const [registro] = useState(crearRegistro);
  // El escritor avisa en cuanto, al ir a guardar lo escrito, ve que ya no es suyo (nunca por su propio guardado, descarte o cierre).
  const [perdido, setPerdido] = useState(false);
  const escritor = useEscritorDeBorrador<DatosDelBorradorDeViaje>({
    ...pedido,
    leerContenido: registro.leer,
    alPerder: () => setPerdido(true),
  });
  const [fase, setFase] = useState<Fase>(() => {
    const borrador = leerBorrador(pedido);
    return borrador ? { tipo: 'pregunta', borrador } : { tipo: 'formulario', recuperado: null, enfocar: false };
  });

  const rutaDeLaLista = (fecha: string) => `/viajes${searchDelMesDeFecha(fecha)}`;

  /** Desde el aviso de «cambió en otra ventana». Si ya no queda nada guardado (quizás se guardó allá), no se abre en blanco sin decirlo. */
  function reabrir() {
    if (leerBorrador(pedido)) onReabrir();
    else setFase({ tipo: 'salida', motivo: 'no-esta' });
  }

  function seguir(id: string) {
    // Lo que devuelve `tomar` es lo que está guardado AHORA (no lo que se mostró en la pregunta).
    const tomado = escritor.tomar(id);
    if (tomado) setFase({ tipo: 'formulario', recuperado: tomado, enfocar: true });
    else setFase({ tipo: 'salida', motivo: leerBorrador(pedido)?.id === id ? 'no-abierto' : 'no-esta' });
  }

  function descartar(id: string) {
    eliminarBorrador(userId, BORRADOR_DE_VIAJE.tipo, id);
    // Si mientras tanto quedó guardado OTRO (de otra ventana), se pregunta por ese.
    const otro = leerBorrador(pedido);
    setFase(otro && otro.id !== id ? { tipo: 'pregunta', borrador: otro } : { tipo: 'formulario', recuperado: null, enfocar: true });
  }

  switch (fase.tipo) {
    case 'pregunta': {
      const { borrador } = fase;
      return (
        <PreguntaDeBorrador
          key={borrador.id}
          cuando={cuandoSeAnoto(borrador.guardadoEn)}
          resumen={resumenDelBorrador(borrador.datos)}
          rutaDeLaLista={rutaDeLaLista(borrador.datos.fecha)}
          tieneIntentos={() => {
            const vigente = leerBorrador(pedido);
            return borrador.intentadas.length > 0 || (vigente?.id === borrador.id && vigente.intentadas.length > 0);
          }}
          onSeguir={() => seguir(borrador.id)}
          onDescartar={() => descartar(borrador.id)}
        />
      );
    }
    case 'ya-estaba':
      return (
        <YaEstabaGuardado
          resumen={resumenDelBorrador(fase.datos)}
          rutaDeLaLista={rutaDeLaLista(fase.fecha)}
          onEntendido={() => {
            // Reconocido: se quita el borrador (si el id guardado sigue siendo el suyo).
            escritor.exito();
            navigate(rutaDeLaLista(fase.fecha), { replace: true });
          }}
        />
      );
    case 'salida':
      return <SalidaDelBorrador motivo={fase.motivo} rutaDeLaLista={`/viajes${volver}`} onContinuar={onReabrir} />;
    case 'formulario':
      return (
        <ViajeFormulario
          volver={volver}
          borrador={
            {
              escritor,
              registrar: registro.registrar,
              recuperado: fase.recuperado,
              enfocarAlAbrir: fase.enfocar,
              hayBorradorGuardado: () => leerBorrador(pedido) !== null,
              perdido,
              onReabrir: reabrir,
              alResolver: (resolucion) =>
                setFase(
                  resolucion.tipo === 'ya-estaba'
                    ? { tipo: 'ya-estaba', datos: resolucion.datos, fecha: resolucion.fecha }
                    : { tipo: 'salida', motivo: resolucion.motivo },
                ),
            } satisfies BorradorEnElViaje
          }
        />
      );
  }
}
