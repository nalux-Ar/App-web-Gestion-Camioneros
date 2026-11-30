import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';

import { FechaPlegada } from '@/components/shared/fecha-plegada';
import { NumberField } from '@/components/shared/number-field';
import { Pliegue } from '@/components/shared/pliegue';
import { SubmitBar } from '@/components/shared/submit-bar';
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
import { mapDataError, RecordNotFoundError } from '@/lib/data-errors';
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
import { textosCambioDeCamion, type EstadoGastosAMover } from './viaje-camion';
import type { CargaClientes } from './entrega-fila';
import { CAMPO_DOM_IDS, PLIEGUE_KM_DOM_ID, PLIEGUE_NOTA_DOM_ID, domIdOf, type FocusRequest } from './viaje-dom-ids';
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
  type ViajeFormErrors,
  type ViajeFormField,
  type ViajeFormValues,
} from './viaje-form';
import type { ViajeDetalle } from './viajes-api';
import { searchDelMesDeFecha } from './viajes-filters';
import { useActualizarViaje, useCrearViaje, useEliminarViaje } from './use-viaje-mutations';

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
 */
export function ViajeFormulario({ viaje, volver, desdeDetalle = false, desdeCliente = null }: ViajeFormularioProps) {
  const navigate = useNavigate();
  const tenantId = useTenantId();
  const editando = viaje !== undefined;

  const [values, setValues] = useState<ViajeFormValues>(() =>
    viaje ? valuesFromViaje(viaje) : emptyViajeValues(todayLocal()),
  );
  const [errors, setErrors] = useState<ViajeFormErrors>(SIN_ERRORES);
  // `domId`: el id del DOM ya resuelto cuando depende de lo que se ve (el control del camión cambia según la decisión).
  const [focusRequest, setFocusRequest] = useState<{ target: FocusRequest; n: number; domId?: string } | null>(null);

  // Los pliegues (ver el comentario de arriba): se abren con su botón, con algo adentro o ante un error, y quedan abiertos.
  const fechaPlegada = useFechaPlegada(values.fecha, errors.campos.fecha);
  const km = usePliegue(hayDatosDeKm(values) || hayErrorDeKm(errors.campos));
  const nota = usePliegue(hayTexto(values.observaciones) || errors.campos.observaciones !== undefined);

  // Clave de idempotencia del ALTA: una vez al abrir, igual en cada reintento, nueva tras guardar.
  const [clientRef, setClientRef] = useState(() => (editando ? '' : generateClientRef()));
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
  const { run, pending, lento, error, retryable } = useSubmitFeedback({ context: GUARDAR_VIAJE_CONTEXT });

  // Clientes: la lista cargada + los creados en esta pantalla que la lista todavía no trae. La carga NO bloquea el
  // formulario: si falla, el error va dentro de la sección de entregas y lo tipeado se conserva.
  const clientesQuery = useClientes();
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

  // Foco al primer campo con error (o al lugar que se pide), después de que se pinte. Es un efecto que solo toca el DOM.
  useEffect(() => {
    if (!focusRequest) return;
    const element = document.getElementById(focusRequest.domId ?? domIdOf(focusRequest.target));
    if (!element) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'center' }); // centrado: no queda bajo el header fijo
  }, [focusRequest]);

  function pedirFoco(target: FocusRequest) {
    // El camión no tiene un único control: el foco va al que se está mostrando (botón, lista o bloque).
    const domId =
      target.tipo === 'campo' && target.field === 'camionId' ? domIdDelCamion(CAMPO_DOM_IDS.camionId, decisionCamion) : undefined;
    setFocusRequest((previous) => ({ target, n: (previous?.n ?? 0) + 1, domId }));
  }

  /** Todos los campos sueltos son texto (lo que tipeó la persona). Tocar un campo descarta su error. */
  function setField(field: ViajeFormField, value: string) {
    setValues((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) =>
      previous.campos[field] === undefined ? previous : { ...previous, campos: { ...previous.campos, [field]: undefined } },
    );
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

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const validation = validateViajeForm(values, { today: todayLocal(), clientes, camion: resolucionCamion });
    if (!validation.ok) {
      setErrors(validation.errors);
      // El foco va al primer error DE ARRIBA HACIA ABAJO en la pantalla (el `focus` de la validación sigue otro orden).
      pedirFoco(primerErrorEnPantalla(validation.errors, values.entregas) ?? validation.focus);
      return;
    }
    setErrors(SIN_ERRORES);
    const { datos } = validation;

    // Devuelve el id del viaje creado (null al editar).
    const result = await run<string | null>(async () => {
      if (viaje) {
        // Reemplazo completo, con el camión del FORMULARIO (`datos.columns.camion_id`): el que ya tenía o el elegido.
        await actualizar.mutateAsync({ tenantId, viajeId: viaje.id, datos });
        return null;
      }
      // `crearViaje` trata "ya estaba guardado" (creado = false) como éxito.
      const { viajeId } = await crear.mutateAsync({ tenantId, datos, clientRef, sent: sentRef.current });
      return viajeId;
    });

    if (!result.ok) return; // el error ya se muestra en la SubmitBar, sin tocar los campos
    if (!mountedRef.current) return; // se fue de la pantalla mientras guardaba: no arrastrarlo a otra

    if (!editando) {
      sentRef.current.clear();
      setClientRef(generateClientRef());
    }
    if (viaje && desdeDetalle) {
      // Se abrió desde el detalle: se vuelve a ESE viaje (`viaje.id` es el que devolvió la base). Ruta armada acá.
      navigate(rutaDelViaje(viaje.id), {
        replace: true,
        state: { aviso: 'viaje-guardado' satisfies DetalleAviso, volver, ...estadoDesdeCliente(desdeCliente) },
      });
      return;
    }
    if (isUuid(result.data)) {
      // Viaje NUEVO: a su detalle (ahí se le anotan los gastos), y «Volver» lleva a la lista de su mes. Ruta armada acá y
      // solo con un uuid validado.
      navigate(rutaDelViaje(result.data.toLowerCase()), {
        replace: true,
        state: { aviso: 'viaje-guardado' satisfies DetalleAviso, volver: searchDelMesDeFecha(datos.columns.fecha) },
      });
      return;
    }
    // Una edición abierta desde la lista (o un alta cuyo id no sea un uuid): a la lista del mes del viaje (si es de otro
    // mes, así se ve que quedó guardado).
    navigate(`/viajes${searchDelMesDeFecha(datos.columns.fecha)}`, {
      replace: true,
      state: { aviso: 'guardado' satisfies ViajeAviso },
    });
  }

  const today = todayLocal();
  const observacionesLength = charLength(values.observaciones, MAX_OBSERVACIONES);

  // El aviso de "todavía no se pudo traer la lista de clientes" deja de valer apenas la lista carga.
  const entregasGeneral =
    errors.entregasGeneral === CLIENTES_SIN_CARGAR_MESSAGE && clientes !== null ? undefined : errors.entregasGeneral;

  return (
    <div className="space-y-8">
      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="space-y-6">
        <FechaPlegada
          id={CAMPO_DOM_IDS.fecha}
          min={MIN_FECHA}
          today={today}
          value={values.fecha}
          onChange={(value) => setField('fecha', value)}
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
