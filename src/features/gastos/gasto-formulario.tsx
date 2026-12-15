import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useNavigate } from 'react-router';

import { ChoiceGroup } from '@/components/shared/choice-group';
import { ConfirmDelete } from '@/components/shared/confirm-delete';
import { FechaPlegada } from '@/components/shared/fecha-plegada';
import { InlineError } from '@/components/shared/inline-error';
import { MultiChoiceGroup } from '@/components/shared/multi-choice-group';
import { NumberField } from '@/components/shared/number-field';
import { SelectField } from '@/components/shared/select-field';
import { SubmitBar } from '@/components/shared/submit-bar';
import { useSoloLectura } from '@/features/suscripcion/solo-lectura';
import { CamposSoloParaVer, NotaSoloLectura } from '@/features/suscripcion/solo-lectura-ui';
import { TextareaField } from '@/components/shared/textarea-field';
import { Button } from '@/components/ui/button';
import type { CamionDeLista } from '@/features/camiones/camion';
import {
  CAMIONES_SIN_CARGAR_MESSAGE,
  combinarCamiones,
  decidirCamion,
  domIdDelCamion,
  resolverCamion,
  type DecisionCamion,
  type ResolucionCamion,
} from '@/features/camiones/camion-seleccion';
import { CamionSelector } from '@/features/camiones/camion-selector';
import { useCamiones } from '@/features/camiones/use-camiones';
import { estadoDesdeCliente } from '@/features/clientes/cliente-navegacion';
import { useMember } from '@/features/member/use-member';
import { useTenantId } from '@/features/member/use-tenant-id';
import { invalidarResumen } from '@/features/resumen/invalidar-resumen';
import { RECIENTES_LIMIT } from '@/features/viajes/constants';
import { useViajeOpcion, useViajesRecientes } from '@/features/viajes/use-viajes';
import { rutaDelViaje, type DesdeViaje, type DetalleAviso } from '@/features/viajes/viaje-navegacion';
import { etiquetaDeViaje, opcionesDeViaje, type ViajeOpcion } from '@/features/viajes/viaje-opciones';
import { mapDataError, RecordNotFoundError, UserMessageError } from '@/lib/data-errors';
import { todayLocal } from '@/lib/dates';
import { formatMoney } from '@/lib/numbers';
import { charLength } from '@/lib/text';
import { useFechaPlegada } from '@/lib/use-fecha-plegada';
import { useSubmitFeedback } from '@/lib/use-submit-feedback';
import {
  categoriasParaElegir,
  isCombustible,
  isGastosVarios,
  nombreParaMostrar,
  sortCategorias,
  type Categoria,
} from './categorias';
import {
  DESCRIPCION_COUNTER_FROM,
  ELIMINAR_GASTO_CONTEXT,
  GUARDAR_GASTO_CONTEXT,
  MAX_DESCRIPCION,
  MAX_GASTOS_POR_CARGA,
  METODO_PAGO_LABELS,
  MIN_FECHA,
  METODO_PAGO_ORDER,
  type GastoAviso,
} from './constants';
import { EmpezarDeNuevo } from './empezar-de-nuevo';
import {
  bloqueoDeLasIntentadas,
  cargaDesdeDatos,
  clavesParaConsultar,
  datosDelBorrador,
  huboIntentoDeVarios,
  type BloqueoDeCategorias,
} from './gasto-borrador';
import { anotarIntento, consultarYaGuardados, type Freno } from './gasto-borrador-envio';
import { AvisoDeOtraVentana } from './gasto-borrador-pantallas';
import {
  avisosDeLoQuitado,
  categoriaDisponible,
  faltaAlgo,
  quitarCategorias,
  referenciasQueFaltan,
  sumarAvisos,
  type ReferenciasQueFaltan,
} from './gasto-borrador-referencias';
import {
  GASTO_RECUPERADO,
  NO_PUDIMOS_REVISAR_CATEGORIAS,
  NO_PUDIMOS_REVISAR_AL_EMPEZAR,
  NO_PUDIMOS_REVISAR_EL_VIAJE,
  NO_SE_ENVIO_REVISA,
  REINTENTA_O_QUITA_EL_VIAJE,
  REVISANDO_AL_EMPEZAR,
  REVISANDO_EL_VIAJE,
  VIAJE_SIN_REVISAR_OPCION,
} from './gasto-borrador-textos';
import {
  claveDeCategoria,
  clavesDelEnvio,
  envioConClaves,
  nuevoEnvio,
  reiniciarEnvio,
  type EnvioDeLaCarga,
} from './gasto-envio';
import {
  emptyGastoValues,
  previewPrecioPorLitro,
  validateGastoForm,
  valuesFromGasto,
  type GastoFormValues,
  type TanqueLlenoChoice,
} from './gasto-form';
import { validateLoteDeGastos, type BloqueDeGasto } from './gasto-lote';
import { LoteDeGastosDistintoError } from './gasto-lote-errores';
import type { GastoParaGuardar } from './gasto-lote-save';
import { GUARDAR_LOTE_CONTEXT } from './gasto-lote-textos';
import { GastoNoEncontrado } from './gasto-no-encontrado';
import {
  AYUDA_EN_QUE_GASTASTE,
  ETIQUETA_DESCRIPCION,
  ETIQUETA_EN_QUE_GASTASTE,
  etiquetaDeNota,
  hayDatosEnElPliegue,
  textoDelPliegue,
} from './gasto-pliegue';
import { textoPreguntaEliminar } from './gasto-textos';
import {
  SIN_ERRORES,
  erroresDelLote,
  erroresDeUnGasto,
  primerErrorVisual,
  sinErrorCompartido,
  sinErrorDeCategoria,
  sinErrorDelBloque,
  sinErroresDeBloques,
  type ErroresDeCarga,
  type PuestoDeCampo,
} from './gasto-varios-errores';
import {
  CARGA_VACIA,
  SIN_CATEGORIA,
  alternarCategoria,
  bloqueDe,
  cambiarCampo,
  cargaConUna,
  elegirUnica,
  type CampoDelBloque,
  type CamposDelBloque,
  type CargaDeGastos,
} from './gasto-varios-estado';
import {
  AVISO_CATEGORIA_CAMBIABLE,
  AVISO_CATEGORIAS_FIJAS,
  AVISO_TOPE_DE_CATEGORIAS,
  AYUDA_VARIAS_CATEGORIAS,
  LEYENDA_COMO_PAGASTE,
  TITULO_COMO_PAGASTE,
  TITULO_DATOS_DEL_COMBUSTIBLE,
  anuncioDeGastos,
  botonGuardarGastos,
  etiquetaMetodoDePago,
} from './gasto-varios-textos';
import { buscarGastosPorClaves, type GastoDetalle } from './gastos-api';
import { searchDelMesDeFecha } from './gastos-filters';
import { gastosKeys } from './gastos-keys';
import { useBorradorEnElFormulario, type BorradorEnElFormulario } from './use-borrador-en-el-formulario';
import { useActualizarGasto, useCrearGasto, useCrearGastos, useEliminarGasto } from './use-gasto-mutations';
import { useCategorias } from './use-gastos';

/** Los ids base de los campos en el DOM: a dónde va el foco cuando falla la validación. */
const IDS = {
  categoria: 'gasto-categoria', // el grupo; la primera opción es `gasto-categoria-0`
  descripcion: 'gasto-descripcion',
  monto: 'gasto-monto',
  // Prefijo: el control real depende de la decisión (botones `gasto-camion-0`, lista `gasto-camion` o bloque
  // `gasto-camion-bloque`; la línea "Camión: …" es `gasto-camion-linea` y nunca recibe el foco de un error); ver
  // `domIdDelCamion`.
  camion: 'gasto-camion',
  litros: 'gasto-litros',
  km: 'gasto-km',
  tanque: 'gasto-tanque', // el grupo; la primera opción es `gasto-tanque-0`
  fecha: 'gasto-fecha',
  viaje: 'gasto-viaje',
  pliegue: 'gasto-pliegue', // la región de «Agregar nota o viaje»: SIEMPRE está en la página (oculta mientras está plegada)
  metodo: 'gasto-metodo', // el grupo de 4 botones; la primera opción es `gasto-metodo-0`
  recuperado: 'gasto-recuperado', // el aviso de un gasto recuperado de un borrador
  reinicio: 'gasto-reinicio', // lo que pasa al revisar antes de «Empezar de nuevo»
} as const;

/**
 * Los ids de los campos de UN bloque. Con una sola categoría (o ninguna, o editando) son los de siempre; con varias llevan al final el
 * id de su categoría, para que no se repitan entre bloques. La fecha y el viaje no son de ningún bloque: nunca llevan sufijo.
 */
function idsDelBloque(categoriaId: string | null) {
  const sufijo = categoriaId === null ? '' : `-${categoriaId}`;
  return {
    descripcion: `${IDS.descripcion}${sufijo}`,
    monto: `${IDS.monto}${sufijo}`,
    camion: `${IDS.camion}${sufijo}`,
    litros: `${IDS.litros}${sufijo}`,
    km: `${IDS.km}${sufijo}`,
    tanque: `${IDS.tanque}${sufijo}`,
    metodo: `${IDS.metodo}${sufijo}`,
    titulo: `gasto-bloque${sufijo}`,
  };
}

/** El id del DOM del control al que va el foco de un error. Con varios bloques cada campo lleva el sufijo de su bloque. */
function idDelPuesto(puesto: PuestoDeCampo, conSufijo: boolean, decision: DecisionCamion | null): string {
  if (puesto.clave === null) {
    if (puesto.campo === 'fecha') return IDS.fecha;
    if (puesto.campo === 'viajeId') return IDS.viaje;
    return `${IDS.categoria}-0`;
  }
  const ids = idsDelBloque(conSufijo ? puesto.clave : null);
  switch (puesto.campo) {
    case 'descripcion':
      return ids.descripcion;
    case 'monto':
      return ids.monto;
    case 'camionId':
      // El camión no tiene un único control: el foco va al que se está mostrando (botón, lista o bloque).
      return domIdDelCamion(ids.camion, decision);
    case 'litros':
      return ids.litros;
    case 'kmOdometro':
      return ids.km;
    case 'tanqueLleno':
      return `${ids.tanque}-0`; // la primera opción del grupo
    case 'metodoPago':
      return `${ids.metodo}-0`; // el primer botón del grupo
    default:
      return `${IDS.categoria}-0`;
  }
}

