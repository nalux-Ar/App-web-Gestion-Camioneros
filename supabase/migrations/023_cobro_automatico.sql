-- =====================================================================
-- 023_cobro_automatico.sql — Elan (cobro automático mensual con Mercado Pago: parte de base)
-- =====================================================================
-- Qué hace: deja lista la base para que el servidor (dos Edge Functions que se
-- escriben aparte) cobre solo todos los meses. La base NO habla con Mercado Pago:
-- recibe del servidor hechos ya verificados (el servidor vuelve a consultar a Mercado
-- Pago antes de llamar) y los aplica con reglas estrictas. Crea:
--   * Cinco tablas en elan_privado (el esquema que la API no expone):
--       cobro_config  UNA fila: modo (apagado | prueba | real) y precio mensual.
--       mp_planes     plan de Mercado Pago -> cuenta, monto y modo.
--       mp_cobros     el débito automático (preapproval) -> plan y cuenta, con su estado.
--       mp_pagos      un pago real = un mes (único por id de pago real de Mercado Pago).
--       mp_eventos    bitácora mínima de avisos.
--   * Funciones en public SOLO para el servidor (service_role):
--       cobro_preparar, cobro_guardar_plan, cobro_registrar_cobro,
--       cobro_registrar_pago, cobro_para_cancelar, cobro_retirar_plan.
--     Más helpers internos sin acceso para nadie (fn_cobro_*, fn_mp_*).
--   * Cambios en funciones que ya existen:
--       mi_suscripcion()              5 columnas más AL FINAL (se borra y se vuelve a crear).
--       admin_listar_suscripciones()  1 columna más AL FINAL (se borra y se vuelve a crear).
--       borrar_mi_cuenta(text)        se niega (PT409) si hay un cobro vivo.
--     y una función nueva del panel de la dueña: admin_cobros_con_problemas().
-- No toca ninguna tabla, policy ni trigger existente, ni admin_sumar_mes, ni
-- fn_admin_filas, ni suscripcion_calcular.
--
-- Orden de aplicación: 23. Requiere 001 a 003 y 005 a 022. El test de aislamiento
-- completo (sección 31 incluida) asume 001 a 003 y 005 a 023.
-- Despliegue: ANTES de publicar las Edge Functions y el front que usen estas
-- funciones o los campos nuevos. Después de aplicar: regenerar src/lib/database.types.ts.
-- ES INERTE AL APLICARSE: cobro_config nace en 'apagado' y sin precio. Con 'apagado'
-- nadie ve un precio ni puede pagar automático, los campos nuevos de mi_suscripcion()
-- salen en NULL/false y lo que anda hoy (pago por link y «Sumar 1 mes») sigue igual.
-- PARA PRENDERLO (a mano, desde el panel de Supabase, nunca desde el repo ni la app;
-- el precio real NO va en ningún archivo del repo):
--   update elan_privado.cobro_config set precio_mensual = <monto>, modo = 'prueba' where id;
-- La base rechaza salir de 'apagado' sin un precio mayor que cero.
-- NO agregar elan_privado a los «Exposed schemas» de la API.
--
-- ---------------------------------------------------------------------
-- Qué es un cobro «vivo» (y por qué)
-- ---------------------------------------------------------------------
-- Vivo = estado pending, authorized o paused. Muerto = cancelled (en Mercado Pago, un
-- débito cancelado no se puede reactivar).
--   * authorized: cobra todos los meses.
--   * pending: el cliente todavía no terminó o el cobro está en trámite; puede pasar a
--     authorized sin que nadie haga nada.
--   * paused: no cobra hoy, pero quien paga puede reactivarlo y volvería a cobrar. Si se
--     contara como muerto, se podría borrar la cuenta y después seguir cobrando.
-- Es una columna generada (mp_cobros.vivo), así las funciones y los tests usan siempre la
-- misma definición. Vivo frena el borrado de la cuenta y se puede cancelar.
--
-- Activo = authorized o paused (otra columna generada, mp_cobros.activo): el débito que de
-- verdad puede cobrar. Un pending NO es activo: nunca es duplicado, nunca hace duplicado a
-- otro y no frena un pago nuevo. Un pending abandonado (alguien abrió el pago y no lo
-- terminó) no puede ganarle a un cobro autorizado ni dejar a la cuenta sin poder pagar.
--
-- ---------------------------------------------------------------------
-- Reglas del dinero (cobro_registrar_pago)
-- ---------------------------------------------------------------------
--   * UN mes por id de pago real (mp_pagos.mp_pago_id es la clave primaria), no por
--     aviso: el mismo pago puede llegar repetido o a la vez en dos llamadas; suma una
--     sola vez (ver «Concurrencia»).
--   * p_estado de cobro_registrar_pago es el estado del PAGO (el campo status de
--     /v1/payments/{id}), NUNCA el de la cuota del débito: una cuota processed cubre pagadas,
--     vencidas, devueltas, contracargo y rechazadas tras los reintentos, y no prueba plata
--     cobrada. El servidor consulta el pago real y manda su status.
--   * El mes se suma con la MISMA cuenta que admin_sumar_mes: fin del día de Buenos
--     Aires de greatest(ahora, vence_el) + 1 mes. Pagar durante la prueba no pierde
--     días (parte de vence_el), y pagar vencido parte de hoy.
--   * Aprobado = SOLO approved. processed, scheduled y recycling (y todo lo demás) dan
--     estado_no_aprobado. Un pago que primero llega pendiente o rechazado
--     y después aprobado suma EN ESE MOMENTO (los pagos que no sumaron se vuelven a
--     evaluar con cada dato nuevo; uno que ya sumó no vuelve a sumar nunca).
--   * No suma (y queda el motivo en mp_pagos.motivo) si: el estado no es aprobado
--     (estado_no_aprobado), la cuenta ya no existe (cuenta_inexistente), la moneda no
--     es ARS (moneda_distinta), el monto no es el del plan (monto_distinto) o el modo no
--     coincide (modo_distinto).
--   * Modo: el pago tiene que venir del mismo modo que el plan (prueba o real) y,
--     además, el modo del plan tiene que ser el de cobro_config: un pago de prueba suma
--     solo con cobro_config.modo = 'prueba' y un pago real, solo con 'real'. Excepción
--     DECIDIDA: con cobro_config.modo = 'apagado' los pagos REALES de planes reales
--     siguen sumando (apagar corta las altas nuevas, no deja sin su mes a quien ya
--     pagó). Un pago de prueba nunca suma con 'apagado'. Consecuencia a tener en
--     cuenta: si algún día se vuelve a 'prueba' con clientes reales cobrando, sus pagos
--     quedan registrados con motivo modo_distinto y se ven en el panel; se resuelven con
--     «Sumar 1 mes» o volviendo a 'real'.
--   * Un pago que pasa a refunded o charged_back (devuelto o contracargo) se REGISTRA
--     (mp_pagos.estado) y se ve en el panel de la dueña; NO quita acceso ni resta
--     meses. Decisión del producto: sin devoluciones. No existe ninguna función para
--     devolver dinero ni para borrar un pago.
--   * Un pago de un débito duplicado (ver abajo) también suma: es plata real cobrada.
--   * Un approved con fecha más vieja que la guardada NO se ignora si ese pago todavía no
--     sumó y lo guardado es pending, in_process o authorized (Mercado Pago puede mandar las
--     fechas desordenadas); se guarda el greatest() de las fechas, que nunca retrocede.
--   * Un pago que ya sumó y vuelve a approved después de un contracargo o devolución NO suma
--     otro mes: un mes por id de pago, siempre.
--
-- ---------------------------------------------------------------------
-- Un solo cobro vivo por cuenta, y la cuenta borrada
-- ---------------------------------------------------------------------
--   * Índice único parcial: como mucho UN cobro ACTIVO NO duplicado por cuenta (where activo
--     and not es_duplicado). Es la red de seguridad: si dos activos no duplicados llegaran
--     a mano, falla con 23505.
--   * Duplicado = está activo y hay OTRO activo no duplicado de la misma cuenta. es_duplicado
--     se RECALCULA en cada llamada a cobro_registrar_cobro que no sea ignorado_viejo ni
--     ignorado_final (también la que da sin_cambios): puede pasar de false a true (un
--     pending que después se autoriza cuando ya había otro activo) y de true a false (el
--     otro se registró cancelado). El trigger ya no lo fija ni lo protege.
--   * Si un cobro vivo queda duplicado, cobro_registrar_cobro devuelve accion =
--     'cancelar_en_mp' y otro_cobro_id (el id en Mercado Pago del activo no duplicado que
--     choca; NULL si no hay). ANTES de cancelar el duplicado, el servidor vuelve a consultar
--     ESE otro cobro en Mercado Pago, lo registra con cobro_registrar_cobro y vuelve a
--     llamar por el primero: si el otro ya estaba cancelado, el duplicado deja de serlo y
--     no se cancela nada.
--   * cobro_para_cancelar(usuario) devuelve de a uno, en este orden: el activo no
--     duplicado, después otros activos, después un pending. El servidor lo cancela en
--     Mercado Pago, registra el resultado y repite hasta que devuelva NULL.
--   * Si el aviso es de una cuenta que ya no existe (se borró antes de que llegara), o la
--     cuenta existe pero ya no tiene ningún miembro (borraron el usuario desde el panel de
--     Supabase), también se registra y devuelve 'cancelar_en_mp': así nadie sigue pagando
--     una cuenta sin dueño.
--   * Si Mercado Pago informa vivo un cobro que acá ya estaba cancelado, el resultado es
--     ignorado_final (el estado guardado NO cambia: un cobro cancelado no resucita) y la
--     acción es 'cancelar_en_mp': hay que volver a cancelarlo en Mercado Pago.
--   * borrar_mi_cuenta() se niega con PT409 (message cobro_automatico_activo) mientras la
--     cuenta tenga un cobro vivo, duplicado o no.
--   * mp_planes, mp_cobros, mp_pagos y mp_eventos NO tienen FK a transportistas (a
--     propósito): sobreviven al borrado de la cuenta para reconocer un aviso tardío y
--     conservar el respaldo de los pagos. No guardan correo, nombre ni datos de quien
--     paga: solo ids de Mercado Pago, ids internos, montos, estados y fechas.
--
-- ---------------------------------------------------------------------
-- Concurrencia: por qué es correcta
-- ---------------------------------------------------------------------
-- ORDEN DE LOCKS (el mismo en todas las funciones, así no hay interbloqueos):
--     1. pg_advisory_xact_lock('onboarding:<usuario>')   (solo borrar_mi_cuenta, de la 021)
--     2. fila de public.transportistas FOR UPDATE        (solo borrar_mi_cuenta)
--     0. fila de mp_eventos (insert ... on conflict do nothing): si otra transacción tiene
--        el mismo (tipo, id, estado), se espera ACÁ, por la clave única, antes de tomar
--        cualquier otro lock. cobro_registrar_cobro y cobro_registrar_pago lo hacen
--        primero de todo y cada llamada toca UN solo evento (no hay espera circular).
--     3. pg_advisory_xact_lock('cobro:<cuenta>')         (fn_cobro_bloquear)
--     4. fila de public.suscripciones FOR UPDATE         (fn_cobro_bloquear, admin_sumar_mes)
--     5. filas de mp_planes / mp_cobros / mp_pagos       (las funciones cobro_*)
-- Ninguna función toma un lock de un número más bajo después de uno más alto (el 0 va antes que todo). Las
-- funciones cobro_* nunca bloquean transportistas (2): actualizar suscripciones sin
-- cambiar su clave no toma lock sobre transportistas. admin_sumar_mes (020) solo toma el
-- 4, y no se modifica.
--   * Todas las funciones cobro_* toman primero fn_cobro_bloquear(cuenta): el lock
--     avisorio por cuenta serializa todo lo del cobro de esa cuenta, AUNQUE la cuenta ya
--     no exista (no hay fila que bloquear); la fila de suscripciones serializa además
--     contra admin_sumar_mes y borrar_mi_cuenta.
--   * Dos avisos del mismo pago a la vez: el segundo espera, ve la fila con sumo_mes = true
--     y no suma. Además mp_pago_id es clave primaria (red de
--     seguridad si dos cuentas distintas se pelearan el mismo id: falla 23505, no suma).
--   * Dos débitos activos de la misma cuenta a la vez: se serializan; el segundo se marca
--     duplicado. El índice único parcial es la red de seguridad.
--   * Dos pedidos de cobro_preparar / cobro_guardar_plan a la vez: se serializan; gana el
--     primero que guarda su plan y el otro recibe el plan ganador (guardado = false). El
--     plan sobrante que alguno creó en Mercado Pago queda sin usar y sin efecto.
--   * cobro_preparar ANOTA el intento ANTES de que exista el plan: crea la fila de
--     mp_planes con mp_plan_id NULL (único por cuenta + monto + modo). Si el servidor falla
--     entre crear el plan en Mercado Pago y guardarlo, el intento igual queda
--     registrado (intento_de_pago) y el reintento reusa esa fila.
--   * borrar_mi_cuenta mira «hay un cobro vivo» con los locks 3 y 4 tomados: o ve el
--     cobro registrado y se niega, o el aviso del cobro espera y después encuentra la
--     cuenta borrada (y devuelve 'cancelar_en_mp').
-- PGlite (el arnés de pruebas) no prueba concurrencia real: esto se razona por diseño.
--
-- ---------------------------------------------------------------------
-- mi_suscripcion(): campos nuevos (al final, el orden anterior no cambia)
-- ---------------------------------------------------------------------
--   precio_mensual           el precio cargado; NULL con modo apagado; con modo prueba solo
--                            lo ve la dueña de la plataforma (marca elan_admin, la misma
--                            de soy_admin_elan, leída para el usuario de quien llama).
--   puede_pagar_automatico   el modo está activo PARA ESE USUARIO (real, o prueba y es la
--                            dueña), hay precio y no hay un cobro ACTIVO (un pending
--                            abandonado no lo impide).
--   cobro_automatico         hay un cobro vivo (aunque el modo esté apagado: así se puede
--                            cancelar).
--   cobro_estado             estado del cobro vivo que manda (el mismo orden que
--                            cobro_para_cancelar: el activo no duplicado, otros activos,
--                            pending) o NULL si no hay ninguno. Va DESPUÉS de cobro_automatico
--                            y ANTES de intento_de_pago.
--   intento_de_pago          abrió un pago hace menos de 1 hora y desde entonces no se
--                            registró ningún cobro. 1 hora = tiempo de sobra para llenar
--                            el formulario de Mercado Pago, pasar la verificación del banco
--                            y que llegue el aviso; pasada la hora, deja de ser «pago en
--                            curso» y la pantalla vuelve a ofrecer el botón.
--
-- ---------------------------------------------------------------------
-- Planes: retirar uno, cambiar el precio, probar con una compra real chica
-- ---------------------------------------------------------------------
--   * Si un plan muere en Mercado Pago (pausado, borrado, cambio de credenciales), el
--     servidor llama cobro_retirar_plan(mp_plan_id): marca mp_planes.retirado_at (definitivo:
--     un trigger no deja volver a NULL) y el siguiente cobro_preparar crea un plan nuevo para
--     esa cuenta, monto y modo (el único por cuenta+monto+modo vale solo entre los NO retirados).
--     Los avisos tardíos de un plan retirado se siguen reconociendo por mp_plan_id y sus
--     cobros siguen sumando: quien ya está suscripto no pierde nada.
--   * Al cambiar el precio (cobro_config.precio_mensual), el servidor desactiva en Mercado
--     Pago los planes del precio viejo que no tengan cobro y los retira acá. A quien ya
--     paga NO se le cambia el precio solo: su cobro sigue con el plan (y el monto) con el
--     que se suscribió.
--   * Compra real chica de prueba: con cobro_config.modo = 'apagado' nadie ve el precio.
--     Se guarda A MANO, con cobro_guardar_plan, un plan real de ese monto chico para ESA
--     cuenta (así nadie más ve ni usa ese precio) y se paga desde ahí; los pagos reales de
--     planes reales siguen sumando con 'apagado'.
--   * Un pago registrado con motivo modo_distinto se arregla con «Sumar 1 mes» O volviendo
--     al modo que corresponde, NUNCA las dos cosas (darían dos meses): al volver al modo, el
--     servidor reenvía ese pago y, como todavía no sumó, suma en ese momento. No volver a
--     'prueba' si ya hay clientes reales cobrando.
--
-- ---------------------------------------------------------------------
-- Pasar cobro_config.modo de 'prueba' a 'real': ANTES hay que cancelar el cobro de prueba
-- ---------------------------------------------------------------------
-- Si queda un cobro de prueba vivo, bloquea pagar y borrar la cuenta que lo hizo, y con la
-- clave real Mercado Pago no lo encuentra (es de otro entorno), así que no se puede
-- cancelar desde la app. Si pasó, se marca cancelado a mano en el SQL Editor (no toca nada
-- en Mercado Pago; la prueba ya no cobra):
--     update elan_privado.mp_cobros
--        set estado = 'cancelled', mp_modificado_at = mp_modificado_at + interval '1 second'
--      where mp_cobro_id = '<id del cobro de prueba>';
-- (el +1 segundo es porque un trigger impide que la fecha retroceda).
--
-- ---------------------------------------------------------------------
-- Reglas comunes
-- ---------------------------------------------------------------------
-- * create function (no create or replace) para lo nuevo; create or replace solo para
--   borrar_mi_cuenta (misma firma y mismo retorno: los permisos quedan, igual se
--   reafirman). mi_suscripcion() y admin_listar_suscripciones() cambian de tipo de
--   retorno: drop + create y se dan los permisos de nuevo, como estaban.
-- * Todas las SECURITY DEFINER fijan search_path. EXECUTE revocado a public, anon y
--   authenticated; las seis cobro_* se otorgan SOLO a service_role. Las tres que ya
--   estaban abiertas a authenticated (mi_suscripcion, admin_listar_suscripciones,
--   borrar_mi_cuenta) siguen igual, y admin_cobros_con_problemas también (solo la dueña).
-- * Las tablas: RLS activo, cero policies, sin ningún permiso para public, anon ni
--   authenticated. service_role las toca solo a través de las funciones.
-- * Los datos que prueban un mes sumado no se pueden alterar ni borrar (triggers); solo el
--   estado del pago puede cambiar (a devuelto o contracargo). Para purgar por un pedido
--   de borrado de datos hay que apagar el trigger a propósito, a mano, desde el panel.
-- * Sin UPDATE ni DELETE sin WHERE. Nada depende del TimeZone de la sesión.
-- * Reversible a mano (en una transacción, en este orden): volver a crear
--   mi_suscripcion(), admin_listar_suscripciones() y borrar_mi_cuenta(text) como los
--   dejó la 021 y la 020; drop function de admin_cobros_con_problemas, las seis cobro_*
--   y los fn_cobro_* y fn_mp_*; drop table de mp_eventos, mp_pagos, mp_cobros, mp_planes y
--   cobro_config (en elan_privado). Se pierde el registro de pagos: antes de revertir con
--   pagos reales, guardar una copia.
-- =====================================================================

