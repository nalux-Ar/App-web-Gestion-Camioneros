-- =====================================================================
-- 020_suscripciones.sql — Elan (cobro simple, etapa 1: suscripción por meses sumados a mano)
-- =====================================================================
-- Qué hace: agrega el control de la suscripción de cada cuenta. El pago se hace
-- por fuera (un link de Mercado Pago) y la dueña de la plataforma suma meses a
-- mano desde un panel. Crea:
--   * public.suscripciones: una fila por cuenta (prueba de 30 días, o pagada hasta
--     una fecha). Los miembros solo la leen.
--   * public.suscripciones_historial: bitácora de solo agregado de cada «Sumar 1 mes».
--   * Un trigger en transportistas que crea la fila de cada cuenta NUEVA, y el
--     relleno de las cuentas EXISTENTES (30 días de prueba desde que se aplica).
--   * Una única función que CALCULA la situación (prueba, al día, gracia o solo
--     lectura) con los hechos guardados y la hora; la usan la pantalla y el bloqueo.
--   * El BLOQUEO en la base: en solo lectura, no se puede insertar, cambiar ni borrar
--     en viajes, entregas, gastos, clientes, devoluciones, camiones ni categorias_gasto
--     (error PT402, que PostgREST devuelve como HTTP 402).
--   * Las funciones para el front: mi_suscripcion(), soy_admin_elan(),
--     admin_listar_suscripciones() y admin_sumar_mes(uuid, uuid).
-- No modifica ninguna tabla ni policy existente ni create_transportista.
--
-- Orden de aplicación: 20. Requiere 001 a 003 y 005 a 019. El test de aislamiento
-- completo (sección 28 incluida) asume 001 a 003 y 005 a 020.
-- Despliegue: ANTES de publicar el front que llama a estas funciones (sin ellas, la
-- llamada falla con PGRST202). Después de aplicar: regenerar
-- src/lib/database.types.ts. El bloqueo queda activo desde que se aplica, pero es
-- inerte por 30 días: todas las cuentas existentes arrancan con 30 días de prueba.
--
-- ---------------------------------------------------------------------
-- Cómo se marca a la dueña de la plataforma (sin tabla nueva)
-- ---------------------------------------------------------------------
-- Con una marca en auth.users.raw_app_meta_data (app_metadata, que el usuario NO
-- puede editar desde la app, a diferencia de user_metadata). Se pone SOLO desde el
-- panel de Supabase (SQL Editor), nunca desde la app. Para marcarla (el id de abajo
-- es de ejemplo: poné el id real de su usuario, que se ve en Authentication > Users):
--
--   update auth.users
--      set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"elan_admin": true}'::jsonb
--    where id = '11111111-2222-4333-8444-555555555555';
--
-- Para sacarle la marca:
--   update auth.users set raw_app_meta_data = raw_app_meta_data - 'elan_admin'
--    where id = '11111111-2222-4333-8444-555555555555';
--
-- soy_admin_elan() lee esa marca de la tabla (no del token), así que el cambio vale
-- de inmediato, sin volver a iniciar sesión.
--
-- ---------------------------------------------------------------------
-- Modelo: se guardan HECHOS, el estado se calcula (nunca se guarda, sin cron)
-- ---------------------------------------------------------------------
--   fin_prueba   fin del día (hora de Buenos Aires) de (alta + 30 días). No cambia nunca
--                (trigger).
--   pagado_hasta NULL si nunca pagó; si no, hasta cuándo está pago.
--   estado       'prueba' | 'pagada' (informativo: 'pagada' desde la primera suma).
--   vence_el     = greatest(fin_prueba, coalesce(pagado_hasta, fin_prueba))
--   fin_gracia   = vence_el + 7 días
--   situacion    'al_dia'       si pagado_hasta > ahora
--                'prueba'       si no, y ahora < fin_prueba
--                'gracia'       si no, y ahora < fin_gracia
--                'solo_lectura' desde fin_gracia (inclusive)
-- Los bordes son estrictos: en el instante exacto de pagado_hasta ya no está al día; en el
-- de fin_prueba ya no es prueba; en el de fin_gracia ya es solo lectura.
-- Todas las cuentas de hoy tienen su fila desde esta migración; si algo falta, el
-- bloqueo permite (ver abajo).
--
-- ---------------------------------------------------------------------
-- Bloqueo en la base: por qué un trigger de sentencia
-- ---------------------------------------------------------------------
-- * Un trigger BEFORE INSERT OR UPDATE OR DELETE FOR EACH STATEMENT en cada tabla de
--   negocio mira la cuenta de quien llama con get_mi_transportista_id() (o sea, con
--   el usuario del JWT). Como el JWT sigue siendo el mismo adentro de una función
--   SECURITY DEFINER, cubre también las funciones que escriben esas tablas
--   (crear_viaje_con_entregas, actualizar_viaje_con_entregas, crear_camion,
--   vincular_gastos_a_viaje, etc.), con o sin SECURITY DEFINER. Abortan limpio, sin
--   escrituras a medias.
-- * Por qué no RLS: con RLS, un UPDATE o DELETE bloqueado devuelve «0 filas» en silencio y
--   se confunde con «no encontrado»; el front no podría mostrar el aviso. Con el
--   trigger el error es uniforme y explícito, y NO se toca ninguna policy existente.
-- * Por qué de sentencia y no de fila: se evalúa una sola vez por sentencia (no por
--   fila) y da el mismo error aunque la sentencia no afecte ninguna fila.
-- * Error: SQLSTATE 'PT402' (PostgREST: HTTP 402), message EXACTO 'suscripcion_vencida',
--   y detail/hint en español para mostrar.
-- * FALLA ABIERTA («estricto con quién habla, generoso con lo que no se sabe»): sin
--   cuenta (service role, SQL Editor, el borrado en cascada de un tenant), sin fila de
--   suscripción, situación desconocida o cualquier error al calcular → PERMITE. El peor
--   modo de falla es bloquear a quien pagó, no regalar unos días de acceso.
-- * NO se bloquean: miembros (tema, color, camión activo, recorrido), transportistas
--   (nombre), reportes ni las tablas de suscripción. Así en solo lectura se puede pagar,
--   reportar un problema y cambiar la apariencia.
-- * Un test de inventario (sección 28 de aislamiento.sql) falla si aparece una tabla
--   de negocio nueva en public sin este trigger (o sin figurar como exenta).
--
-- ---------------------------------------------------------------------
-- Alta de cuentas nuevas: trigger AFTER INSERT en transportistas
-- ---------------------------------------------------------------------
-- Corre dentro de create_transportista() (que no se modifica). No lo traba ningún otro
-- trigger: transportistas solo tiene un trigger BEFORE UPDATE (updated_at), y las tablas
-- de suscripción no llevan el bloqueo ni el trigger de «forzar transportista_id». La
-- fila de miembros se inserta DESPUÉS; el trigger no necesita al miembro.
--
-- ---------------------------------------------------------------------
-- Bitácora: sobrevive al borrado de la cuenta
-- ---------------------------------------------------------------------
-- suscripciones_historial NO tiene FK a transportistas (a propósito): si se borra la
-- cuenta, queda el registro de qué meses se sumaron y quién lo hizo, que es respaldo
-- de un cobro hecho por fuera de la app. No guarda datos personales: solo ids (de la
-- cuenta y de la dueña que sumó) y fechas. Es de solo agregado (un trigger rechaza
-- UPDATE, DELETE y TRUNCATE); si alguna vez hay que purgarla por un pedido de borrado
-- de datos, se hace con un procedimiento manual y explícito desde el panel (apagando el
-- trigger a propósito), no desde la app.
--
-- ---------------------------------------------------------------------
-- admin_sumar_mes: reglas
-- ---------------------------------------------------------------------
--   pagado_hasta nuevo = fin del día (Buenos Aires) de [ greatest(ahora, vence_el) + 1 mes ],
--   así suma desde el vencimiento vigente, o desde hoy si ya venció. El mes se suma sobre
--   la fecha local de Buenos Aires (no depende del TimeZone de la sesión) y se redondea al
--   fin del día, igual que fin_prueba: el vencimiento siempre es «hasta el DD/MM» completo.
--   Los meses de fin de mes se acotan (31/01 + 1 mes = 28/02), y el día no se recupera en
--   la suma siguiente.
--   Bloquea la fila de la cuenta (FOR UPDATE): dos pedidos a la vez se serializan.
--   Idempotente por p_client_ref: si ya está en la bitácora, NO suma de nuevo y devuelve
--   la fila actual de la cuenta; si ese client_ref ya se usó para OTRA cuenta, 22023.
--
-- ---------------------------------------------------------------------
-- Reglas comunes
-- ---------------------------------------------------------------------
-- * Todas las funciones fijan search_path. EXECUTE revocado a public, anon y
--   authenticated y otorgado solo a authenticated en las cuatro del front; las demás
--   (helpers y triggers) no se otorgan a nadie. service_role conserva el EXECUTE por
--   defecto de la plataforma, como en el resto.
-- * create function (no create or replace), como la 014 a la 019.
-- * Las tablas nuevas de public no se exponen solas a la API: los permisos se dan a mano.
--   anon no tiene ninguno.
-- * Reversible a mano (en una transacción, en este orden): quitar los 7 triggers
--   trg_05_bloquear_solo_lectura, el trigger trg_50_crear_suscripcion de transportistas,
--   las funciones y las dos tablas.
-- =====================================================================