const METODO_PAGO_OPTIONS = METODO_PAGO_ORDER.map((value) => ({ value, label: METODO_PAGO_LABELS[value] }));

const TANQUE_OPTIONS: ReadonlyArray<{ value: TanqueLlenoChoice; label: string }> = [
  { value: 'si', label: 'Sí' },
  { value: 'no', label: 'No' },
  { value: '', label: 'No sé' },
];

type ResultadoGuardado = 'listo' | 'no-encontrado';

/** Un ALTA ya validado y listo para mandar, o cómo mostrar lo que no valida. */
type AltaPreparada =
  | { ok: false; mostrar: () => void }
  | {
      ok: true;
      /** Las claves que realmente se van a mandar. */
      claves: string[];
      fecha: string;
      viajeId: string | null;
      cantidad: number;
      deVarios: boolean;
      /** Manda; `true` = la base dijo que ya existía y NO se tocó nada (solo en un gasto recuperado). */
      mandar: () => Promise<boolean>;
    };

type AltaLista = Extract<AltaPreparada, { ok: true }>;

/** Cómo terminó el intento de un ALTA que no tiró error. */
type Desenlace =
  | Freno
  | { tipo: 'listo'; alta: AltaLista }
  /** Se quitó algo que ya no existe: la persona revisa antes de volver a guardar. */
  | { tipo: 'revisar' }
  | { tipo: 'invalido'; mostrar: () => void };

/** Lo que el guardado de un recuperado necesita saber de lo último que se dibujó. */
interface RevisionDelRecuperado {
  /** Quita lo que ya no existe y lo avisa; `false` = no había nada que quitar. */
  quitar: () => boolean;
  categoriasSinConfirmar: boolean;
  viajeEnRevision: boolean;
  /** El alta armada con lo que se ve ahora (`null` = no hay qué validar). */
  preparar: () => AltaPreparada | null;
}

const errorDelViajeEnRevision = () => new UserMessageError(REVISANDO_EL_VIAJE, { retryable: true });

/** Lo del combustible: solo existe un bloque de Combustible, así que esto es de TODA la carga y se conserva si se cambia de categoría y se vuelve. */
interface DatosDeCombustible {
  /** El camión elegido EN PANTALLA ('' = no se tocó: vale el precompletado de la decisión, si lo hay). */
  camionId: string;
  litros: string;
  kmOdometro: string;
  tanqueLleno: TanqueLlenoChoice;
}

interface GastoFormularioProps {
  /** Todas las categorías (activas e inactivas). */
  categorias: readonly Categoria[];
  /** Si viene, se EDITA ese gasto; si no, se crea uno nuevo. */
  gasto?: GastoDetalle;
  /** `search` de la lista a la que volver ('' o '?mes=...&categoria=...'), ya validado. */
  volver: string;
  /**
   * Solo si el gasto se abrió desde el detalle de un viaje (ya validado, ver `leerDesdeViaje`): al guardar y al
   * borrar se vuelve a ESE viaje en vez de a la lista de gastos.
   */
  desdeViaje?: DesdeViaje | null;
  /** El viaje que llegó preseleccionado por `?viaje=` (ya consultado y existente). Solo en el alta. */
  viajePreseleccionado?: ViajeOpcion | null;
  /** El borrador del ALTA (ver `GastoNuevo`). Al editar se ignora. */
  borrador?: BorradorEnElFormulario;
}

/**
 * Formulario de gasto (alta y edición, el mismo componente).
 *
 * Alta con VARIAS categorías (cargar varios gastos de una vez): la categoría son casillas, se puede marcar más de una y cada una es un
 * BLOQUE con su monto, su descripción y su método de pago (y, en Combustible, el camión, los litros, los km y el tanque lleno). La
 * fecha y el viaje son uno solo para toda la carga. Con UNA categoría marcada (o ninguna) la pantalla es la de siempre: mismo orden,
 * mismos textos, mismos ids y el mismo guardado de UN gasto (`useCrearGasto`); con dos o más se guardan todos juntos en UN solo pedido
 * (`useCrearGastos`: quedan todos o ninguno), cada uno con su propia clave de idempotencia. La edición sigue siendo de UNA categoría.
 *
 * Orden en pantalla: categoría, monto (y el recuadro de Combustible), «¿Cómo pagaste?», fecha y el pliegue «Agregar nota o viaje» (la
 * nota y el viaje). Con varias categorías: los bloques, el grupo «¿Cómo pagaste cada gasto?» y después la fecha y el pliegue compartidos
 * (una nota por categoría y el viaje). La descripción de «Gastos varios» es obligatoria y NO se pliega: «¿En qué gastaste?», arriba,
 * debajo de la categoría. La fecha va plegada («Fecha: hoy» con «Cambiar»): el campo aparece al tocar «Cambiar» o ante un error de la
 * fecha. El pliegue de nota y viaje se ve abierto desde el principio si ya hay algo adentro (un gasto con nota o viaje, un viaje que llega
 * elegido) o se abre con el botón o ante un error de la nota o del viaje. Lo abierto queda abierto. El foco al primer error sigue ese
 * mismo orden (`camposEnOrdenVisual`).
 *
 * Resiliencia (patrón de src/lib/use-submit-feedback.ts):
 *  - El estado de los campos vive acá, en memoria, y NO se limpia si el guardado falla.
 *  - "Reintentar" reenvía el formulario con los mismos valores. En el ALTA el INSERT es
 *    idempotente: un `client_ref` generado al abrir el formulario (uno por categoría si son varias), igual en cada reintento
 *    (ver `crearGasto` y `crearGastos`), así que un reintento tras una respuesta perdida no duplica el gasto.
 *  - Tras guardar, la pantalla queda bloqueada ("Guardando…") hasta que se navega a la lista.
 *  - Tras un intento de guardar VARIOS gastos que NO terminó bien (sin señal, un error), las categorías marcadas quedan FIJAS: si se
 *    pudiera destildar una después, un gasto que sí llegó a guardarse quedaría escondido. Tras un intento de UN gasto se puede CAMBIAR
 *    la categoría (como siempre: el reintento usa la misma clave y `crearGasto` corrige lo ya mandado con un UPDATE, sin duplicar), pero
 *    no sumar otra. Lo escrito se puede seguir corrigiendo y reintentar; la salida para sumar categorías, o en un callejón sin salida,
 *    es "Empezar de nuevo" (claves nuevas y lo mandado olvidado, SIEMPRE juntos: ver `gasto-envio.ts`).
 *
 * Viaje (opcional): el selector ofrece "Sin viaje" y los viajes más recientes (ver `opcionesDeViaje`), y siempre
 * incluye el viaje ya vinculado al gasto que se edita y el preseleccionado. Si la lista no carga, el error con
 * "Reintentar" va junto al campo y NO bloquea el guardado ni toca nada de lo tipeado.
 *
 * Combustible: con la categoría Combustible aparecen el camión, los litros, el km del odómetro y el tanque lleno;
 * el precio por litro NO se tipea, se calcula (monto ÷ litros). Si se cambia a otra categoría,
 * esos campos desaparecen y al guardar se mandan en NULL (también en el UPDATE).
 *
 * Camión (solo Combustible: con litros hace falta camión; ver `decidirCamion`): si el gasto va en un viaje con camión, va
 * ESE camión, bloqueado y visible; si no, con uno solo activo se asigna solo y se muestra ("Camión: AB 123 CD", sin
 * control); con dos o más, una carga NUEVA llega precompletada con el camión activo de la persona (si es válido) y una
 * EDITADA con el que ya tenía: se ve la línea con "Cambiar" (cambia solo esta carga, nunca el camión activo); sin
 * precompletado se elige con un toque; y sin ninguno activo se carga uno ahí mismo ("+ Nuevo camión", solo el
 * administrador). Un gasto que ya tenía un camión archivado lo conserva. Si la lista de camiones no carga, la carga de
 * combustible no se guarda. Al pasar a "Sin viaje" queda elegido el camión del viaje que tenía (B3 de la auditoría de la
 * 5b: va como valor del formulario, así que gana sobre el precompletado). Con varias categorías, al validar va SIEMPRE el camión ya
 * resuelto del bloque de Combustible: sin él, la carga iría sin camión.
 *
 * Borrador (solo el ALTA, ver `GastoNuevo` y `src/features/borrador/`): lo escrito se va guardando en el teléfono; justo antes de enviar
 * se anotan las claves que se mandan. Un gasto RECUPERADO de un borrador queda en modo conservador toda la vida del formulario: antes de
 * enviar se consulta por TODAS sus claves, nunca se actualiza lo ya guardado y, si algo ya existe, no se manda nada y se avisa. Lo que
 * ya no existe (categoría, viaje, camión) se quita solo con confirmación (y, si ya hubo un intento, recién después de consultar); las
 * claves no se pierden mientras viva el formulario. Lo que se manda es lo que se ve: mientras trabaja, los campos quedan apagados y el
 * alta se arma recién después de revisar; con el viaje todavía en revisión no se manda. «Empezar de nuevo» consulta antes, en un gasto
 * nuevo y en uno recuperado: si algo ya está guardado lo dice, si no puede consultar no cambia nada, y si no hay nada reinicia y sigue
 * preguntando por las claves de antes (sin mandarlas). En un gasto nuevo eso significa que, tras reiniciar, cada guardado consulta
 * ANTES esas claves de antes (y solo esas), por si un pedido viejo llegó tarde. Si otra ventana tomó el borrador, se avisa en cuanto se
 * nota (durante un envío, al terminar) y desde acá no se vuelve a enviar.
 */