set local lock_timeout = '5s';

do $$
begin
  if to_regnamespace('elan_privado') is null or to_regclass('public.suscripciones') is null then
    raise exception '023: falta la 020 o la 021 (esquema elan_privado o tabla suscripciones)';
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- Tablas (esquema privado)
-- ---------------------------------------------------------------------

create table elan_privado.cobro_config (
  id boolean primary key default true,
  modo text not null default 'apagado',
  precio_mensual numeric(12, 2) null,
  updated_at timestamptz not null default now(),
  constraint cobro_config_una_fila_chk check (id),
  constraint cobro_config_modo_chk check (modo in ('apagado', 'prueba', 'real')),
  constraint cobro_config_precio_chk check (precio_mensual is null or precio_mensual > 0),
  -- Ojo: «precio_mensual > 0» solo no alcanza (con NULL el CHECK pasa): se exige que exista.
  constraint cobro_config_activo_chk check (modo = 'apagado' or (precio_mensual is not null and precio_mensual > 0))
);

comment on table elan_privado.cobro_config is
  'Configuración del cobro automático: UNA sola fila. modo apagado (inerte), prueba (solo la dueña de la plataforma) o real. precio_mensual NULL hasta que se carga a mano (nunca en el repo); no se puede salir de apagado sin un precio mayor que cero. Sin acceso para la API.';