set local lock_timeout = '5s';

-- ---------------------------------------------------------------------
-- Helpers de fechas (hora de Buenos Aires). Sin acceso para la API.
-- ---------------------------------------------------------------------

-- Suma un intervalo sobre la hora LOCAL de Buenos Aires (no sobre la zona de la sesión).
create function public.suscripcion_sumar_ba(p_ts timestamptz, p_intervalo interval)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select ((p_ts at time zone 'America/Argentina/Buenos_Aires') + p_intervalo)
         at time zone 'America/Argentina/Buenos_Aires'
$$;

-- Último instante (microsegundo) del día de Buenos Aires al que pertenece p_ts.
create function public.suscripcion_fin_del_dia_ba(p_ts timestamptz)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select (((p_ts at time zone 'America/Argentina/Buenos_Aires')::date + 1)::timestamp
          at time zone 'America/Argentina/Buenos_Aires') - interval '1 microsecond'
$$;

-- Fin de la prueba de una cuenta que se crea ahora: fin del día de (ahora + 30 días).
-- Única fuente del «30», para las cuentas nuevas y para el relleno de las existentes.
create function public.suscripcion_fin_prueba_nueva()
returns timestamptz
language sql
stable
set search_path = public
as $$
  select public.suscripcion_fin_del_dia_ba(public.suscripcion_sumar_ba(now(), interval '30 days'))
