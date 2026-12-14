import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';

import { FechaPlegada } from '@/components/shared/fecha-plegada';
import { NumberField } from '@/components/shared/number-field';
import { Pliegue } from '@/components/shared/pliegue';
import { SubmitBar } from '@/components/shared/submit-bar';
import { NotaSoloLectura } from '@/features/suscripcion/solo-lectura-ui';
import { TextareaField } from '@/components/shared/textarea-field';
import { Input } from '@/components/ui/input';
import { FieldShell } from '@/components/shared/field-shell';
import { buscarCamion, etiquetaCamion } from '@/features/camiones/camion';
import {
  CAMIONES_SIN_CARGAR_MESSAGE,
  decidirCamion,
  domIdDelCamion,
  resolverCamion,
  type ResolucionCamion,
} from '@/features/camiones/camion-seleccion';
import { CamionSelector } from '@/features/camiones/camion-selector';
import { useCamiones, useGastosAMover } from '@/features/camiones/use-camiones';
import { estadoDesdeCliente, type DesdeCliente } from '@/features/clientes/cliente-navegacion';
import { combinarClientes, type ClienteOpcion } from '@/features/clientes/cliente-nombre';
import { useClientes } from '@/features/clientes/use-clientes';
import { useMember } from '@/features/member/use-member';
import { useTenantId } from '@/features/member/use-tenant-id';
import { anotarIntento, consultarYaGuardados, type Freno } from '@/features/gastos/gasto-borrador-envio';
import { mapDataError, RecordNotFoundError, UserMessageError } from '@/lib/data-errors';
import { MIN_FECHA, todayLocal } from '@/lib/dates';
import { charLength } from '@/lib/text';
import { useFechaPlegada } from '@/lib/use-fecha-plegada';
import { usePliegue } from '@/lib/use-pliegue';
import { useSubmitFeedback } from '@/lib/use-submit-feedback';
import { isUuid } from '@/lib/uuid';
import { generateClientRef } from './client-ref';
import {
  GUARDAR_VIAJE_CONTEXT,
  MAX_OBSERVACIONES,
  TEXTO_COUNTER_FROM,
  type ViajeAviso,
} from './constants';
import { EliminarViaje } from './eliminar-viaje';
import { useBorradorDelViaje, type BorradorEnElViaje } from './use-borrador-del-viaje';
import { textosCambioDeCamion, type EstadoGastosAMover } from './viaje-camion';
import type { CargaClientes } from './entrega-fila';
import {
  clavesDelViaje,
  clavesParaConsultar,
  datosDelBorradorDeViaje,
  valoresDesdeDatos,
} from './viaje-borrador';
import { AvisoDeOtraVentana } from './viaje-borrador-pantallas';
import {
  avisosDeLoQuitado,
  entregasSinRevisar,
  faltaAlgo,
  quitarClientes,
  referenciasQueFaltan,
  sumarAvisos,
  type ReferenciasQueFaltan,
} from './viaje-borrador-referencias';
import { CLIENTE_SIN_REVISAR_ERROR, NO_SE_ENVIO_REVISA, REVISANDO_CLIENTES, VIAJE_RECUPERADO } from './viaje-borrador-textos';
import {
  CAMPO_DOM_IDS,
  PLIEGUE_KM_DOM_ID,
  PLIEGUE_NOTA_DOM_ID,
  RECUPERADO_DOM_ID,
  domIdOf,
  type FocusRequest,
} from './viaje-dom-ids';
import { ViajeEntregas } from './viaje-entregas';
import { ViajeKm } from './viaje-km';
import { rutaDelViaje, type DetalleAviso } from './viaje-navegacion';
import { primerErrorEnPantalla } from './viaje-orden-visual';
import {
  BOTON_AGREGAR_KM,
  BOTON_AGREGAR_NOTA,
  ETIQUETA_NOTA,
  hayDatosDeKm,
  hayErrorDeKm,
  hayTexto,
  primerCampoDeKm,
} from './viaje-pliegue';
import { recorridoSinEscribir, type Recorrido } from './viaje-recorridos';
import { RepetirRecorrido } from './viaje-repetir-recorrido';
import {
  CLIENTES_SIN_CARGAR_MESSAGE,
  SIN_ERRORES,
  emptyViajeValues,
  newEntregaRow,
  validateViajeForm,
  valuesFromViaje,
  type EntregaField,
  type EntregaFormRow,
  type KmModo,
  type ViajeDatos,
  type ViajeFormErrors,
  type ViajeFormField,
  type ViajeFormValues,
} from './viaje-form';
import { buscarViajesPorClaves, type ViajeDetalle } from './viajes-api';
import { searchDelMesDeFecha } from './viajes-filters';
import { invalidarViajes, useActualizarViaje, useCrearViaje, useEliminarViaje } from './use-viaje-mutations';

/** Un ALTA ya validado y listo para mandar, o cómo mostrar lo que no valida. */
type AltaPreparada = { ok: false; mostrar: () => void } | { ok: true; datos: ViajeDatos };

/** Cómo terminó el intento de un ALTA que no tiró error. */
type Desenlace =
  | Freno
  | { tipo: 'listo'; datos: ViajeDatos; viajeId: string }
  /** Se quitó algo que ya no existe: la persona revisa antes de volver a guardar. */
  | { tipo: 'revisar' }
  | { tipo: 'invalido'; mostrar: () => void };

