-- =====================================================================
-- 021_borrar_cuenta.sql — Elan (borrar mi cuenta + una sola prueba gratis por correo)
-- =====================================================================
-- Qué hace:
--   1. Cada usuario puede borrar su cuenta desde la app, al instante y sin
--      deshacer: RPC public.borrar_mi_cuenta(p_confirmacion text).
--   2. Si alguien borra su cuenta y se vuelve a registrar con el MISMO correo, la
--      cuenta nueva NO tiene la prueba de 30 días: nace en «solo para mirar» y para
--      cargar datos tiene que pagar. No se guarda el correo: solo una huella
--      irreversible (HMAC-SHA256 con una clave secreta que vive en la base).
-- Crea:
--   * El esquema elan_privado (NO expuesto por la API) con la clave secreta
--     (clave_huella) y las huellas (huellas_prueba).
--   * Funciones internas en elan_privado: normalizar_correo, huella_correo,
--     registrar_huella, rellenar_huellas y reautenticado.
--   * public.suscripciones.sin_prueba (boolean) y el campo nuevo sin_prueba en
--     mi_suscripcion().
--   * public.borrar_mi_cuenta(text).
-- Cambia (create or replace, el trigger y los permisos quedan como estaban):
--   * public.fn_crear_suscripcion(): registra la huella al dar la prueba y, si el
--     correo ya la usó, crea la cuenta sin prueba.
--   * public.fn_suscripciones_proteger(): sin_prueba tampoco se cambia nunca.
--   * public.mi_suscripcion(): se borra y se vuelve a crear con una columna más
--     (sin_prueba, al final). Lo que el front ya lee no cambia.
--
-- Orden de aplicación: 21. Requiere 001 a 003 y 005 a 020, y pgcrypto en el esquema
-- extensions (en Supabase ya está). El test de aislamiento completo (sección 29
-- incluida) asume 001 a 003 y 005 a 021.
-- Despliegue: ANTES de publicar el front que llama a borrar_mi_cuenta o lee
-- sin_prueba. Después de aplicar: regenerar src/lib/database.types.ts.
-- NO agregar elan_privado a los «Exposed schemas» de la API (Settings > API).
--
-- ---------------------------------------------------------------------
-- La huella del correo
-- ---------------------------------------------------------------------
-- * Se normaliza el correo: minúsculas, sin espacios, sin el sufijo +algo de la parte
--   local (juan+1@x.com = juan@x.com) y, en gmail.com y googlemail.com, sin puntos en
--   la parte local y con el dominio unificado en gmail.com (j.uan@googlemail.com =
--   juan@gmail.com). Después, HMAC-SHA256 con la clave secreta.
-- * La clave se genera acá (extensions.gen_random_bytes(32)), una sola vez por base: no
--   está en el repo, y cada ambiente (producción, pruebas) tiene la suya. Vive en
--   elan_privado.clave_huella, una tabla de una sola fila. Si se pierde o se cambia,
--   las huellas guardadas dejan de coincidir (la protección se apaga sin avisar): no
--   se toca. Va incluida en los backups de la base, igual que todo lo demás.
--   Por qué una tabla y no Supabase Vault: es lo mismo en cualquier ambiente (y se
--   puede probar en el arnés local); el acceso se corta igual (esquema sin permisos
--   para la API). Vault agregaría cifrado en reposo con una clave fuera de la base.
--   Si más adelante se quiere, solo hay que cambiar el cuerpo de huella_correo(): es
--   el único lugar que lee la clave.
-- * Quien tenga la clave y un correo puede comprobar si ese correo está en la tabla
--   (no se puede «des-hacer» la huella para leer el correo). Por eso la tabla y la
--   clave no tienen permisos ni policies para anon ni authenticated.
-- * La huella se registra CUANDO SE OTORGA LA PRUEBA (al crear la suscripción de una
--   cuenta, dentro de create_transportista) y al borrar la cuenta (por si el usuario
--   cambió de correo antes). Esta migración rellena las huellas de las cuentas
--   existentes: así también quedan cubiertos los borrados hechos a mano desde el
--   panel de Supabase.
-- * Es un dato personal seudonimizado, guardado para evitar abusos (una prueba por
--   persona): el aviso de privacidad tiene que mencionarlo.
-- * Falla abierta: si no se puede calcular la huella (sin correo, sin clave, error), la
--   cuenta recibe su prueba normal y se deja un warning en el log. Nunca se frena un
--   alta por esto.
-- * CONFIGURACIÓN OBLIGATORIA AL REABRIR EL REGISTRO: prender «Confirm email» en Supabase
--   Auth. Con ese ajuste apagado, alguien podría registrarse con un correo ajeno y dejarle
--   quemada la prueba gratis a su dueño (la huella se registra al dar de alta la cuenta).
-- * MFA: si algún día la app ofrece MFA, borrar_mi_cuenta tiene que exigir aal2 a quien
--   tenga un factor verificado (hoy no se exige).
-- * Límite conocido: quien se registra con otro correo (distinto de verdad) recibe su
--   prueba. Esto frena el «borro y vuelvo a entrar», no a quien se arma cuentas con
--   correos nuevos.
--
-- ---------------------------------------------------------------------
-- Cuenta sin prueba: cómo se representa
-- ---------------------------------------------------------------------
-- * suscripciones.sin_prueba = true, y fin_prueba en el pasado (fin del día de hace 8
--   días: pasó la prueba y también los 7 días de gracia). Con eso la función única
--   suscripcion_calcular() (que no cambia) da 'solo_lectura' desde el primer segundo,
--   y el bloqueo de la 020 funciona igual que siempre. Al sumar el primer mes, la suma
--   parte de «ahora» (greatest(ahora, vence_el)): no hay que tocar admin_sumar_mes.
-- * sin_prueba existe para que la pantalla diga «Ya usaste la prueba gratis con este
--   correo» (mi_suscripcion() lo devuelve). Es inmutable, como fin_prueba (trigger).
-- * El alta no se frena: create_transportista no escribe en ninguna tabla de negocio
--   (las categorías de gasto son globales, transportista_id NULL, y las crea la 001),
--   así que el bloqueo de solo lectura no se activa durante el alta. Después, cualquier
--   alta de camión, viaje o gasto da PT402 (suscripcion_vencida), como en toda cuenta
--   vencida; leer funciona.
--
-- ---------------------------------------------------------------------
-- borrar_mi_cuenta(p_confirmacion text) — qué exige y qué hace
-- ---------------------------------------------------------------------
-- Exige, en este orden (cada error tiene su SQLSTATE; el texto es fijo):
--   28000  no hay sesión.
--   22023  p_confirmacion no es exactamente BORRAR (mayúsculas, sin espacios).
--   PT403  no hubo una contraseña escrita hace menos de 5 minutos (ver abajo).
--   PT409  la cuenta tiene otro miembro además del usuario (modelo «una cuenta = una
--          persona»; no se borra la cuenta de otros).
--   PT500  falló el borrado (se deshace todo; el detalle queda solo en el log).
-- Si todo está bien, en una sola transacción: registra la huella del correo (si tenía
-- cuenta), borra su fila de miembros, borra la cuenta (transportistas: la cascada se
-- lleva viajes, entregas, gastos, clientes, devoluciones, camiones, categorías y la
-- suscripción) y borra el usuario de auth.users (sesiones e identidades caen en
-- cascada). Si el usuario no tenía cuenta (no terminó el alta), borra solo el usuario.
-- Se CONSERVAN: suscripciones_historial (el registro de pagos, sin datos personales) y
-- los reportes (quedan con cuenta y usuario en NULL, ya lo hacía la 016).
-- No devuelve nada. Si se llama dos veces, la segunda no tiene nada que borrar y no
-- da error.
--
-- Reautenticación: el front pide la contraseña y hace signInWithPassword justo antes
-- de llamar. Eso crea una sesión cuyo token trae en el claim amr una entrada
-- {method: password, timestamp: <segundos>}, firmada por Supabase Auth (no se puede
-- falsificar desde el cliente). La función exige una entrada con method = password y un
-- timestamp de los últimos 5 minutos (elan_privado.reautenticado). Por qué no recibir
-- la contraseña en la función: la base nunca debe ver contraseñas en texto (llegarían a
-- logs y a pg_stat_statements); verificarla contra auth.users duplicaría la lógica de
-- Auth. Una sesión abierta hace horas, con el celular desbloqueado, no alcanza: hace
-- falta haber puesto la contraseña hace poco. Limitación: quien robe un token con
-- menos de 5 minutos de login puede borrar (ya tiene la sesión entera).
--
-- Cómo se saltea el bloqueo de «solo para mirar» sin abrir un agujero: no hay ninguna
-- llave ni variable que lo salte. La función borra primero la fila de miembros del
-- usuario; sin ella, get_mi_transportista_id() da NULL y el bloqueo de la 020 deja
-- pasar (es el caso «sin cuenta… borrado en cascada de un tenant» que la 020 ya
-- contempla). Después borra la cuenta, que arrastra todo. Solo esta función hace ese
-- orden con permisos para borrar un usuario; la sección 29 del test prueba el borrado
-- en solo lectura y que el bloqueo sigue andando para el resto.
--
-- ---------------------------------------------------------------------
-- Reglas comunes
-- ---------------------------------------------------------------------
-- * create function (no create or replace) para lo nuevo; create or replace solo para
--   las dos funciones de trigger existentes, para no tocar los triggers.
-- * Todas las funciones SECURITY DEFINER fijan search_path. EXECUTE revocado a
--   public, anon y authenticated; solo borrar_mi_cuenta y mi_suscripcion se otorgan
--   a authenticated. Las funciones de elan_privado no se otorgan a nadie y el esquema
--   no tiene permisos para anon ni authenticated.
-- * Reversible a mano (en una transacción): restaurar fn_crear_suscripcion y
--   fn_suscripciones_proteger de la 020, volver a crear mi_suscripcion() de la 020,
--   alter table public.suscripciones drop column sin_prueba, drop function
--   public.borrar_mi_cuenta(text) y drop schema elan_privado cascade (se pierden las
--   huellas y la clave).
-- =====================================================================

