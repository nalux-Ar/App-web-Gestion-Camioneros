import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Link } from 'react-router';

import { Button } from '@/components/ui/button';
import {
  AVISO_AL_DESCARTAR,
  CAMBIO_EN_OTRA_VENTANA,
  CANCELAR_DESCARTAR,
  CONFIRMAR_DESCARTAR,
  DESCARTAR,
  ENTENDIDO,
  LO_QUE_ANOTASTE,
  LO_QUE_HABIAS_ANOTADO,
  PUEDE_TENER_DATOS_ANTERIORES,
  SALIDAS,
  SEGUIR,
  SIN_MONTOS,
  SI_FALTA_ALGUNO,
  SI_NO_ES_EL_MISMO,
  TITULO_YA_ESTABA,
  TOTAL_ANOTADO,
  VER_MIS_GASTOS,
  VOLVER_A_ABRIR,
  tituloDeLaPregunta,
} from './gasto-borrador-textos';
import type { ResumenDeLoAnotado } from './gasto-borrador-resumen';

/** Lo que «Nuevo gasto» muestra por el borrador: las pantallas que van EN LUGAR del formulario y el aviso que va dentro de él. */

/** Botones de texto largo: 56 px como mínimo y, a 360 px, se parten en líneas en vez de salirse. */
const BOTON = 'h-auto min-h-14 w-full whitespace-normal py-2 text-center';

/** El marco: un título que toma el foco al aparecer (así el lector de pantalla lo lee y se ve desde arriba). */
function Pantalla({ titulo, children }: { titulo: string; children: ReactNode }) {
  const tituloId = useId();
  const tituloRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    tituloRef.current?.focus();
  }, []);
  return (
    <section aria-labelledby={tituloId} className="space-y-4 rounded-lg border border-border bg-card p-4">
      <h2
        ref={tituloRef}
        id={tituloId}
        tabIndex={-1}
        className="break-words rounded-sm text-xl font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {titulo}
      </h2>
      {children}
    </section>
  );
}

function Resumen({ rotulo, resumen }: { rotulo: string; resumen: ResumenDeLoAnotado }) {
  if (resumen.lineas.length === 0) return <p className="text-base">{SIN_MONTOS}</p>;
  return (
    <div className="space-y-2 text-base">
      <p className="font-medium">{rotulo}</p>
      <ul className="space-y-1">
        {resumen.lineas.map((linea) => (
          <li key={linea.clave} className="break-words">
            {linea.nombre}: <span className="font-semibold tabular-nums">{linea.monto}</span>
          </li>
        ))}
      </ul>
      {resumen.total !== null ? (
        <p className="border-t border-border pt-2">
          {TOTAL_ANOTADO}: <span className="font-semibold tabular-nums">{resumen.total}</span>
        </p>
      ) : null}
    </div>
  );
}

function VerMisGastos({ to }: { to: string }) {
  return (
    <Button asChild variant="outline" size="lg" className={BOTON}>
      <Link to={to}>{VER_MIS_GASTOS}</Link>
    </Button>
  );
}

interface PreguntaDeBorradorProps {
  /** «de hoy a las 10:32». */
  cuando: string;
  resumen: ResumenDeLoAnotado;
  /** Si lo anotado es de otro viaje (o de ninguno) que el que se estaba mirando. */
  nota: string | null;
  /** La lista de Gastos del mes de lo anotado. */
  rutaDeLaLista: string;
  /** Se pregunta en el momento del toque: otra ventana pudo anotar un intento después de mostrar esto. */
  tieneIntentos: () => boolean;
  onSeguir: () => void;
  onDescartar: () => void;
}

/**
 * «Tienes un gasto sin guardar» [Seguir] [Descartar]. Con un intento de guardado anotado, descartar pide confirmación (el foco pasa a
 * «Cancelar», la opción segura). Mientras se decide no se escribe nada.
 */