$$;

revoke execute on function public.suscripcion_sumar_ba(timestamptz, interval) from public, anon, authenticated;
revoke execute on function public.suscripcion_fin_del_dia_ba(timestamptz) from public, anon, authenticated;
revoke execute on function public.suscripcion_fin_prueba_nueva() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Tabla: public.suscripciones (una fila por cuenta)
-- ---------------------------------------------------------------------

create table public.suscripciones (
  transportista_id uuid primary key references public.transportistas (id) on delete cascade,
  estado text not null default 'prueba',
  fin_prueba timestamptz not null,
  pagado_hasta timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint suscripciones_estado_chk check (estado in ('prueba', 'pagada')),
  -- 'pagada' exige una fecha de pago; 'prueba' puede tenerla (no se usa hoy) o no.
  constraint suscripciones_pagada_chk check (estado = 'prueba' or pagado_hasta is not null)
);

comment on table public.suscripciones is
  'Suscripción de cada cuenta: prueba de 30 días y, después, meses pagados que suma a mano la dueña de la plataforma. Se guardan hechos; la situación (prueba, al_dia, gracia, solo_lectura) se calcula, nunca se guarda. Los miembros solo la leen; la escriben solo las funciones admin_* y los triggers.';
comment on column public.suscripciones.fin_prueba is
  'Fin del día (hora de Buenos Aires) de alta + 30 días. Inmutable (trigger).';
comment on column public.suscripciones.pagado_hasta is
  'NULL = nunca pagó. Si no, hasta cuándo está pago (fin de día de Buenos Aires).';