/** Lo que el guardado de un recuperado necesita saber de lo último que se dibujó. */
interface RevisionDelRecuperado {
  /** Quita lo que ya no existe y lo avisa; `false` = no había nada que quitar. */
  quitar: () => boolean;
  /** El alta armada con lo que se ve ahora. */
  preparar: () => AltaPreparada;
  /**
   * La lista de clientes se está pidiendo de nuevo (o quedó en pausa) y alguna entrega todavía muestra el cliente que trajo el borrador:
   * con la lista vieja ese cliente parece existir, y puede que ya no. Hasta que termine no se envía nada.
   */
  revisandoClientes: () => boolean;
}

interface ViajeFormularioProps {
  /** Si viene, se EDITA ese viaje; si no, se crea uno nuevo. */
  viaje?: ViajeDetalle;
  /** `search` de la lista a la que volver ('' o '?mes=...'), ya validado. */
  volver: string;
  /**
   * La edición se abrió desde el detalle de ESTE viaje (ya validado en la pantalla: el `desdeViaje` del estado de
   * navegación coincide con el id de la URL). Guardar vuelve al detalle; borrar el viaje va a la lista, porque el
   * detalle ya no existiría.
   */
  desdeDetalle?: boolean;
  /** Si ese detalle se había abierto desde el detalle de un cliente (ya validado): vuelve con él, para que el detalle siga
   *  ofreciendo "volver al cliente". */
  desdeCliente?: DesdeCliente | null;
  /** El borrador del ALTA (ver `ViajeNuevo`). Al editar se ignora. */
  borrador?: BorradorEnElViaje;
}

/**
 * Formulario de viaje (alta y edición, el mismo componente).
 *
 * Orden en pantalla, de lo que casi siempre se completa a lo que casi nunca: fecha, origen, destino, camión, «Lo que
 * cobraste», entregas y, plegados detrás de un botón, los kilómetros («Agregar kilómetros») y la nota («Agregar nota»).
 * La fecha va plegada («Fecha: hoy» con «Cambiar», ver `useFechaPlegada`). Cada pliegue se ve abierto desde el principio si
 * ya tiene algo adentro, y ante un error de un campo suyo se abre en el mismo render; lo abierto queda abierto (ver
 * `usePliegue`). Los km se anotan de una de dos formas (el total o los del tablero): ver `ViajeKm`. El foco al primer
 * error sigue ese orden visual (`primerErrorEnPantalla`), no el de la validación.
 *
 * «Repetir un recorrido» (solo en un viaje nuevo y con Origen y Destino vacíos, ver `RepetirRecorrido`) va DEBAJO de
 * Destino a propósito: aparece cuando llega su consulta y desaparece al empezar a escribir sin mover el campo en el que se
 * está escribiendo.
 *
 * Resiliencia (patrón de src/lib/use-submit-feedback.ts):
 *  - El estado de los campos vive acá, en memoria, y NO se limpia si el guardado falla.
 *  - "Reintentar" reenvía el formulario con los mismos valores. En el ALTA es idempotente: un `client_ref`
 *    generado al abrir el formulario, igual en cada reintento (ver `crearViaje`), así que un reintento
 *    tras una respuesta perdida no duplica el viaje.
 *  - Tras guardar, la pantalla queda bloqueada ("Guardando…") hasta que se navega: un viaje NUEVO abre su detalle (con
 *    «Volver» a la lista de su mes); uno editado vuelve a donde se abrió (el detalle o la lista).
 *
 * Edición: "último guardado gana" entre pestañas. Se guarda un REEMPLAZO COMPLETO del viaje y de su lista
 * de entregas (las que no se mandan, se borran): si otra pestaña cambió algo mientras esta estaba abierta,
 * este guardado lo pisa.
 *
 * Camión (ver `decidirCamion`): sin camiones activos no se muestra nada y el viaje va sin camión; con uno solo, se asigna
 * solo y se muestra ("Camión: AB 123 CD", sin control); con dos o más, un viaje NUEVO llega precompletado con el camión
 * activo de la persona (si es válido) y uno EDITADO con el que ya tenía (aunque esté archivado): se ve la línea con
 * "Cambiar", que cambia el camión solo de este viaje (nunca el camión activo). Sin precompletado (sin camión activo válido,
 * o un viaje viejo sin camión) se elige con un toque. Si la lista de camiones no carga, no se guarda ("Falta cargar tus
 * camiones"). Si al editar cambia el camión y el viaje tiene gastos con otro camión, la base los mueve al nuevo: el botón
 * lo dice antes.
 *
 * Borrador (solo el ALTA, ver `ViajeNuevo` y `src/features/borrador/`): lo escrito se va guardando en el teléfono; justo antes de enviar
 * se anota la clave que se manda. Un viaje RECUPERADO de un borrador queda en modo conservador toda la vida del formulario: antes de
 * enviar se consulta por su clave (y las ya intentadas), nunca se actualiza lo ya guardado y, si algo ya existe, no se manda nada y se
 * avisa. Lo que ya no existe (un cliente, el camión) se quita solo con confirmación (y, si ya hubo un intento, recién después de
 * consultar). Si la lista de clientes todavía se está pidiendo de nuevo (o está en pausa sin señal) y alguna entrega muestra el cliente que
 * trajo el borrador, no se envía: ese cliente puede ya no existir (ver `revisandoClientes`). Lo que se manda es lo que se ve: mientras
 * trabaja, los campos quedan apagados y el alta se arma recién después de revisar. Si otra ventana tomó el borrador, se avisa en cuanto se nota (durante un envío, al terminar) y desde acá no se vuelve a
 * enviar. Un viaje NUEVO que no es recuperado se guarda como siempre (con su clave idempotente, y sin consulta previa).
 */