insert into elan_privado.cobro_config (modo) values ('apagado');

create table elan_privado.mp_planes (
  id bigint generated always as identity primary key,
  transportista_id uuid not null,
  monto numeric(12, 2) not null,
  modo text not null,
  mp_plan_id text null,
  retirado_at timestamptz null,
  ultimo_intento_at timestamptz not null default now(),
  intentos integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mp_planes_monto_chk check (monto > 0),
  constraint mp_planes_modo_chk check (modo in ('prueba', 'real')),
  constraint mp_planes_mp_plan_id_chk check (mp_plan_id is null or mp_plan_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  constraint mp_planes_intentos_chk check (intentos >= 1),
  constraint mp_planes_mp_plan_id_key unique (mp_plan_id)
);

-- Único por cuenta + monto + modo SOLO entre los planes no retirados (retirar uno deja crear otro).
create unique index mp_planes_cuenta_monto_modo_key
  on elan_privado.mp_planes (transportista_id, monto, modo)
  where retirado_at is null;

comment on table elan_privado.mp_planes is
  'Plan de Mercado Pago de una cuenta, por monto y modo (único por cuenta + monto + modo entre los no retirados; retirado_at lo marca como muerto, sin vuelta atrás). mp_plan_id es NULL mientras solo se anotó el intento y el plan todavía no existe. Sin FK a transportistas: sobrevive al borrado de la cuenta para reconocer un aviso tardío. Sin acceso para la API.';

create table elan_privado.mp_cobros (
  id bigint generated always as identity primary key,
  mp_cobro_id text not null,
  plan_id bigint not null references elan_privado.mp_planes (id),
  transportista_id uuid not null,
  estado text not null,
  mp_modificado_at timestamptz not null,
  es_duplicado boolean not null default false,
  vivo boolean generated always as (estado in ('pending', 'authorized', 'paused')) stored,
  activo boolean generated always as (estado in ('authorized', 'paused')) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mp_cobros_estado_chk check (estado in ('pending', 'authorized', 'paused', 'cancelled')),
  constraint mp_cobros_mp_cobro_id_chk check (mp_cobro_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  constraint mp_cobros_mp_cobro_id_key unique (mp_cobro_id)
);

comment on table elan_privado.mp_cobros is
  'Débito automático de Mercado Pago (preapproval) de una cuenta: plan, estado (pending, authorized, paused, cancelled), fecha de última modificación que informó Mercado Pago y si es un duplicado. vivo = pending, authorized o paused; activo = authorized o paused. Como mucho UN activo no duplicado por cuenta (índice único parcial); un pending nunca es duplicado. Sin FK a transportistas. Sin acceso para la API.';

-- Una sola búsqueda real por cuenta: los cobros de una cuenta (vivo, para cancelar, borrar,
-- mi_suscripcion; intento reciente por fecha de alta). Son pocas filas por cuenta.
create index mp_cobros_cuenta_idx on elan_privado.mp_cobros (transportista_id);

-- La regla: como mucho UN cobro ACTIVO no duplicado por cuenta.
create unique index mp_cobros_un_vivo_por_cuenta_idx
  on elan_privado.mp_cobros (transportista_id)
  where activo and not es_duplicado;

create table elan_privado.mp_pagos (
  mp_pago_id text primary key,
  transportista_id uuid not null,
  cobro_id bigint not null references elan_privado.mp_cobros (id),
  monto numeric(12, 2) not null,
  moneda text not null,
  modo text not null,
  estado text not null,
  sumo_mes boolean not null default false,
  motivo text null,
  pagado_hasta_antes timestamptz null,
  pagado_hasta_despues timestamptz null,
  mp_pagado_at timestamptz null,
  mp_modificado_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mp_pagos_mp_pago_id_chk check (mp_pago_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  constraint mp_pagos_monto_chk check (monto >= 0),
  constraint mp_pagos_moneda_chk check (moneda ~ '^[A-Z0-9]{1,10}$'),
  constraint mp_pagos_modo_chk check (modo in ('prueba', 'real')),
  constraint mp_pagos_estado_chk check (estado ~ '^[a-z_]{1,40}$'),
  constraint mp_pagos_motivo_chk check (motivo is null or motivo in
    ('estado_no_aprobado', 'cuenta_inexistente', 'moneda_distinta', 'monto_distinto', 'modo_distinto')),
  -- Coherencia: o sumó (con la fecha nueva y sin motivo) o no sumó (con motivo y sin fechas).
  constraint mp_pagos_suma_chk check (
    (sumo_mes and motivo is null and pagado_hasta_despues is not null)
    or (not sumo_mes and motivo is not null and pagado_hasta_antes is null and pagado_hasta_despues is null))
);

comment on table elan_privado.mp_pagos is
  'Un pago real de Mercado Pago = un mes. Clave primaria = id del pago real (no del aviso). sumo_mes y, si no sumó, el motivo; pagado_hasta antes y después. Lo que prueba un mes sumado no se puede alterar ni borrar (trigger); el estado sí puede pasar a devuelto o contracargo, sin quitar acceso. Sin FK a transportistas: sobrevive al borrado de la cuenta. Sin acceso para la API.';

create table elan_privado.mp_eventos (
  id bigint generated always as identity primary key,
  tipo text not null,
  mp_id text not null,
  estado text not null,
  monto numeric(12, 2) null,
  mp_fecha timestamptz null,
  created_at timestamptz not null default now(),
  constraint mp_eventos_tipo_chk check (tipo in ('preapproval', 'payment')),
  constraint mp_eventos_mp_id_chk check (mp_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  constraint mp_eventos_estado_chk check (estado ~ '^[a-z_]{1,40}$'),
  constraint mp_eventos_tipo_id_estado_key unique (tipo, mp_id, estado)
);

comment on table elan_privado.mp_eventos is
  'Bitácora mínima de avisos de Mercado Pago, de solo agregado: tipo (preapproval o payment), id, estado, monto y fecha. NUNCA correo, nombre ni otros datos de quien paga. Única por (tipo, mp_id, estado): un aviso repetido no agrega nada. Sin acceso para la API.';

-- ---------------------------------------------------------------------
-- RLS y permisos: nada para public, anon ni authenticated
-- ---------------------------------------------------------------------

alter table elan_privado.cobro_config enable row level security;
alter table elan_privado.mp_planes enable row level security;
alter table elan_privado.mp_cobros enable row level security;
alter table elan_privado.mp_pagos enable row level security;
alter table elan_privado.mp_eventos enable row level security;

revoke all on elan_privado.cobro_config from public, anon, authenticated;
revoke all on elan_privado.mp_planes from public, anon, authenticated;
revoke all on elan_privado.mp_cobros from public, anon, authenticated;
revoke all on elan_privado.mp_pagos from public, anon, authenticated;
revoke all on elan_privado.mp_eventos from public, anon, authenticated;
revoke all on sequence elan_privado.mp_planes_id_seq from public, anon, authenticated;
revoke all on sequence elan_privado.mp_cobros_id_seq from public, anon, authenticated;
revoke all on sequence elan_privado.mp_eventos_id_seq from public, anon, authenticated;
-- Sin policies: con RLS activo y sin policies, nadie salvo el dueño y los roles que saltan RLS lee.

-- ---------------------------------------------------------------------
-- Triggers de protección (datos que prueban cobros no se alteran ni se borran)
-- ---------------------------------------------------------------------

-- Genérica: no se borra ni se vacía nada (y mp_eventos tampoco se modifica).
create function public.fn_mp_proteger_datos()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception '% es un registro de cobros: no se puede % (operación %)', tg_table_name,
    case when tg_op = 'UPDATE' then 'modificar' else 'borrar' end, tg_op
    using errcode = '42501';
end;
$$;

revoke execute on function public.fn_mp_proteger_datos() from public, anon, authenticated;

create function public.fn_mp_planes_proteger()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.transportista_id is distinct from old.transportista_id then
    raise exception 'mp_planes.transportista_id no se puede cambiar' using errcode = '42501';
  end if;
  if new.monto is distinct from old.monto then
    raise exception 'mp_planes.monto no se puede cambiar' using errcode = '42501';
  end if;
  if new.modo is distinct from old.modo then
    raise exception 'mp_planes.modo no se puede cambiar' using errcode = '42501';
  end if;
  if new.created_at is distinct from old.created_at then
    raise exception 'mp_planes.created_at no se puede cambiar' using errcode = '42501';
  end if;
  if old.mp_plan_id is not null and new.mp_plan_id is distinct from old.mp_plan_id then
    raise exception 'mp_planes.mp_plan_id ya guardado no se puede cambiar' using errcode = '42501';
  end if;
  if old.retirado_at is not null and new.retirado_at is distinct from old.retirado_at then
    raise exception 'mp_planes.retirado_at ya marcado no se puede cambiar' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.fn_mp_planes_proteger() from public, anon, authenticated;

create function public.fn_mp_cobros_proteger()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.mp_cobro_id is distinct from old.mp_cobro_id then
    raise exception 'mp_cobros.mp_cobro_id no se puede cambiar' using errcode = '42501';
  end if;
  if new.plan_id is distinct from old.plan_id then
    raise exception 'mp_cobros.plan_id no se puede cambiar' using errcode = '42501';
  end if;
  if new.transportista_id is distinct from old.transportista_id then
    raise exception 'mp_cobros.transportista_id no se puede cambiar' using errcode = '42501';
  end if;
  if new.created_at is distinct from old.created_at then
    raise exception 'mp_cobros.created_at no se puede cambiar' using errcode = '42501';
  end if;
  -- Un dato más viejo nunca pisa a uno más nuevo, y un cobro cancelado no resucita.
  if new.mp_modificado_at < old.mp_modificado_at then
    raise exception 'mp_cobros.mp_modificado_at no puede retroceder' using errcode = '42501';
  end if;
  if old.estado = 'cancelled' and new.estado <> 'cancelled' then
    raise exception 'un cobro cancelado no se puede reactivar' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.fn_mp_cobros_proteger() from public, anon, authenticated;

create function public.fn_mp_pagos_proteger()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.mp_pago_id is distinct from old.mp_pago_id then
    raise exception 'mp_pagos.mp_pago_id no se puede cambiar' using errcode = '42501';
  end if;
  if new.transportista_id is distinct from old.transportista_id then
    raise exception 'mp_pagos.transportista_id no se puede cambiar' using errcode = '42501';
  end if;
  if new.cobro_id is distinct from old.cobro_id then
    raise exception 'mp_pagos.cobro_id no se puede cambiar' using errcode = '42501';
  end if;
  if new.created_at is distinct from old.created_at then
    raise exception 'mp_pagos.created_at no se puede cambiar' using errcode = '42501';
  end if;
  if new.mp_modificado_at < old.mp_modificado_at then
    raise exception 'mp_pagos.mp_modificado_at no puede retroceder' using errcode = '42501';
  end if;
  -- Un mes sumado: lo que lo prueba queda fijo. Solo puede cambiar el estado (y la fecha de aviso).
  if old.sumo_mes then
    if new.sumo_mes is distinct from old.sumo_mes
       or new.motivo is distinct from old.motivo
       or new.pagado_hasta_antes is distinct from old.pagado_hasta_antes
       or new.pagado_hasta_despues is distinct from old.pagado_hasta_despues
       or new.monto is distinct from old.monto
       or new.moneda is distinct from old.moneda
       or new.modo is distinct from old.modo
       or new.mp_pagado_at is distinct from old.mp_pagado_at then
      raise exception 'mp_pagos: un pago que sumó un mes no se puede alterar (solo cambia su estado)' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.fn_mp_pagos_proteger() from public, anon, authenticated;

-- cobro_config
create trigger trg_10_no_borrar
  before delete on elan_privado.cobro_config
  for each row execute function public.fn_mp_proteger_datos();
create trigger trg_11_no_vaciar
  before truncate on elan_privado.cobro_config
  for each statement execute function public.fn_mp_proteger_datos();
create trigger trg_30_set_updated_at
  before update on elan_privado.cobro_config
  for each row execute function public.fn_set_updated_at();

-- mp_planes
create trigger trg_10_proteger
  before update on elan_privado.mp_planes
  for each row execute function public.fn_mp_planes_proteger();
create trigger trg_20_no_borrar
  before delete on elan_privado.mp_planes
  for each row execute function public.fn_mp_proteger_datos();
create trigger trg_21_no_vaciar
  before truncate on elan_privado.mp_planes
  for each statement execute function public.fn_mp_proteger_datos();
create trigger trg_30_set_updated_at
  before update on elan_privado.mp_planes
  for each row execute function public.fn_set_updated_at();

-- mp_cobros
create trigger trg_10_proteger
  before update on elan_privado.mp_cobros
  for each row execute function public.fn_mp_cobros_proteger();
create trigger trg_20_no_borrar
  before delete on elan_privado.mp_cobros
  for each row execute function public.fn_mp_proteger_datos();
create trigger trg_21_no_vaciar
  before truncate on elan_privado.mp_cobros
  for each statement execute function public.fn_mp_proteger_datos();
create trigger trg_30_set_updated_at
  before update on elan_privado.mp_cobros
  for each row execute function public.fn_set_updated_at();

-- mp_pagos
create trigger trg_10_proteger
  before update on elan_privado.mp_pagos
  for each row execute function public.fn_mp_pagos_proteger();
create trigger trg_20_no_borrar
  before delete on elan_privado.mp_pagos
  for each row execute function public.fn_mp_proteger_datos();
create trigger trg_21_no_vaciar
  before truncate on elan_privado.mp_pagos
  for each statement execute function public.fn_mp_proteger_datos();
create trigger trg_30_set_updated_at
  before update on elan_privado.mp_pagos
  for each row execute function public.fn_set_updated_at();

-- mp_eventos: solo agregar
create trigger trg_10_solo_agregar
  before update or delete on elan_privado.mp_eventos
  for each row execute function public.fn_mp_proteger_datos();
create trigger trg_11_solo_agregar_vaciar
  before truncate on elan_privado.mp_eventos
  for each statement execute function public.fn_mp_proteger_datos();

-- ---------------------------------------------------------------------
-- Helpers internos (sin acceso para nadie salvo el dueño de las funciones)
-- ---------------------------------------------------------------------

-- ¿Ese usuario es la dueña de la plataforma? La misma marca que soy_admin_elan() (que mira
-- a quien llama); esta recibe el id porque el servidor llama con service_role.
create function public.fn_cobro_es_admin(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select u.raw_app_meta_data ->> 'elan_admin' = 'true'
       from auth.users u
      where u.id = p_user_id),
    false)
$$;

comment on function public.fn_cobro_es_admin(uuid) is
  'true si ese usuario es la dueña de la plataforma (la misma marca elan_admin de soy_admin_elan, para un user_id dado). Interna: sin acceso para la API.';

revoke execute on function public.fn_cobro_es_admin(uuid) from public, anon, authenticated;

-- Locks 3 y 4 del orden (ver el encabezado): serializa todo lo del cobro de una cuenta,
-- exista o no. Devuelve false si la cuenta ya no existe (no hay fila de suscripción).
create function public.fn_cobro_bloquear(p_tid uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext('cobro:' || p_tid::text));
  perform 1 from public.suscripciones s where s.transportista_id = p_tid for update;
  return found;
end;
$$;

comment on function public.fn_cobro_bloquear(uuid) is
  'Toma el lock avisorio de cobro de la cuenta y bloquea su fila de suscripciones (FOR UPDATE), en ese orden. Devuelve false si la cuenta ya no existe. Interna: sin acceso para la API.';

revoke execute on function public.fn_cobro_bloquear(uuid) from public, anon, authenticated;

-- Lo que mi_suscripcion() agrega sobre el cobro automático, para una cuenta y un usuario.
create function public.fn_cobro_vista(p_tid uuid, p_user_id uuid)
returns table (
  precio_mensual numeric,
  puede_pagar_automatico boolean,
  cobro_automatico boolean,
  cobro_estado text,
  intento_de_pago boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with cfg as (
    select coalesce((select c.modo from elan_privado.cobro_config c), 'apagado') as modo,
           (select c.precio_mensual from elan_privado.cobro_config c) as precio
  ), v as (
    select cfg.modo, cfg.precio,
           (cfg.modo = 'real' or (cfg.modo = 'prueba' and public.fn_cobro_es_admin(p_user_id))) as visible
      from cfg
  ), c as (
    select exists (select 1 from elan_privado.mp_cobros x
                    where x.transportista_id = p_tid and x.vivo) as vivo,
           exists (select 1 from elan_privado.mp_cobros x
                    where x.transportista_id = p_tid and x.activo) as activo,
           (select x.estado from elan_privado.mp_cobros x
             where x.transportista_id = p_tid and x.vivo
             order by case when x.activo and not x.es_duplicado then 0 when x.activo then 1 else 2 end, x.id
             limit 1) as estado
  ), i as (
    select max(pl.ultimo_intento_at) as ult
      from elan_privado.mp_planes pl
     where pl.transportista_id = p_tid
  )
  select case when v.visible then v.precio else null end,
         (v.visible and v.precio is not null and not c.activo),
         c.vivo,
         c.estado,
         coalesce(i.ult > now() - interval '1 hour'
                  and not c.activo
                  and not exists (select 1 from elan_privado.mp_cobros x
                                   where x.transportista_id = p_tid and x.created_at >= i.ult), false)
    from v cross join c cross join i
$$;

comment on function public.fn_cobro_vista(uuid, uuid) is
  'Precio visible para ese usuario, si puede pagar automático (no hay un cobro activo), si hay un cobro vivo, el estado del cobro vivo que manda y si abrió un pago hace menos de 1 hora sin que se registrara un cobro (false si ya hay un cobro activo). La usa mi_suscripcion(). Interna: sin acceso para la API.';

revoke execute on function public.fn_cobro_vista(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- cobro_preparar(p_user_id)
-- ---------------------------------------------------------------------
-- Errores (message fijo; el servidor los distingue por message o SQLSTATE):
--   22023 falta el usuario
--   PT404 sin_cuenta         el usuario no tiene cuenta
--   PT503 cobro_apagado      cobro_config.modo = apagado
--   PT423 cobro_en_prueba    modo prueba y el usuario no es la dueña de la plataforma
--   PT409 cobro_vivo         la cuenta ya tiene un cobro ACTIVO (authorized o paused); con un
--                            pending abandonado se puede reintentar
-- Devuelve el monto y el modo con los que hay que crear el plan, y el id del plan de
-- Mercado Pago si ya existe para esa cuenta, monto y modo (NULL si hay que crearlo).
-- Anota el intento (crea la fila del plan con mp_plan_id NULL si hace falta).

create function public.cobro_preparar(p_user_id uuid)
returns table (monto numeric, modo text, mp_plan_id text)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_modo text;
  v_precio numeric;
  v_tid uuid;
  v_plan text;
begin
  if p_user_id is null then
    raise exception 'Falta el usuario' using errcode = '22023';
  end if;

  select m.transportista_id into v_tid from public.miembros m where m.user_id = p_user_id;
  if v_tid is null then
    raise exception 'sin_cuenta' using errcode = 'PT404', detail = 'El usuario no tiene una cuenta.';
  end if;

  select c.modo, c.precio_mensual into v_modo, v_precio from elan_privado.cobro_config c;
  if v_modo is null or v_modo = 'apagado' then
    raise exception 'cobro_apagado' using errcode = 'PT503', detail = 'El pago automático todavía no está disponible.';
  end if;
  if v_modo = 'prueba' and not public.fn_cobro_es_admin(p_user_id) then
    raise exception 'cobro_en_prueba' using errcode = 'PT423', detail = 'El pago automático todavía no está disponible.';
  end if;

  if not public.fn_cobro_bloquear(v_tid) then
    raise exception 'sin_cuenta' using errcode = 'PT404', detail = 'El usuario no tiene una cuenta.';
  end if;

  if exists (select 1 from elan_privado.mp_cobros c where c.transportista_id = v_tid and c.activo) then
    raise exception 'cobro_vivo' using errcode = 'PT409', detail = 'La cuenta ya tiene un cobro automático activo.';
  end if;

  insert into elan_privado.mp_planes as pl (transportista_id, monto, modo)
  values (v_tid, v_precio, v_modo)
  on conflict (transportista_id, monto, modo) where retirado_at is null
  do update set ultimo_intento_at = now(), intentos = pl.intentos + 1
  returning pl.mp_plan_id into v_plan;

  return query select v_precio, v_modo, v_plan;
end;
$$;

comment on function public.cobro_preparar(uuid) is
  'Solo el servidor. Saca la cuenta del usuario (nunca recibe el id de cuenta) y valida que el cobro esté activo para él: PT404 sin_cuenta, PT503 cobro_apagado, PT423 cobro_en_prueba (modo prueba y no es la dueña), PT409 cobro_vivo (hay un cobro activo: authorized o paused; un pending abandonado no lo impide). Anota el intento y devuelve monto, modo y el id del plan de Mercado Pago si ya existe (NULL si hay que crearlo).';

-- ---------------------------------------------------------------------
-- cobro_guardar_plan(p_user_id, p_monto, p_modo, p_mp_plan_id)
-- ---------------------------------------------------------------------
-- Guarda el plan recién creado en Mercado Pago. Idempotente: el mismo plan dos veces no
-- cambia nada (guardado = true). Si ya había OTRO plan guardado para esa cuenta, monto y
-- modo (otro pedido ganó), devuelve el plan ganador y guardado = false. Si el intento no
-- se había anotado, lo anota igual: el plan no se pierde. Un mp_plan_id que ya es de otra
-- cuenta (o de un plan ya retirado) da 23505. Los planes retirados no cuentan: se ignoran.

create function public.cobro_guardar_plan(p_user_id uuid, p_monto numeric, p_modo text, p_mp_plan_id text)
returns table (mp_plan_id text, guardado boolean)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_tid uuid;
  v_monto numeric(12, 2);
  v_plan record;
begin
  if p_user_id is null or p_monto is null or p_modo is null or p_mp_plan_id is null then
    raise exception 'Faltan datos: usuario, monto, modo y plan son obligatorios' using errcode = '22023';
  end if;
  if p_monto <= 0 or p_monto >= 10000000000 then
    raise exception 'Monto inválido' using errcode = '22023';
  end if;
  if p_modo not in ('prueba', 'real') then
    raise exception 'Modo inválido' using errcode = '22023';
  end if;
  if p_mp_plan_id !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'Id de plan inválido' using errcode = '22023';
  end if;
  v_monto := round(p_monto, 2);
  if v_monto <= 0 then
    raise exception 'Monto inválido' using errcode = '22023';
  end if;

  select m.transportista_id into v_tid from public.miembros m where m.user_id = p_user_id;
  if v_tid is null or not public.fn_cobro_bloquear(v_tid) then
    raise exception 'sin_cuenta' using errcode = 'PT404', detail = 'El usuario no tiene una cuenta.';
  end if;

  select pl.id, pl.mp_plan_id into v_plan
    from elan_privado.mp_planes pl
   where pl.transportista_id = v_tid and pl.monto = v_monto and pl.modo = p_modo
     and pl.retirado_at is null
     for update;

  if not found then
    insert into elan_privado.mp_planes (transportista_id, monto, modo, mp_plan_id)
    values (v_tid, v_monto, p_modo, p_mp_plan_id);
    return query select p_mp_plan_id, true;
  elsif v_plan.mp_plan_id is null then
    update elan_privado.mp_planes set mp_plan_id = p_mp_plan_id where id = v_plan.id;
    return query select p_mp_plan_id, true;
  elsif v_plan.mp_plan_id = p_mp_plan_id then
    return query select p_mp_plan_id, true;
  else
    return query select v_plan.mp_plan_id, false;
  end if;
end;
$$;

comment on function public.cobro_guardar_plan(uuid, numeric, text, text) is
  'Solo el servidor. Guarda el plan creado en Mercado Pago para la cuenta del usuario, el monto y el modo. Idempotente; con dos pedidos a la vez gana uno y el otro recibe el plan ganador (guardado = false). Si el intento no estaba anotado, lo anota igual.';

-- ---------------------------------------------------------------------
-- cobro_retirar_plan(p_mp_plan_id)
-- ---------------------------------------------------------------------
-- Marca el plan como retirado (murió en Mercado Pago o cambió el precio). true si lo retiró
-- ahora; false si ya estaba retirado o no existe. Definitivo. No toca cobros ni pagos: los
-- cobros de ese plan siguen reconocidos y sumando. Mismos locks y orden que las demás.

create function public.cobro_retirar_plan(p_mp_plan_id text)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_tid uuid;
  v_id bigint;
  v_ret timestamptz;
begin
  if p_mp_plan_id is null then
    raise exception 'Falta el plan' using errcode = '22023';
  end if;
  if p_mp_plan_id !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'Id de plan inválido' using errcode = '22023';
  end if;

  select pl.transportista_id into v_tid from elan_privado.mp_planes pl where pl.mp_plan_id = p_mp_plan_id;
  if v_tid is null then
    return false;
  end if;
  perform public.fn_cobro_bloquear(v_tid);

  select pl.id, pl.retirado_at into v_id, v_ret
    from elan_privado.mp_planes pl where pl.mp_plan_id = p_mp_plan_id for update;
  if v_id is null or v_ret is not null then
    return false;
  end if;
  update elan_privado.mp_planes set retirado_at = now() where id = v_id;
  return true;
end;
$$;

comment on function public.cobro_retirar_plan(text) is
  'Solo el servidor. Retira un plan de Mercado Pago (murió o cambió el precio): true si lo retiró ahora, false si ya estaba retirado o no existe. Definitivo. El siguiente cobro_preparar de esa cuenta crea un plan nuevo; los avisos y cobros del plan retirado se siguen reconociendo y sumando.';

-- ---------------------------------------------------------------------
-- cobro_registrar_cobro(p_mp_cobro_id, p_mp_plan_id, p_estado, p_mp_modificado_at)
-- ---------------------------------------------------------------------
-- Aplica el estado ACTUAL de un débito automático (el servidor ya lo consultó en
-- Mercado Pago). Devuelve:
--   resultado: registrado (cobro nuevo), actualizado, sin_cambios, ignorado_viejo (el dato
--              es más viejo que el guardado), ignorado_final (el guardado ya está cancelado
--              y no se reactiva) o plan_desconocido (no es un plan nuestro: no se guarda
--              nada salvo el aviso en mp_eventos y no se rompe).
--   accion:    cancelar_en_mp si el cobro guardado está vivo y es un duplicado, su cuenta ya
--              no existe o no tiene ningún miembro; o si el resultado es ignorado_final
--              (Mercado Pago lo informa vivo y acá estaba cancelado: el estado guardado no
--              cambia); si no, ninguna.
--   es_duplicado, cuenta_existe, transportista_id, estado: lo que quedó guardado.
--   otro_cobro_id (última columna): id en Mercado Pago del cobro activo no duplicado que
--              choca con este (solo si este es un duplicado activo); NULL si no hay. El
--              servidor, antes de cancelar un duplicado, vuelve a consultar ESE cobro en
--              Mercado Pago, lo registra con esta misma función y vuelve a llamar por el
--              primero (el duplicado puede dejar de serlo).
--   p_estado acepta pending, authorized, paused, cancelled y canceled (se guarda como
--   cancelled, también en mp_eventos). es_duplicado se recalcula en cada llamada que no sea
--   ignorado_viejo ni ignorado_final.

create function public.cobro_registrar_cobro(
  p_mp_cobro_id text,
  p_mp_plan_id text,
  p_estado text,
  p_mp_modificado_at timestamptz
)
returns table (
  resultado text,
  accion text,
  transportista_id uuid,
  estado text,
  es_duplicado boolean,
  cuenta_existe boolean,
  otro_cobro_id text
)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_estado text;
  v_plan_id bigint;
  v_tid uuid;
  v_existe boolean;
  v_cobro record;
  v_dup boolean;
  v_res text;
  v_otro text;
  v_activo boolean;
  v_sin_miembro boolean;
begin
  if p_mp_cobro_id is null or p_mp_plan_id is null or p_estado is null or p_mp_modificado_at is null then
    raise exception 'Faltan datos: cobro, plan, estado y fecha de modificación son obligatorios' using errcode = '22023';
  end if;
  if p_mp_cobro_id !~ '^[A-Za-z0-9_-]{1,100}$' or p_mp_plan_id !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'Id inválido' using errcode = '22023';
  end if;
  v_estado := lower(btrim(p_estado));
  if v_estado = 'canceled' then
    v_estado := 'cancelled';
  end if;
  if v_estado not in ('pending', 'authorized', 'paused', 'cancelled') then
    raise exception 'Estado de cobro desconocido' using errcode = '22023';
  end if;

  -- Bitácora: solo ids, estado y fecha.
  insert into elan_privado.mp_eventos (tipo, mp_id, estado, mp_fecha)
  values ('preapproval', p_mp_cobro_id, v_estado, p_mp_modificado_at)
  on conflict on constraint mp_eventos_tipo_id_estado_key do nothing;

  select pl.id, pl.transportista_id into v_plan_id, v_tid
    from elan_privado.mp_planes pl where pl.mp_plan_id = p_mp_plan_id;
  if not found then
    return query select 'plan_desconocido'::text, 'ninguna'::text, null::uuid, v_estado, false, false, null::text;
    return;
  end if;

  v_existe := public.fn_cobro_bloquear(v_tid);
  v_sin_miembro := v_existe and not exists (select 1 from public.miembros m where m.transportista_id = v_tid);

  select c.* into v_cobro from elan_privado.mp_cobros c where c.mp_cobro_id = p_mp_cobro_id for update;
  if found then
    if v_cobro.plan_id <> v_plan_id then
      raise exception 'Ese cobro pertenece a otro plan' using errcode = '22023';
    end if;
    if p_mp_modificado_at < v_cobro.mp_modificado_at then
      v_res := 'ignorado_viejo';
    elsif v_cobro.estado = 'cancelled' and v_estado <> 'cancelled' then
      v_res := 'ignorado_final';
    else
      v_res := case when v_cobro.estado = v_estado and p_mp_modificado_at = v_cobro.mp_modificado_at
                    then 'sin_cambios' else 'actualizado' end;
    end if;
    if v_res in ('sin_cambios', 'actualizado') then
      -- es_duplicado se recalcula siempre (también en sin_cambios), en el mismo UPDATE que
      -- el estado, así el índice único nunca ve dos activos no duplicados.
      v_activo := v_estado in ('authorized', 'paused');
      v_dup := v_activo and exists (
        select 1 from elan_privado.mp_cobros c
         where c.transportista_id = v_tid and c.activo and not c.es_duplicado
           and c.mp_cobro_id <> p_mp_cobro_id);
      if v_res = 'actualizado' or v_dup is distinct from v_cobro.es_duplicado then
        update elan_privado.mp_cobros
           set estado = v_estado, mp_modificado_at = p_mp_modificado_at, es_duplicado = v_dup
         where id = v_cobro.id;
      end if;
    end if;
  else
    v_activo := v_estado in ('authorized', 'paused');
    v_dup := v_activo and exists (
      select 1 from elan_privado.mp_cobros c
       where c.transportista_id = v_tid and c.activo and not c.es_duplicado);
    insert into elan_privado.mp_cobros (mp_cobro_id, plan_id, transportista_id, estado, mp_modificado_at, es_duplicado)
    values (p_mp_cobro_id, v_plan_id, v_tid, v_estado, p_mp_modificado_at, v_dup);
    v_res := 'registrado';
  end if;

  select c.* into v_cobro from elan_privado.mp_cobros c where c.mp_cobro_id = p_mp_cobro_id;
  v_otro := null;
  if v_cobro.activo and v_cobro.es_duplicado then
    select c.mp_cobro_id into v_otro
      from elan_privado.mp_cobros c
     where c.transportista_id = v_tid and c.activo and not c.es_duplicado
       and c.mp_cobro_id <> p_mp_cobro_id
     order by c.id limit 1;
  end if;
  return query select v_res,
                      case when v_res = 'ignorado_final'
                                or (v_cobro.vivo and (v_cobro.es_duplicado or not v_existe or v_sin_miembro))
                           then 'cancelar_en_mp' else 'ninguna' end,
                      v_cobro.transportista_id, v_cobro.estado, v_cobro.es_duplicado, v_existe, v_otro;
end;
$$;

comment on function public.cobro_registrar_cobro(text, text, text, timestamptz) is
  'Solo el servidor. Aplica el estado actual de un débito automático (preapproval) de Mercado Pago, ignorando datos más viejos y sin reactivar un cobro cancelado. Plan desconocido: devuelve plan_desconocido sin romper. Acepta canceled y lo guarda como cancelled. es_duplicado (activo y hay otro activo no duplicado) se recalcula en cada llamada que no sea ignorada. Si el cobro guardado está vivo y es un duplicado, su cuenta ya no existe o no tiene miembros, o el resultado es ignorado_final, devuelve accion = cancelar_en_mp; otro_cobro_id es el id en Mercado Pago del activo que choca (NULL si no hay).';

-- ---------------------------------------------------------------------
-- cobro_registrar_pago(...)
-- ---------------------------------------------------------------------
-- Devuelve:
--   resultado: sumado (esta llamada sumó un mes), ya_sumado (ese pago ya había sumado: se
--              actualiza solo su estado), no_suma (se registró, no suma: ver motivo),
--              ignorado_viejo (dato más viejo que el guardado: no cambia nada) o
--              cobro_desconocido (el débito de ese pago todavía no se conoce: no se guarda
--              el pago; el servidor registra el cobro con cobro_registrar_cobro y reintenta).
--   sumo_mes, motivo, transportista_id y el pagado_hasta actual de la cuenta (NULL si nunca
--   pagó o la cuenta no existe).
-- Errores: 22023 datos inválidos (también si el mismo pago llega con otro cobro).
-- p_estado = el status del PAGO (/v1/payments/{id}), nunca el de la cuota del débito. Solo
-- approved suma; processed, scheduled, recycling y todo lo demás dan estado_no_aprobado.

create function public.cobro_registrar_pago(
  p_mp_pago_id text,
  p_mp_cobro_id text,
  p_monto numeric,
  p_moneda text,
  p_estado text,
  p_modo text,
  p_mp_modificado_at timestamptz,
  p_mp_pagado_at timestamptz default null
)
returns table (
  resultado text,
  sumo_mes boolean,
  motivo text,
  transportista_id uuid,
  pagado_hasta timestamptz
)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_estado text;
  v_moneda text;
  v_monto numeric(12, 2);
  v_cobro record;
  v_plan record;
  v_pago record;
  v_existe boolean;
  v_cfg text;
  v_motivo text;
  v_fin_prueba timestamptz;
  v_pagado timestamptz;
  v_antes timestamptz;
  v_vence timestamptz;
  v_nuevo timestamptz;
  v_res text;
  v_actual timestamptz;
  v_hay_pago boolean;
begin
  if p_mp_pago_id is null or p_mp_cobro_id is null or p_monto is null or p_moneda is null
     or p_estado is null or p_modo is null or p_mp_modificado_at is null then
    raise exception 'Faltan datos del pago' using errcode = '22023';
  end if;
  if p_mp_pago_id !~ '^[A-Za-z0-9_-]{1,100}$' or p_mp_cobro_id !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'Id inválido' using errcode = '22023';
  end if;
  if p_monto < 0 or p_monto >= 10000000000 then
    raise exception 'Monto inválido' using errcode = '22023';
  end if;
  if p_modo not in ('prueba', 'real') then
    raise exception 'Modo inválido' using errcode = '22023';
  end if;
  v_estado := lower(btrim(p_estado));
  v_moneda := upper(btrim(p_moneda));
  if v_estado !~ '^[a-z_]{1,40}$' or v_moneda !~ '^[A-Z0-9]{1,10}$' then
    raise exception 'Estado o moneda inválidos' using errcode = '22023';
  end if;
  v_monto := round(p_monto, 2);

  -- Bitácora: solo ids, estado, monto y fecha.
  insert into elan_privado.mp_eventos (tipo, mp_id, estado, monto, mp_fecha)
  values ('payment', p_mp_pago_id, v_estado, v_monto, p_mp_modificado_at)
  on conflict on constraint mp_eventos_tipo_id_estado_key do nothing;

  select c.id, c.transportista_id, c.plan_id into v_cobro
    from elan_privado.mp_cobros c where c.mp_cobro_id = p_mp_cobro_id;
  if not found then
    return query select 'cobro_desconocido'::text, false, null::text, null::uuid, null::timestamptz;
    return;
  end if;

  -- Locks 3 y 4 de la cuenta (la clave del cobro no cambia nunca: un trigger lo impide).
  v_existe := public.fn_cobro_bloquear(v_cobro.transportista_id);

  select s.pagado_hasta into v_actual
    from public.suscripciones s where s.transportista_id = v_cobro.transportista_id;

  select p.* into v_pago from elan_privado.mp_pagos p where p.mp_pago_id = p_mp_pago_id for update;
  v_hay_pago := found;
  if v_hay_pago then
    if v_pago.cobro_id <> v_cobro.id then
      raise exception 'Ese pago pertenece a otro cobro' using errcode = '22023';
    end if;
    -- Más viejo que lo guardado: se ignora, salvo un approved que todavía no sumó y que
    -- reemplaza a un estado «en trámite» (las fechas de Mercado Pago pueden venir desordenadas).
    if p_mp_modificado_at < v_pago.mp_modificado_at
       and not (v_estado = 'approved' and not v_pago.sumo_mes
                and v_pago.estado in ('pending', 'in_process', 'authorized')) then
      return query select 'ignorado_viejo'::text, v_pago.sumo_mes, v_pago.motivo, v_pago.transportista_id, v_actual;
      return;
    end if;
    if v_pago.sumo_mes then
      -- Ya sumó: solo se actualiza el estado (por ejemplo, a devuelto o contracargo). Nada más.
      update elan_privado.mp_pagos
         set estado = v_estado, mp_modificado_at = p_mp_modificado_at
       where mp_pago_id = p_mp_pago_id;
      return query select 'ya_sumado'::text, true, null::text, v_pago.transportista_id, v_actual;
      return;
    end if;
  end if;

  -- Evaluación (pago nuevo, o uno que todavía no sumó y llega con datos nuevos).
  select pl.monto, pl.modo into v_plan from elan_privado.mp_planes pl where pl.id = v_cobro.plan_id;
  select coalesce((select c.modo from elan_privado.cobro_config c), 'apagado') into v_cfg;

  v_motivo := case
    when v_estado <> 'approved' then 'estado_no_aprobado'
    when not v_existe then 'cuenta_inexistente'
    when v_moneda <> 'ARS' then 'moneda_distinta'
    when v_monto <> v_plan.monto then 'monto_distinto'
    when not (p_modo = v_plan.modo
              and (v_cfg = v_plan.modo or (v_cfg = 'apagado' and v_plan.modo = 'real'))) then 'modo_distinto'
    else null
  end;

  if v_motivo is null then
    select s.fin_prueba, s.pagado_hasta into v_fin_prueba, v_pagado
      from public.suscripciones s where s.transportista_id = v_cobro.transportista_id;
    v_antes := v_pagado;
    v_vence := greatest(v_fin_prueba, coalesce(v_pagado, v_fin_prueba));
    v_nuevo := public.suscripcion_fin_del_dia_ba(
                 public.suscripcion_sumar_ba(greatest(now(), v_vence), interval '1 month'));
    update public.suscripciones s
       set estado = 'pagada', pagado_hasta = v_nuevo
     where s.transportista_id = v_cobro.transportista_id;
    v_actual := v_nuevo;
    v_res := 'sumado';
  else
    v_res := 'no_suma';
  end if;

  if not v_hay_pago then
    insert into elan_privado.mp_pagos
      (mp_pago_id, transportista_id, cobro_id, monto, moneda, modo, estado, sumo_mes, motivo,
       pagado_hasta_antes, pagado_hasta_despues, mp_pagado_at, mp_modificado_at)
    values
      (p_mp_pago_id, v_cobro.transportista_id, v_cobro.id, v_monto, v_moneda, p_modo, v_estado,
       v_motivo is null, v_motivo, v_antes, v_nuevo, p_mp_pagado_at, p_mp_modificado_at);
  else
    update elan_privado.mp_pagos
       set monto = v_monto, moneda = v_moneda, modo = p_modo, estado = v_estado,
           sumo_mes = (v_motivo is null), motivo = v_motivo,
           pagado_hasta_antes = v_antes, pagado_hasta_despues = v_nuevo,
           mp_pagado_at = coalesce(p_mp_pagado_at, mp_pagado_at),
           mp_modificado_at = greatest(mp_modificado_at, p_mp_modificado_at)
     where mp_pago_id = p_mp_pago_id;
  end if;

  return query select v_res, (v_motivo is null), v_motivo, v_cobro.transportista_id, v_actual;
end;
$$;

comment on function public.cobro_registrar_pago(text, text, numeric, text, text, text, timestamptz, timestamptz) is
  'Solo el servidor. Registra un pago real de Mercado Pago y suma UN mes a la cuenta (la misma cuenta que admin_sumar_mes) una sola vez por id de pago, con la fila de la cuenta bloqueada. No suma, y deja el motivo, si el estado no es approved (p_estado es el status del pago real, nunca el de la cuota: processed no suma), la cuenta no existe, la moneda no es ARS, el monto no es el del plan o el modo no coincide. Un pago que pasa a devuelto o contracargo se registra y no quita acceso. Débito desconocido: devuelve cobro_desconocido.';

-- ---------------------------------------------------------------------
-- cobro_para_cancelar(p_user_id)
-- ---------------------------------------------------------------------

create function public.cobro_para_cancelar(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select c.mp_cobro_id
    from elan_privado.mp_cobros c
    join public.miembros m on m.transportista_id = c.transportista_id
   where m.user_id = p_user_id and c.vivo
   order by case when c.activo and not c.es_duplicado then 0 when c.activo then 1 else 2 end, c.id
   limit 1
$$;

comment on function public.cobro_para_cancelar(uuid) is
  'Solo el servidor. Devuelve el id del cobro vivo (en Mercado Pago) de la cuenta de ese usuario, primero el activo no duplicado, después otros activos, después un pending, o NULL si no hay. El servidor lo cancela en Mercado Pago, registra el resultado y repite hasta que devuelva NULL.';

-- ---------------------------------------------------------------------
-- Permisos de las funciones nuevas: SOLO service_role
-- ---------------------------------------------------------------------

revoke execute on function public.cobro_preparar(uuid) from public, anon, authenticated;
revoke execute on function public.cobro_guardar_plan(uuid, numeric, text, text) from public, anon, authenticated;
revoke execute on function public.cobro_registrar_cobro(text, text, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.cobro_registrar_pago(text, text, numeric, text, text, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.cobro_para_cancelar(uuid) from public, anon, authenticated;
revoke execute on function public.cobro_retirar_plan(text) from public, anon, authenticated;

grant execute on function public.cobro_preparar(uuid) to service_role;
grant execute on function public.cobro_guardar_plan(uuid, numeric, text, text) to service_role;
grant execute on function public.cobro_registrar_cobro(text, text, text, timestamptz) to service_role;
grant execute on function public.cobro_registrar_pago(text, text, numeric, text, text, text, timestamptz, timestamptz) to service_role;
grant execute on function public.cobro_para_cancelar(uuid) to service_role;
grant execute on function public.cobro_retirar_plan(text) to service_role;

-- ---------------------------------------------------------------------
-- mi_suscripcion(): cinco columnas más AL FINAL
-- ---------------------------------------------------------------------

drop function public.mi_suscripcion();

create function public.mi_suscripcion()
returns table (
  situacion text,
  estado text,
  fin_prueba timestamptz,
  pagado_hasta timestamptz,
  vence_el timestamptz,
  fin_gracia timestamptz,
  dias_restantes integer,
  dias_gracia_restantes integer,
  puede_escribir boolean,
  ahora timestamptz,
  sin_prueba boolean,
  precio_mensual numeric,
  puede_pagar_automatico boolean,
  cobro_automatico boolean,
  cobro_estado text,
  intento_de_pago boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select c.situacion, s.estado, s.fin_prueba, s.pagado_hasta, c.vence_el, c.fin_gracia,
         c.dias_restantes, c.dias_gracia_restantes, c.puede_escribir, now(), s.sin_prueba,
         v.precio_mensual, v.puede_pagar_automatico, v.cobro_automatico, v.cobro_estado, v.intento_de_pago
    from public.suscripciones s
   cross join lateral public.suscripcion_calcular(s.fin_prueba, s.pagado_hasta, now()) c
   cross join lateral public.fn_cobro_vista(s.transportista_id, auth.uid()) v
   where s.transportista_id = public.get_mi_transportista_id()
$$;

comment on function public.mi_suscripcion() is
  'Situación de la suscripción de la cuenta de quien llama (0 o 1 fila): situacion (prueba, al_dia, gracia, solo_lectura), estado, fechas, dias_restantes y dias_gracia_restantes (días de calendario de Buenos Aires, mínimo 0), puede_escribir, la hora del servidor, sin_prueba y, del cobro automático: precio_mensual (NULL si está apagado; en modo prueba solo lo ve la dueña), puede_pagar_automatico (no hay un cobro activo), cobro_automatico (hay un cobro vivo), cobro_estado (estado del cobro vivo que manda o NULL) e intento_de_pago (abrió un pago hace menos de 1 hora y no se registró ningún cobro).';

revoke execute on function public.mi_suscripcion() from public, anon, authenticated;
grant execute on function public.mi_suscripcion() to authenticated;

-- ---------------------------------------------------------------------
-- borrar_mi_cuenta(text): se niega si hay un cobro vivo (lo demás, idéntico a la 021)
-- ---------------------------------------------------------------------
-- El chequeo va después de la contraseña (y de los otros miembros) y antes de borrar, con
-- los locks 3 y 4 del cobro tomados (después del lock de transportistas: orden del
-- encabezado). Queda FUERA del bloque que convierte errores en PT500.

create or replace function public.borrar_mi_cuenta(p_confirmacion text)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_tid uuid;
  v_otros integer;
  v_email text;
begin
  if v_uid is null then
    raise exception 'Hay que iniciar sesión para borrar la cuenta' using errcode = '28000';
  end if;
  if p_confirmacion is distinct from 'BORRAR' then
    raise exception 'Para borrar la cuenta escribe BORRAR' using errcode = '22023';
  end if;
  if not elan_privado.reautenticado(300) then
    raise exception 'Por seguridad, vuelve a escribir tu contraseña para borrar la cuenta' using errcode = 'PT403';
  end if;

  -- Misma clave que el alta (create_transportista): no se cruzan un alta y un borrado del mismo usuario.
  perform pg_advisory_xact_lock(hashtext('onboarding:' || v_uid::text));

  select m.transportista_id into v_tid from public.miembros m where m.user_id = v_uid;

  if v_tid is not null then
    perform 1 from public.transportistas t where t.id = v_tid for update;
    select count(*) into v_otros
      from public.miembros m
     where m.transportista_id = v_tid and m.user_id <> v_uid;
    if v_otros > 0 then
      raise exception 'Esta cuenta tiene otros usuarios y no se puede borrar desde la app' using errcode = 'PT409';
    end if;

    -- Cobro automático: mientras haya un débito vivo (pending, authorized o paused, también un
    -- duplicado), borrar la cuenta dejaría a Mercado Pago cobrando una cuenta que ya no existe.
    perform public.fn_cobro_bloquear(v_tid);
    if exists (select 1 from elan_privado.mp_cobros c where c.transportista_id = v_tid and c.vivo) then
      raise exception 'cobro_automatico_activo' using errcode = 'PT409',
        detail = 'Tu suscripción con cobro automático sigue activa. Cancélala primero para poder borrar la cuenta; si no, Mercado Pago te seguiría cobrando.',
        hint = 'Cancela la suscripción y vuelve a intentar.';
    end if;
  end if;

  begin
    if v_tid is not null then
      -- El correo queda anotado (por si cambió de correo desde el alta).
      select u.email::text into v_email from auth.users u where u.id = v_uid;
      perform elan_privado.registrar_huella(v_email);

      -- Primero el miembro: sin él no hay «cuenta de quien llama» y el bloqueo de solo
      -- lectura (020) deja pasar el borrado en cascada. Nada que falsificar.
      delete from public.miembros where user_id = v_uid;
      delete from public.transportistas where id = v_tid;
    end if;

    delete from auth.users where id = v_uid;
  exception when others then
    raise warning 'borrar_mi_cuenta: falló (%): %', sqlstate, sqlerrm;
    raise exception 'No se pudo borrar la cuenta. No se borró nada: intenta de nuevo en unos minutos' using errcode = 'PT500';
  end;
end;
$$;

comment on function public.borrar_mi_cuenta(text) is
  'Borra la cuenta de quien llama, al instante y sin deshacer: exige p_confirmacion = BORRAR y una contraseña escrita hace menos de 5 minutos (claim amr del token). Borra la cuenta (todo lo de negocio en cascada, aunque esté en solo lectura) y el usuario de auth.users; conserva suscripciones_historial, los reportes y el registro de cobros (mp_*). Errores: 28000 sin sesión, 22023 palabra, PT403 sin contraseña reciente, PT409 hay otros usuarios, PT409 con message cobro_automatico_activo si hay un cobro automático vivo, PT500 falló.';

revoke execute on function public.borrar_mi_cuenta(text) from public, anon, authenticated;
grant execute on function public.borrar_mi_cuenta(text) to authenticated;

-- ---------------------------------------------------------------------
-- Panel de la dueña: admin_listar_suscripciones() con cobro_automatico al final
-- ---------------------------------------------------------------------

drop function public.admin_listar_suscripciones();

create function public.admin_listar_suscripciones()
returns table (
  transportista_id uuid,
  nombre text,
  email text,
  estado text,
  situacion text,
  fin_prueba timestamptz,
  pagado_hasta timestamptz,
  vence_el timestamptz,
  dias_restantes integer,
  cobro_automatico boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.soy_admin_elan() then
    raise exception 'No tienes permiso para esta operación' using errcode = '42501';
  end if;

  return query
    select f.transportista_id, f.nombre, f.email, f.estado, f.situacion, f.fin_prueba, f.pagado_hasta,
           f.vence_el, f.dias_restantes,
           exists (select 1 from elan_privado.mp_cobros c
                    where c.transportista_id = f.transportista_id and c.vivo)
      from public.fn_admin_filas(null) f;
end;
$$;

comment on function public.admin_listar_suscripciones() is
  'Panel de la dueña de la plataforma: una fila por cuenta (nombre, correo del admin, estado, situación, fechas, días restantes y si tiene un cobro automático vivo), ordenada por vence_el. Solo la dueña; el resto recibe 42501.';

revoke execute on function public.admin_listar_suscripciones() from public, anon, authenticated;
grant execute on function public.admin_listar_suscripciones() to authenticated;

-- ---------------------------------------------------------------------
-- Panel de la dueña: pagos con problemas
-- ---------------------------------------------------------------------
-- Orden de la lista: primero todo lo que NO es rechazado, después los rechazados, y dentro de
-- cada grupo por mp_modificado_at desc (así 100 rechazos no tapan un contracargo). Además de
-- los pagos guardados, lista como sin_cobro los avisos payment/approved de mp_eventos que no
-- tienen fila en mp_pagos (monto y fecha del aviso; el resto en NULL).
-- tipo_problema (en este orden de prioridad): contracargo (charged_back), devuelto
-- (refunded), rechazado (rejected o cancelled), en_disputa (in_mediation), sin_cuenta (la cuenta ya no existe y el pago
-- NO sumó: pagar y después borrar la cuenta es normal y no se marca), monto_raro,
-- moneda_rara, modo_raro; y sin_cobro (solo para los avisos sin pago). Hasta 100.

create function public.admin_cobros_con_problemas()
returns table (
  mp_pago_id text,
  tipo_problema text,
  estado text,
  motivo text,
  monto numeric,
  moneda text,
  modo text,
  transportista_id uuid,
  nombre text,
  cuenta_existe boolean,
  sumo_mes boolean,
  creado_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.soy_admin_elan() then
    raise exception 'No tienes permiso para esta operación' using errcode = '42501';
  end if;

  return query
    select q.mp_pago_id, q.tipo, q.estado, q.motivo, q.monto, q.moneda, q.modo, q.transportista_id,
           q.nombre, q.cuenta_existe, q.sumo_mes, q.creado_at
      from (
        select p.mp_pago_id, x.tipo, p.estado, p.motivo, p.monto, p.moneda, p.modo, p.transportista_id,
               t.nombre, (t.id is not null) as cuenta_existe, p.sumo_mes, p.created_at as creado_at,
               p.mp_modificado_at as orden_at
          from elan_privado.mp_pagos p
          left join public.transportistas t on t.id = p.transportista_id
         cross join lateral (
           select case
                    when p.estado = 'charged_back' then 'contracargo'
                    when p.estado = 'refunded' then 'devuelto'
                    when p.estado in ('rejected', 'cancelled') then 'rechazado'
                    when p.estado = 'in_mediation' then 'en_disputa'
                    when t.id is null and not p.sumo_mes then 'sin_cuenta'
                    when p.motivo = 'monto_distinto' then 'monto_raro'
                    when p.motivo = 'moneda_distinta' then 'moneda_rara'
                    when p.motivo = 'modo_distinto' then 'modo_raro'
                    else null
                  end as tipo
         ) x
         where x.tipo is not null
        union all
        -- Avisos de un pago aprobado que no tienen fila en mp_pagos (el cobro no se conocía y
        -- nadie reintentó): plata cobrada que no sumó. Lo que no se sabe va en NULL.
        select e.mp_id, 'sin_cobro'::text, e.estado, null::text, e.monto, null::text, null::text, null::uuid,
               null::text, null::boolean, false, e.created_at, e.mp_fecha
          from elan_privado.mp_eventos e
         where e.tipo = 'payment' and e.estado = 'approved'
           and not exists (select 1 from elan_privado.mp_pagos p2 where p2.mp_pago_id = e.mp_id)
      ) q
     order by (q.tipo = 'rechazado'), q.orden_at desc nulls last, q.mp_pago_id
     limit 100;
end;
$$;

comment on function public.admin_cobros_con_problemas() is
  'Panel de la dueña de la plataforma: pagos rechazados, devueltos, en contracargo, en disputa (in_mediation), de una cuenta que ya no existe o con monto, moneda o modo raro, y avisos de pagos aprobados que no se pudieron guardar (sin_cobro) (hasta 100: primero lo que no es rechazado, después los rechazados, cada grupo por fecha de modificación). Solo la dueña; el resto recibe 42501. Solo mira: no devuelve dinero ni cambia nada.';

revoke execute on function public.admin_cobros_con_problemas() from public, anon, authenticated;
grant execute on function public.admin_cobros_con_problemas() to authenticated;