-- Inmutabilidad: fin_prueba, la cuenta y el alta no se cambian nunca (ni por service_role
-- ni desde el SQL Editor: para extender la prueba se suma un mes, no se mueve la fecha).
create function public.fn_suscripciones_proteger()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.fin_prueba is distinct from old.fin_prueba then
    raise exception 'suscripciones.fin_prueba no se puede cambiar' using errcode = '42501';
  end if;
  if new.transportista_id is distinct from old.transportista_id then
    raise exception 'suscripciones.transportista_id no se puede cambiar' using errcode = '42501';
  end if;
  if new.created_at is distinct from old.created_at then
    raise exception 'suscripciones.created_at no se puede cambiar' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.fn_suscripciones_proteger() from public, anon, authenticated;

create trigger trg_10_proteger_fin_prueba
  before update on public.suscripciones
  for each row execute function public.fn_suscripciones_proteger();

create trigger trg_30_set_updated_at
  before update on public.suscripciones
  for each row execute function public.fn_set_updated_at();

-- ---------------------------------------------------------------------
-- Bitácora: public.suscripciones_historial (solo agregado)
-- ---------------------------------------------------------------------
-- Sin FK a transportistas ni a auth.users: sobrevive al borrado de la cuenta y de la
-- dueña (ver el encabezado).

create table public.suscripciones_historial (
  id bigint generated always as identity primary key,
  transportista_id uuid not null,
  admin_user_id uuid not null,
  creado_at timestamptz not null default now(),
  pagado_hasta_antes timestamptz null,
  pagado_hasta_despues timestamptz not null,
  client_ref uuid not null,
  constraint suscripciones_historial_client_ref_key unique (client_ref)
);

create index suscripciones_historial_transportista_idx
  on public.suscripciones_historial (transportista_id, creado_at);

comment on table public.suscripciones_historial is
  'Bitácora de solo agregado de cada «Sumar 1 mes»: cuenta, quién sumó, cuándo, pagado_hasta antes y después, y client_ref único (idempotencia). Sin FK a transportistas: sobrevive al borrado de la cuenta. Sin acceso para anon ni authenticated.';

create function public.fn_suscripciones_historial_solo_agregar()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'suscripciones_historial es de solo agregado: no se puede modificar ni borrar'
    using errcode = '42501';
end;
$$;

revoke execute on function public.fn_suscripciones_historial_solo_agregar() from public, anon, authenticated;

create trigger trg_10_solo_agregar
  before update or delete on public.suscripciones_historial
  for each row execute function public.fn_suscripciones_historial_solo_agregar();

create trigger trg_11_solo_agregar_truncate
  before truncate on public.suscripciones_historial
  for each statement execute function public.fn_suscripciones_historial_solo_agregar();

-- ---------------------------------------------------------------------
-- RLS y permisos
-- ---------------------------------------------------------------------

alter table public.suscripciones enable row level security;
alter table public.suscripciones_historial enable row level security;

revoke all on public.suscripciones from public, anon, authenticated;
revoke all on public.suscripciones_historial from public, anon, authenticated;
revoke all on sequence public.suscripciones_historial_id_seq from public, anon, authenticated;

-- Los miembros solo LEEN la fila de su cuenta. Sin INSERT/UPDATE/DELETE (ni grant ni policy).
grant select on public.suscripciones to authenticated;

create policy "suscripciones_select_propia"
  on public.suscripciones
  for select
  to authenticated
  using (transportista_id = (select public.get_mi_transportista_id()));

-- suscripciones_historial: RLS activo y SIN policies ni grants para anon/authenticated:
-- solo la tocan las funciones admin_* (SECURITY DEFINER) y el rol del servidor.

-- ---------------------------------------------------------------------
-- Alta de la suscripción: cuentas NUEVAS (trigger) y EXISTENTES (relleno)
-- ---------------------------------------------------------------------

create function public.fn_crear_suscripcion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.suscripciones (transportista_id, estado, fin_prueba)
  values (new.id, 'prueba', public.suscripcion_fin_prueba_nueva());
  return null;
end;
$$;

revoke execute on function public.fn_crear_suscripcion() from public, anon, authenticated;

create trigger trg_50_crear_suscripcion
  after insert on public.transportistas
  for each row execute function public.fn_crear_suscripcion();

-- Cuentas existentes: 30 días de prueba desde el momento de aplicar esta migración.
insert into public.suscripciones (transportista_id, estado, fin_prueba)
select t.id, 'prueba', public.suscripcion_fin_prueba_nueva()
  from public.transportistas t