export function ViajeFormulario({ viaje, volver, desdeDetalle = false, desdeCliente = null, borrador }: ViajeFormularioProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const tenantId = useTenantId();
  const editando = viaje !== undefined;
  const delBorrador = editando ? undefined : borrador;
  // Fijo mientras viva el formulario: de acá salen lo que se muestra, la clave y el modo conservador.
  const [recuperado] = useState(() => delBorrador?.recuperado ?? null);

  // Los valores de partida son los de siempre (`valuesFromViaje` al editar, `emptyViajeValues` en un alta) o, en un viaje recuperado,
  // los del borrador (con `key` nuevas en las entregas).
  const [valoresIniciales] = useState<ViajeFormValues>(() =>
    viaje ? valuesFromViaje(viaje) : recuperado ? valoresDesdeDatos(recuperado.datos) : emptyViajeValues(todayLocal()),
  );
  const [values, setValues] = useState<ViajeFormValues>(valoresIniciales);
  // El cliente que trajo el borrador en cada entrega (por su `key`): sirve para revisar solo ese y no el que la persona ya cambió.
  const [clientesRecuperados] = useState<ReadonlyMap<string, string>>(
    () => new Map(recuperado === null ? [] : valoresIniciales.entregas.map((fila) => [fila.key, fila.clienteId])),
  );
  // ¿La persona cambió la fecha? La que viene puesta de entrada no cuenta como algo escrito (no genera borrador).
  const [eligioFecha, setEligioFecha] = useState(() => recuperado?.datos.eligioFecha ?? false);
  const [errors, setErrors] = useState<ViajeFormErrors>(SIN_ERRORES);
  // `domId`: el id del DOM ya resuelto cuando depende de lo que se ve (el control del camión cambia según la decisión). Si el
  // formulario reemplazó a la pregunta del borrador, arranca con el foco (el aviso del recuperado o el primer campo).
  const [focusRequest, setFocusRequest] = useState<{ target: FocusRequest; n: number; domId?: string } | null>(() =>
    delBorrador?.enfocarAlAbrir === true
      ? { target: { tipo: 'campo', field: 'origen' }, n: 1, domId: recuperado ? RECUPERADO_DOM_ID : undefined }
      : null,
  );
  // Lo que se le avisó a la persona de un viaje recuperado (lo que se quitó porque ya no existe).
  const [avisos, setAvisos] = useState<readonly string[]>([]);
  // Ya hubo un intento de guardar con este borrador (el que traía, o uno de esta sesión que no terminó bien): no se toca nada antes de
  // consultar. Solo importa en un recuperado.
  const [conIntentos, setConIntentos] = useState(() => recuperado !== null && recuperado.intentadas.length > 0);

  // Los pliegues (ver el comentario de arriba): se abren con su botón, con algo adentro o ante un error, y quedan abiertos.
  const fechaPlegada = useFechaPlegada(values.fecha, errors.campos.fecha);
  const km = usePliegue(hayDatosDeKm(values) || hayErrorDeKm(errors.campos));
  const nota = usePliegue(hayTexto(values.observaciones) || errors.campos.observaciones !== undefined);

  // Clave de idempotencia del ALTA: una vez al abrir, igual en cada reintento, nueva tras guardar. En un viaje recuperado es la que
  // traía el borrador, y se instala en el primer dibujo: antes de cualquier guardado del borrador.
  const [clientRef, setClientRef] = useState(() => (editando ? '' : (recuperado?.claves.unica ?? generateClientRef())));
  // Huellas de todo lo ya mandado con ese `clientRef` (ver `crearViaje`).
  const sentRef = useRef(new Set<string>());

  // ¿Sigue montada la pantalla? Si el usuario se va (o se cierra la sesión) mientras la escritura está en vuelo,
  // al llegar la respuesta NO se navega: lo arrastraría a Viajes desde donde esté. La invalidación de las queries
  // sí se hace igual (en `onSettled`, con el tenantId capturado al empezar). Se pone en true en el setup del efecto
  // (no solo en el valor inicial) porque StrictMode monta, desmonta y vuelve a montar.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const crear = useCrearViaje();
  const actualizar = useActualizarViaje();
  const eliminar = useEliminarViaje();
  const { run, release, pending, lento, error, retryable } = useSubmitFeedback({ context: GUARDAR_VIAJE_CONTEXT });
  // En un recuperado lo que se manda tiene que ser lo que se ve: mientras trabaja, los campos no se pueden tocar.
  const camposApagados = recuperado !== null && pending;

  // Clientes: la lista cargada + los creados en esta pantalla que la lista todavía no trae. La carga NO bloquea el
  // formulario: si falla, el error va dentro de la sección de entregas y lo tipeado se conserva. En un viaje recuperado se vuelve a
  // pedir al abrir: ahí se confirma que sus clientes siguen existiendo.
  const clientesQuery = useClientes({ revisar: recuperado !== null });
  const [creados, setCreados] = useState<ClienteOpcion[]>([]);
  const cargados = clientesQuery.data?.items;
  const clientes = useMemo(() => (cargados ? combinarClientes(cargados, creados) : null), [cargados, creados]);
  const carga: CargaClientes = cargados ? 'listo' : clientesQuery.isError ? 'error' : 'cargando';

  const registrarCliente = useCallback((cliente: ClienteOpcion) => {
    setCreados((previos) => (previos.some((previo) => previo.id === cliente.id) ? previos : [...previos, cliente]));
  }, []);

  // Camión: la lista de camiones del tenant (en caché, la misma de todas las pantallas) decide qué se muestra. Mientras no
  // cargó (o si falló) no se puede decidir, y el viaje no se guarda: sin saber si hay camiones, mandar "sin camión" podría
  // dejarlo mal asignado.
  // `fresca`: se vuelve a pedir al abrir el formulario (si no, una lista vieja con 1 solo camión asignaría ese sin mostrar el selector).
  const camionesQuery = useCamiones({ fresca: true });
  const camionesCargados = camionesQuery.data?.items;
  const original = viaje?.camion_id ?? null;
  // El camión activo de la persona (Etapa 5c) precompleta solo un viaje NUEVO; `decidirCamion` lo valida contra la lista.
  const { member } = useMember();
  const decisionCamion = camionesCargados
    ? decidirCamion({
        camiones: camionesCargados,
        original,
        contexto: 'viaje',
        modo: editando ? 'edicion' : 'nuevo',
        camionActivoId: member?.camionActivoId ?? null,
      })
    : null;
  const resolucionCamion: ResolucionCamion = decisionCamion
    ? resolverCamion(decisionCamion, values.camionId)
    : { ok: false, message: CAMIONES_SIN_CARGAR_MESSAGE };
  const camionNuevo = resolucionCamion.ok ? resolucionCamion.camionId : null;

  // Al editar, si el camión cambia a otro (no a "sin camión"), la base mueve los gastos del viaje que tenían otro camión:
  // se cuentan FRESCOS para decirlo en el botón antes de guardar.
  const cambiaCamion = viaje !== undefined && camionNuevo !== null && camionNuevo !== original;
  const gastosAMover = useGastosAMover(viaje?.id ?? null, camionNuevo, cambiaCamion);
  const estadoGastosAMover: EstadoGastosAMover = !cambiaCamion
    ? { tipo: 'sin-cambio' }
    : gastosAMover.fetchStatus === 'idle' && gastosAMover.data !== undefined && !gastosAMover.isError
      ? { tipo: 'listo', cantidad: gastosAMover.data }
      : gastosAMover.fetchStatus === 'idle' && gastosAMover.isError
        ? { tipo: 'error' }
        : { tipo: 'cargando' };
  const textosGuardar = textosCambioDeCamion(
    estadoGastosAMover,
    etiquetaCamion(camionesCargados ? buscarCamion(camionesCargados, camionNuevo) : null),
  );

  // --- el borrador ---

  // Se guarda el camión que se VE (el precompletado, el único o el elegido), no solo el que se tocó.
  const camionALaVista = resolucionCamion.ok && resolucionCamion.camionId !== null ? resolucionCamion.camionId : values.camionId;
  const datosParaElBorrador = datosDelBorradorDeViaje({ values, eligioFecha, camionId: camionALaVista });
  useBorradorDelViaje(delBorrador, datosParaElBorrador, () => clavesDelViaje(clientRef));

  // Un viaje recuperado: qué de lo que nombra ya no está. Solo cuenta lo confirmado recién (una lista cargando, con error o cortada no
  // quita nada).
  const clientesConfirmados =
    clientesQuery.isFetchedAfterMount && !clientesQuery.isError && !clientesQuery.isFetching && clientesQuery.data?.truncado === false;
  const camionesConfirmados =
    camionesQuery.isFetchedAfterMount && !camionesQuery.isError && !camionesQuery.isFetching && camionesQuery.data?.truncado === false;
  const faltan: ReferenciasQueFaltan | null =
    recuperado === null
      ? null
      : referenciasQueFaltan({
          camionRecuperado: recuperado.datos.camionId,
          clientesRecuperados,
          actual: { entregas: values.entregas, camionId: values.camionId },
          clientes: clientesConfirmados ? clientes : null,
          camiones: camionesConfirmados ? (camionesCargados ?? null) : null,
        });
  // Las entregas que todavía muestran el cliente recuperado sin que esté en la lista que tenemos: se ven como «Cliente sin revisar».
  const sinRevisar = entregasSinRevisar(values.entregas, clientesRecuperados, clientes);
  // La lista de la caché tiene a ese cliente (por eso no se ve «sin revisar»), pero la que se pidió al abrir todavía no llegó (en vuelo o
  // en pausa sin señal): no se envía hasta que llegue. Si la persona ya cambió ese cliente por otro, no hay nada que esperar.
  const clientesSinTerminarDeRevisar =
    recuperado !== null &&
    clientesQuery.fetchStatus !== 'idle' &&
    values.entregas.some((fila) => fila.clienteId !== '' && clientesRecuperados.get(fila.key) === fila.clienteId);

  /** Quita lo que ya no existe y lo avisa. Lo escrito en cada entrega se conserva: solo se vacía su cliente. */
  function quitarLoQueFalta(lo: ReferenciasQueFaltan, alEnviar: boolean) {
    const nuevos = avisosDeLoQuitado(lo, values.entregas);
    if (alEnviar) nuevos.push(NO_SE_ENVIO_REVISA);
    setValues((previos) => ({
      ...previos,
      entregas: quitarClientes(previos.entregas, lo.entregas),
      camionId: lo.camion ? '' : previos.camionId,
    }));
    setErrors(SIN_ERRORES);
    setAvisos((previos) => sumarAvisos(previos, nuevos));
  }

  // Sin ningún intento de guardar, se quita apenas se confirma (ajuste de estado durante el dibujo: al aplicarlo deja de faltar). Con un
  // intento no se toca nada hasta haber consultado: lo hace el guardado.
  if (faltan !== null && faltaAlgo(faltan) && !conIntentos && !pending) quitarLoQueFalta(faltan, false);

  // Foco al primer campo con error (o al lugar que se pide), después de que se pinte. Es un efecto que solo toca el DOM.
  useEffect(() => {
    if (!focusRequest) return;
    const element = document.getElementById(focusRequest.domId ?? domIdOf(focusRequest.target));
    if (!element) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'center' }); // centrado: no queda bajo el header fijo
  }, [focusRequest]);

  function pedirFoco(target: FocusRequest, domIdForzado?: string) {
    // El camión no tiene un único control: el foco va al que se está mostrando (botón, lista o bloque).
    const domId =
      domIdForzado ??
      (target.tipo === 'campo' && target.field === 'camionId' ? domIdDelCamion(CAMPO_DOM_IDS.camionId, decisionCamion) : undefined);
    setFocusRequest((previous) => ({ target, n: (previous?.n ?? 0) + 1, domId }));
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

  /** Todos los campos sueltos son texto (lo que tipeó la persona). Tocar un campo descarta su error. */
  function setField(field: ViajeFormField, value: string) {
    setValues((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) =>
      previous.campos[field] === undefined ? previous : { ...previous, campos: { ...previous.campos, [field]: undefined } },
    );
  }

  function cambiarFecha(valor: string) {
    setField('fecha', valor);
    // Volver a la que venía puesta es no haber elegido (salvo que ya se hubiera elegido en el borrador recuperado).
    setEligioFecha(recuperado?.datos.eligioFecha === true || valor !== valoresIniciales.fecha);
  }

  /** Elegir un recorrido reciente completa SOLO origen y destino (y descarta sus errores); el foco sigue en «Lo que cobraste»
   *  (el botón tocado desaparece). */
  function repetirRecorrido({ origen, destino }: Recorrido) {
    setField('origen', origen);
    setField('destino', destino);
    pedirFoco({ tipo: 'campo', field: 'ingreso' });
  }

  /** «Cambiar» y los botones de los pliegues: se despliega y el foco pasa al primer campo (el efecto del foco corre cuando ya existe). */
  function abrirFecha() {
    fechaPlegada.abrir();
    pedirFoco({ tipo: 'campo', field: 'fecha' });
  }

  function abrirKm() {
    km.abrir();
    pedirFoco({ tipo: 'campo', field: primerCampoDeKm(values.kmModo) });
  }

  function abrirNota() {
    nota.abrir();
    pedirFoco({ tipo: 'campo', field: 'observaciones' });
  }

  /** «Anotar los del tablero» / «Anotar solo el total»: cambia la forma de anotar los km y el foco pasa a su primer campo. */
  function cambiarModoDeKm(modo: KmModo) {
    setValues((previous) => ({ ...previous, kmModo: modo }));
    // Los errores de km eran del modo que se acaba de ocultar (se conservan los textos, pero no se envían ni se validan).
    setErrors((previous) => ({
      ...previous,
      campos: { ...previous.campos, kmInicial: undefined, kmFinal: undefined, kmRecorridos: undefined },
    }));
    pedirFoco({ tipo: 'campo', field: primerCampoDeKm(modo) });
  }

  const setEntrega = useCallback(
    (key: string, cambios: Partial<Pick<EntregaFormRow, 'clienteId' | 'incidencias'>>) => {
      setValues((previous) => ({
        ...previous,
        entregas: previous.entregas.map((fila) => (fila.key === key ? { ...fila, ...cambios } : fila)),
      }));
      setErrors((previous) => {
        const actuales = previous.entregas[key];
        if (!actuales) return previous;
        const siguientes = { ...actuales };
        let hubo = false;
        for (const campo of Object.keys(cambios) as EntregaField[]) {
          if (siguientes[campo] !== undefined) {
            siguientes[campo] = undefined;
            hubo = true;
          }
        }
        return hubo ? { ...previous, entregas: { ...previous.entregas, [key]: siguientes } } : previous;
      });
    },
    [],
  );

  function agregarEntrega() {
    const fila = newEntregaRow();
    setValues((previous) => ({ ...previous, entregas: [...previous.entregas, fila] }));
    setErrors((previous) => (previous.entregasGeneral === undefined ? previous : { ...previous, entregasGeneral: undefined }));
    // La fila nueva se lleva el foco (en el celular abre la lista de clientes al tocarla).
    pedirFoco({ tipo: 'entrega', key: fila.key, field: 'clienteId' });
  }

  const quitarEntrega = useCallback((key: string) => {
    setValues((previous) => ({ ...previous, entregas: previous.entregas.filter((fila) => fila.key !== key) }));
    setErrors((previous) => {
      if (previous.entregas[key] === undefined && previous.entregasGeneral === undefined) return previous;
      const resto = { ...previous.entregas };
      delete resto[key];
      return { ...previous, entregas: resto, entregasGeneral: undefined };
    });
    // La fila con foco desaparece: el foco vuelve al botón de agregar (si no, se pierde y el teclado empieza de cero).
    setFocusRequest((previous) => ({ target: { tipo: 'agregar' }, n: (previous?.n ?? 0) + 1 }));
  }, []);

  // --- guardar ---

  /** Los errores de la validación, con el de un cliente recuperado que no pudimos comprobar dicho con claridad. */
  function conClienteSinRevisar(errores: ViajeFormErrors): ViajeFormErrors {
    const keys = [...sinRevisar].filter((key) => errores.entregas[key]?.clienteId !== undefined);
    if (keys.length === 0) return errores;
    const entregas = { ...errores.entregas };
    for (const key of keys) entregas[key] = { ...entregas[key], clienteId: CLIENTE_SIN_REVISAR_ERROR };
    return { ...errores, entregas };
  }

  /** El alta de lo que hay en pantalla: validada y lista para mandar, o cómo mostrar lo que no valida. */
  function prepararElAlta(): AltaPreparada {
    const validation = validateViajeForm(values, { today: todayLocal(), clientes, camion: resolucionCamion });
    if (validation.ok) return { ok: true, datos: validation.datos };
    const errores = conClienteSinRevisar(validation.errors);
    return {
      ok: false,
      mostrar: () => {
        setErrors(errores);
        // El foco va al primer error DE ARRIBA HACIA ABAJO en la pantalla (el `focus` de la validación sigue otro orden).
        pedirFoco(primerErrorEnPantalla(errores, values.entregas) ?? validation.focus);
      },
    };
  }

  // Lo último que se dibujó, para el guardado de un recuperado: mientras consulta, las listas pueden haber llegado.
  const revisionRef = useRef<RevisionDelRecuperado>({ quitar: () => false, preparar: prepararElAlta, revisandoClientes: () => false });
  useLayoutEffect(() => {
    revisionRef.current = {
      quitar: () => {
        if (faltan === null || !faltaAlgo(faltan)) return false;
        quitarLoQueFalta(faltan, true);
        return true;
      },
      preparar: prepararElAlta,
      revisandoClientes: () => clientesSinTerminarDeRevisar,
    };
  });

  /** ¿Ya hay un viaje con alguna de las claves de este? (solo lectura; si no se puede consultar, tira y no se envía). */
  async function consultarClaves(): Promise<Freno | null> {
    const claves = clavesParaConsultar(clientRef, delBorrador?.escritor.intentadas() ?? []);
    const freno = await consultarYaGuardados(claves, buscarViajesPorClaves);
    // Está guardado y la lista puede no saberlo (la respuesta se había perdido).
    if (freno) invalidarViajes(queryClient, tenantId);
    return freno;
  }

  /** Lo obligatorio de un viaje RECUPERADO antes de enviar: consultar por su clave y revisar lo que ya no existe. */
  async function revisarRecuperado(): Promise<Desenlace | null> {
    const freno = await consultarClaves();
    if (freno) return freno;
    if (revisionRef.current.quitar()) return { tipo: 'revisar' };
    return null;
  }

  /**
   * No se mandó nada y se cuenta en otra pantalla: ya estaba guardado, o desde este formulario ya no se puede seguir. El borrador
   * NO se quita acá: sigue con su clave hasta que la persona toque «Entendido», y si sale sin tocarlo, al volver se vuelve a avisar.
   */
  function resolver(freno: Freno) {
    delBorrador?.alResolver(
      freno.tipo === 'ya-estaba'
        ? { tipo: 'ya-estaba', datos: datosParaElBorrador, fecha: freno.fecha ?? datosParaElBorrador.fecha }
        : freno,
    );
  }

  /** Tras guardar bien: la clave nueva y a su detalle (ahí se le anotan los gastos). */
  function terminarBien({ columns }: ViajeDatos, viajeId: string) {
    sentRef.current.clear();
    setClientRef(generateClientRef());
    if (isUuid(viajeId)) {
      // Viaje NUEVO: a su detalle, y «Volver» lleva a la lista de su mes. Ruta armada acá y solo con un uuid validado.
      navigate(rutaDelViaje(viajeId.toLowerCase()), {
        replace: true,
        state: { aviso: 'viaje-guardado' satisfies DetalleAviso, volver: searchDelMesDeFecha(columns.fecha) },
      });
      return;
    }
    // Un alta cuyo id no sea un uuid: a la lista del mes del viaje (si es de otro mes, así se ve que quedó guardado).
    navigate(`/viajes${searchDelMesDeFecha(columns.fecha)}`, { replace: true, state: { aviso: 'guardado' satisfies ViajeAviso } });
  }

  /** El ALTA: validar, (en un recuperado) revisar, anotar el intento y recién ahí mandar. */
  async function guardarAlta() {
    const preparada = prepararElAlta();
    // Lo que no valida se muestra en el acto. La excepción es un recuperado CON intentos: primero consulta, porque puede estar ya
    // guardado, o lo que falla puede ser algo que ya no existe (y solo se quita después de consultar).
    if ((recuperado === null || !conIntentos) && !preparada.ok) {
      preparada.mostrar();
      return;
    }
    if (preparada.ok) setErrors(SIN_ERRORES);

    const intento = { empezo: false };
    const result = await run<Desenlace>(async () => {
      let alta: AltaPreparada = preparada;
      if (recuperado !== null) {
        const frenado = await revisarRecuperado();
        if (frenado) return frenado;
        // Se manda lo que se ve AHORA: mientras se revisaba pudieron llegar las listas.
        alta = revisionRef.current.preparar();
        // Lo que no valida se muestra como siempre; lo que valida contra una lista de clientes que todavía se está revisando, no sale.
        // No cuenta como intento (no se llegó a mandar nada): «Guardar» de nuevo cuando termine de revisar.
        if (alta.ok && revisionRef.current.revisandoClientes()) throw new UserMessageError(REVISANDO_CLIENTES, { retryable: true });
      }
      if (!alta.ok) return { tipo: 'invalido', mostrar: alta.mostrar };
      setErrors(SIN_ERRORES);
      if (delBorrador) {
        // Justo antes de mandar: el borrador anota lo que se intenta. Si ya no es de esta ventana, no se manda.
        const freno = await anotarIntento({
          escritor: delBorrador.escritor,
          claves: [clientRef],
          yaConsultado: recuperado !== null,
          hayBorradorGuardado: delBorrador.hayBorradorGuardado,
          consultar: consultarClaves,
        });
        if (freno) return freno;
      }
      intento.empezo = true;
      // `crearViaje` trata "ya estaba guardado" (creado = false) como éxito, salvo en un viaje recuperado.
      const { resultado, viajeId } = await crear.mutateAsync({
        tenantId,
        datos: alta.datos,
        clientRef,
        sent: sentRef.current,
        sinActualizar: recuperado !== null,
      });
      if (resultado === 'ya-existia') return { tipo: 'ya-estaba', fecha: null };
      // Guardado confirmado: el borrador se quita ACÁ, aunque la persona ya no esté en la pantalla.
      delBorrador?.escritor.exito();
      return { tipo: 'listo', datos: alta.datos, viajeId };
    });

    if (!result.ok) {
      // El intento empezó y no terminó bien (el error ya se muestra en la SubmitBar, sin tocar los campos).
      if (intento.empezo) setConIntentos(true);
      return;
    }
    if (!mountedRef.current) return; // se fue de la pantalla mientras guardaba: no arrastrarlo a otra

    const desenlace = result.data;
    switch (desenlace.tipo) {
      case 'listo':
        terminarBien(desenlace.datos, desenlace.viajeId);
        return;
      case 'invalido':
        release();
        desenlace.mostrar();
        return;
      case 'revisar':
        release();
        pedirFoco({ tipo: 'campo', field: 'origen' }, RECUPERADO_DOM_ID);
        return;
      case 'ya-estaba':
      case 'salida':
        resolver(desenlace);
        return;
    }
  }

  /** La edición de un viaje (nunca toca el borrador del alta). */
  async function guardarEdicion(editado: ViajeDetalle) {
    const validation = validateViajeForm(values, { today: todayLocal(), clientes, camion: resolucionCamion });
    if (!validation.ok) {
      setErrors(validation.errors);
      // El foco va al primer error DE ARRIBA HACIA ABAJO en la pantalla (el `focus` de la validación sigue otro orden).
      pedirFoco(primerErrorEnPantalla(validation.errors, values.entregas) ?? validation.focus);
      return;
    }
    setErrors(SIN_ERRORES);
    const { datos } = validation;

    const result = await run<null>(async () => {
      // Reemplazo completo, con el camión del FORMULARIO (`datos.columns.camion_id`): el que ya tenía o el elegido.
      await actualizar.mutateAsync({ tenantId, viajeId: editado.id, datos });
      return null;
    });

    if (!result.ok) return; // el error ya se muestra en la SubmitBar, sin tocar los campos
    if (!mountedRef.current) return; // se fue de la pantalla mientras guardaba: no arrastrarlo a otra

    if (desdeDetalle) {
      // Se abrió desde el detalle: se vuelve a ESE viaje (`editado.id` es el que devolvió la base). Ruta armada acá.
      navigate(rutaDelViaje(editado.id), {
        replace: true,
        state: { aviso: 'viaje-guardado' satisfies DetalleAviso, volver, ...estadoDesdeCliente(desdeCliente) },
      });
      return;
    }
    // Una edición abierta desde la lista: a la lista del mes del viaje (si es de otro mes, así se ve que quedó guardado).
    navigate(`/viajes${searchDelMesDeFecha(datos.columns.fecha)}`, {
      replace: true,
      state: { aviso: 'guardado' satisfies ViajeAviso },
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Solo importa en un recuperado (los demás no envuelven los campos): ver el efecto del foco.
    if (!pending) {
      const enfocado = document.activeElement;
      focoAlEnviarRef.current = enfocado instanceof HTMLElement && camposRef.current?.contains(enfocado) === true ? enfocado : null;
    }
    if (viaje) await guardarEdicion(viaje);
    else await guardarAlta();
  }

  const today = todayLocal();
  const observacionesLength = charLength(values.observaciones, MAX_OBSERVACIONES);

  // El aviso de "todavía no se pudo traer la lista de clientes" deja de valer apenas la lista carga.
  const entregasGeneral =
    errors.entregasGeneral === CLIENTES_SIN_CARGAR_MESSAGE && clientes !== null ? undefined : errors.entregasGeneral;

  // Todo lo que se completa; la barra de guardado queda aparte. En un viaje recuperado va dentro de un `fieldset` (ver abajo).
  const campos = (
    <>
      <FechaPlegada
        id={CAMPO_DOM_IDS.fecha}
        min={MIN_FECHA}
        today={today}
        value={values.fecha}
        onChange={cambiarFecha}
        abierta={fechaPlegada.visible}
        onAbrir={abrirFecha}
        error={errors.campos.fecha}
      />

      <div className="grid gap-5 sm:grid-cols-2">
        <TextoViaje
          id={CAMPO_DOM_IDS.origen}
          label="Origen"
          value={values.origen}
          onChange={(value) => setField('origen', value)}
          error={errors.campos.origen}
        />
        <TextoViaje
          id={CAMPO_DOM_IDS.destino}
          label="Destino"
          value={values.destino}
          onChange={(value) => setField('destino', value)}
          error={errors.campos.destino}
        />
      </div>

      {editando ? null : <RepetirRecorrido visible={recorridoSinEscribir(values)} onElegir={repetirRecorrido} />}

      <CamionSelector
        id={CAMPO_DOM_IDS.camionId}
        decision={decisionCamion}
        value={values.camionId}
        onChange={(camionId) => setField('camionId', camionId)}
        error={errors.campos.camionId}
        carga={{
          estado: camionesCargados ? 'listo' : camionesQuery.isError ? 'error' : 'cargando',
          error: camionesQuery.error,
          reintentando: camionesQuery.isFetching,
          onReintentar: () => void camionesQuery.refetch(),
        }}
        // En un viaje nunca se carga un camión en línea (sin camiones activos el viaje va sin camión).
        esAdmin={false}
        esElPrimero={false}
        onCamionListo={() => {}}
      />

      <NumberField
        id={CAMPO_DOM_IDS.ingreso}
        label="Lo que cobraste"
        kind="dinero"
        allowZero
        optional
        value={values.ingreso}
        onChange={(value) => setField('ingreso', value)}
        error={errors.campos.ingreso}
      />

      <ViajeEntregas
        entregas={values.entregas}
        errors={errors}
        entregasGeneral={entregasGeneral}
        clientes={clientes}
        clientesTruncado={clientesQuery.data?.truncado ?? false}
        carga={carga}
        errorClientes={
          carga === 'error'
            ? {
                message: `No pudimos cargar los clientes. ${mapDataError(clientesQuery.error)}`,
                reintentando: clientesQuery.isFetching,
                onReintentar: () => void clientesQuery.refetch(),
              }
            : null
        }
        entregasSinRevisar={sinRevisar}
        onAgregar={agregarEntrega}
        onQuitar={quitarEntrega}
        onChange={setEntrega}
        onClienteCreado={registrarCliente}
      />

      {/* Lo que casi nunca se completa, al final y separado de las entregas (es del viaje, no de una entrega). */}
      <div className="space-y-5 border-t border-border pt-5">
        <Pliegue id={PLIEGUE_KM_DOM_ID} abierto={km.visible} texto={BOTON_AGREGAR_KM} onAbrir={abrirKm}>
          <ViajeKm values={values} errors={errors.campos} onChange={setField} onCambiarModo={cambiarModoDeKm} />
        </Pliegue>
        <Pliegue id={PLIEGUE_NOTA_DOM_ID} abierto={nota.visible} texto={BOTON_AGREGAR_NOTA} onAbrir={abrirNota}>
          <TextareaField
            id={CAMPO_DOM_IDS.observaciones}
            label={ETIQUETA_NOTA}
            optional
            value={values.observaciones}
            onChange={(value) => setField('observaciones', value)}
            hint={
              observacionesLength > MAX_OBSERVACIONES
                ? `Más de ${MAX_OBSERVACIONES} caracteres: acórtala.`
                : observacionesLength >= TEXTO_COUNTER_FROM
                  ? `${observacionesLength} de ${MAX_OBSERVACIONES} caracteres`
                  : undefined
            }
            error={errors.campos.observaciones}
          />
        </Pliegue>
      </div>
    </>
  );

  return (
    <div className="space-y-8">
      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="space-y-6">
        {/* Con la cuenta «solo para mirar» «Guardar» queda desactivado: esto explica por qué, arriba, donde se ve sin bajar. */}
        <NotaSoloLectura />
        {/* Durante un envío no se muestra: ese envío todavía puede terminar guardando. Si el formulario sigue, aparece al terminar. */}
        {delBorrador?.perdido === true && !pending ? <AvisoDeOtraVentana onReabrir={delBorrador.onReabrir} /> : null}

        {/* Un viaje recuperado de un borrador: se dice, junto con lo que hubo que quitar. Recibe el foco al abrirse y si al guardar
            se quitó algo. */}
        {recuperado !== null ? (
          <div
            id={RECUPERADO_DOM_ID}
            tabIndex={-1}
            role="status"
            className="space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <p className="font-medium">{VIAJE_RECUPERADO}</p>
            {avisos.map((aviso) => (
              <p key={aviso}>{aviso}</p>
            ))}
          </div>
        ) : null}

        {/* Solo un recuperado envuelve los campos, para apagarlos mientras trabaja; `min-w-0`: un `fieldset` no se achica solo. */}
        {recuperado === null ? (
          campos
        ) : (
          <fieldset ref={camposRef} disabled={camposApagados} className="min-w-0 space-y-6">
            {campos}
          </fieldset>
        )}

        {/* Si el camión cambia y el viaje tiene gastos con otro camión, la base los mueve: queda dicho antes de guardar. */}
        <p aria-live="polite" className={textosGuardar.aviso ? 'text-base font-medium' : 'sr-only'}>
          {textosGuardar.aviso ?? ''}
        </p>
        <SubmitBar
          pending={pending}
          lento={lento}
          error={error}
          retryable={retryable}
          label={textosGuardar.label}
          disabled={!textosGuardar.puedeGuardar}
        />
      </form>

      {viaje ? (
        <div className="border-t border-border pt-6">
          <EliminarViaje
            viajeId={viaje.id}
            onConfirm={async (conteosMostrados) => {
              try {
                await eliminar.mutateAsync({ tenantId, id: viaje.id, conteosMostrados });
              } catch (failure) {
                // 0 filas: el viaje ya no estaba. Para un borrado es lo mismo que éxito: se sigue a la lista.
                if (!(failure instanceof RecordNotFoundError)) throw failure;
              }
              if (!mountedRef.current) return; // se fue de la pantalla mientras borraba
              navigate(`/viajes${volver}`, { replace: true, state: { aviso: 'eliminado' satisfies ViajeAviso } });
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

interface TextoViajeProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
}

/** Texto de una línea obligatorio de hasta `MAX_TEXTO` caracteres (origen, destino). Sin `maxLength`: cortar en
 *  silencio lo que se pega es peor que avisar (el límite se valida al guardar, con mensaje). */
function TextoViaje({ id, label, value, onChange, error }: TextoViajeProps) {
  return (
    <FieldShell id={id} label={label} error={error}>
      {(control) => (
        <Input
          {...control}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          autoComplete="off"
          // Son nombres de lugares: el teclado del celular arranca cada palabra con mayúscula. Lo tipeado no se toca.
          autoCapitalize="words"
          enterKeyHint="next"
        />
      )}
    </FieldShell>
  );
}