set local lock_timeout = '5s';

-- pgcrypto tiene que estar en el esquema extensions (en Supabase lo está). Si no, se
-- corta acá, antes de crear nada.
do $$
begin
  if to_regprocedure('extensions.hmac(bytea,bytea,text)') is null
     or to_regprocedure('extensions.gen_random_bytes(integer)') is null then
    raise exception '021: falta pgcrypto en el esquema extensions (hmac, gen_random_bytes)';
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- Esquema privado, clave y huellas
-- ---------------------------------------------------------------------

create schema elan_privado;
revoke all on schema elan_privado from public, anon, authenticated;

comment on schema elan_privado is
  'Datos y funciones internas de Elan que la API nunca debe ver (clave de huellas, huellas de correos). Sin permisos para anon ni authenticated. No agregar a los esquemas expuestos de la API.';

create table elan_privado.clave_huella (
  id boolean primary key default true,
  clave bytea not null,
  created_at timestamptz not null default now(),
  constraint clave_huella_una_fila_chk check (id),
  constraint clave_huella_largo_chk check (length(clave) >= 32)
);

comment on table elan_privado.clave_huella is
  'Clave secreta (una sola fila) del HMAC de las huellas de correo. No cambiarla ni borrarla: las huellas guardadas dejarían de coincidir.';