on conflict (transportista_id) do nothing;

-- ---------------------------------------------------------------------
-- La función ÚNICA que calcula la situación (pura: recibe los hechos y la hora)
-- ---------------------------------------------------------------------
-- La usan mi_suscripcion(), admin_listar_suscripciones(), admin_sumar_mes() y el
-- bloqueo (tenant_puede_escribir). Con datos nulos devuelve situacion NULL, y
-- puede_escribir = true (un estado desconocido nunca bloquea).

create function public.suscripcion_calcular(
  p_fin_prueba timestamptz,
  p_pagado_hasta timestamptz,
  p_ahora timestamptz
)
returns table (
  vence_el timestamptz,
  fin_gracia timestamptz,
  situacion text,
  dias_restantes integer,
  dias_gracia_restantes integer,
  puede_escribir boolean
)
language sql
stable
set search_path = public
as $$
  with v as (
    select greatest(p_fin_prueba, coalesce(p_pagado_hasta, p_fin_prueba)) as vence_el
  ), g as (
    select v.vence_el,
           public.suscripcion_sumar_ba(v.vence_el, interval '7 days') as fin_gracia
      from v
  ), s as (
    select g.vence_el, g.fin_gracia,
           case
             when p_fin_prueba is null or p_ahora is null then null
             when p_pagado_hasta > p_ahora then 'al_dia'
             when p_ahora < p_fin_prueba then 'prueba'
             when p_ahora < g.fin_gracia then 'gracia'
             else 'solo_lectura'
           end as situacion
      from g
  )
  select s.vence_el,
         s.fin_gracia,
         s.situacion,
         greatest(0, (s.vence_el at time zone 'America/Argentina/Buenos_Aires')::date
                     - (p_ahora at time zone 'America/Argentina/Buenos_Aires')::date),
         greatest(0, (s.fin_gracia at time zone 'America/Argentina/Buenos_Aires')::date
                     - (p_ahora at time zone 'America/Argentina/Buenos_Aires')::date),
         s.situacion is distinct from 'solo_lectura'
    from s
$$;

comment on function public.suscripcion_calcular(timestamptz, timestamptz, timestamptz) is
  'Única fuente de la situación de una suscripción (prueba, al_dia, gracia, solo_lectura), calculada con los hechos y la hora; la usan la pantalla y el bloqueo. Pura: no lee tablas. Sin acceso para la API.';