export function PreguntaDeBorrador({
  cuando,
  resumen,
  nota,
  rutaDeLaLista,
  tieneIntentos,
  onSeguir,
  onDescartar,
}: PreguntaDeBorradorProps) {
  const [confirmando, setConfirmando] = useState(false);
  const avisoId = useId();
  const cancelarRef = useRef<HTMLButtonElement>(null);
  const descartarRef = useRef<HTMLButtonElement>(null);
  const veniaConfirmando = useRef(false);

  useEffect(() => {
    if (confirmando) cancelarRef.current?.focus();
    else if (veniaConfirmando.current) descartarRef.current?.focus();
    veniaConfirmando.current = confirmando;
  }, [confirmando]);

  return (
    <Pantalla titulo={tituloDeLaPregunta(cuando)}>
      {nota !== null ? <p className="text-base font-medium">{nota}</p> : null}
      <Resumen rotulo={LO_QUE_ANOTASTE} resumen={resumen} />
      {confirmando ? (
        <div role="group" aria-labelledby={avisoId} className="space-y-3">
          <p id={avisoId} className="text-base font-medium">
            {AVISO_AL_DESCARTAR}
          </p>
          <Button type="button" size="lg" className={BOTON} onClick={onDescartar}>
            {CONFIRMAR_DESCARTAR}
          </Button>
          <Button ref={cancelarRef} type="button" size="lg" variant="outline" className={BOTON} onClick={() => setConfirmando(false)}>
            {CANCELAR_DESCARTAR}
          </Button>
          <VerMisGastos to={rutaDeLaLista} />
        </div>
      ) : (
        <div className="space-y-3">
          <Button type="button" size="lg" className={BOTON} onClick={onSeguir}>
            {SEGUIR}
          </Button>
          <Button
            ref={descartarRef}
            type="button"
            size="lg"
            variant="outline"
            className={BOTON}
            onClick={() => (tieneIntentos() ? setConfirmando(true) : onDescartar())}
          >
            {DESCARTAR}
          </Button>
        </div>
      )}
    </Pantalla>
  );
}

interface YaEstabaGuardadoProps {
  resumen: ResumenDeLoAnotado;
  rutaDeLaLista: string;
  /** Recién acá se borra el borrador. */
  onEntendido: () => void;
}

/** Algo de este gasto ya estaba en la base: no se mandó ni se cambió nada. Se muestra lo anotado para que la persona lo compare. */
export function YaEstabaGuardado({ resumen, rutaDeLaLista, onEntendido }: YaEstabaGuardadoProps) {
  return (
    <Pantalla titulo={TITULO_YA_ESTABA}>
      <p className="text-base">{PUEDE_TENER_DATOS_ANTERIORES}</p>
      <Resumen rotulo={LO_QUE_HABIAS_ANOTADO} resumen={resumen} />
      {/* Con varias líneas puede faltar alguna; con una sola, puede que lo anotado ahora sea OTRO gasto. Sin líneas, ninguno. */}
      {resumen.lineas.length >= 2 ? <p className="text-base">{SI_FALTA_ALGUNO}</p> : null}
      {resumen.lineas.length === 1 ? <p className="text-base">{SI_NO_ES_EL_MISMO}</p> : null}
      <div className="space-y-3">
        <VerMisGastos to={rutaDeLaLista} />
        <Button type="button" size="lg" className={BOTON} onClick={onEntendido}>
          {ENTENDIDO}
        </Button>
      </div>
    </Pantalla>
  );
}

/**
 * Va DENTRO del formulario cuando otra ventana tomó o quitó lo guardado: se dice en el momento, sin mover el foco. Queda pegado debajo
 * del encabezado (64 px + 1 de borde) para que se vea aunque se esté escribiendo más abajo; el fondo es opaco porque tapa lo que pasa
 * por detrás.
 */
export function AvisoDeOtraVentana({ onReabrir }: { onReabrir: () => void }) {
  return (
    <div className="sticky top-[calc(4rem+1px)] z-30 bg-background py-1">
      <div role="alert" className="space-y-2 rounded-lg border-2 border-destructive bg-card p-3 text-base">
        <p className="flex items-start gap-2 font-medium">
          <AlertTriangle className="mt-1 size-4 shrink-0 text-destructive" aria-hidden="true" />
          <span className="min-w-0 break-words">{CAMBIO_EN_OTRA_VENTANA}</span>
        </p>
        <Button type="button" size="lg" variant="outline" className={BOTON} onClick={onReabrir}>
          {VOLVER_A_ABRIR}
        </Button>
      </div>
    </div>
  );
}

/** Este formulario ya no puede seguir (o el borrador no se pudo abrir): qué pasó y cómo salir. */
export function SalidaDelBorrador({
  motivo,
  rutaDeLaLista,
  onContinuar,
}: {
  motivo: keyof typeof SALIDAS;
  rutaDeLaLista: string;
  onContinuar: () => void;
}) {
  const { titulo, explicacion, boton, conLista } = SALIDAS[motivo];
  return (
    <Pantalla titulo={titulo}>
      <p className="text-base">{explicacion}</p>
      <div className="space-y-3">
        <Button type="button" size="lg" className={BOTON} onClick={onContinuar}>
          {boton}
        </Button>
        {conLista ? <VerMisGastos to={rutaDeLaLista} /> : null}
      </div>
    </Pantalla>
  );
}