insert into elan_privado.clave_huella (clave) values (extensions.gen_random_bytes(32));

create table elan_privado.huellas_prueba (
  huella bytea primary key,
  created_at timestamptz not null default now(),
  constraint huellas_prueba_largo_chk check (length(huella) = 32)
);

comment on table elan_privado.huellas_prueba is
  'Huellas (HMAC-SHA256) de los correos a los que ya se les dio la prueba gratis. No guarda el correo. Sin permisos para anon ni authenticated.';

alter table elan_privado.clave_huella enable row level security;
alter table elan_privado.huellas_prueba enable row level security;
revoke all on elan_privado.clave_huella from public, anon, authenticated;
revoke all on elan_privado.huellas_prueba from public, anon, authenticated;
-- Sin policies: con RLS activo y sin policies, nadie salvo el dueño lo lee.

-- ---------------------------------------------------------------------
-- Funciones internas
-- ---------------------------------------------------------------------

create function elan_privado.normalizar_correo(p_email text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
  v_local text;
  v_dominio text;
  v_sin_mas text;
begin
  if p_email is null then
    return null;
  end if;

  v := regexp_replace(lower(p_email), '\s', '', 'g');
  if position('@' in v) = 0 then
    return v;
  end if;

  v_local := regexp_replace(v, '@[^@]*$', '');
  v_dominio := substring(v from '@([^@]*)$');
  -- Puntos finales del dominio (x@gmail.com. = x@gmail.com).
  v_dominio := regexp_replace(v_dominio, '\.+$', '');

  -- Sufijo +algo (si la parte local quedara vacía, se deja como estaba).
  v_sin_mas := split_part(v_local, '+', 1);
  if v_sin_mas <> '' then
    v_local := v_sin_mas;
  end if;

  -- Gmail ignora los puntos y tiene dos dominios para la misma casilla.
  if v_dominio in ('gmail.com', 'googlemail.com') then
    v_dominio := 'gmail.com';
    v_local := replace(v_local, '.', '');
  end if;

  return v_local || '@' || v_dominio;
end;
$$;

revoke execute on function elan_privado.normalizar_correo(text) from public, anon, authenticated;

create function elan_privado.huella_correo(p_email text)
returns bytea
language plpgsql
stable
set search_path = ''
as $$
declare
  v_normal text;
  v_clave bytea;
begin
  v_normal := elan_privado.normalizar_correo(p_email);
  if v_normal is null or v_normal = '' then
    return null;
  end if;

  select c.clave into v_clave from elan_privado.clave_huella c;
  if v_clave is null then
    raise exception 'falta la clave de huellas' using errcode = 'XX000';
  end if;

  return extensions.hmac(convert_to(v_normal, 'UTF8'), v_clave, 'sha256');
end;
$$;

revoke execute on function elan_privado.huella_correo(text) from public, anon, authenticated;

-- Registra la huella de un correo. true = era nueva (hay que dar la prueba);
-- false = ya estaba (la prueba ya se usó); NULL = no se pudo calcular (falla abierta:
-- quien llama trata NULL como «dar la prueba»).
create function elan_privado.registrar_huella(p_email text)
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_huella bytea;
begin
  v_huella := elan_privado.huella_correo(p_email);
  if v_huella is null then
    return null;
  end if;

  insert into elan_privado.huellas_prueba (huella) values (v_huella)
    on conflict (huella) do nothing;
  return found;  -- true si insertó, false si ya estaba
exception when others then
  raise warning 'registrar_huella: falla abierta (%): %', sqlstate, sqlerrm;
  return null;
end;
$$;

revoke execute on function elan_privado.registrar_huella(text) from public, anon, authenticated;

-- true si el token de quien llama trae una contraseña escrita hace menos de p_segundos.
-- Mira el claim amr firmado por Supabase Auth: [{"method":"password","timestamp":123}].
create function elan_privado.reautenticado(p_segundos integer)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from jsonb_array_elements(
             case when jsonb_typeof(auth.jwt() -> 'amr') = 'array'
                  then auth.jwt() -> 'amr' else '[]'::jsonb end) a
     where jsonb_typeof(a) = 'object'
       and a ->> 'method' = 'password'
       and case when (a ->> 'timestamp') ~ '^[0-9]{1,12}$'
                then (a ->> 'timestamp')::bigint else null end
           >= extract(epoch from now())::bigint - p_segundos
  )