revoke execute on function public.suscripcion_calcular(timestamptz, timestamptz, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- El bloqueo: tenant_puede_escribir() + trigger de sentencia
-- ---------------------------------------------------------------------
-- tenant_puede_escribir(): true salvo que la cuenta de quien llama esté en solo_lectura.
-- Nunca lanza: cualquier error al leer o calcular deja pasar (falla abierta).

create function public.tenant_puede_escribir()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tid uuid;
  v_fin_prueba timestamptz;
  v_pagado_hasta timestamptz;
  v_situacion text;
begin
  v_tid := public.get_mi_transportista_id();
  if v_tid is null then
    return true;  -- sin cuenta: service role, SQL Editor, borrado en cascada de un tenant
  end if;

  select s.fin_prueba, s.pagado_hasta into v_fin_prueba, v_pagado_hasta
    from public.suscripciones s
   where s.transportista_id = v_tid;
  if not found then
    return true;  -- sin fila de suscripción: no se sabe, se permite
  end if;

  select c.situacion into v_situacion
    from public.suscripcion_calcular(v_fin_prueba, v_pagado_hasta, now()) c;

  return v_situacion is distinct from 'solo_lectura';
exception when others then
  raise warning 'tenant_puede_escribir: falla abierta (%): %', sqlstate, sqlerrm;
  return true;
end;
$$;

comment on function public.tenant_puede_escribir() is
  'false solo si la cuenta de quien llama está en solo_lectura. Falla abierta: sin cuenta, sin fila, situación desconocida o cualquier error devuelven true. Sin acceso para la API.';

revoke execute on function public.tenant_puede_escribir() from public, anon, authenticated;

create function public.fn_bloquear_solo_lectura()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.tenant_puede_escribir() then
    raise exception 'suscripcion_vencida'
      using errcode = 'PT402',
            detail = 'Tu suscripción venció. Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar la suscripción.',
            hint = 'Paga la suscripción para volver a cargar datos.';
  end if;
  return null;
end;
$$;

comment on function public.fn_bloquear_solo_lectura() is
  'Trigger de sentencia de las tablas de negocio: lanza PT402 (HTTP 402) con message suscripcion_vencida si la cuenta de quien llama está en solo_lectura. Sin acceso para la API.';

revoke execute on function public.fn_bloquear_solo_lectura() from public, anon, authenticated;

create trigger trg_05_bloquear_solo_lectura
  before insert or update or delete on public.viajes
  for each statement execute function public.fn_bloquear_solo_lectura();

create trigger trg_05_bloquear_solo_lectura
  before insert or update or delete on public.entregas
  for each statement execute function public.fn_bloquear_solo_lectura();

create trigger trg_05_bloquear_solo_lectura
  before insert or update or delete on public.gastos
  for each statement execute function public.fn_bloquear_solo_lectura();

create trigger trg_05_bloquear_solo_lectura
  before insert or update or delete on public.clientes
  for each statement execute function public.fn_bloquear_solo_lectura();

create trigger trg_05_bloquear_solo_lectura
  before insert or update or delete on public.devoluciones
  for each statement execute function public.fn_bloquear_solo_lectura();

create trigger trg_05_bloquear_solo_lectura
  before insert or update or delete on public.camiones
  for each statement execute function public.fn_bloquear_solo_lectura();

create trigger trg_05_bloquear_solo_lectura
  before insert or update or delete on public.categorias_gasto
  for each statement execute function public.fn_bloquear_solo_lectura();

-- ---------------------------------------------------------------------
-- mi_suscripcion(): la única lectura de la pantalla (0 o 1 fila: la de la cuenta de quien llama)
-- ---------------------------------------------------------------------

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
  ahora timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select c.situacion, s.estado, s.fin_prueba, s.pagado_hasta, c.vence_el, c.fin_gracia,
         c.dias_restantes, c.dias_gracia_restantes, c.puede_escribir, now()
    from public.suscripciones s
   cross join lateral public.suscripcion_calcular(s.fin_prueba, s.pagado_hasta, now()) c
   where s.transportista_id = public.get_mi_transportista_id()
$$;

comment on function public.mi_suscripcion() is
  'Situación de la suscripción de la cuenta de quien llama (0 o 1 fila): situacion (prueba, al_dia, gracia, solo_lectura), estado, fechas, dias_restantes y dias_gracia_restantes (días de calendario de Buenos Aires, mínimo 0), puede_escribir y la hora del servidor.';

revoke execute on function public.mi_suscripcion() from public, anon, authenticated;
grant execute on function public.mi_suscripcion() to authenticated;

-- ---------------------------------------------------------------------
-- La dueña de la plataforma
-- ---------------------------------------------------------------------

create function public.soy_admin_elan()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select u.raw_app_meta_data ->> 'elan_admin' = 'true'
       from auth.users u
      where u.id = auth.uid()),
    false)
$$;

comment on function public.soy_admin_elan() is
  'true si el usuario de quien llama es la dueña de la plataforma (auth.users.raw_app_meta_data ->> elan_admin = true, que solo se marca desde el panel de Supabase).';

revoke execute on function public.soy_admin_elan() from public, anon, authenticated;
grant execute on function public.soy_admin_elan() to authenticated;

-- Filas del panel (una por cuenta, o la de p_tid). Interna: la llaman admin_listar y
-- admin_sumar_mes, que ya verificaron que quien llama es la dueña. Sin acceso para la API.
create function public.fn_admin_filas(p_tid uuid default null)
returns table (
  transportista_id uuid,
  nombre text,
  email text,
  estado text,
  situacion text,
  fin_prueba timestamptz,
  pagado_hasta timestamptz,
  vence_el timestamptz,
  dias_restantes integer
)
language sql
stable
security definer
set search_path = public
as $$
  select s.transportista_id, t.nombre, e.email, s.estado, c.situacion,
         s.fin_prueba, s.pagado_hasta, c.vence_el, c.dias_restantes
    from public.suscripciones s
    join public.transportistas t on t.id = s.transportista_id
   cross join lateral public.suscripcion_calcular(s.fin_prueba, s.pagado_hasta, now()) c
    left join lateral (
      select u.email::text as email
        from public.miembros m
        join auth.users u on u.id = m.user_id
       where m.transportista_id = s.transportista_id and m.rol = 'admin'
       order by m.created_at, m.id
       limit 1
    ) e on true
   where p_tid is null or s.transportista_id = p_tid
   order by c.vence_el, t.nombre, s.transportista_id