export function GastoFormulario({
  categorias,
  gasto,
  volver,
  desdeViaje = null,
  viajePreseleccionado = null,
  borrador,
}: GastoFormularioProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const tenantId = useTenantId();
  const editando = gasto !== undefined;
  // Cuenta «solo para mirar» y un gasto ya cargado: esta pantalla es la única forma de VER el gasto. Se muestra en modo lectura (todo apagado,
  // sin «Guardar» ni «Eliminar»). El alta nunca llega acá en solo lectura (el router la reemplaza por un panel).
  const soloVer = useSoloLectura() && editando;
  const delBorrador = editando ? undefined : borrador;
  // Fijo mientras viva el formulario: de acá salen lo que se muestra, las claves y el modo conservador.
  const [recuperado] = useState(() => delBorrador?.recuperado ?? null);

  // Lo que se escribe, repartido según de quién es: lo de cada categoría (`carga`), lo de toda la carga (fecha y viaje) y lo del
  // combustible. Los valores de partida son los de siempre (`valuesFromGasto` al editar, `emptyGastoValues` en un alta) o, en un gasto
  // recuperado, los del borrador.
  const [valoresIniciales] = useState<GastoFormValues>(() => {
    if (gasto) return valuesFromGasto(gasto);
    if (recuperado === null) return emptyGastoValues(todayLocal(), viajePreseleccionado?.id ?? '');
    const { fecha, viajeId, combustible } = recuperado.datos;
    return { ...emptyGastoValues(fecha, viajeId), ...combustible };
  });
  const [carga, setCarga] = useState<CargaDeGastos>(() => {
    if (recuperado !== null) return cargaDesdeDatos(recuperado.datos);
    return gasto
      ? cargaConUna(valoresIniciales.categoriaId, {
          monto: valoresIniciales.monto,
          descripcion: valoresIniciales.descripcion,
          metodoPago: valoresIniciales.metodoPago,
        })
      : CARGA_VACIA;
  });
  const [fecha, setFecha] = useState(valoresIniciales.fecha);
  // ¿La persona eligió la fecha o el viaje? Lo que viene puesto de entrada no cuenta como algo escrito (no genera borrador).
  const [eligio, setEligio] = useState(() => ({
    fecha: recuperado?.datos.eligioFecha ?? false,
    viaje: recuperado?.datos.eligioViaje ?? false,
  }));
  // El pliegue «Agregar nota o viaje» (la nota de cada categoría común y el viaje). `pliegueAbierto` = ya se abrió: con el botón, por un
  // error o porque en algún momento hubo algo adentro (más abajo). Una vez abierto queda abierto, como la fecha.
  const [pliegueAbierto, setPliegueAbierto] = useState(false);
  const [viajeId, setViajeId] = useState(valoresIniciales.viajeId);
  const [combustible, setCombustible] = useState<DatosDeCombustible>({
    camionId: valoresIniciales.camionId,
    litros: valoresIniciales.litros,
    kmOdometro: valoresIniciales.kmOdometro,
    tanqueLleno: valoresIniciales.tanqueLleno,
  });
  const [errores, setErrores] = useState<ErroresDeCarga>(SIN_ERRORES);
  // La fecha va plegada («Fecha: hoy» y «Cambiar»): el campo se despliega al tocar «Cambiar» o ante un error de la fecha, y una vez
  // abierto queda abierto (aunque se corrija el error o se vuelva a hoy); una fecha que no se entiende arranca abierta (ver
  // `useFechaPlegada`, la misma regla en «Nuevo viaje»).
  const fechaPlegada = useFechaPlegada(valoresIniciales.fecha, errores.compartidos.fecha);
  // El id del DOM al que llevar el foco, ya resuelto (depende de lo que se ve): se pide con un contador nuevo cada vez. Si el
  // formulario reemplazó a la pregunta del borrador, arranca con el foco (el aviso del recuperado o la primera categoría).
  const [focusRequest, setFocusRequest] = useState<{ domId: string; n: number } | null>(() =>
    delBorrador?.enfocarAlAbrir === true ? { domId: recuperado ? IDS.recuperado : `${IDS.categoria}-0`, n: 1 } : null,
  );
  const [gone, setGone] = useState(false);
  // Lo que se le avisó a la persona de un gasto recuperado (lo que se quitó porque ya no existe).
  const [avisos, setAvisos] = useState<readonly string[]>([]);

  // Lo ya mandado a la base y las claves de idempotencia del ALTA (la del gasto único y una por categoría), siempre juntos: ver
  // `gasto-envio.ts`. Se crea la primera vez que hace falta (en un recuperado, con las claves del borrador) y se REEMPLAZA entero
  // (`reiniciarEnvio`) tras guardar bien y en "Empezar de nuevo": nunca se vacía una parte sin la otra. La clave de cada categoría se
  // crea al marcarla, así el borrador ya la tiene. Solo se toca en manejadores de eventos y al guardar el borrador, nunca al dibujar.
  const envioRef = useRef<EnvioDeLaCarga | null>(null);
  function envio(): EnvioDeLaCarga {
    envioRef.current ??= recuperado ? envioConClaves(recuperado.claves) : nuevoEnvio();
    return envioRef.current;
  }

  // Un intento de guardar empezó y NO terminó bien (cualquier error): las categorías quedan limitadas hasta "Empezar de nuevo".
  // Qué se limita depende de qué intento fue:
  //  - 'una': el intento fue de UN gasto. Su clave es una sola y `crearGasto` corrige lo ya mandado con un UPDATE por clave, así que
  //    se puede CAMBIAR la categoría (desmarcar y marcar otra) y reintentar sin duplicar. Lo que no se puede es sumar una segunda:
  //    pasaría al camino de varios, con otras claves, y el gasto del intento anterior (que pudo guardarse) quedaría escondido.
  //  - 'varias': el intento fue el de varios. Las categorías quedan totalmente fijas.
  // En un gasto recuperado sale de las claves ya intentadas que traía el borrador.
  const [bloqueo, setBloqueo] = useState<BloqueoDeCategorias>(() =>
    recuperado ? bloqueoDeLasIntentadas(recuperado.claves.porCategoria, recuperado.intentadas) : null,
  );
  // Además, lo que falló no se arregla reintentando (el intento anterior fue con otras categorías, o uno de los gastos ya guardados
  // ya no está): guardar de nuevo daría lo mismo y la única salida es "Empezar de nuevo".
  const [sinSalida, setSinSalida] = useState(false);

  // «Empezar de nuevo» consulta antes de olvidar nada, en un gasto nuevo y en uno recuperado (ver `revisarYReiniciar`). El ref es el
  // candado: un segundo toque o un envío forzado pueden entrar antes de que React repinte.
  const [revisandoReinicio, setRevisandoReinicio] = useState(false);
  const [falloElReinicio, setFalloElReinicio] = useState(false);
  const reinicioEnCursoRef = useRef(false);
  // Las claves que un «Empezar de nuevo» dejó atrás: se siguen CONSULTANDO mientras viva el formulario (un envío viejo puede llegar
  // tarde) y no se mandan nunca. En un recuperado entran en cada consulta; en un gasto nuevo se consultan solas antes de mandar.
  const clavesDejadasRef = useRef<readonly string[]>([]);

  // ¿Sigue montada la pantalla? Si el usuario se va (o se cierra la sesión) mientras la escritura está en
  // vuelo, al llegar la respuesta NO se navega: lo arrastraría a Gastos desde donde esté. La invalidación de
  // las queries sí se hace igual (en `onSuccess`, con el tenantId capturado al empezar). Se pone en true en
  // el setup del efecto (no solo en el valor inicial) porque StrictMode monta, desmonta y vuelve a montar.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const crear = useCrearGasto();
  const crearVarios = useCrearGastos();
  const actualizar = useActualizarGasto();
  const eliminar = useEliminarGasto();

  // Qué categorías están marcadas y cómo se ve la pantalla: con 0 o 1 es la de siempre (UN juego de campos, `claveUnica`); con 2 o más
  // (solo en el alta) hay un bloque por categoría. Los bloques van en el orden de la lista de categorías, no en el de los toques.
  const cantidad = carga.elegidas.length;
  const varias = !editando && cantidad >= 2;
  const claveUnica = cantidad === 1 ? carga.elegidas[0]! : SIN_CATEGORIA;
  const categoriasEnOrden = useMemo(() => sortCategorias(categorias), [categorias]);
  const categoriasElegidas = useMemo(
    () => categoriasEnOrden.filter((categoria) => carga.elegidas.includes(categoria.id)),
    [categoriasEnOrden, carga.elegidas],
  );
  const categoriaUnica = categorias.find((categoria) => categoria.id === claveUnica);

  // «Gastos varios»: su descripción es obligatoria y va SIEMPRE a la vista, arriba («¿En qué gastaste?»). La de las demás categorías (o la
  // de ninguna marcada) es una nota opcional que va en el pliegue «Agregar nota o viaje», junto con el viaje. Estas son las claves de cada uno.
  const clavesDeVarios = varias
    ? categoriasElegidas.filter((categoria) => isGastosVarios(categoria)).map((categoria) => categoria.id)
    : isGastosVarios(categoriaUnica)
      ? [claveUnica]
      : [];
  const clavesConNota = varias
    ? categoriasElegidas.filter((categoria) => !isGastosVarios(categoria)).map((categoria) => categoria.id)
    : isGastosVarios(categoriaUnica)
      ? []
      : [claveUnica];
  // El pliegue se ve abierto si ya se abrió O si tiene algo adentro (derivado de lo escrito y del viaje: un pliegue cerrado no puede
  // esconder datos, ni al editar, ni al llegar desde un viaje, ni cuando una nota pasa a otra categoría).
  const hayDatosAdentro = hayDatosEnElPliegue({ viajeId, notas: clavesConNota.map((clave) => bloqueDe(carga, clave).descripcion) });
  const pliegueVisible = pliegueAbierto || hayDatosAdentro || soloVer;
  // Lo que se vio abierto queda abierto: se recuerda acá, en un solo lugar, para que no se pliegue bajo el dedo al borrar la nota, al
  // elegir «Sin viaje» o al cambiar de categoría. Es un ajuste de estado durante el render (condicional: React vuelve a dibujar antes de
  // pintar), así no depende de que cada campo o manejador se acuerde de hacerlo.
  if (pliegueVisible && !pliegueAbierto) setPliegueAbierto(true);

  // Con `run` de una vez: el contexto de errores es el de UN gasto o el de varios (que además sabe de "las categorías de antes").
  const { run, release, pending, lento, error, retryable, clearError } = useSubmitFeedback({
    context: varias ? GUARDAR_LOTE_CONTEXT : GUARDAR_GASTO_CONTEXT,
  });
  // Guardando, o revisando antes de «Empezar de nuevo».
  const ocupado = pending || revisandoReinicio;
  // En un recuperado lo que se manda tiene que ser lo que se ve: mientras trabaja, los campos no se pueden tocar.
  const camposApagados = recuperado !== null && ocupado;

  // Viajes que se pueden elegir: los recientes + los que tienen que estar sí o sí (el vinculado al gasto, el preseleccionado
  // y el que se acaba de elegir, para que una actualización de la lista no le saque la opción al valor elegido).
  const viajesQuery = useViajesRecientes();
  const [viajeElegido, setViajeElegido] = useState<ViajeOpcion | null>(null);
  const recientes = viajesQuery.data;
  const vinculado = gasto?.viajes ?? null;
  // El viaje de un gasto recuperado se pide por id: puede no estar entre los recientes, o ya no existir.
  const idDelViajeRecuperado = recuperado !== null && recuperado.datos.viajeId !== '' ? recuperado.datos.viajeId : null;
  const viajeDelBorrador = useViajeOpcion(idDelViajeRecuperado);
  const viajeRecuperado = viajeDelBorrador.data;
  const viajes = useMemo(
    () =>
      opcionesDeViaje({ recientes: recientes ?? [], fijos: [vinculado, viajePreseleccionado, viajeElegido, viajeRecuperado] }),
    [recientes, vinculado, viajePreseleccionado, viajeElegido, viajeRecuperado],
  );
  const today = todayLocal();
  const opcionesViaje = useMemo(
    () => viajes.map((viaje) => ({ value: viaje.id, label: etiquetaDeViaje(viaje, today) })),
    [viajes, today],
  );

  // Solo existe UN bloque de Combustible (una categoría, una vez por carga): `idCombustible` es la clave de sus errores.
  const categoriaCombustible = categoriasElegidas.find((categoria) => isCombustible(categoria));
  const fuel = categoriaCombustible !== undefined;
  const idCombustible = categoriaCombustible?.id ?? null;

  // Camión de la carga de combustible: la lista de camiones (en caché) + los cargados o reactivados acá mismo, que la lista
  // todavía no trae (se refresca en segundo plano). El camión del viaje elegido manda (la base exige que coincidan).
  const { member } = useMember();
  // `fresca`: se vuelve a pedir al abrir el formulario (si no, una lista vieja con 1 solo camión asignaría ese sin mostrar el selector).
  const camionesQuery = useCamiones({ fresca: true });
  // Cada camión cargado o reactivado acá, con el momento de la lista que se tenía al hacerlo (`dataUpdatedAt`): en cuanto la
  // lista se vuelve a leer, ella manda (ver `combinarCamiones`).
  const [camionesCreados, setCamionesCreados] = useState<Array<{ camion: CamionDeLista; listaAl: number }>>([]);
  const [mensajeCamion, setMensajeCamion] = useState<string | null>(null);
  const camionesCargados = camionesQuery.data?.items;
  const listaAl = camionesQuery.dataUpdatedAt;
  const camiones = useMemo(
    () =>
      camionesCargados
        ? combinarCamiones(
            camionesCargados,
            camionesCreados.filter((creado) => creado.listaAl >= listaAl).map((creado) => creado.camion),
          )
        : null,
    [camionesCargados, camionesCreados, listaAl],
  );
  const viajeElegidoOpcion = viajeId === '' ? null : (viajes.find((viaje) => viaje.id === viajeId) ?? null);
  const camionDelViaje = viajeElegidoOpcion?.camion_id ?? null;
  // El viaje de un recuperado sigue elegido pero no está en la lista: se está pidiendo, su pedido falló, o ya se sabe que no existe y
  // todavía no se quitó (con intentos, se quita recién después de consultar).
  const viajeSinResolver = idDelViajeRecuperado !== null && viajeId === idDelViajeRecuperado && viajeElegidoOpcion === null;
  // El viaje de un recuperado que todavía se está pidiendo: no está entre las opciones y no se sabe si existe. Así no se puede validar
  // (daría «Elige un viaje de la lista», y faltaría su camión) ni mandar.
  const viajeEnRevision = viajeSinResolver && (viajeDelBorrador.isPending || viajeDelBorrador.isFetching);
  // SOLO para el selector (la validación y el envío siguen mirando `viajes`): sin esta opción se vería «Sin viaje» con el viaje todavía
  // elegido, y no habría cómo quitarlo.
  const opcionesDelSelector = viajeSinResolver ? [{ value: viajeId, label: VIAJE_SIN_REVISAR_OPCION }, ...opcionesViaje] : opcionesViaje;
  // El error del viaje tal como se ve (su único motivo es «no está en la lista»). En el viaje recuperado: si ya llegó, quedó viejo; si se
  // está volviendo a pedir, no se dice nada; si el pedido falló, se dice eso.
  let errorDelViaje = errores.compartidos.viajeId;
  if (errorDelViaje !== undefined && viajeId === idDelViajeRecuperado) {
    if (!viajeSinResolver || viajeDelBorrador.isPending) errorDelViaje = undefined;
    else if (viajeDelBorrador.isError) errorDelViaje = REINTENTA_O_QUITA_EL_VIAJE;
  }
  // El camión activo de la persona (Etapa 5c) precompleta solo una carga NUEVA; `decidirCamion` lo valida contra la lista.
  const decisionCamion =
    fuel && camiones
      ? decidirCamion({
          camiones,
          original: gasto?.camion_id ?? null,
          camionDelViaje,
          contexto: 'combustible',
          modo: editando ? 'edicion' : 'nuevo',
          camionActivoId: member?.camionActivoId ?? null,
        })
      : null;
  const resolucionCamion: ResolucionCamion = !fuel
    ? { ok: true, camionId: null }
    : decisionCamion
      ? resolverCamion(decisionCamion, combustible.camionId)
      : { ok: false, message: CAMIONES_SIN_CARGAR_MESSAGE };

  function usarCamionNuevo(camion: CamionDeLista, mensaje: string) {
    setCamionesCreados((previos) => [...previos.filter((previo) => previo.camion.id !== camion.id), { camion, listaAl }]);
    setDatoDelCombustible('camionId', camion.id);
    setMensajeCamion(mensaje);
  }

  // --- el borrador ---

  // Se guarda el camión que se VE (el precompletado, el único o el del viaje), no solo el elegido a mano.
  const camionALaVista = fuel && resolucionCamion.ok && resolucionCamion.camionId !== null ? resolucionCamion.camionId : combustible.camionId;
  const datosParaElBorrador = datosDelBorrador({
    carga,
    fecha,
    eligioFecha: eligio.fecha,
    viajeId,
    eligioViaje: eligio.viaje,
    combustible: { ...combustible, camionId: camionALaVista },
  });
  useBorradorEnElFormulario(delBorrador, datosParaElBorrador, () => clavesDelEnvio(envio()));

  // Un gasto recuperado: qué de lo que nombra ya no está. Solo cuenta lo confirmado recién (una lista cargando o con error no quita).
  const categoriasRevision = useCategorias({ revisar: recuperado !== null });
  const categoriasConfirmadas =
    categoriasRevision.isFetchedAfterMount && !categoriasRevision.isError && !categoriasRevision.isFetching;
  const camionesConfirmados =
    camionesQuery.isFetchedAfterMount &&
    !camionesQuery.isError &&
    !camionesQuery.isFetching &&
    camionesQuery.data?.truncado === false;
  const faltan: ReferenciasQueFaltan | null =
    recuperado === null
      ? null
      : referenciasQueFaltan({
          recuperado: recuperado.datos,
          actual: { elegidas: carga.elegidas, viajeId, camionId: combustible.camionId },
          categorias: categoriasConfirmadas ? categorias : null,
          viajeInexistente: viajeDelBorrador.isSuccess && !viajeDelBorrador.isFetching && viajeRecuperado === null,
          camiones: camionesConfirmados && decisionCamion !== null && decisionCamion.tipo !== 'del-viaje' ? camiones : null,
        });

  /** Quita lo que ya no existe y lo avisa. Las claves quedan: la consulta de antes de enviar las sigue incluyendo. */
  function quitarLoQueFalta(lo: ReferenciasQueFaltan, alEnviar: boolean) {
    const nuevos = avisosDeLoQuitado(lo, { categorias, carga, categoriasFijas: bloqueo === 'varias' });
    if (alEnviar) nuevos.push(NO_SE_ENVIO_REVISA);
    setCarga((previa) => quitarCategorias(previa, lo.categorias));
    if (lo.viaje) setViajeId('');
    if (lo.camion) setCombustible((previo) => ({ ...previo, camionId: '' }));
    setErrores(SIN_ERRORES);
    setAvisos((previos) => sumarAvisos(previos, nuevos));
  }

  // Sin ningún intento de guardar, se quita apenas se confirma (ajuste de estado durante el dibujo: al aplicarlo deja de faltar). Con un
  // intento no se toca nada hasta haber consultado: lo hace el guardado.
  if (faltan !== null && faltaAlgo(faltan) && bloqueo === null && !pending) quitarLoQueFalta(faltan, false);

  const opcionesCategoria = categoriasParaElegir(categorias, gasto?.categoria_id).map((categoria) => ({
    value: categoria.id,
    label: nombreParaMostrar(categoria),
  }));

  // Foco al primer campo con error, después de que se pinte el error. Es un efecto que
  // solo toca el DOM (no hay setState adentro).
  useEffect(() => {
    if (!focusRequest) return;
    const element = document.getElementById(focusRequest.domId);
    if (!element) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'center' }); // centrado: no queda bajo el header fijo
  }, [focusRequest]);

  function pedirFoco(domId: string) {
    setFocusRequest((previous) => ({ domId, n: (previous?.n ?? 0) + 1 }));
  }

  // Al apagarse los campos de un recuperado, el navegador le puede quitar el foco al que lo tenía (p. ej. al enviar con Enter): si el
  // intento termina y el formulario sigue, vuelve ahí. Va DESPUÉS del efecto del foco a un error, que gana.
  const camposRef = useRef<HTMLFieldSetElement>(null);
  const focoAlEnviarRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (camposApagados) return;
    const anterior = focoAlEnviarRef.current;
    focoAlEnviarRef.current = null;
    if (anterior !== null && document.activeElement === document.body) anterior.focus({ preventScroll: true });
  }, [camposApagados]);

  // --- lo que se escribe ---

  function setCampoDelBloque<K extends CampoDelBloque>(clave: string, campo: K, valor: CamposDelBloque[K]) {
    setCarga((previa) => cambiarCampo(previa, clave, campo, valor));
    setErrores((previos) => sinErrorDelBloque(previos, clave, campo));
  }

  function setDatoDelCombustible<K extends keyof DatosDeCombustible>(campo: K, valor: DatosDeCombustible[K]) {
    setCombustible((previo) => ({ ...previo, [campo]: valor }));
    if (idCombustible !== null) setErrores((previos) => sinErrorDelBloque(previos, idCombustible, campo));
  }

  /** «Cambiar»: se reemplaza la fila por el campo y el foco pasa a él (el efecto del foco corre cuando el campo ya existe). */
  function abrirFecha() {
    fechaPlegada.abrir();
    pedirFoco(IDS.fecha);
  }

  function handleFechaChange(valor: string) {
    setFecha(valor);
    // Volver a la que venía puesta es no haber elegido (salvo que ya se hubiera elegido en el borrador recuperado).
    setEligio((previo) => ({ ...previo, fecha: recuperado?.datos.eligioFecha === true || valor !== valoresIniciales.fecha }));
    setErrores((previos) => sinErrorCompartido(previos, 'fecha'));
  }

  /** «Agregar nota o viaje»: se despliega el pliegue y el foco pasa a su primer campo (la primera nota, o el viaje si no hay notas). */
  function abrirPliegue() {
    setPliegueAbierto(true);
    pedirFoco(clavesConNota.length > 0 ? idsDelBloque(varias ? clavesConNota[0]! : null).descripcion : IDS.viaje);
  }

  function handleViajeChange(id: string) {
    setViajeId(id);
    setEligio((previo) => ({ ...previo, viaje: recuperado?.datos.eligioViaje === true || id !== valoresIniciales.viajeId }));
    setErrores((previos) => sinErrorCompartido(previos, 'viajeId'));
    setViajeElegido(viajes.find((viaje) => viaje.id === id) ?? null);
    // Se deja el viaje que tenía camión: el camión queda elegido (editable), con el valor que tenía.
    if (camionDelViaje) setDatoDelCombustible('camionId', camionDelViaje);
  }

  // Marcar o desmarcar una categoría (alta): los errores de los bloques que cambian y el del grupo ya no valen (el aviso de
  // "descripción obligatoria" solo vale para "Gastos varios"; si la nueva también la exige, se vuelve a validar al guardar).
  function handleCategoriaToggle(categoriaId: string) {
    // Las casillas ya vienen apagadas en estos casos; esto es por si algo llegara hasta acá igual (defensa en profundidad).
    if (ocupado || bloqueo === 'varias') return;
    // Tras un intento de UN gasto se puede cambiar la categoría, pero no llegar a 2 o más marcadas.
    if (bloqueo === 'una' && !carga.elegidas.includes(categoriaId) && carga.elegidas.length >= 1) return;
    // La clave de esa categoría nace al marcarla: así el borrador ya la tiene antes de cualquier envío.
    if (!carga.elegidas.includes(categoriaId)) claveDeCategoria(envio(), categoriaId);
    setCarga((previa) => alternarCategoria(previa, categoriaId));
    setErrores((previos) => sinErroresDeBloques(sinErrorDeCategoria(previos), [categoriaId, SIN_CATEGORIA]));
  }

  // Cambiar la categoría de un gasto que se edita (una sola): lo escrito pasa a la nueva.
  function handleCategoriaUnica(categoriaId: string) {
    setCarga((previa) => elegirUnica(previa, categoriaId));
    setErrores((previos) => sinErroresDeBloques(sinErrorDeCategoria(previos), [categoriaId, SIN_CATEGORIA, ...carga.elegidas]));
  }

  // --- guardar ---

  function mostrarErrores(nuevos: ErroresDeCarga, disposicion: 'una' | 'varias', claves: readonly string[]) {
    setErrores(nuevos);
    // Un error de la fecha nunca queda escondido en la fila plegada: `useFechaPlegada` abre el campo en el MISMO render que pinta el
    // error, así cuando corre el efecto del foco el campo ya existe.
    // Lo mismo con el pliegue «Agregar nota o viaje»: un error del viaje o de una nota (p. ej. de largo) lo abre en este mismo render. Con
    // la validación de hoy esos errores implican algo adentro (ya se vería abierto); esto lo garantiza igual si la validación cambia.
    if (
      nuevos.compartidos.viajeId !== undefined ||
      clavesConNota.some((clave) => Object.hasOwn(nuevos.bloques, clave) && nuevos.bloques[clave]!.descripcion !== undefined)
    ) {
      setPliegueAbierto(true);
    }
    // El foco va al PRIMER error en el orden en que se ven los campos (el método de pago antes que la fecha, la nota y el viaje; con varias
    // categorías, los de todos los bloques juntos; la descripción de «Gastos varios» arriba, la nota de las demás en el pliegue).
    const puesto = primerErrorVisual(nuevos, disposicion, claves, clavesDeVarios);
    if (puesto) pedirFoco(idDelPuesto(puesto, disposicion === 'varias', decisionCamion));
  }

  /**
   * Tras guardar bien: UN solo reinicio (lo mandado y las claves, juntos) y recién ahí se navega. `viajeGuardado` es el viaje con el que
   * quedó: un gasto recuperado puede ser de otro viaje (o de ninguno) que el que se estaba mirando, y entonces no se vuelve a ese
   * detalle (ahí no se vería) sino a la lista.
   */
  function terminarBien(fechaDeLaCarga: string, cantidadGuardada: number, viajeGuardado: string | null) {
    envioRef.current = reiniciarEnvio();
    if (desdeViaje && (recuperado === null || viajeGuardado?.toLowerCase() === desdeViaje.id)) {
      // Se abrió desde el detalle de un viaje: se vuelve a ESE viaje. La ruta se arma acá con un uuid ya validado.
      navigate(rutaDelViaje(desdeViaje.id), {
        replace: true,
        state: {
          ...(cantidadGuardada >= 2
            ? { aviso: 'gastos-guardados' satisfies DetalleAviso, cantidad: cantidadGuardada }
            : { aviso: 'gasto-guardado' satisfies DetalleAviso }),
          volver: desdeViaje.volver,
          ...estadoDesdeCliente(desdeViaje.cliente),
        },
      });
      return;
    }
    // A la lista del mes del gasto (si es de otro mes, así se ve que quedó guardado).
    navigate(`/gastos${searchDelMesDeFecha(fechaDeLaCarga)}`, {
      replace: true,
      state:
        cantidadGuardada >= 2
          ? { aviso: 'guardados' satisfies GastoAviso, cantidad: cantidadGuardada }
          : { aviso: 'guardado' satisfies GastoAviso },
    });
  }

  /**
   * Varios gastos de una vez (alta con 2 o más categorías): UN solo pedido, una clave por categoría. `null` = no hay qué validar: la
   * pantalla no deja llegar acá sin 2 a `MAX_GASTOS_POR_CARGA` categorías distintas (el grupo se apaga en el tope y cada categoría se
   * marca una vez) y `validateLoteDeGastos` lo rechazaría con una excepción.
   */
  function prepararVarios(): AltaPreparada | null {
    if (categoriasElegidas.length < 2 || categoriasElegidas.length > MAX_GASTOS_POR_CARGA) return null;

    const bloques: BloqueDeGasto[] = categoriasElegidas.map((categoria) => {
      const bloque = bloqueDe(carga, categoria.id);
      return {
        categoriaId: categoria.id,
        monto: bloque.monto,
        descripcion: bloque.descripcion,
        metodoPago: bloque.metodoPago,
        litros: combustible.litros,
        kmOdometro: combustible.kmOdometro,
        tanqueLleno: combustible.tanqueLleno,
        // SIEMPRE el camión ya resuelto: sin él, la carga de combustible iría sin camión (solo la usa el bloque de Combustible).
        camion: resolucionCamion,
      };
    });
    const validacion = validateLoteDeGastos({ fecha, viajeId }, bloques, { categorias, today: todayLocal(), viajes });
    if (!validacion.ok) {
      const claves = categoriasElegidas.map((categoria) => categoria.id);
      return { ok: false, mostrar: () => mostrarErrores(erroresDelLote(validacion), 'varias', claves) };
    }

    const envioActual = envio();
    const items: GastoParaGuardar[] = validacion.gastos.map(({ categoriaId, columns }) => ({
      columns,
      clientRef: claveDeCategoria(envioActual, categoriaId),
    }));
    return {
      ok: true,
      claves: items.map((item) => item.clientRef),
      fecha: items[0]!.columns.fecha,
      viajeId: items[0]!.columns.viaje_id,
      cantidad: items.length,
      deVarios: true,
      mandar: async () => {
        const resultado = await crearVarios.mutateAsync({
          tenantId,
          items,
          sent: envioActual.sent,
          sinActualizar: recuperado !== null,
        });
        return resultado === 'ya-existian';
      },
    };
  }

  /** UN solo gasto nuevo (con una categoría o ninguna). */
  function prepararUno(): AltaPreparada {
    const values: GastoFormValues = { categoriaId: claveUnica, ...bloqueDe(carga, claveUnica), fecha, viajeId, ...combustible };
    const validation = validateGastoForm(values, { categorias, today: todayLocal(), viajes, camion: resolucionCamion });
    if (!validation.ok) {
      return { ok: false, mostrar: () => mostrarErrores(erroresDeUnGasto(claveUnica, validation.errors), 'una', [claveUnica]) };
    }
    const { columns } = validation;

    const envioActual = envio();
    // Si ya se intentaron guardar varios y quedó una sola categoría (se quitó una que ya no existe), esta sigue con SU clave: con la
    // del gasto único, el intento anterior que llegara tarde la repetiría.
    const deAntes = delBorrador !== undefined && huboIntentoDeVarios(envioActual.porCategoria, delBorrador.escritor.intentadas());
    const clientRef = deAntes ? claveDeCategoria(envioActual, claveUnica) : envioActual.clave;
    return {
      ok: true,
      claves: [clientRef],
      fecha: columns.fecha,
      viajeId: columns.viaje_id,
      cantidad: 1,
      deVarios: false,
      mandar: async () => {
        // `crearGasto` trata "ya estaba guardado" (23505 del client_ref) como éxito, salvo en un gasto recuperado.
        const resultado = await crear.mutateAsync({
          tenantId,
          columns,
          clientRef,
          sent: envioActual.sent,
          sinActualizar: recuperado !== null,
        });
        return resultado === 'ya-existia';
      },
    };
  }

  /** El alta de lo que hay en pantalla: de varios gastos o de uno. */
  function prepararElAlta(): AltaPreparada | null {
    return varias ? prepararVarios() : prepararUno();
  }

  // Lo último que se dibujó, para el guardado de un recuperado: mientras consulta, las listas (o el viaje) pueden haber llegado.
  const revisionRef = useRef<RevisionDelRecuperado>({
    quitar: () => false,
    categoriasSinConfirmar: false,
    viajeEnRevision: false,
    preparar: () => null,
  });
  useLayoutEffect(() => {
    revisionRef.current = {
      quitar: () => {
        if (faltan === null || !faltaAlgo(faltan)) return false;
        quitarLoQueFalta(faltan, true);
        return true;
      },
      categoriasSinConfirmar: carga.elegidas.some((id) => !categoriaDisponible(categorias, id)),
      viajeEnRevision,
      preparar: prepararElAlta,
    };
  });

  /** Por qué claves se pregunta: las de ahora, las intentadas y las que dejó atrás un «Empezar de nuevo». */
  function clavesPorConsultar(): string[] {
    const anteriores = [...(delBorrador?.escritor.intentadas() ?? []), ...clavesDejadasRef.current];
    return clavesParaConsultar(clavesDelEnvio(envio()), anteriores);
  }

  /** ¿Alguna de las claves de este gasto ya tiene algo guardado? (solo lectura; si no se puede consultar, tira y no se envía). */
  async function consultarClaves(claves: readonly string[] = clavesPorConsultar()): Promise<Freno | null> {
    const freno = await consultarYaGuardados(claves, buscarGastosPorClaves);
    if (freno) {
      // Está guardado y la lista puede no saberlo (la respuesta se había perdido).
      void queryClient.invalidateQueries({ queryKey: gastosKeys.all(tenantId) });
      invalidarResumen(queryClient, tenantId);
      // Detectar no es recordar (ver `resolver`): con claves dejadas atrás el borrador ya tiene las NUEVAS, y se quita acá, donde se
      // DETECTA, porque quien consultó puede ya no estar en la pantalla y entonces `resolver` nunca se llama. Es idempotente.
      if (freno.tipo === 'ya-estaba' && clavesDejadasRef.current.length > 0) delBorrador?.escritor.descartar();
    }
    return freno;
  }

  /** Lo obligatorio de un gasto RECUPERADO antes de enviar: consultar por todas sus claves y revisar lo que ya no existe. */
  async function revisarRecuperado(): Promise<Desenlace | null> {
    const freno = await consultarClaves();
    if (freno) return freno;
    if (revisionRef.current.quitar()) return { tipo: 'revisar' };
    if (revisionRef.current.categoriasSinConfirmar) {
      // Una categoría que no se ve disponible y no se pudo confirmar: mandar así podría perder un gasto sin avisar.
      void categoriasRevision.refetch();
      throw new UserMessageError(NO_PUDIMOS_REVISAR_CATEGORIAS, { retryable: true });
    }
    if (revisionRef.current.viajeEnRevision) throw errorDelViajeEnRevision();
    return null;
  }

  /**
   * No se mandó nada y se cuenta en otra pantalla: ya estaba guardado, o desde este formulario ya no se puede seguir.
   *
   * Detectar no es recordar: si «Empezar de nuevo» ya dejó claves atrás, lo guardado puede ser de ELLAS y el borrador (que las olvidó)
   * ya tiene las claves nuevas. Si la persona saliera sin tocar «Entendido» y volviera, «Seguir» y «Guardar» mandarían con claves nuevas
   * y se repetiría el gasto. Por eso, en ese caso, el borrador se quita ANTES de contarlo: la pantalla muestra lo anotado desde la
   * memoria (`datosParaElBorrador`) y no necesita que siga guardado. Sin claves dejadas atrás el borrador queda hasta «Entendido»: sus
   * claves son las que se encontraron, y al volver a abrirlo se vuelve a avisar.
   */
  function resolver(freno: Freno) {
    if (freno.tipo === 'ya-estaba' && clavesDejadasRef.current.length > 0) delBorrador?.escritor.descartar();
    delBorrador?.alResolver(
      freno.tipo === 'ya-estaba'
        ? { tipo: 'ya-estaba', datos: datosParaElBorrador, fecha: freno.fecha ?? datosParaElBorrador.fecha }
        : freno,
    );
  }

  /** El ALTA: validar, (en un recuperado) revisar, anotar el intento y recién ahí mandar. */
  async function guardarAlta() {
    // Un recuperado sin intentos con el viaje todavía en revisión: ni se valida contra una lista incompleta ni se manda.
    if (recuperado !== null && bloqueo === null && viajeEnRevision) {
      await run(() => Promise.reject(errorDelViajeEnRevision()));
      return;
    }
    const preparada = prepararElAlta();
    // Lo que no valida se muestra en el acto. La excepción es un recuperado CON intentos: primero consulta, porque puede estar ya
    // guardado, o lo que falla puede ser algo que ya no existe (y solo se quita después de consultar).
    if (recuperado === null || bloqueo === null) {
      if (preparada === null) {
        if (recuperado === null) return;
      } else if (!preparada.ok) {
        preparada.mostrar();
        return;
      }
    }
    if (preparada?.ok) setErrores(SIN_ERRORES);

    const intento = { empezo: false, deVarios: false, sinSalida: false };
    const result = await run<Desenlace>(async () => {
      let alta = preparada;
      if (recuperado !== null) {
        const frenado = await revisarRecuperado();
        if (frenado) return frenado;
        // Se manda lo que se ve AHORA: mientras se revisaba pudieron llegar las listas o el viaje.
        alta = revisionRef.current.preparar();
      }
      if (alta === null) return { tipo: 'revisar' };
      if (!alta.ok) return { tipo: 'invalido', mostrar: alta.mostrar };
      // Un gasto nuevo que ya dejó claves atrás con «Empezar de nuevo»: un pedido de antes pudo llegar tarde. Se consultan SOLO esas:
      // las de ahora se reintentan como siempre (idempotentes) y consultarlas llevaría a «ya estaba» por sus propios intentos. Sin
      // claves dejadas no se consulta nada. Si no se puede consultar, tira y no se manda.
      if (recuperado === null && clavesDejadasRef.current.length > 0) {
        const frenado = await consultarClaves(clavesDejadasRef.current);
        if (frenado) return frenado;
      }
      setErrores(SIN_ERRORES);
      if (delBorrador) {
        // Justo antes de mandar: el borrador anota lo que se intenta. Si ya no es de esta ventana, no se manda.
        const freno = await anotarIntento({
          escritor: delBorrador.escritor,
          claves: alta.claves,
          yaConsultado: recuperado !== null,
          hayBorradorGuardado: delBorrador.hayBorradorGuardado,
          consultar: consultarClaves,
        });
        if (freno) return freno;
      }
      intento.empezo = true;
      intento.deVarios = alta.deVarios;
      try {
        if (await alta.mandar()) return { tipo: 'ya-estaba', fecha: null };
      } catch (failure) {
        // Lo que no se arregla reintentando: el intento anterior fue con otras categorías, o uno de los gastos ya guardados ya no está.
        if (alta.deVarios && (failure instanceof LoteDeGastosDistintoError || failure instanceof RecordNotFoundError)) {
          intento.sinSalida = true;
        }
        throw failure;
      }
      // Guardado confirmado: el borrador se quita ACÁ, aunque la persona ya no esté en la pantalla.
      delBorrador?.escritor.exito();
      return { tipo: 'listo', alta };
    });

    if (!result.ok) {
      // El intento empezó y no terminó bien (el error ya se muestra en la SubmitBar, sin tocar los campos). Con 'varias' las categorías
      // quedan totalmente fijas; con 'una' se puede cambiar la categoría (desmarcar la actual y marcar otra) pero no sumar otra.
      if (intento.empezo) setBloqueo((previo) => (intento.deVarios || previo === 'varias' ? 'varias' : 'una'));
      if (intento.sinSalida) setSinSalida(true);
      return;
    }
    if (!mountedRef.current) return; // se fue de la pantalla mientras guardaba: no arrastrarlo a la lista

    const desenlace = result.data;
    switch (desenlace.tipo) {
      case 'listo':
        terminarBien(desenlace.alta.fecha, desenlace.alta.cantidad, desenlace.alta.viajeId);
        return;
      case 'invalido':
        release();
        desenlace.mostrar();
        return;
      case 'revisar':
        release();
        pedirFoco(IDS.recuperado);
        return;
      case 'ya-estaba':
      case 'salida':
        resolver(desenlace);
        return;
    }
  }

  /** La edición de un gasto (nunca toca el borrador del alta). */
  async function guardarEdicion(editado: GastoDetalle) {
    const values: GastoFormValues = { categoriaId: claveUnica, ...bloqueDe(carga, claveUnica), fecha, viajeId, ...combustible };
    const validation = validateGastoForm(values, { categorias, today: todayLocal(), viajes, camion: resolucionCamion });
    if (!validation.ok) {
      mostrarErrores(erroresDeUnGasto(claveUnica, validation.errors), 'una', [claveUnica]);
      return;
    }
    setErrores(SIN_ERRORES);
    const { columns } = validation;

    const result = await run<ResultadoGuardado>(async () => {
      try {
        await actualizar.mutateAsync({ tenantId, id: editado.id, changes: columns });
      } catch (failure) {
        // 0 filas: el gasto ya no existe. No es un error que se arregle reintentando.
        if (failure instanceof RecordNotFoundError) return 'no-encontrado';
        throw failure;
      }
      return 'listo';
    });

    if (!result.ok) return;
    if (!mountedRef.current) return; // se fue de la pantalla mientras guardaba: no arrastrarlo a la lista
    if (result.data === 'no-encontrado') {
      setGone(true);
      return;
    }
    if (desdeViaje) {
      // Se abrió desde el detalle de un viaje: se vuelve a ESE viaje. La ruta se arma acá con un uuid ya validado.
      navigate(rutaDelViaje(desdeViaje.id), {
        replace: true,
        state: { aviso: 'gasto-guardado' satisfies DetalleAviso, volver: desdeViaje.volver, ...estadoDesdeCliente(desdeViaje.cliente) },
      });
      return;
    }
    // A la lista del mes del gasto (si es de otro mes, así se ve que quedó guardado).
    navigate(`/gastos${searchDelMesDeFecha(columns.fecha)}`, { replace: true, state: { aviso: 'guardado' satisfies GastoAviso } });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (soloVer) return; // solo para mirar: nada se envía
    if (reinicioEnCursoRef.current) return; // «Empezar de nuevo» está revisando: no se guarda
    setFalloElReinicio(false);
    // Solo importa en un recuperado (los demás no envuelven los campos): ver el efecto del foco.
    if (!pending) {
      const enfocado = document.activeElement;
      focoAlEnviarRef.current = enfocado instanceof HTMLElement && camposRef.current?.contains(enfocado) === true ? enfocado : null;
    }
    if (gasto) await guardarEdicion(gasto);
    else await guardarAlta();
  }

  /**
   * «Empezar de nuevo» (el botón ya avisó que revise la lista). SIEMPRE consulta primero, sea un gasto nuevo o uno recuperado: lo que
   * se está por dejar atrás pudo haberse guardado (respuesta perdida) o su pedido puede llegar tarde.
   */
  function empezarDeNuevo() {
    // El botón ya está apagado mientras trabaja; esto es por si algo llegara hasta acá igual.
    if (pending || reinicioEnCursoRef.current) return;
    void revisarYReiniciar();
  }

  /**
   * El reinicio. Si algo ya está guardado, se dice y no se reinicia; si no se pudo consultar, no se cambia nada; si no hay nada, se
   * reinicia y las claves de antes se siguen consultando. Mientras tanto no se guarda, y si la persona se va no se hace nada.
   */
  async function revisarYReiniciar() {
    reinicioEnCursoRef.current = true;
    setRevisandoReinicio(true);
    setFalloElReinicio(false);
    clearError(); // el «Reintentar» de un guardado anterior dispararía «Guardar»
    pedirFoco(IDS.reinicio); // el botón que se tocó ya no está
    const claves = clavesPorConsultar();
    let freno: Freno | null = null;
    let fallo = false;
    try {
      freno = await consultarClaves(claves);
    } catch {
      fallo = true;
    }
    if (!mountedRef.current) return; // se fue de la pantalla: no se toca nada
    if (freno) {
      resolver(freno); // el candado queda puesto: este formulario se va
      return;
    }
    reinicioEnCursoRef.current = false;
    setRevisandoReinicio(false);
    if (fallo) {
      setFalloElReinicio(true);
      pedirFoco(IDS.reinicio);
      return;
    }
    clavesDejadasRef.current = claves;
    reiniciarLaCarga();
  }

  /**
   * UN solo reinicio (lo mandado y las claves, juntos); las categorías se pueden volver a elegir y lo escrito se conserva. El borrador
   * olvida los intentos y guarda las claves nuevas. Un gasto recuperado sigue en modo conservador.
   */
  function reiniciarLaCarga() {
    const nuevo = reiniciarEnvio();
    for (const categoriaId of carga.elegidas) claveDeCategoria(nuevo, categoriaId);
    envioRef.current = nuevo;
    delBorrador?.escritor.empezarDeNuevo();
    setBloqueo(null);
    setSinSalida(false);
    clearError();
    pedirFoco(`${IDS.categoria}-0`);
  }

  if (gone) return <GastoNoEncontrado volver={volver} />;

  // --- lo que se ve ---

  /**
   * La descripción de un bloque. Dos lugares, según la categoría:
   *  - «Gastos varios»: «¿En qué gastaste?», obligatoria y SIEMPRE a la vista, justo debajo de la categoría (o del título de su bloque).
   *  - las demás: una nota opcional que vive en el pliegue «Agregar nota o viaje». Con una sola categoría se llama «Descripción» (como
   *    siempre); con varias, «Nota de Peajes», para saber de cuál es.
   * El id es el de siempre en los dos casos (`gasto-descripcion`, o `gasto-descripcion-<categoría>` con varias): nunca están los dos a la vez.
   */
  function campoDescripcion(clave: string, categoria: Categoria | undefined, enVarias: boolean) {
    const bloque = bloqueDe(carga, clave);
    const delBloque = Object.hasOwn(errores.bloques, clave) ? errores.bloques[clave]! : {};
    // "Gastos varios": la descripción es obligatoria (ver `validateGastoForm`).
    const esVarios = categoria !== undefined && isGastosVarios(categoria);
    // Con tope: un texto enorme pegado no se recorre entero en cada render.
    const descripcionLength = charLength(bloque.descripcion, MAX_DESCRIPCION);
    return (
      <TextareaField
        id={idsDelBloque(enVarias ? clave : null).descripcion}
        label={esVarios ? ETIQUETA_EN_QUE_GASTASTE : enVarias ? etiquetaDeNota(nombreParaMostrar(categoria!)) : ETIQUETA_DESCRIPCION}
        optional={!esVarios}
        value={bloque.descripcion}
        onChange={(value) => setCampoDelBloque(clave, 'descripcion', value)}
        hint={
          descripcionLength > MAX_DESCRIPCION
            ? `Más de ${MAX_DESCRIPCION} caracteres: acórtala.`
            : descripcionLength >= DESCRIPCION_COUNTER_FROM
              ? `${descripcionLength} de ${MAX_DESCRIPCION} caracteres`
              : esVarios
                ? AYUDA_EN_QUE_GASTASTE
                : undefined
        }
        error={delBloque.descripcion}
      />
    );
  }

  /** «¿En qué gastaste?» (solo «Gastos varios»), monto y, en Combustible, su recuadro: lo que lleva cada bloque. La nota de las demás va en el pliegue. */
  function camposDelBloque(clave: string, categoria: Categoria | undefined, enVarias: boolean) {
    const ids = idsDelBloque(enVarias ? clave : null);
    const bloque = bloqueDe(carga, clave);
    const delBloque = Object.hasOwn(errores.bloques, clave) ? errores.bloques[clave]! : {};
    const esCombustible = categoria !== undefined && isCombustible(categoria);
    const esVarios = categoria !== undefined && isGastosVarios(categoria);
    const precioPorLitro = esCombustible ? previewPrecioPorLitro(bloque.monto, combustible.litros) : null;

    return (
      <>
        {/* Justo debajo de la categoría: en "Gastos varios" (la categoría más ambigua) dice de qué se trata el gasto y es obligatoria, así
            que no se pliega. */}
        {esVarios ? campoDescripcion(clave, categoria, enVarias) : null}

        <NumberField
          id={ids.monto}
          label="Monto"
          kind="dinero"
          value={bloque.monto}
          onChange={(value) => setCampoDelBloque(clave, 'monto', value)}
          error={delBloque.monto}
        />

        {esCombustible ? (
          <div className="space-y-5 rounded-lg border border-border bg-card p-4">
            <p className="text-base font-semibold">{enVarias ? TITULO_DATOS_DEL_COMBUSTIBLE : 'Combustible'}</p>
            <CamionSelector
              id={ids.camion}
              decision={decisionCamion}
              value={combustible.camionId}
              onChange={(camionId) => setDatoDelCombustible('camionId', camionId)}
              error={delBloque.camionId}
              carga={{
                estado: camionesCargados ? 'listo' : camionesQuery.isError ? 'error' : 'cargando',
                error: camionesQuery.error,
                reintentando: camionesQuery.isFetching,
                onReintentar: () => void camionesQuery.refetch(),
              }}
              esAdmin={member?.rol === 'admin'}
              esElPrimero={camiones !== null && camiones.length === 0}
              onCamionListo={usarCamionNuevo}
            />
            {/* Lo que pasó al cargar o reactivar un camión desde acá (p. ej. cuántos registros sin camión se le asignaron). */}
            <p role="status" aria-live="polite" className={mensajeCamion ? 'text-base font-medium' : 'sr-only'}>
              {mensajeCamion ?? ''}
            </p>
            <NumberField
              id={ids.litros}
              label="Litros"
              kind="litros"
              unit="L"
              value={combustible.litros}
              onChange={(value) => setDatoDelCombustible('litros', value)}
              error={delBloque.litros}
            />
            {/* Solo con datos (monto y litros válidos): sin ellos no se muestra nada, en vez de un "—" con una explicación. */}
            {precioPorLitro !== null ? (
              <p className="text-base">
                Sale a <span className="font-semibold tabular-nums">{formatMoney(precioPorLitro)}</span> el litro
              </p>
            ) : null}
            <NumberField
              id={ids.km}
              label="Kilómetros del camión"
              kind="km"
              allowZero
              optional
              unit="km"
              hint="Los km totales que marca el tablero. Sirven para saber cuánto rinde."
              value={combustible.kmOdometro}
              onChange={(value) => setDatoDelCombustible('kmOdometro', value)}
              error={delBloque.kmOdometro}
            />
            <ChoiceGroup
              id={ids.tanque}
              legend="¿Llenaste el tanque?"
              optional
              columns={3}
              value={combustible.tanqueLleno}
              onChange={(value) => setDatoDelCombustible('tanqueLleno', value as TanqueLlenoChoice)}
              options={TANQUE_OPTIONS}
              hint="Con tanque lleno se puede calcular el rendimiento (km por litro)."
              error={delBloque.tanqueLleno}
            />
          </div>
        ) : null}
      </>
    );
  }

  /**
   * El método de pago de un bloque: 4 botones grandes en cuadrícula de 2×2 (un toque, sin abrir lista), SIN ninguno marcado de entrada.
   * Si no entran dos columnas de al menos 9,75 rem (pantalla angosta o letra grande del teléfono) se apilan en una sola columna:
   * «Transferencia» no entra en un botón más angosto y se cortaría a mitad de palabra.
   * Con una categoría la leyenda es «¿Cómo pagaste?»; con varias lleva el nombre de la categoría («¿Cómo pagaste Combustible?») y el
   * id del grupo lleva el de su categoría, así los botones de un gasto no se repiten con los de otro.
   */
  function campoMetodoDePago(clave: string, leyenda: string, enVarias: boolean) {
    const delBloque = Object.hasOwn(errores.bloques, clave) ? errores.bloques[clave]! : {};
    return (
      <ChoiceGroup
        id={idsDelBloque(enVarias ? clave : null).metodo}
        legend={leyenda}
        value={bloqueDe(carga, clave).metodoPago}
        onChange={(value) => {
          // Solo valores de la lista (los 4 botones): cualquier otra cosa no entra al formulario.
          const metodo = METODO_PAGO_ORDER.find((candidato) => candidato === value);
          if (metodo !== undefined) setCampoDelBloque(clave, 'metodoPago', metodo);
        }}
        options={METODO_PAGO_OPTIONS}
        columns={2}
        apilarEnAngosto
        error={delBloque.metodoPago}
      />
    );
  }

  // La fecha: casi siempre es la de hoy, así que va plegada en una fila («Fecha: hoy» y «Cambiar»). Con «Cambiar» (o ante un error de la
  // fecha) se reemplaza por el campo de siempre, con el mismo id, los mismos límites y el mismo error. Es una sola para toda la carga.
  const campoFecha = (
    <FechaPlegada
      id={IDS.fecha}
      min={MIN_FECHA}
      today={today}
      value={fecha}
      onChange={handleFechaChange}
      abierta={fechaPlegada.visible || soloVer}
      onAbrir={abrirFecha}
      error={errores.compartidos.fecha}
    />
  );

  const campoViaje = (
    <div className="space-y-2">
      <SelectField
        id={IDS.viaje}
        label="Viaje"
        optional
        placeholder="Sin viaje"
        options={opcionesDelSelector}
        value={viajeId}
        onChange={handleViajeChange}
        hint={
          viajesQuery.isPending
            ? 'Cargando viajes…'
            : (recientes?.length ?? 0) >= RECIENTES_LIMIT
              ? `Se muestran los ${RECIENTES_LIMIT} viajes más recientes.`
              : undefined
        }
        error={errorDelViaje}
      />
      {/* Solo si NO hay lista: un refresco fallido con la lista ya cargada no molesta. No bloquea el guardado. */}
      {viajesQuery.isError && recientes === undefined ? (
        <InlineError
          message={`No pudimos cargar los viajes. ${mapDataError(viajesQuery.error)}`}
          onRetry={() => void viajesQuery.refetch()}
          retrying={viajesQuery.isFetching}
        />
      ) : null}
      {/* El viaje recuperado de un borrador que no se pudo revisar (y no está en la lista): no se quita, se puede reintentar. */}
      {viajeDelBorrador.isError && viajeSinResolver ? (
        <InlineError
          message={`${NO_PUDIMOS_REVISAR_EL_VIAJE} ${mapDataError(viajeDelBorrador.error)}`}
          onRetry={() => void viajeDelBorrador.refetch()}
          retrying={viajeDelBorrador.isFetching}
        />
      ) : null}
    </div>
  );

  // El pliegue «Agregar nota o viaje»: la nota de cada categoría común y el viaje, que casi nunca se completan. Plegado es SOLO un botón de
  // ancho completo; desplegado (a propósito, por un error o porque ya hay algo adentro) quedan los campos de siempre, con sus ids, y el
  // botón desaparece. La región (`gasto-pliegue`) está siempre en la página, oculta mientras está plegada, así el `aria-controls` del
  // botón apunta a un elemento que existe; su contenido solo se dibuja desplegado (no hay campos ocultos ni ids repetidos).
  const pliegue = (
    <>
      <div id={IDS.pliegue} hidden={!pliegueVisible} className="space-y-5">
        {pliegueVisible ? (
          <>
            {clavesConNota.map((clave) => (
              <div key={clave}>{campoDescripcion(clave, categorias.find((categoria) => categoria.id === clave), varias)}</div>
            ))}
            {campoViaje}
          </>
        ) : null}
      </div>
      {!pliegueVisible ? (
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-12 w-full whitespace-normal py-2"
          aria-expanded="false"
          aria-controls={IDS.pliegue}
          onClick={abrirPliegue}
        >
          <Plus aria-hidden="true" />
          {textoDelPliegue(clavesConNota.length)}
        </Button>
      ) : null}
    </>
  );

  // La categoría: en la edición, UNA opción (como siempre); en el alta, casillas (una o más).
  const grupoDeCategorias = editando ? (
    <ChoiceGroup
      id={IDS.categoria}
      legend="Categoría"
      value={claveUnica}
      onChange={handleCategoriaUnica}
      options={opcionesCategoria}
      error={errores.categoria}
    />
  ) : (
    <MultiChoiceGroup
      id={IDS.categoria}
      legend="Categoría"
      value={carga.elegidas}
      onToggle={(categoriaId) => handleCategoriaToggle(categoriaId)}
      options={opcionesCategoria}
      error={errores.categoria}
      // Mientras guarda o revisa antes de «Empezar de nuevo» y, tras un intento de VARIOS que no terminó bien, hasta "Empezar de
      // nuevo". Tras un intento de UN gasto no se apaga todo: el grupo queda "una sola a la vez" (`max={1}`: con una marcada se apagan
      // las demás; al desmarcarla vuelven).
      disabled={ocupado || bloqueo === 'varias'}
      max={bloqueo === 'una' ? 1 : MAX_GASTOS_POR_CARGA}
      // El aviso del tope de 10 es solo del tope de 10: con `max={1}` lo explica la línea de abajo.
      maxMessage={bloqueo === 'una' ? undefined : AVISO_TOPE_DE_CATEGORIAS}
      hint={
        <>
          {AYUDA_VARIAS_CATEGORIAS}
          {bloqueo !== null ? (
            <span className="mt-1 block font-medium">{bloqueo === 'una' ? AVISO_CATEGORIA_CAMBIABLE : AVISO_CATEGORIAS_FIJAS}</span>
          ) : null}
        </>
      }
    />
  );

  // Todo lo que se completa; la barra de guardado y «Empezar de nuevo» quedan aparte.
  const campos = (
    <>
      {grupoDeCategorias}

      {varias ? (
        <>
          {/* Un bloque por categoría marcada, en el orden de la lista de categorías. */}
          {categoriasElegidas.map((categoria) => {
            const ids = idsDelBloque(categoria.id);
            return (
              <div key={categoria.id} role="group" aria-labelledby={ids.titulo} className="space-y-5 border-t border-border pt-5">
                <h2 id={ids.titulo} className="break-words text-lg font-semibold">
                  {nombreParaMostrar(categoria)}
                </h2>
                {camposDelBloque(categoria.id, categoria, true)}
              </div>
            );
          })}

          {/* El método de pago es de cada gasto: uno por categoría, juntos, ANTES de la fecha y el viaje. */}
          <div role="group" aria-labelledby="gasto-metodos-titulo" className="space-y-5 border-t border-border pt-5">
            <h2 id="gasto-metodos-titulo" className="text-lg font-semibold">
              {TITULO_COMO_PAGASTE}
            </h2>
            {categoriasElegidas.map((categoria) => (
              <div key={categoria.id}>{campoMetodoDePago(categoria.id, etiquetaMetodoDePago(nombreParaMostrar(categoria)), true)}</div>
            ))}
          </div>

          {/* La fecha y el viaje son uno solo para todos los gastos. El viaje y las notas de las categorías (menos «Gastos varios», que
              tiene su pregunta arriba) van todos en UN solo pliegue, después de la fecha. */}
          <div className="space-y-5 border-t border-border pt-5">
            {campoFecha}
            {pliegue}
          </div>
        </>
      ) : (
        <>
          {camposDelBloque(claveUnica, categoriaUnica, false)}
          {campoMetodoDePago(claveUnica, LEYENDA_COMO_PAGASTE, false)}
          {campoFecha}
          {pliegue}
        </>
      )}
    </>
  );

  return (
    <div className="space-y-8">
      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="space-y-5">
        {/* Con la cuenta «solo para mirar» «Guardar» queda desactivado: esto explica por qué, arriba, donde se ve sin bajar. */}
        <NotaSoloLectura />
        {/* Durante un envío no se muestra: ese envío todavía puede terminar guardando. Si el formulario sigue, aparece al terminar. */}
        {delBorrador?.perdido === true && !pending ? <AvisoDeOtraVentana onReabrir={delBorrador.onReabrir} /> : null}

        {/* Un gasto recuperado de un borrador: se dice, junto con lo que hubo que quitar. Recibe el foco al abrirse y si al guardar
            se quitó algo. */}
        {recuperado !== null ? (
          <div
            id={IDS.recuperado}
            tabIndex={-1}
            role="status"
            className="space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <p className="font-medium">{GASTO_RECUPERADO}</p>
            {avisos.map((aviso) => (
              <p key={aviso}>{aviso}</p>
            ))}
          </div>
        ) : null}

        {/* Solo un recuperado envuelve los campos, para apagarlos mientras trabaja; `min-w-0`: un `fieldset` no se achica solo. */}
        {recuperado === null ? (
          <CamposSoloParaVer activo={soloVer}>{campos}</CamposSoloParaVer>
        ) : (
          <fieldset ref={camposRef} disabled={camposApagados} className="min-w-0 space-y-5">
            {campos}
          </fieldset>
        )}

        {/* Avisa a lectores de pantalla que aparecieron los campos de combustible. */}
        <p role="status" className="sr-only">
          {fuel ? 'Se agregaron los campos de combustible: litros, kilómetros del camión y tanque lleno.' : ''}
        </p>

        {/* Avisa a lectores de pantalla cuántos gastos se van a guardar y de qué categorías, al marcar o desmarcar. */}
        <p role="status" aria-live="polite" className="sr-only">
          {editando ? '' : anuncioDeGastos(categoriasElegidas.map((categoria) => nombreParaMostrar(categoria)))}
        </p>

        {!editando && bloqueo !== null ? (
          <>
            {/* La revisión antes de «Empezar de nuevo» (nuevo o recuperado). Va aquí y no en la barra de guardado: su «Reintentar»
                guardaría. */}
            <div
              id={IDS.reinicio}
              tabIndex={-1}
              className={
                revisandoReinicio || falloElReinicio
                  ? 'rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                  : 'sr-only'
              }
            >
              <p role="status" className={revisandoReinicio ? 'text-base font-medium' : 'sr-only'}>
                {revisandoReinicio ? REVISANDO_AL_EMPEZAR : ''}
              </p>
              {falloElReinicio ? <InlineError message={NO_PUDIMOS_REVISAR_AL_EMPEZAR} /> : null}
            </div>
            <EmpezarDeNuevo onConfirmar={empezarDeNuevo} deshabilitado={ocupado} />
          </>
        ) : null}

        {soloVer ? null : (
          <SubmitBar
            pending={pending}
            lento={lento}
            error={error}
            retryable={retryable}
            label={varias ? botonGuardarGastos(cantidad) : 'Guardar gasto'}
            disabled={sinSalida || revisandoReinicio}
          />
        )}
      </form>

      {gasto && !soloVer ? (
        <div className="border-t border-border pt-6">
          <ConfirmDelete
            label="Eliminar gasto"
            context={ELIMINAR_GASTO_CONTEXT}
            prompt={textoPreguntaEliminar(gasto, categorias)}
            onConfirm={async () => {
              // 0 filas borradas = ya no estaba: para un borrado es lo mismo que éxito.
              await eliminar.mutateAsync({ tenantId, id: gasto.id });
              if (!mountedRef.current) return; // se fue de la pantalla mientras borraba
              if (desdeViaje) {
                navigate(rutaDelViaje(desdeViaje.id), {
                  replace: true,
                  state: {
                    aviso: 'gasto-eliminado' satisfies DetalleAviso,
                    volver: desdeViaje.volver,
                    ...estadoDesdeCliente(desdeViaje.cliente),
                  },
                });
                return;
              }
              navigate(`/gastos${volver}`, { replace: true, state: { aviso: 'eliminado' satisfies GastoAviso } });
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