$$;

revoke execute on function elan_privado.reautenticado(integer) from public, anon, authenticated;

-- Relleno: las cuentas existentes ya tienen su prueba dada (o ya la gastaron), así que
-- sus correos quedan registrados. Cubre también los borrados hechos a mano desde el
-- panel de Supabase. Devuelve cuántas huellas nuevas agregó (idempotente).
create function elan_privado.rellenar_huellas()
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_n integer;
begin
  insert into elan_privado.huellas_prueba (huella)
  select distinct x.h
    from (
      select elan_privado.huella_correo(u.email::text) as h
        from public.miembros m
        join auth.users u on u.id = m.user_id
    ) x
   where x.h is not null
  on conflict (huella) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke execute on function elan_privado.rellenar_huellas() from public, anon, authenticated;

do $$ begin perform elan_privado.rellenar_huellas(); end $$;

-- ---------------------------------------------------------------------
-- suscripciones.sin_prueba
-- ---------------------------------------------------------------------

alter table public.suscripciones add column sin_prueba boolean not null default false;

comment on column public.suscripciones.sin_prueba is
  'true = la cuenta nació sin prueba gratis porque su correo ya la había usado (fin_prueba está en el pasado). Inmutable (trigger).';

create or replace function public.fn_suscripciones_proteger()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.fin_prueba is distinct from old.fin_prueba then
    raise exception 'suscripciones.fin_prueba no se puede cambiar' using errcode = '42501';
  end if;
  if new.sin_prueba is distinct from old.sin_prueba then
    raise exception 'suscripciones.sin_prueba no se puede cambiar' using errcode = '42501';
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