$$;

revoke execute on function public.fn_admin_filas(uuid) from public, anon, authenticated;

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
  dias_restantes integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.soy_admin_elan() then
    raise exception 'No tienes permiso para esta operación' using errcode = '42501';
  end if;

  return query select * from public.fn_admin_filas(null);
end;
$$;

comment on function public.admin_listar_suscripciones() is
  'Panel de la dueña de la plataforma: una fila por cuenta (nombre, correo del admin, estado, situación, fechas, días restantes), ordenada por vence_el. Solo la dueña; el resto recibe 42501.';

revoke execute on function public.admin_listar_suscripciones() from public, anon, authenticated;
grant execute on function public.admin_listar_suscripciones() to authenticated;

create function public.admin_sumar_mes(p_transportista_id uuid, p_client_ref uuid)
returns table (
  transportista_id uuid,
  nombre text,
  email text,
  estado text,
  situacion text,
  fin_prueba timestamptz,
  pagado_hasta timestamptz,
  vence_el timestamptz,
  dias_restantes integer
)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_fin_prueba timestamptz;
  v_pagado_hasta timestamptz;
  v_vence timestamptz;
  v_nuevo timestamptz;
  v_hist_tid uuid;
begin
  if not public.soy_admin_elan() then
    raise exception 'No tienes permiso para esta operación' using errcode = '42501';
  end if;
  if p_transportista_id is null or p_client_ref is null then
    raise exception 'Faltan datos: la cuenta y el client_ref son obligatorios' using errcode = '22023';
  end if;

  -- Lock de la fila de la cuenta: dos pedidos a la vez se serializan acá.
  select s.fin_prueba, s.pagado_hasta into v_fin_prueba, v_pagado_hasta
    from public.suscripciones s
   where s.transportista_id = p_transportista_id
     for update;
  if not found then
    raise exception 'No se encontró la cuenta' using errcode = 'P0002';
  end if;

  -- Idempotencia (ya con el lock): el mismo client_ref no suma dos veces.
  select h.transportista_id into v_hist_tid
    from public.suscripciones_historial h
   where h.client_ref = p_client_ref;
  if found then
    if v_hist_tid <> p_transportista_id then
      raise exception 'Ese client_ref ya se usó para otra cuenta' using errcode = '22023';
    end if;
    return query select * from public.fn_admin_filas(p_transportista_id);
    return;
  end if;

  v_vence := greatest(v_fin_prueba, coalesce(v_pagado_hasta, v_fin_prueba));
  v_nuevo := public.suscripcion_fin_del_dia_ba(
               public.suscripcion_sumar_ba(greatest(now(), v_vence), interval '1 month'));

  update public.suscripciones s
     set estado = 'pagada', pagado_hasta = v_nuevo
   where s.transportista_id = p_transportista_id;

  insert into public.suscripciones_historial
    (transportista_id, admin_user_id, pagado_hasta_antes, pagado_hasta_despues, client_ref)
  values
    (p_transportista_id, auth.uid(), v_pagado_hasta, v_nuevo, p_client_ref);

  return query select * from public.fn_admin_filas(p_transportista_id);
end;
$$;

comment on function public.admin_sumar_mes(uuid, uuid) is
  'Panel de la dueña de la plataforma: suma 1 mes a una cuenta (pagado_hasta = fin del día de buenos aires de greatest(ahora, vence_el) + 1 mes; estado pagada), lo registra en la bitácora y devuelve la fila nueva. Idempotente por p_client_ref (no suma dos veces). Bloquea la fila de la cuenta. Solo la dueña; el resto recibe 42501.';

revoke execute on function public.admin_sumar_mes(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_sumar_mes(uuid, uuid) to authenticated;