-- ---------------------------------------------------------------------
-- Alta de la suscripción: registra la huella y decide si hay prueba
-- ---------------------------------------------------------------------
-- Corre dentro de create_transportista (auth.uid() es el usuario que se da de alta).
-- Sin usuario (alta a mano desde el panel o el servidor) o sin correo: prueba normal.

create or replace function public.fn_crear_suscripcion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_nueva boolean;
begin
  if auth.uid() is not null then
    select u.email::text into v_email from auth.users u where u.id = auth.uid();
    v_nueva := elan_privado.registrar_huella(v_email);
  end if;

  if v_nueva is not distinct from false then
    -- El correo ya usó su prueba: nace en solo lectura (fin_prueba de hace 8 días =
    -- prueba y gracia ya vencidas).
    insert into public.suscripciones (transportista_id, estado, fin_prueba, sin_prueba)
    values (new.id, 'prueba',
            public.suscripcion_fin_del_dia_ba(public.suscripcion_sumar_ba(now(), interval '-8 days')),
            true);
  else
    insert into public.suscripciones (transportista_id, estado, fin_prueba)
    values (new.id, 'prueba', public.suscripcion_fin_prueba_nueva());
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------
-- mi_suscripcion(): una columna más al final (sin_prueba)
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
  sin_prueba boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select c.situacion, s.estado, s.fin_prueba, s.pagado_hasta, c.vence_el, c.fin_gracia,
         c.dias_restantes, c.dias_gracia_restantes, c.puede_escribir, now(), s.sin_prueba
    from public.suscripciones s
   cross join lateral public.suscripcion_calcular(s.fin_prueba, s.pagado_hasta, now()) c
   where s.transportista_id = public.get_mi_transportista_id()
$$;

comment on function public.mi_suscripcion() is
  'Situación de la suscripción de la cuenta de quien llama (0 o 1 fila): situacion (prueba, al_dia, gracia, solo_lectura), estado, fechas, dias_restantes y dias_gracia_restantes (días de calendario de Buenos Aires, mínimo 0), puede_escribir, la hora del servidor y sin_prueba (true = el correo ya usó la prueba gratis: la cuenta nació en solo lectura).';

revoke execute on function public.mi_suscripcion() from public, anon, authenticated;
grant execute on function public.mi_suscripcion() to authenticated;

-- ---------------------------------------------------------------------
-- borrar_mi_cuenta(p_confirmacion text)
-- ---------------------------------------------------------------------

create function public.borrar_mi_cuenta(p_confirmacion text)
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
  'Borra la cuenta de quien llama, al instante y sin deshacer: exige p_confirmacion = BORRAR y una contraseña escrita hace menos de 5 minutos (claim amr del token). Borra la cuenta (todo lo de negocio en cascada, aunque esté en solo lectura) y el usuario de auth.users; conserva suscripciones_historial y los reportes. Errores: 28000 sin sesión, 22023 palabra, PT403 sin contraseña reciente, PT409 hay otros usuarios, PT500 falló.';

revoke execute on function public.borrar_mi_cuenta(text) from public, anon, authenticated;
grant execute on function public.borrar_mi_cuenta(text) to authenticated;
