-- =====================================================================
-- aislamiento.sql — Elan (Bloque A: test de aislamiento multi-tenant)
-- =====================================================================
-- Qué hace: crea 2 tenants (A y B) más un chofer en A y un usuario sin
-- tenant, y verifica —simulando cada usuario con set local role +
-- request.jwt.claims— que el aislamiento entre tenants, el anti
-- auto-promoción de rol y las FK anti-referencia-cruzada funcionan. Las
-- secciones 11 a 30 cubren además las migraciones 005 a 022, el vínculo
-- gasto <-> viaje de la Etapa 3 (que no tiene migración propia), las
-- devoluciones de la Etapa 4 (la 008 agrega su client_ref), los clientes
-- de la Etapa 5a (la 009 agrega su client_ref) y los camiones de la Etapa 5b
-- (la 010: varios camiones por tenant; la 011: un gasto con litros exige camión;
-- la 012: el camión activo de cada usuario), el endurecimiento de la 013 (el
-- id de una fila existente no se puede cambiar), las funciones del Resumen
-- (la 014, con el arreglo de fechas infinitas de la 015), los reportes de
-- problemas (la 016), el recorrido de bienvenida (la 017), el detalle de
-- "Gastos varios" del Resumen (la 018) y la función que suma varios gastos a un
-- viaje (la 019) y la suscripción (la 020: prueba de 30 días, meses sumados a mano
-- por la dueña de la plataforma y bloqueo en solo lectura) y el borrado de la propia
-- cuenta con una sola prueba gratis por correo (la 021: huellas de correo, sin_prueba
-- y borrar_mi_cuenta) y el bloqueo en solo lectura del nombre de la cuenta y del camión activo (la 022).
--
-- Cómo correrlo: pegar el archivo ENTERO en el SQL Editor de Supabase
-- (conectado como el rol `postgres`) y ejecutarlo de una sola vez,
-- DESPUÉS de aplicar 001_schema.sql, 002_functions.sql, 003_rls.sql,
-- 005_gastos_combustible.sql, 006_gastos_client_ref.sql,
-- 007_viajes_client_ref_y_funciones.sql, 008_devoluciones_client_ref.sql,
-- 009_clientes_client_ref.sql, 010_varios_camiones.sql,
-- 011_litros_exigen_camion.sql, 012_camion_activo.sql,
-- 013_bloquear_cambio_de_id.sql, 014_resumen.sql,
-- 015_resumen_mensual_fechas_finitas.sql, 016_reportes.sql,
-- 017_tour_version_vista.sql, 018_resumen_gastos_varios.sql,
-- 019_vincular_gastos_a_viaje.sql, 020_suscripciones.sql y
-- 021_borrar_cuenta.sql y 022_solo_lectura_nombre_y_camion.sql (las secciones 11 a 30 usan sus columnas y funciones; la sección 23 requiere
-- 014 y 015, la 24 requiere 016 (y 014/015 para su caso 24.16), la 25
-- requiere 017, la 26 requiere 018, la 27 requiere 019 (y 014/015 para su caso
-- 27.21), la 28 requiere 020 (y 007 y 010 para las funciones que prueba, y 016
-- para reportes) y la 29 requiere 021 (y 020, 016 y 010 para las cuentas con datos y
-- pgcrypto en el esquema extensions, y la 30 requiere 022, 021 y 020); la 16 no necesita ninguna migración propia; la 004 no hace falta para
-- este test).
-- NO agregar BEGIN/COMMIT: el SQL Editor ya manda todo
-- el script como una única simple-query, que Postgres envuelve
-- automáticamente en una transacción implícita. El bloque final SIEMPRE
-- lanza una excepción a propósito (pasen o no los tests) para forzar el
-- ROLLBACK de esa transacción: el script NO deja ni un dato en la base,
-- ni usuarios de prueba en auth.users, pase lo que pase.
--
-- Cómo leer el resultado: mirar el mensaje de error final devuelto por
-- el SQL Editor.
--   "OK: N/N tests pasaron — este error es intencional, fuerza el ROLLBACK"
--     -> todos los tests pasaron, no hay que hacer nada más.
--   "FALLARON k tests: <lista de casos con su detalle>"
--     -> hay que revisar las migraciones antes de dar el bloque por bueno.
-- Cualquier OTRO error (uno que no empiece con "OK:" ni "FALLARON")
-- significa que el script se rompió antes de llegar al resumen final
-- (typo, migración no aplicada, etc.) — también hace ROLLBACK solo, pero
-- hay que leer el mensaje real de Postgres para diagnosticarlo.
--
-- Los tests que esperan que "algo falle" (RLS, triggers, grants) usan
-- bloques DO con BEGIN/EXCEPTION: plpgsql crea un savepoint implícito
-- en cada bloque, así que un fallo esperado (o inesperado) en un caso
-- no aborta el resto del script.
--
-- OJO — sección 10 (la única que toca la sesión; le siguen las secciones 11 a 29 y el resumen): intenta
-- simular de verdad cómo se conecta PostgREST (rol 'authenticator', con
-- SET ROLE por request) usando SET SESSION AUTHORIZATION, pero SOLO si
-- el rol con el que está conectado el SQL Editor es superuser. En
-- Supabase alojado, `postgres` NO es superuser, así que ese caso puntual
-- queda OMITIDO ahí mismo (sin tocar la sesión) y registrado como OK con
-- el motivo en el detalle — el escenario real queda cubierto por la
-- validación con PGlite, que sí corre como superuser. Si alguna vez esto
-- se corre contra un Postgres/Supabase local donde `postgres` SÍ es
-- superuser, el bloque restaura la sesión a su identidad original
-- (`reset role` + `set session authorization <usuario original>`) apenas termina, tanto
-- si el test pasa como si tira una excepción inesperada — la conexión
-- del SQL Editor nunca debería quedar "gastada".
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0) Infraestructura del test (se cae sola con el ROLLBACK final)
-- ---------------------------------------------------------------------

create temporary table _test_resultados (
  id serial primary key,
  caso text not null,
  ok boolean not null,
  detalle text
);

create temporary table _test_ctx (
  clave text primary key,
  valor text
);

-- security definer + search_path con pg_temp primero: estas 3 funciones
-- las vamos a llamar impersonando authenticated/anon (después de "set
-- local role"), y esos roles no tienen ningún privilegio sobre las
-- tablas temporales de este script (las creó postgres). SECURITY
-- DEFINER hace que siempre corran con los privilegios de postgres,
-- sin importar qué rol esté activo en la sesión en ese momento.
create or replace function public._test_chk(p_caso text, p_ok boolean, p_detalle text default null)
returns void language plpgsql security definer set search_path = pg_temp, public as $$
begin
  -- coalesce: una condición que da NULL (p.ej. porque faltó un dato) cuenta como fallo.
  insert into _test_resultados (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_detalle);
end;
$$;

create or replace function public._test_set(p_clave text, p_valor text)
returns void language plpgsql security definer set search_path = pg_temp, public as $$
begin
  insert into _test_ctx (clave, valor) values (p_clave, p_valor)
    on conflict (clave) do update set valor = excluded.valor;
end;
$$;

create or replace function public._test_get(p_clave text)
returns text language sql security definer set search_path = pg_temp, public as $$
  select valor from _test_ctx where clave = p_clave
$$;

-- El resumen final (sección 9) también va por SECURITY DEFINER, definida
-- ACÁ (todavía como postgres). El test de la sección 10 ahora siempre
-- restaura la sesión a su identidad original apenas termina (o la omite
-- directamente si no es superuser), así que en el camino normal esto ya
-- no haría falta — se deja como red de seguridad nomás: si algún día ese
-- restore fallara por lo que sea, el resumen final igual puede leer
-- _test_resultados sin depender de qué rol haya quedado activo.
create or replace function public._test_resumen()
returns void language plpgsql security definer set search_path = pg_temp, public as $$
declare
  v_total int;
  v_fail int;
  v_lista text;
begin
  select count(*) into v_total from _test_resultados;
  select count(*) into v_fail from _test_resultados where not ok;
  select string_agg(caso || ' :: ' || coalesce(detalle, '(sin detalle)'), E'\n' order by id)
    into v_lista
    from _test_resultados where not ok;

  if v_fail = 0 then
    raise exception 'OK: %/% tests pasaron — este error es intencional, fuerza el ROLLBACK', v_total, v_total;
  else
    raise exception E'FALLARON % tests:\n%', v_fail, v_lista;
  end if;
end;
$$;

-- UUIDs fijos de los usuarios de prueba.
select public._test_set('uid_a_admin',   'aaaaaaaa-0000-0000-0000-000000000001');
select public._test_set('uid_a_chofer',  'aaaaaaaa-0000-0000-0000-000000000002');
select public._test_set('uid_b_admin',   'bbbbbbbb-0000-0000-0000-000000000001');
select public._test_set('uid_sin_tenant','cccccccc-0000-0000-0000-000000000001');

insert into auth.users (instance_id, id, aud, role, email)
values
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_a_admin'))::uuid,    'authenticated','authenticated','admin-a@test.elan'),
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_a_chofer'))::uuid,   'authenticated','authenticated','chofer-a@test.elan'),
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_b_admin'))::uuid,    'authenticated','authenticated','admin-b@test.elan'),
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_sin_tenant'))::uuid, 'authenticated','authenticated','sintenant@test.elan');

-- ---------------------------------------------------------------------
-- 1) Onboarding: A y B crean su transportista vía create_transportista()
-- ---------------------------------------------------------------------

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

with ins as (
  select public.create_transportista('Transportes A SRL') as id
)
select public._test_set('tenant_a_id', id::text) from ins;

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

with ins as (
  select public.create_transportista('Transportes B SRL') as id
)
select public._test_set('tenant_b_id', id::text) from ins;

reset role;

-- Chofer de A: insertado directo por postgres (no hay flujo de invitación ni lo habrá: el modelo es una cuenta = una persona).
insert into public.miembros (user_id, transportista_id, rol)
values ((public._test_get('uid_a_chofer'))::uuid, (public._test_get('tenant_a_id'))::uuid, 'chofer');

do $$
begin
  perform public._test_chk(
    '0.1 setup: create_transportista devolvió ids distintos para A y B',
    public._test_get('tenant_a_id') is not null
      and public._test_get('tenant_b_id') is not null
      and public._test_get('tenant_a_id') <> public._test_get('tenant_b_id')
  );
end
$$;

-- ---------------------------------------------------------------------
-- 2) Datos de prueba en A (como admin de A) y en B (como admin de B)
-- ---------------------------------------------------------------------

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

with ins as (insert into public.clientes (nombre, contacto_telefono) values ('Cliente A', '111') returning id)
select public._test_set('cliente_a_id', id::text) from ins;

with ins as (insert into public.camiones (patente, marca, modelo, anio) values ('AA111AA', 'Ford', 'Cargo', 2015) returning id)
select public._test_set('camion_a_id', id::text) from ins;

with ins as (
  insert into public.viajes (origen, destino, camion_id)
  values ('Rosario', 'Córdoba', (public._test_get('camion_a_id'))::uuid)
  returning id
)
select public._test_set('viaje_a_id', id::text) from ins;

with ins as (
  insert into public.entregas (viaje_id, cliente_id, incidencias)
  values ((public._test_get('viaje_a_id'))::uuid, (public._test_get('cliente_a_id'))::uuid, null)
  returning id
)
select public._test_set('entrega_a_id', id::text) from ins;

with ins as (
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion)
  values ((public._test_get('viaje_a_id'))::uuid, (public._test_get('cliente_a_id'))::uuid, 'otro', 'prueba')
  returning id
)
select public._test_set('devolucion_a_id', id::text) from ins;

with ins as (insert into public.categorias_gasto (nombre) values ('Categoría Propia A') returning id)
select public._test_set('categoria_a_id', id::text) from ins;

select public._test_set('categoria_global_peajes_id',
  (select id::text from public.categorias_gasto where transportista_id is null and nombre = 'Peajes'));
select public._test_set('categoria_global_combustible_id',
  (select id::text from public.categorias_gasto where transportista_id is null and nombre = 'Combustible'));

with ins as (
  insert into public.gastos (categoria_id, monto, viaje_id)
  values ((public._test_get('categoria_global_peajes_id'))::uuid, 1000, (public._test_get('viaje_a_id'))::uuid)
  returning id
)
select public._test_set('gasto_a_id', id::text) from ins;

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

with ins as (insert into public.clientes (nombre) values ('Cliente B') returning id)
select public._test_set('cliente_b_id', id::text) from ins;

with ins as (insert into public.camiones (patente, marca, modelo, anio) values ('BB222BB', 'Iveco', 'Tector', 2018) returning id)
select public._test_set('camion_b_id', id::text) from ins;

with ins as (
  insert into public.viajes (origen, destino, camion_id)
  values ('Santa Fe', 'Buenos Aires', (public._test_get('camion_b_id'))::uuid)
  returning id
)
select public._test_set('viaje_b_id', id::text) from ins;

reset role;

do $$
begin
  perform public._test_chk('0.2 setup: datos base de A y B creados sin excepciones', true);
exception when others then
  perform public._test_chk('0.2 setup: datos base de A y B creados sin excepciones', false, sqlerrm);
end
$$;

-- ---------------------------------------------------------------------
-- 1) AISLAMIENTO TOTAL: B no ve ni puede tocar nada de A (y viceversa)
-- ---------------------------------------------------------------------

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.transportistas;
  perform public._test_chk('1.1 B ve exactamente 1 transportista (el propio)', v_n = 1, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.transportistas where id = (public._test_get('tenant_a_id'))::uuid;
  perform public._test_chk('1.2 B no ve el transportista de A', v_n = 0, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.miembros;
  perform public._test_chk('1.3 B ve exactamente 1 miembro (el propio)', v_n = 1, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.miembros where transportista_id = (public._test_get('tenant_a_id'))::uuid;
  perform public._test_chk('1.4 B no ve miembros de A', v_n = 0, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.clientes where id = (public._test_get('cliente_a_id'))::uuid;
  perform public._test_chk('1.5 B no ve el cliente de A', v_n = 0, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.camiones where id = (public._test_get('camion_a_id'))::uuid;
  perform public._test_chk('1.6 B no ve el camión de A', v_n = 0, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.viajes where id = (public._test_get('viaje_a_id'))::uuid;
  perform public._test_chk('1.7 B no ve el viaje de A', v_n = 0, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.entregas where id = (public._test_get('entrega_a_id'))::uuid;
  perform public._test_chk('1.8 B no ve la entrega de A', v_n = 0, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.devoluciones where id = (public._test_get('devolucion_a_id'))::uuid;
  perform public._test_chk('1.9 B no ve la devolución de A', v_n = 0, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.gastos where id = (public._test_get('gasto_a_id'))::uuid;
  perform public._test_chk('1.10 B no ve el gasto de A', v_n = 0, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.categorias_gasto where id = (public._test_get('categoria_a_id'))::uuid;
  perform public._test_chk('1.11 B no ve la categoría propia de A', v_n = 0, 'vio ' || v_n);
end $$;

-- UPDATE/DELETE de B sobre filas de A: 0 filas afectadas.
do $$
declare v_rows int;
begin
  update public.clientes set nombre = 'Hackeado por B' where id = (public._test_get('cliente_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.12 UPDATE de B sobre cliente de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  update public.viajes set observaciones = 'Hackeado por B' where id = (public._test_get('viaje_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.13 UPDATE de B sobre viaje de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  update public.camiones set patente = 'HACKEADO' where id = (public._test_get('camion_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.14 UPDATE de B sobre camión de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  update public.entregas set incidencias = 'Hackeado por B' where id = (public._test_get('entrega_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.15 UPDATE de B sobre entrega de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  update public.devoluciones set descripcion = 'Hackeado por B' where id = (public._test_get('devolucion_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.16 UPDATE de B sobre devolución de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  update public.transportistas set nombre = 'Hackeado por B' where id = (public._test_get('tenant_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.17 UPDATE de B sobre transportistas de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  delete from public.clientes where id = (public._test_get('cliente_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.18 DELETE de B sobre cliente de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  delete from public.camiones where id = (public._test_get('camion_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.19 DELETE de B sobre camión de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  delete from public.entregas where id = (public._test_get('entrega_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.20 DELETE de B sobre entrega de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  delete from public.devoluciones where id = (public._test_get('devolucion_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.21 DELETE de B sobre devolución de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  delete from public.gastos where id = (public._test_get('gasto_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.22 DELETE de B sobre gasto de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  delete from public.categorias_gasto where id = (public._test_get('categoria_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.23 DELETE de B sobre categoría propia de A afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

reset role;

-- Viceversa: A intenta tocar datos de B.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_rows int;
begin
  update public.clientes set nombre = 'Hackeado por A' where id = (public._test_get('cliente_b_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.24 UPDATE de A sobre cliente de B afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  delete from public.viajes where id = (public._test_get('viaje_b_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('1.25 DELETE de A sobre viaje de B afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end $$;

reset role;

-- Como postgres: confirmar que los datos de A y B siguen intactos.
do $$
declare
  v_nombre_cliente_a text;
  v_obs_viaje_a text;
  v_patente_camion_a text;
  v_incidencias_entrega_a text;
  v_descripcion_devolucion_a text;
  v_nombre_tenant_a text;
  v_existe_gasto_a boolean;
  v_existe_categoria_a boolean;
  v_nombre_cliente_b text;
  v_existe_viaje_b boolean;
begin
  select nombre into v_nombre_cliente_a from public.clientes where id = (public._test_get('cliente_a_id'))::uuid;
  select observaciones into v_obs_viaje_a from public.viajes where id = (public._test_get('viaje_a_id'))::uuid;
  select patente into v_patente_camion_a from public.camiones where id = (public._test_get('camion_a_id'))::uuid;
  select incidencias into v_incidencias_entrega_a from public.entregas where id = (public._test_get('entrega_a_id'))::uuid;
  select descripcion into v_descripcion_devolucion_a from public.devoluciones where id = (public._test_get('devolucion_a_id'))::uuid;
  select nombre into v_nombre_tenant_a from public.transportistas where id = (public._test_get('tenant_a_id'))::uuid;
  select exists(select 1 from public.gastos where id = (public._test_get('gasto_a_id'))::uuid) into v_existe_gasto_a;
  select exists(select 1 from public.categorias_gasto where id = (public._test_get('categoria_a_id'))::uuid) into v_existe_categoria_a;
  select nombre into v_nombre_cliente_b from public.clientes where id = (public._test_get('cliente_b_id'))::uuid;
  select exists(select 1 from public.viajes where id = (public._test_get('viaje_b_id'))::uuid) into v_existe_viaje_b;

  perform public._test_chk('1.26 Datos de A intactos tras los intentos de B',
    v_nombre_cliente_a = 'Cliente A'
      and v_obs_viaje_a is null
      and v_patente_camion_a = 'AA111AA'
      and v_incidencias_entrega_a is null
      and v_descripcion_devolucion_a = 'prueba'
      and v_nombre_tenant_a = 'Transportes A SRL'
      and v_existe_gasto_a
      and v_existe_categoria_a,
    format('cliente=%s obs=%s camion=%s entrega=%s devolucion=%s tenant=%s gasto=%s categoria=%s',
      v_nombre_cliente_a, v_obs_viaje_a, v_patente_camion_a, v_incidencias_entrega_a,
      v_descripcion_devolucion_a, v_nombre_tenant_a, v_existe_gasto_a, v_existe_categoria_a));

  perform public._test_chk('1.27 Datos de B intactos tras los intentos de A',
    v_nombre_cliente_b = 'Cliente B' and v_existe_viaje_b,
    format('cliente=%s viaje_existe=%s', v_nombre_cliente_b, v_existe_viaje_b));
end
$$;

-- ---------------------------------------------------------------------
-- 2) transportista_id: el cliente nunca lo manda, y no se puede tocar
-- ---------------------------------------------------------------------

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_tid uuid;
begin
  insert into public.clientes (nombre) values ('Cliente A Sin TID') returning transportista_id into v_tid;
  perform public._test_chk('2.1 INSERT sin transportista_id queda en el tenant propio',
    v_tid = (public._test_get('tenant_a_id'))::uuid, 'quedó en ' || v_tid);
end $$;

do $$
declare v_tid uuid;
begin
  insert into public.clientes (transportista_id, nombre)
    values ((public._test_get('tenant_b_id'))::uuid, 'Intento Colado En B')
    returning transportista_id into v_tid;
  perform public._test_chk('2.2 INSERT mandando transportista_id de otro tenant no cuela ahí',
    v_tid = (public._test_get('tenant_a_id'))::uuid, 'quedó en ' || v_tid);
end $$;

do $$
begin
  update public.clientes set transportista_id = (public._test_get('tenant_b_id'))::uuid
    where id = (public._test_get('cliente_a_id'))::uuid;
  perform public._test_chk('2.3 UPDATE cambiando transportista_id de una fila propia falla', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('2.3 UPDATE cambiando transportista_id de una fila propia falla', true, sqlerrm);
end
$$;

reset role;

-- ---------------------------------------------------------------------
-- 3) Referencias cruzadas entre tenants bloqueadas (FK compuestas + trigger)
-- ---------------------------------------------------------------------

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
begin
  insert into public.entregas (viaje_id, cliente_id)
    values ((public._test_get('viaje_a_id'))::uuid, (public._test_get('cliente_b_id'))::uuid);
  perform public._test_chk('3.1 B no puede crear entrega referenciando un viaje de A', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('3.1 B no puede crear entrega referenciando un viaje de A', true, sqlerrm);
end
$$;

do $$
begin
  insert into public.entregas (viaje_id, cliente_id)
    values ((public._test_get('viaje_b_id'))::uuid, (public._test_get('cliente_a_id'))::uuid);
  perform public._test_chk('3.2 B no puede crear entrega referenciando un cliente de A', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('3.2 B no puede crear entrega referenciando un cliente de A', true, sqlerrm);
end
$$;

do $$
begin
  insert into public.devoluciones (viaje_id, cliente_id, motivo)
    values ((public._test_get('viaje_a_id'))::uuid, (public._test_get('cliente_b_id'))::uuid, 'otro');
  perform public._test_chk('3.3 B no puede crear devolución referenciando un viaje de A', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('3.3 B no puede crear devolución referenciando un viaje de A', true, sqlerrm);
end
$$;

do $$
begin
  insert into public.devoluciones (viaje_id, cliente_id, motivo)
    values ((public._test_get('viaje_b_id'))::uuid, (public._test_get('cliente_a_id'))::uuid, 'otro');
  perform public._test_chk('3.4 B no puede crear devolución referenciando un cliente de A', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('3.4 B no puede crear devolución referenciando un cliente de A', true, sqlerrm);
end
$$;

do $$
begin
  insert into public.gastos (viaje_id, categoria_id, monto)
    values ((public._test_get('viaje_a_id'))::uuid, (public._test_get('categoria_global_peajes_id'))::uuid, 100);
  perform public._test_chk('3.5 B no puede crear gasto referenciando un viaje de A', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('3.5 B no puede crear gasto referenciando un viaje de A', true, sqlerrm);
end
$$;

do $$
begin
  insert into public.gastos (categoria_id, monto)
    values ((public._test_get('categoria_a_id'))::uuid, 100);
  perform public._test_chk('3.6 B no puede crear gasto con la categoría PROPIA de A', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('3.6 B no puede crear gasto con la categoría PROPIA de A', true, sqlerrm);
end
$$;

do $$
begin
  insert into public.viajes (origen, destino, camion_id)
    values ('X', 'Y', (public._test_get('camion_a_id'))::uuid);
  perform public._test_chk('3.7 B no puede crear viaje referenciando el camión de A', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('3.7 B no puede crear viaje referenciando el camión de A', true, sqlerrm);
end
$$;

do $$
declare v_tid uuid;
begin
  insert into public.gastos (categoria_id, monto)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 200)
    returning transportista_id into v_tid;
  perform public._test_chk('3.8 B SÍ puede crear un gasto con una categoría global',
    v_tid = (public._test_get('tenant_b_id'))::uuid, 'quedó en ' || v_tid);
exception when others then
  perform public._test_chk('3.8 B SÍ puede crear un gasto con una categoría global', false, sqlerrm);
end
$$;

-- Oráculo de existencia por PK: si el trigger no pisara new.id, este
-- INSERT rompería por duplicate_key (revelando que ese id existe en
-- otro tenant, sin tener SELECT sobre esa fila).
do $$
declare v_nuevo_id uuid;
begin
  insert into public.clientes (id, nombre)
    values ((public._test_get('cliente_a_id'))::uuid, 'Cliente B Con Id De A')
    returning id into v_nuevo_id;
  perform public._test_chk(
    '3.9 B insertando con el id de un cliente de A no falla por duplicate key y termina con otro id',
    v_nuevo_id is not null and v_nuevo_id <> (public._test_get('cliente_a_id'))::uuid,
    'id resultante=' || v_nuevo_id
  );
exception when others then
  perform public._test_chk(
    '3.9 B insertando con el id de un cliente de A no falla por duplicate key y termina con otro id',
    false, sqlerrm
  );
end
$$;

reset role;

-- ---------------------------------------------------------------------
-- 4) Chofer de A: sin privilegios de rol, sí de sus propias preferencias
-- ---------------------------------------------------------------------

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_chofer'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
begin
  update public.miembros set rol = 'admin' where user_id = (public._test_get('uid_a_chofer'))::uuid;
  perform public._test_chk('4.1 El chofer no puede auto-promoverse (UPDATE directo de rol)', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('4.1 El chofer no puede auto-promoverse (UPDATE directo de rol)', true, sqlerrm);
end
$$;

do $$
begin
  perform public.cambiar_rol_miembro((public._test_get('uid_a_chofer'))::uuid, 'admin');
  perform public._test_chk('4.2 El chofer no puede usar cambiar_rol_miembro', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('4.2 El chofer no puede usar cambiar_rol_miembro', true, sqlerrm);
end
$$;

do $$
declare v_rows int;
begin
  update public.miembros set tema = 'light', color_acento = '#112233'
    where user_id = (public._test_get('uid_a_chofer'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('4.3 El chofer sí puede cambiar su tema/color_acento', v_rows = 1, 'afectó ' || v_rows);
exception when others then
  perform public._test_chk('4.3 El chofer sí puede cambiar su tema/color_acento', false, sqlerrm);
end
$$;

do $$
declare v_rows int;
begin
  update public.miembros set tema = 'light' where user_id = (public._test_get('uid_a_admin'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('4.4 El chofer no puede tocar preferencias de otro miembro', v_rows = 0, 'afectó ' || v_rows);
end
$$;

do $$
begin
  update public.miembros set color_acento = 'rojo' where user_id = (public._test_get('uid_a_chofer'))::uuid;
  perform public._test_chk('4.5 color_acento inválido falla', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('4.5 color_acento inválido falla', true, sqlerrm);
end
$$;

reset role;

-- Como postgres: confirmar que el chofer sigue siendo chofer y el admin no se tocó.
do $$
declare v_rol_chofer public.rol_miembro; v_tema_admin text;
begin
  select rol into v_rol_chofer from public.miembros where user_id = (public._test_get('uid_a_chofer'))::uuid;
  select tema into v_tema_admin from public.miembros where user_id = (public._test_get('uid_a_admin'))::uuid;
  perform public._test_chk('4.6 Tras la sección 4: chofer sigue en rol chofer y admin sin cambios',
    v_rol_chofer = 'chofer' and v_tema_admin = 'dark',
    format('rol_chofer=%s tema_admin=%s', v_rol_chofer, v_tema_admin));
end
$$;

-- ---------------------------------------------------------------------
-- 5) Admin de A: cambiar_rol_miembro (con guardia de "último admin")
-- ---------------------------------------------------------------------

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_rol public.rol_miembro;
begin
  perform public.cambiar_rol_miembro((public._test_get('uid_a_chofer'))::uuid, 'admin');
  select rol into v_rol from public.miembros where user_id = (public._test_get('uid_a_chofer'))::uuid;
  perform public._test_chk('5.1 Admin A puede promover al chofer de A a admin', v_rol = 'admin', 'quedó en ' || v_rol);
exception when others then
  perform public._test_chk('5.1 Admin A puede promover al chofer de A a admin', false, sqlerrm);
end
$$;

do $$
declare v_rol public.rol_miembro;
begin
  perform public.cambiar_rol_miembro((public._test_get('uid_a_chofer'))::uuid, 'chofer');
  select rol into v_rol from public.miembros where user_id = (public._test_get('uid_a_chofer'))::uuid;
  perform public._test_chk('5.2 Admin A puede volver a degradarlo a chofer (todavía queda otro admin)',
    v_rol = 'chofer', 'quedó en ' || v_rol);
exception when others then
  perform public._test_chk('5.2 Admin A puede volver a degradarlo a chofer (todavía queda otro admin)', false, sqlerrm);
end
$$;

do $$
begin
  perform public.cambiar_rol_miembro((public._test_get('uid_a_admin'))::uuid, 'chofer');
  perform public._test_chk('5.3 Admin A no puede degradarse siendo el último admin', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('5.3 Admin A no puede degradarse siendo el último admin', true, sqlerrm);
end
$$;

do $$
begin
  perform public.cambiar_rol_miembro((public._test_get('uid_b_admin'))::uuid, 'chofer');
  perform public._test_chk('5.4 Admin A no puede cambiar el rol de un miembro de B', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('5.4 Admin A no puede cambiar el rol de un miembro de B', true, sqlerrm);
end
$$;

reset role;

-- ---------------------------------------------------------------------
-- 6) Categorías globales: nadie las edita, borra ni crea directamente
-- ---------------------------------------------------------------------

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_rows int;
begin
  update public.categorias_gasto set nombre = 'Hackeada' where nombre = 'Peajes' and transportista_id is null;
  get diagnostics v_rows = row_count;
  perform public._test_chk('6.1 Nadie edita una categoría global', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  delete from public.categorias_gasto where nombre = 'Combustible' and transportista_id is null;
  get diagnostics v_rows = row_count;
  perform public._test_chk('6.2 Nadie borra una categoría global', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_rows int;
begin
  update public.categorias_gasto set nombre = 'Hackeada2' where id = (public._test_get('categoria_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('6.3 B no edita la categoría propia de A', v_rows = 0, 'afectó ' || v_rows);
end $$;

do $$
declare v_tid uuid;
begin
  insert into public.categorias_gasto (transportista_id, nombre) values (null, 'Categoria Global Trucha')
    returning transportista_id into v_tid;
  perform public._test_chk('6.4 Nadie logra crear una categoría global (queda forzada al tenant propio)',
    v_tid = (public._test_get('tenant_b_id'))::uuid, 'quedó transportista_id=' || v_tid);
exception when others then
  perform public._test_chk('6.4 Nadie logra crear una categoría global (queda forzada al tenant propio)', false, sqlerrm);
end
$$;

reset role;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.categorias_gasto where transportista_id is null;
  perform public._test_chk('6.5 Siguen existiendo exactamente 4 categorías globales', v_n = 4, 'hay ' || v_n);
end
$$;

-- Contexto de confianza sin JWT: el responsable del proyecto (rol postgres, sin request.jwt.claims)
-- tiene que poder seguir agregando categorías globales a mano desde el
-- SQL Editor. Limpiamos el jwt.claims que hubiera quedado del bloque B
-- para simular un rol realmente sin sesión.
select set_config('request.jwt.claims', '', true);

do $$
declare v_id uuid; v_tid uuid;
begin
  insert into public.categorias_gasto (nombre) values ('Categoría Global Nueva (test)')
    returning id, transportista_id into v_id, v_tid;
  -- Guardamos session_user/current_user en el detalle a propósito: si en
  -- el Supabase real el SQL Editor conecta con otro rol de login (no
  -- 'postgres'), este test va a fallar y el detalle va a decir
  -- exactamente con qué rol, en vez de dejar que se adivine.
  perform public._test_chk(
    '6.6 Como postgres (sin JWT) se puede insertar una categoría global nueva',
    v_id is not null and v_tid is null,
    format('id=%s transportista_id=%s session_user=%s current_user=%s', v_id, v_tid, session_user, current_user)
  );
exception when others then
  perform public._test_chk(
    '6.6 Como postgres (sin JWT) se puede insertar una categoría global nueva',
    false,
    format('session_user=%s current_user=%s :: %s', session_user, current_user, sqlerrm)
  );
end
$$;

-- Guardamos cuántas categorías globales hay AHORA (4 del seed + la que
-- acabamos de insertar en 6.6) para no hardcodear el número en la
-- sección 8 y que quede claro por qué ya no son 4.
select public._test_set('total_categorias_globales',
  (select count(*)::text from public.categorias_gasto where transportista_id is null));

-- ---------------------------------------------------------------------
-- 7) INSERT/DELETE directo bloqueado en miembros/transportistas +
--    doble onboarding
-- ---------------------------------------------------------------------

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
begin
  insert into public.miembros (user_id, transportista_id, rol)
    values (gen_random_uuid(), (public._test_get('tenant_a_id'))::uuid, 'admin');
  perform public._test_chk('7.1 INSERT directo en miembros como authenticated falla', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('7.1 INSERT directo en miembros como authenticated falla', true, sqlerrm);
end
$$;

do $$
begin
  insert into public.transportistas (nombre) values ('Tenant Trucho');
  perform public._test_chk('7.2 INSERT directo en transportistas como authenticated falla', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('7.2 INSERT directo en transportistas como authenticated falla', true, sqlerrm);
end
$$;

do $$
begin
  delete from public.miembros where user_id = (public._test_get('uid_a_admin'))::uuid;
  perform public._test_chk('7.3 DELETE directo en miembros como authenticated falla', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('7.3 DELETE directo en miembros como authenticated falla', true, sqlerrm);
end
$$;

do $$
begin
  delete from public.transportistas where id = (public._test_get('tenant_a_id'))::uuid;
  perform public._test_chk('7.4 DELETE directo en transportistas como authenticated falla', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('7.4 DELETE directo en transportistas como authenticated falla', true, sqlerrm);
end
$$;

do $$
begin
  perform public.create_transportista('Segundo intento de A');
  perform public._test_chk('7.5 create_transportista() por segunda vez falla (admin ya tiene tenant)', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('7.5 create_transportista() por segunda vez falla (admin ya tiene tenant)', true, sqlerrm);
end
$$;

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_chofer'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
begin
  perform public.create_transportista('Intento del chofer');
  perform public._test_chk('7.6 create_transportista() falla para un miembro existente (el chofer de A)', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('7.6 create_transportista() falla para un miembro existente (el chofer de A)', true, sqlerrm);
end
$$;

reset role;

-- ---------------------------------------------------------------------
-- 8) anon no lee nada; usuario sin tenant no ve/inserta nada de negocio
-- ---------------------------------------------------------------------

set local role anon;

do $$
begin
  perform count(*) from public.clientes;
  perform public._test_chk('8.1 anon no puede leer clientes', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.1 anon no puede leer clientes', true, sqlerrm);
end
$$;

do $$
begin
  perform count(*) from public.miembros;
  perform public._test_chk('8.2 anon no puede leer miembros', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.2 anon no puede leer miembros', true, sqlerrm);
end
$$;

do $$
begin
  perform count(*) from public.transportistas;
  perform public._test_chk('8.3 anon no puede leer transportistas', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.3 anon no puede leer transportistas', true, sqlerrm);
end
$$;

do $$
begin
  perform count(*) from public.categorias_gasto;
  perform public._test_chk('8.4 anon no puede leer categorias_gasto', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.4 anon no puede leer categorias_gasto', true, sqlerrm);
end
$$;

do $$
begin
  perform count(*) from public.camiones;
  perform public._test_chk('8.5 anon no puede leer camiones', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.5 anon no puede leer camiones', true, sqlerrm);
end
$$;

do $$
begin
  perform count(*) from public.viajes;
  perform public._test_chk('8.6 anon no puede leer viajes', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.6 anon no puede leer viajes', true, sqlerrm);
end
$$;

do $$
begin
  perform count(*) from public.entregas;
  perform public._test_chk('8.7 anon no puede leer entregas', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.7 anon no puede leer entregas', true, sqlerrm);
end
$$;

do $$
begin
  perform count(*) from public.devoluciones;
  perform public._test_chk('8.8 anon no puede leer devoluciones', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.8 anon no puede leer devoluciones', true, sqlerrm);
end
$$;

do $$
begin
  perform count(*) from public.gastos;
  perform public._test_chk('8.9 anon no puede leer gastos', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.9 anon no puede leer gastos', true, sqlerrm);
end
$$;

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_sin_tenant'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.clientes;
  perform public._test_chk('8.10 Usuario sin tenant no ve clientes', v_n = 0, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.viajes;
  perform public._test_chk('8.11 Usuario sin tenant no ve viajes', v_n = 0, 'vio ' || v_n);
end $$;

do $$
declare v_n int;
begin
  select count(*) into v_n from public.miembros;
  perform public._test_chk('8.12 Usuario sin tenant no ve miembros', v_n = 0, 'vio ' || v_n);
end $$;

do $$
declare v_n int; v_esperado int;
begin
  -- Las categorías globales SÍ son visibles (no pertenecen a ningún tenant,
  -- no hay fuga de datos ajenos): tiene que ver todas las globales (4 del
  -- seed + la que se agregó en 6.6) y ninguna privada de A o B.
  select count(*) into v_n from public.categorias_gasto;
  v_esperado := (public._test_get('total_categorias_globales'))::int;
  perform public._test_chk('8.13 Usuario sin tenant solo ve las categorías globales',
    v_n = v_esperado, format('vio %s, esperaba %s', v_n, v_esperado));
end $$;

do $$
begin
  insert into public.clientes (nombre) values ('No debería existir');
  perform public._test_chk('8.14 Usuario sin tenant no puede insertar (sin transportista_id)', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.14 Usuario sin tenant no puede insertar (sin transportista_id)', true, sqlerrm);
end
$$;

do $$
begin
  insert into public.clientes (transportista_id, nombre)
    values ((public._test_get('tenant_a_id'))::uuid, 'Intento colado sin tenant');
  perform public._test_chk('8.15 Usuario sin tenant no puede colarse mandando un transportista_id ajeno', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.15 Usuario sin tenant no puede colarse mandando un transportista_id ajeno', true, sqlerrm);
end
$$;

do $$
begin
  perform public.cambiar_rol_miembro((public._test_get('uid_a_chofer'))::uuid, 'admin');
  perform public._test_chk('8.16 Usuario sin tenant no puede usar cambiar_rol_miembro', false, 'no lanzó excepción');
exception when others then
  perform public._test_chk('8.16 Usuario sin tenant no puede usar cambiar_rol_miembro', true, sqlerrm);
end
$$;

reset role;

-- ---------------------------------------------------------------------
-- 10) Blindaje del "contexto de confianza sin JWT" de
--     fn_forzar_transportista_id contra una función SECURITY DEFINER
--     mal armada (hallazgo de appsec: allow-list por session_user, no
--     deny-list por current_user — current_user cambia a postgres
--     DENTRO de cualquier SECURITY DEFINER, session_user no).
-- ---------------------------------------------------------------------
-- Este test simula de verdad cómo se conecta PostgREST (rol
-- 'authenticator' como session_user, que hace SET ROLE al rol del JWT
-- por request) usando SET SESSION AUTHORIZATION. Eso REQUIERE superuser
-- en Postgres. En Supabase alojado el rol `postgres` del SQL Editor NO
-- es superuser (rolsuper = false) — si intentáramos igual, el SET
-- SESSION AUTHORIZATION tiraría "permission denied to set session
-- authorization" y el script se rompería ANTES de llegar al resumen
-- final. Por eso todo esto va adentro de un solo DO que primero chequea
-- rolsuper y, si no es superuser, OMITE el escenario (test 10.1 queda
-- registrado como OK con el motivo en el detalle, sin tocar la sesión
-- para nada). El escenario real queda cubierto por la validación en
-- PGlite, que sí corre como superuser.
--
-- Si sí es superuser (típicamente un Postgres/Supabase local), se
-- ejecuta el escenario completo y la sesión se restaura SIEMPRE
-- (reset role + set session authorization <usuario original>) apenas termina, tanto en
-- el camino feliz como en el handler de excepción — la conexión del SQL
-- Editor nunca debería quedar en otro rol distinto al que arrancó.

-- Función SECURITY DEFINER temporal (dueño postgres, se cae con el
-- ROLLBACK final igual que el resto) que simula una futura función de
-- negocio mal armada: inserta directo en clientes con el
-- transportista_id que le pasen, sin pasar por create_transportista ni
-- por ningún chequeo propio — depende 100% de que el trigger
-- fn_forzar_transportista_id la blinde igual.
create function public._test_fn_insertar_cliente_trucho(p_transportista_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid;
begin
  insert into public.clientes (transportista_id, nombre)
    values (p_transportista_id, 'Cliente Colado Vía Definer Sin Sub')
    returning id into v_id;
  return v_id;
end;
$$;

do $$
declare
  v_session_user_original text := session_user;
  v_es_superuser boolean;
  v_id uuid;
begin
  select rolsuper into v_es_superuser from pg_roles where rolname = session_user;

  if not coalesce(v_es_superuser, false) then
    perform public._test_chk(
      '10.1 SECURITY DEFINER (dueño postgres) invocada sin sub en el JWT no cuela un INSERT sin forzar transportista_id',
      true,
      'OMITIDO: requiere superuser para simular la sesión de PostgREST (authenticator). Cubierto en la validación con PGlite.'
    );
  else
    begin
      -- Simulamos la conexión real de PostgREST: se autentica como
      -- 'authenticator' (session_user) y por request hace SET ROLE al
      -- rol que corresponda según el JWT (current_user). Simulamos un
      -- request "authenticated" pero SIN 'sub' en el JWT (JWT vencido,
      -- mal formado, etc. — igual matchea el rol pero no trae claims
      -- utilizables).
      execute 'set session authorization authenticator';
      execute 'set role authenticated';
      perform set_config('request.jwt.claims', '', true);

      v_id := public._test_fn_insertar_cliente_trucho((public._test_get('tenant_b_id'))::uuid);

      -- Restaurar la sesión ANTES de registrar el resultado (camino feliz).
      execute 'reset role';
      execute format('set session authorization %I', v_session_user_original);

      perform public._test_chk(
        '10.1 SECURITY DEFINER (dueño postgres) invocada sin sub en el JWT no cuela un INSERT sin forzar transportista_id',
        false,
        format('sesión original=%s :: no lanzó excepción, insertó id=%s', v_session_user_original, v_id)
      );
    exception when others then
      -- Restaurar la sesión también acá: pase lo que pase, no queremos
      -- dejar la conexión en 'authenticator'/'authenticated'.
      execute 'reset role';
      execute format('set session authorization %I', v_session_user_original);

      perform public._test_chk(
        '10.1 SECURITY DEFINER (dueño postgres) invocada sin sub en el JWT no cuela un INSERT sin forzar transportista_id',
        true,
        format('sesión original=%s :: %s', v_session_user_original, sqlerrm)
      );
    end;
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 11) Combustible (migración 005): km_odometro / tanque_lleno en gastos
-- ---------------------------------------------------------------------
-- Requiere 005_gastos_combustible.sql aplicada. Las columnas nuevas no
-- llevan policy ni grant propios: las cubren el grant de tabla y la
-- policy por fila de gastos (por eso se prueba el aislamiento acá). Los
-- casos 11.4 y 11.5 cubren el check de coherencia
-- gastos_tanque_lleno_litros_chk (tanque_lleno = true exige litros).

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_id uuid; v_tid uuid; v_km numeric; v_lleno boolean;
begin
  insert into public.gastos (categoria_id, monto, litros, precio_por_litro, km_odometro, tanque_lleno)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 60000, 50.5, 1200, 123456.7, true)
    returning id, transportista_id, km_odometro, tanque_lleno into v_id, v_tid, v_km, v_lleno;
  perform public._test_set('gasto_comb_a_id', v_id::text);
  perform public._test_chk(
    '11.1 A carga un gasto de combustible con km_odometro y tanque_lleno y queda en su tenant',
    v_tid = (public._test_get('tenant_a_id'))::uuid and v_km = 123456.7 and v_lleno is true,
    format('tenant=%s km=%s lleno=%s', v_tid, v_km, v_lleno));
exception when others then
  perform public._test_chk(
    '11.1 A carga un gasto de combustible con km_odometro y tanque_lleno y queda en su tenant',
    false, sqlerrm);
end
$$;

do $$
begin
  insert into public.gastos (categoria_id, monto, litros, km_odometro)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 1000, 10, -1);
  perform public._test_chk('11.2 km_odometro negativo falla', false, 'no lanzó excepción');
exception
  when check_violation then
    perform public._test_chk('11.2 km_odometro negativo falla',
      sqlerrm like '%gastos_km_odometro_chk%', sqlerrm);
  when others then
    perform public._test_chk('11.2 km_odometro negativo falla', false, 'falló por otro motivo: ' || sqlerrm);
end
$$;

do $$
declare v_km numeric; v_lleno boolean;
begin
  insert into public.gastos (categoria_id, monto)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 500)
    returning km_odometro, tanque_lleno into v_km, v_lleno;
  perform public._test_chk('11.3 Un gasto sin las columnas nuevas sigue funcionando y las deja en NULL',
    v_km is null and v_lleno is null, format('km=%s lleno=%s', v_km, v_lleno));
exception when others then
  perform public._test_chk('11.3 Un gasto sin las columnas nuevas sigue funcionando y las deja en NULL', false, sqlerrm);
end
$$;

do $$
begin
  insert into public.gastos (categoria_id, monto, km_odometro, tanque_lleno)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 1000, 123500, true);
  perform public._test_chk('11.4 tanque_lleno = true sin litros falla', false, 'no lanzó excepción');
exception
  when check_violation then
    perform public._test_chk('11.4 tanque_lleno = true sin litros falla',
      sqlerrm like '%gastos_tanque_lleno_litros_chk%', sqlerrm);
  when others then
    perform public._test_chk('11.4 tanque_lleno = true sin litros falla', false, 'falló por otro motivo: ' || sqlerrm);
end
$$;

-- Borrar litros de una carga "llena" falla y la fila queda intacta; borrar
-- litros Y tanque_lleno juntos sí se puede.
do $$
declare v_fallo boolean := false; v_litros numeric; v_lleno boolean; v_rows int;
begin
  begin
    update public.gastos set litros = null
      where id = (public._test_get('gasto_comb_a_id'))::uuid;
  exception when check_violation then
    v_fallo := true;
  end;

  select litros, tanque_lleno into v_litros, v_lleno
    from public.gastos where id = (public._test_get('gasto_comb_a_id'))::uuid;

  update public.gastos set litros = null, tanque_lleno = null
    where id = (public._test_get('gasto_comb_a_id'))::uuid;
  get diagnostics v_rows = row_count;

  -- Se restaura la fila para los casos siguientes.
  update public.gastos set litros = 50.5, tanque_lleno = true
    where id = (public._test_get('gasto_comb_a_id'))::uuid;

  perform public._test_chk('11.5 UPDATE que borra litros de una carga con tanque_lleno = true falla',
    v_fallo and v_litros = 50.5 and v_lleno is true and v_rows = 1,
    format('fallo=%s; tras el fallo litros=%s lleno=%s; borrar ambos juntos afectó %s fila(s)', v_fallo, v_litros, v_lleno, v_rows));
exception when others then
  perform public._test_chk('11.5 UPDATE que borra litros de una carga con tanque_lleno = true falla',
    false, sqlerrm);
end
$$;

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_con_km int; v_de_a int;
begin
  insert into public.gastos (categoria_id, monto, litros, km_odometro, tanque_lleno)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 30000, 25, 50000.0, true);
  select count(*) into v_con_km from public.gastos where km_odometro is not null;
  select count(*) into v_de_a from public.gastos where id = (public._test_get('gasto_comb_a_id'))::uuid;
  perform public._test_chk(
    '11.6 B, con su propio gasto de combustible, ve 1 solo gasto con km_odometro (el suyo) y ninguno de A',
    v_con_km = 1 and v_de_a = 0, format('con_km=%s de_a=%s', v_con_km, v_de_a));
exception when others then
  perform public._test_chk(
    '11.6 B, con su propio gasto de combustible, ve 1 solo gasto con km_odometro (el suyo) y ninguno de A',
    false, sqlerrm);
end
$$;

do $$
declare v_rows int;
begin
  update public.gastos set km_odometro = 1, tanque_lleno = false
    where id = (public._test_get('gasto_comb_a_id'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('11.7 UPDATE de B sobre km_odometro/tanque_lleno de un gasto de A afecta 0 filas',
    v_rows = 0, 'afectó ' || v_rows);
end
$$;

reset role;

-- Como postgres: el gasto de A quedó intacto tras los intentos de B.
do $$
declare v_km numeric; v_lleno boolean; v_litros numeric;
begin
  select km_odometro, tanque_lleno, litros into v_km, v_lleno, v_litros
    from public.gastos where id = (public._test_get('gasto_comb_a_id'))::uuid;
  perform public._test_chk('11.8 El gasto de combustible de A quedó intacto tras los intentos de B',
    v_km = 123456.7 and v_lleno is true and v_litros = 50.5,
    format('km=%s lleno=%s litros=%s', v_km, v_lleno, v_litros));
end
$$;

-- ---------------------------------------------------------------------
-- 12) client_ref (migración 006): idempotencia de reintentos en gastos
-- ---------------------------------------------------------------------
-- Requiere 006_gastos_client_ref.sql aplicada. client_ref es un uuid que
-- genera el front: un reintento con el mismo valor choca contra el índice
-- único parcial (transportista_id, client_ref) y no duplica el gasto.
-- Referencias usadas: X (la usan A y B, cada uno la suya), Y (la usa A; B
-- la manda forzando el transportista_id de A) y V (solo A). W es un valor
-- nuevo para intentar reescribir un client_ref.

select public._test_set('cref_x', 'dddddddd-0000-4000-8000-000000000001');
select public._test_set('cref_y', 'dddddddd-0000-4000-8000-000000000002');
select public._test_set('cref_v', 'dddddddd-0000-4000-8000-000000000003');
select public._test_set('cref_w', 'dddddddd-0000-4000-8000-000000000004');

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_id uuid; v_tid_x uuid; v_ref_x uuid; v_tid_y uuid; v_tid_v uuid;
begin
  insert into public.gastos (categoria_id, monto, client_ref)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 1001, (public._test_get('cref_x'))::uuid)
    returning id, transportista_id, client_ref into v_id, v_tid_x, v_ref_x;
  perform public._test_set('gasto_ref_x_a_id', v_id::text);

  insert into public.gastos (categoria_id, monto, client_ref)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 1002, (public._test_get('cref_y'))::uuid)
    returning transportista_id into v_tid_y;

  insert into public.gastos (categoria_id, monto, client_ref)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 1003, (public._test_get('cref_v'))::uuid)
    returning id, transportista_id into v_id, v_tid_v;
  perform public._test_set('gasto_ref_v_a_id', v_id::text);

  perform public._test_chk(
    '12.1 A inserta gastos con client_ref (X, Y, V): quedan en su tenant con el client_ref intacto',
    v_tid_x = (public._test_get('tenant_a_id'))::uuid
      and v_tid_y = (public._test_get('tenant_a_id'))::uuid
      and v_tid_v = (public._test_get('tenant_a_id'))::uuid
      and v_ref_x = (public._test_get('cref_x'))::uuid,
    format('tenants=%s/%s/%s ref_x=%s', v_tid_x, v_tid_y, v_tid_v, v_ref_x));
exception when others then
  perform public._test_chk(
    '12.1 A inserta gastos con client_ref (X, Y, V): quedan en su tenant con el client_ref intacto',
    false, sqlerrm);
end
$$;

do $$
declare v_constraint text; v_n int;
begin
  insert into public.gastos (categoria_id, monto, client_ref)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 1001, (public._test_get('cref_x'))::uuid);
  perform public._test_chk(
    '12.2 Reintento con el mismo client_ref falla con 23505 (índice gastos_transportista_client_ref_uidx) y sigue habiendo 1 fila',
    false, 'no lanzó excepción');
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    select count(*) into v_n from public.gastos where client_ref = (public._test_get('cref_x'))::uuid;
    perform public._test_chk(
      '12.2 Reintento con el mismo client_ref falla con 23505 (índice gastos_transportista_client_ref_uidx) y sigue habiendo 1 fila',
      v_constraint = 'gastos_transportista_client_ref_uidx' and v_n = 1,
      format('constraint=%s filas=%s :: %s', v_constraint, v_n, sqlerrm));
  when others then
    perform public._test_chk(
      '12.2 Reintento con el mismo client_ref falla con 23505 (índice gastos_transportista_client_ref_uidx) y sigue habiendo 1 fila',
      false, 'falló por otro motivo: ' || sqlerrm);
end
$$;

do $$
declare v_ref uuid;
begin
  update public.gastos set client_ref = (public._test_get('cref_w'))::uuid
    where id = (public._test_get('gasto_ref_x_a_id'))::uuid;
  perform public._test_chk('12.3 UPDATE que cambia client_ref (valor -> otro valor) falla', false, 'no lanzó excepción');
exception
  when insufficient_privilege then
    select client_ref into v_ref from public.gastos where id = (public._test_get('gasto_ref_x_a_id'))::uuid;
    perform public._test_chk('12.3 UPDATE que cambia client_ref (valor -> otro valor) falla',
      sqlerrm like 'No se puede cambiar el client_ref%' and v_ref = (public._test_get('cref_x'))::uuid, sqlerrm);
  when others then
    perform public._test_chk('12.3 UPDATE que cambia client_ref (valor -> otro valor) falla', false, 'falló por otro motivo: ' || sqlerrm);
end
$$;

do $$
declare v_ref uuid;
begin
  update public.gastos set client_ref = null
    where id = (public._test_get('gasto_ref_x_a_id'))::uuid;
  perform public._test_chk('12.4 UPDATE que borra client_ref (valor -> NULL) falla', false, 'no lanzó excepción');
exception
  when insufficient_privilege then
    select client_ref into v_ref from public.gastos where id = (public._test_get('gasto_ref_x_a_id'))::uuid;
    perform public._test_chk('12.4 UPDATE que borra client_ref (valor -> NULL) falla',
      sqlerrm like 'No se puede cambiar el client_ref%' and v_ref = (public._test_get('cref_x'))::uuid, sqlerrm);
  when others then
    perform public._test_chk('12.4 UPDATE que borra client_ref (valor -> NULL) falla', false, 'falló por otro motivo: ' || sqlerrm);
end
$$;

do $$
declare v_ref uuid;
begin
  -- gasto_a_id es el gasto de peaje del setup, cargado sin client_ref.
  update public.gastos set client_ref = (public._test_get('cref_w'))::uuid
    where id = (public._test_get('gasto_a_id'))::uuid;
  perform public._test_chk('12.5 UPDATE que asigna client_ref a una fila que no tenía (NULL -> valor) falla', false, 'no lanzó excepción');
exception
  when insufficient_privilege then
    select client_ref into v_ref from public.gastos where id = (public._test_get('gasto_a_id'))::uuid;
    perform public._test_chk('12.5 UPDATE que asigna client_ref a una fila que no tenía (NULL -> valor) falla',
      sqlerrm like 'No se puede cambiar el client_ref%' and v_ref is null, sqlerrm);
  when others then
    perform public._test_chk('12.5 UPDATE que asigna client_ref a una fila que no tenía (NULL -> valor) falla', false, 'falló por otro motivo: ' || sqlerrm);
end
$$;

do $$
declare v_rows1 int; v_rows2 int; v_ref uuid; v_monto numeric; v_desc text;
begin
  update public.gastos set descripcion = 'editado'
    where id = (public._test_get('gasto_ref_x_a_id'))::uuid;
  get diagnostics v_rows1 = row_count;
  -- Mandar el mismo client_ref de nuevo (como haría un formulario que reenvía todo) tampoco molesta.
  update public.gastos set monto = 1234, client_ref = client_ref
    where id = (public._test_get('gasto_ref_x_a_id'))::uuid;
  get diagnostics v_rows2 = row_count;
  select client_ref, monto, descripcion into v_ref, v_monto, v_desc
    from public.gastos where id = (public._test_get('gasto_ref_x_a_id'))::uuid;
  perform public._test_chk('12.6 UPDATE de otras columnas (con o sin reenviar el mismo client_ref) sigue funcionando',
    v_rows1 = 1 and v_rows2 = 1 and v_ref = (public._test_get('cref_x'))::uuid and v_monto = 1234 and v_desc = 'editado',
    format('filas=%s/%s ref=%s monto=%s desc=%s', v_rows1, v_rows2, v_ref, v_monto, v_desc));
exception when others then
  perform public._test_chk('12.6 UPDATE de otras columnas (con o sin reenviar el mismo client_ref) sigue funcionando', false, sqlerrm);
end
$$;

do $$
declare v_rows int;
begin
  update public.gastos set descripcion = 'editado por A'
    where client_ref = (public._test_get('cref_v'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('12.7 UPDATE ... WHERE client_ref = V del dueño (A) afecta 1 fila', v_rows = 1, 'afectó ' || v_rows);
end
$$;

do $$
declare v_antes int; v_despues int;
begin
  select count(*) into v_antes from public.gastos where client_ref is null;
  insert into public.gastos (categoria_id, monto)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 10);
  insert into public.gastos (categoria_id, monto)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 11);
  insert into public.gastos (categoria_id, monto, client_ref)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 12, null);
  select count(*) into v_despues from public.gastos where client_ref is null;
  perform public._test_chk('12.8 Varias filas con client_ref NULL conviven (el índice parcial las ignora)',
    v_despues = v_antes + 3, format('antes=%s despues=%s', v_antes, v_despues));
exception when others then
  perform public._test_chk('12.8 Varias filas con client_ref NULL conviven (el índice parcial las ignora)', false, sqlerrm);
end
$$;

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_tid uuid; v_ref uuid;
begin
  insert into public.gastos (categoria_id, monto, client_ref)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 777, (public._test_get('cref_x'))::uuid)
    returning transportista_id, client_ref into v_tid, v_ref;
  perform public._test_chk('12.9 B inserta con el MISMO client_ref X que ya usó A: funciona y queda en su tenant',
    v_tid = (public._test_get('tenant_b_id'))::uuid and v_ref = (public._test_get('cref_x'))::uuid,
    format('tenant=%s ref=%s', v_tid, v_ref));
exception when others then
  perform public._test_chk('12.9 B inserta con el MISMO client_ref X que ya usó A: funciona y queda en su tenant', false, sqlerrm);
end
$$;

do $$
declare v_n int; v_tid uuid; v_monto numeric;
begin
  select count(*), min(transportista_id::text)::uuid, min(monto) into v_n, v_tid, v_monto
    from public.gastos where client_ref = (public._test_get('cref_x'))::uuid;
  perform public._test_chk('12.10 B ve una sola fila con client_ref X y es la suya (no la de A)',
    v_n = 1 and v_tid = (public._test_get('tenant_b_id'))::uuid and v_monto = 777,
    format('filas=%s tenant=%s monto=%s', v_n, v_tid, v_monto));
end
$$;

-- Sin oráculo de existencia: B manda el transportista_id de A y un client_ref
-- que A ya usó (Y). Si el índice se evaluara contra el tenant de A, daría 23505
-- y B sabría que Y existe en A. El trigger pisa transportista_id antes.
do $$
declare v_tid uuid;
begin
  insert into public.gastos (transportista_id, categoria_id, monto, client_ref)
    values ((public._test_get('tenant_a_id'))::uuid,
            (public._test_get('categoria_global_combustible_id'))::uuid, 555,
            (public._test_get('cref_y'))::uuid)
    returning transportista_id into v_tid;
  perform public._test_chk(
    '12.11 B forzando el transportista_id de A + un client_ref que A ya usó: sin error (sin oráculo) y la fila queda en B',
    v_tid = (public._test_get('tenant_b_id'))::uuid, 'quedó en ' || v_tid);
exception
  when unique_violation then
    perform public._test_chk(
      '12.11 B forzando el transportista_id de A + un client_ref que A ya usó: sin error (sin oráculo) y la fila queda en B',
      false, 'B recibió 23505: hay oráculo de existencia :: ' || sqlerrm);
  when others then
    perform public._test_chk(
      '12.11 B forzando el transportista_id de A + un client_ref que A ya usó: sin error (sin oráculo) y la fila queda en B',
      false, sqlerrm);
end
$$;

do $$
declare v_rows int;
begin
  update public.gastos set descripcion = 'editado por B'
    where client_ref = (public._test_get('cref_v'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('12.12 UPDATE ... WHERE client_ref = V de B (V es solo de A) afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end
$$;

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_nx int; v_monto_x numeric; v_ny int; v_monto_y numeric;
begin
  select count(*), min(monto) into v_nx, v_monto_x
    from public.gastos where client_ref = (public._test_get('cref_x'))::uuid;
  select count(*), min(monto) into v_ny, v_monto_y
    from public.gastos where client_ref = (public._test_get('cref_y'))::uuid;
  perform public._test_chk('12.13 A ve una sola fila con client_ref X y una con Y, las suyas (no las de B)',
    v_nx = 1 and v_monto_x = 1234 and v_ny = 1 and v_monto_y = 1002,
    format('X: filas=%s monto=%s | Y: filas=%s monto=%s', v_nx, v_monto_x, v_ny, v_monto_y));
end
$$;

reset role;

-- Como postgres: X e Y existen una vez por tenant, V solo en A, no hay
-- duplicados por (tenant, client_ref) y V conserva la edición de A (no la de B).
do $$
declare v_x int; v_y int; v_v int; v_dups int; v_desc text;
begin
  select count(*) into v_x from public.gastos where client_ref = (public._test_get('cref_x'))::uuid;
  select count(*) into v_y from public.gastos where client_ref = (public._test_get('cref_y'))::uuid;
  select count(*) into v_v from public.gastos where client_ref = (public._test_get('cref_v'))::uuid;
  select count(*) into v_dups from (
    select transportista_id, client_ref from public.gastos
      where client_ref is not null group by 1, 2 having count(*) > 1
  ) d;
  select descripcion into v_desc from public.gastos where client_ref = (public._test_get('cref_v'))::uuid;
  perform public._test_chk(
    '12.14 Como postgres: X e Y una vez por tenant, V solo en A, sin duplicados por (tenant, client_ref) y V conserva la edición de A',
    v_x = 2 and v_y = 2 and v_v = 1 and v_dups = 0 and v_desc = 'editado por A',
    format('X=%s Y=%s V=%s duplicados=%s desc_v=%s', v_x, v_y, v_v, v_dups, v_desc));
end
$$;

-- ---------------------------------------------------------------------
-- 13) client_ref de viajes (migración 007)
-- ---------------------------------------------------------------------
-- Requiere 007_viajes_client_ref_y_funciones.sql aplicada. Mismo contrato
-- que gastos (sección 12): único por tenant (índice parcial), sin oráculo
-- de existencia entre tenants e inmutable en todos los sentidos. Acá se
-- prueba con INSERT/UPDATE directos; el uso desde la función de creación
-- está en la sección 14.
-- Referencias: X (la usan A y B, cada uno la suya), Y (la usa A; B la manda
-- forzando el transportista_id de A), W (solo A) y N (un valor nuevo con el
-- que se intenta reescribir un client_ref).

-- Ejecuta una sentencia y devuelve 'OK' o 'sqlstate|constraint|mensaje'.
-- SECURITY INVOKER (por defecto): corre con el rol activo de la sesión, así
-- que sirve para probar permisos y RLS. El savepoint implícito del bloque
-- EXCEPTION deshace lo que haya hecho la sentencia si falla.
create or replace function public._test_sqlstate(p_sql text)
returns text language plpgsql as $$
declare v_state text; v_msg text; v_cons text;
begin
  execute p_sql;
  return 'OK';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_cons = constraint_name;
  return v_state || '|' || coalesce(v_cons, '') || '|' || v_msg;
end;
$$;

select public._test_set('vref_x', 'eeeeeeee-0000-4000-8000-000000000001');
select public._test_set('vref_y', 'eeeeeeee-0000-4000-8000-000000000002');
select public._test_set('vref_w', 'eeeeeeee-0000-4000-8000-000000000003');
select public._test_set('vref_n', 'eeeeeeee-0000-4000-8000-000000000009');

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_id uuid; v_tid_x uuid; v_ref_x uuid; v_tid_y uuid; v_tid_w uuid;
begin
  insert into public.viajes (origen, destino, client_ref)
    values ('Origen X', 'Destino X', (public._test_get('vref_x'))::uuid)
    returning id, transportista_id, client_ref into v_id, v_tid_x, v_ref_x;
  perform public._test_set('viaje_ref_x_a_id', v_id::text);

  insert into public.viajes (origen, destino, client_ref)
    values ('Origen Y', 'Destino Y', (public._test_get('vref_y'))::uuid)
    returning transportista_id into v_tid_y;

  insert into public.viajes (origen, destino, client_ref)
    values ('Origen W', 'Destino W', (public._test_get('vref_w'))::uuid)
    returning id, transportista_id into v_id, v_tid_w;
  perform public._test_set('viaje_ref_w_a_id', v_id::text);

  perform public._test_chk(
    '13.1 A inserta viajes con client_ref (X, Y, W): quedan en su tenant con el client_ref intacto',
    v_tid_x = (public._test_get('tenant_a_id'))::uuid
      and v_tid_y = (public._test_get('tenant_a_id'))::uuid
      and v_tid_w = (public._test_get('tenant_a_id'))::uuid
      and v_ref_x = (public._test_get('vref_x'))::uuid,
    format('tenants=%s/%s/%s ref_x=%s', v_tid_x, v_tid_y, v_tid_w, v_ref_x));
exception when others then
  perform public._test_chk(
    '13.1 A inserta viajes con client_ref (X, Y, W): quedan en su tenant con el client_ref intacto',
    false, sqlerrm);
end
$$;

do $$
declare v_constraint text; v_n int;
begin
  insert into public.viajes (origen, destino, client_ref)
    values ('Origen X', 'Destino X', (public._test_get('vref_x'))::uuid);
  perform public._test_chk(
    '13.2 Reintento (INSERT directo) con el mismo client_ref falla con 23505 (índice viajes_transportista_client_ref_uidx) y sigue habiendo 1 fila',
    false, 'no lanzó excepción');
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    select count(*) into v_n from public.viajes where client_ref = (public._test_get('vref_x'))::uuid;
    perform public._test_chk(
      '13.2 Reintento (INSERT directo) con el mismo client_ref falla con 23505 (índice viajes_transportista_client_ref_uidx) y sigue habiendo 1 fila',
      v_constraint = 'viajes_transportista_client_ref_uidx' and v_n = 1,
      format('constraint=%s filas=%s :: %s', v_constraint, v_n, sqlerrm));
  when others then
    perform public._test_chk(
      '13.2 Reintento (INSERT directo) con el mismo client_ref falla con 23505 (índice viajes_transportista_client_ref_uidx) y sigue habiendo 1 fila',
      false, 'falló por otro motivo: ' || sqlerrm);
end
$$;

do $$
declare v_ref uuid;
begin
  update public.viajes set client_ref = (public._test_get('vref_n'))::uuid
    where id = (public._test_get('viaje_ref_x_a_id'))::uuid;
  perform public._test_chk('13.3 UPDATE que cambia client_ref de un viaje (valor -> otro valor) falla', false, 'no lanzó excepción');
exception
  when insufficient_privilege then
    select client_ref into v_ref from public.viajes where id = (public._test_get('viaje_ref_x_a_id'))::uuid;
    perform public._test_chk('13.3 UPDATE que cambia client_ref de un viaje (valor -> otro valor) falla',
      sqlerrm like 'No se puede cambiar el client_ref de un viaje%' and v_ref = (public._test_get('vref_x'))::uuid, sqlerrm);
  when others then
    perform public._test_chk('13.3 UPDATE que cambia client_ref de un viaje (valor -> otro valor) falla', false, 'falló por otro motivo: ' || sqlerrm);
end
$$;

do $$
declare v_ref uuid;
begin
  update public.viajes set client_ref = null
    where id = (public._test_get('viaje_ref_x_a_id'))::uuid;
  perform public._test_chk('13.4 UPDATE que borra client_ref de un viaje (valor -> NULL) falla', false, 'no lanzó excepción');
exception
  when insufficient_privilege then
    select client_ref into v_ref from public.viajes where id = (public._test_get('viaje_ref_x_a_id'))::uuid;
    perform public._test_chk('13.4 UPDATE que borra client_ref de un viaje (valor -> NULL) falla',
      sqlerrm like 'No se puede cambiar el client_ref de un viaje%' and v_ref = (public._test_get('vref_x'))::uuid, sqlerrm);
  when others then
    perform public._test_chk('13.4 UPDATE que borra client_ref de un viaje (valor -> NULL) falla', false, 'falló por otro motivo: ' || sqlerrm);
end
$$;

do $$
declare v_ref uuid;
begin
  -- viaje_a_id es el viaje del setup, cargado sin client_ref.
  update public.viajes set client_ref = (public._test_get('vref_n'))::uuid
    where id = (public._test_get('viaje_a_id'))::uuid;
  perform public._test_chk('13.5 UPDATE que asigna client_ref a un viaje que no tenía (NULL -> valor) falla', false, 'no lanzó excepción');
exception
  when insufficient_privilege then
    select client_ref into v_ref from public.viajes where id = (public._test_get('viaje_a_id'))::uuid;
    perform public._test_chk('13.5 UPDATE que asigna client_ref a un viaje que no tenía (NULL -> valor) falla',
      sqlerrm like 'No se puede cambiar el client_ref de un viaje%' and v_ref is null, sqlerrm);
  when others then
    perform public._test_chk('13.5 UPDATE que asigna client_ref a un viaje que no tenía (NULL -> valor) falla', false, 'falló por otro motivo: ' || sqlerrm);
end
$$;

do $$
declare v_rows1 int; v_rows2 int; v_ref uuid; v_destino text; v_obs text;
begin
  update public.viajes set destino = 'Destino X editado'
    where id = (public._test_get('viaje_ref_x_a_id'))::uuid;
  get diagnostics v_rows1 = row_count;
  -- Reenviar el mismo client_ref (como haría un formulario que manda todo) tampoco molesta.
  update public.viajes set observaciones = 'editado', client_ref = client_ref
    where id = (public._test_get('viaje_ref_x_a_id'))::uuid;
  get diagnostics v_rows2 = row_count;
  select client_ref, destino, observaciones into v_ref, v_destino, v_obs
    from public.viajes where id = (public._test_get('viaje_ref_x_a_id'))::uuid;
  perform public._test_chk('13.6 UPDATE de otras columnas del viaje (con o sin reenviar el mismo client_ref) sigue funcionando',
    v_rows1 = 1 and v_rows2 = 1 and v_ref = (public._test_get('vref_x'))::uuid
      and v_destino = 'Destino X editado' and v_obs = 'editado',
    format('filas=%s/%s ref=%s destino=%s obs=%s', v_rows1, v_rows2, v_ref, v_destino, v_obs));
exception when others then
  perform public._test_chk('13.6 UPDATE de otras columnas del viaje (con o sin reenviar el mismo client_ref) sigue funcionando', false, sqlerrm);
end
$$;

do $$
declare v_antes int; v_despues int;
begin
  select count(*) into v_antes from public.viajes where client_ref is null;
  insert into public.viajes (origen, destino) values ('Sin ref 1', 'D');
  insert into public.viajes (origen, destino) values ('Sin ref 2', 'D');
  insert into public.viajes (origen, destino, client_ref) values ('Sin ref 3', 'D', null);
  select count(*) into v_despues from public.viajes where client_ref is null;
  perform public._test_chk('13.7 Varios viajes con client_ref NULL conviven (el índice parcial los ignora)',
    v_despues = v_antes + 3, format('antes=%s despues=%s', v_antes, v_despues));
exception when others then
  perform public._test_chk('13.7 Varios viajes con client_ref NULL conviven (el índice parcial los ignora)', false, sqlerrm);
end
$$;

do $$
declare v_rows int;
begin
  update public.viajes set observaciones = 'editado por A'
    where client_ref = (public._test_get('vref_w'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('13.8 UPDATE ... WHERE client_ref = W del dueño (A) afecta 1 fila', v_rows = 1, 'afectó ' || v_rows);
end
$$;

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_tid uuid; v_ref uuid; v_n int; v_tid_vista uuid; v_origen text;
begin
  insert into public.viajes (origen, destino, client_ref)
    values ('Origen B', 'Destino B', (public._test_get('vref_x'))::uuid)
    returning transportista_id, client_ref into v_tid, v_ref;
  select count(*), min(transportista_id::text)::uuid, min(origen)
    into v_n, v_tid_vista, v_origen
    from public.viajes where client_ref = (public._test_get('vref_x'))::uuid;
  perform public._test_chk(
    '13.9 B inserta con el MISMO client_ref X que ya usó A: funciona, queda en su tenant y ve solo su fila',
    v_tid = (public._test_get('tenant_b_id'))::uuid and v_ref = (public._test_get('vref_x'))::uuid
      and v_n = 1 and v_tid_vista = (public._test_get('tenant_b_id'))::uuid and v_origen = 'Origen B',
    format('tenant=%s filas=%s vista_de=%s origen=%s', v_tid, v_n, v_tid_vista, v_origen));
exception when others then
  perform public._test_chk(
    '13.9 B inserta con el MISMO client_ref X que ya usó A: funciona, queda en su tenant y ve solo su fila',
    false, sqlerrm);
end
$$;

-- Sin oráculo de existencia: B manda el transportista_id de A y un client_ref
-- que A ya usó (Y). El trigger pisa transportista_id antes de evaluar el índice.
do $$
declare v_tid uuid;
begin
  insert into public.viajes (transportista_id, origen, destino, client_ref)
    values ((public._test_get('tenant_a_id'))::uuid, 'Origen B2', 'Destino B2',
            (public._test_get('vref_y'))::uuid)
    returning transportista_id into v_tid;
  perform public._test_chk(
    '13.10 B forzando el transportista_id de A + un client_ref que A ya usó: sin error (sin oráculo) y la fila queda en B',
    v_tid = (public._test_get('tenant_b_id'))::uuid, 'quedó en ' || v_tid);
exception
  when unique_violation then
    perform public._test_chk(
      '13.10 B forzando el transportista_id de A + un client_ref que A ya usó: sin error (sin oráculo) y la fila queda en B',
      false, 'B recibió 23505: hay oráculo de existencia :: ' || sqlerrm);
  when others then
    perform public._test_chk(
      '13.10 B forzando el transportista_id de A + un client_ref que A ya usó: sin error (sin oráculo) y la fila queda en B',
      false, sqlerrm);
end
$$;

do $$
declare v_rows int;
begin
  update public.viajes set observaciones = 'editado por B'
    where client_ref = (public._test_get('vref_w'))::uuid;
  get diagnostics v_rows = row_count;
  perform public._test_chk('13.11 UPDATE ... WHERE client_ref = W de B (W es solo de A) afecta 0 filas', v_rows = 0, 'afectó ' || v_rows);
end
$$;

reset role;

-- Como postgres: X e Y una vez por tenant, W solo en A (con la edición de A),
-- y ningún (tenant, client_ref) duplicado.
do $$
declare v_x int; v_y int; v_w int; v_dups int; v_obs text;
begin
  select count(*) into v_x from public.viajes where client_ref = (public._test_get('vref_x'))::uuid;
  select count(*) into v_y from public.viajes where client_ref = (public._test_get('vref_y'))::uuid;
  select count(*) into v_w from public.viajes where client_ref = (public._test_get('vref_w'))::uuid;
  select count(*) into v_dups from (
    select transportista_id, client_ref from public.viajes
      where client_ref is not null group by 1, 2 having count(*) > 1
  ) d;
  select observaciones into v_obs from public.viajes where client_ref = (public._test_get('vref_w'))::uuid;
  perform public._test_chk(
    '13.12 Como postgres: X e Y una vez por tenant, W solo en A, sin duplicados por (tenant, client_ref) y W conserva la edición de A',
    v_x = 2 and v_y = 2 and v_w = 1 and v_dups = 0 and v_obs = 'editado por A',
    format('X=%s Y=%s W=%s duplicados=%s obs_w=%s', v_x, v_y, v_w, v_dups, v_obs));
end
$$;

-- ---------------------------------------------------------------------
-- 14) crear_viaje_con_entregas (migración 007)
-- ---------------------------------------------------------------------
-- La función es SECURITY INVOKER: corre con los privilegios de quien llama,
-- así que RLS y los triggers (transportista_id e id forzados) siguen
-- aplicando adentro. Se prueba el camino feliz, la idempotencia por
-- client_ref (devuelve el viaje existente y no reaplica nada), la
-- atomicidad (si algo falla no queda ni el viaje ni parte de las entregas),
-- que no sirva de oráculo entre tenants y los permisos de EXECUTE.
-- Nota: las pruebas de atomicidad corren dentro de un bloque con
-- EXCEPTION, que deshace la sentencia fallida igual que lo hace la
-- transacción de una llamada RPC (PostgREST).

select public._test_set('vref_f',   'eeeeeeee-0000-4000-8000-000000000011');
select public._test_set('vref_at1', 'eeeeeeee-0000-4000-8000-000000000012');
select public._test_set('vref_at2', 'eeeeeeee-0000-4000-8000-000000000013');
select public._test_set('vref_at3', 'eeeeeeee-0000-4000-8000-000000000014');
select public._test_set('vref_km',  'eeeeeeee-0000-4000-8000-000000000015');
select public._test_set('vref_cam', 'eeeeeeee-0000-4000-8000-000000000016');
select public._test_set('vref_100', 'eeeeeeee-0000-4000-8000-000000000017');
select public._test_set('vref_ign', 'eeeeeeee-0000-4000-8000-000000000018');
select public._test_set('vref_vac', 'eeeeeeee-0000-4000-8000-000000000019');
select public._test_set('vref_o1',  'eeeeeeee-0000-4000-8000-00000000001a');
select public._test_set('vref_o2',  'eeeeeeee-0000-4000-8000-00000000001b');
select public._test_set('vref_o3',  'eeeeeeee-0000-4000-8000-00000000001c');

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

-- Clientes extra de A para armar entregas (cliente_a_id viene del setup).
with ins as (insert into public.clientes (nombre) values ('Cliente A2 (viajes)') returning id)
select public._test_set('cliente_a2_id', id::text) from ins;
with ins as (insert into public.clientes (nombre) values ('Cliente A3 (viajes)') returning id)
select public._test_set('cliente_a3_id', id::text) from ins;

do $$
declare r record; v public.viajes%rowtype;
begin
  select * into r from public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_f'))::uuid,
    p_fecha => date '2026-03-10',
    p_origen => 'Rosario',
    p_destino => 'Mendoza',
    p_camion_id => (public._test_get('camion_a_id'))::uuid,
    p_km_inicial => 1000.0,
    p_km_final => 1500.5,
    p_observaciones => 'Carga completa',
    p_ingreso => 250000,
    p_entregas => jsonb_build_array(
      jsonb_build_object('cliente_id', public._test_get('cliente_a_id'),  'incidencias', '  Faltante de 2 cajas  '),
      jsonb_build_object('cliente_id', public._test_get('cliente_a2_id'), 'incidencias', '   '),
      jsonb_build_object('cliente_id', public._test_get('cliente_a3_id'))));
  perform public._test_set('viaje_f_id', r.viaje_id::text);
  select * into v from public.viajes where id = r.viaje_id;
  perform public._test_chk(
    '14.1 A crea un viaje con entregas: devuelve creado = true y el viaje queda en su tenant con todos los datos',
    r.creado is true
      and v.transportista_id = (public._test_get('tenant_a_id'))::uuid
      and v.client_ref = (public._test_get('vref_f'))::uuid
      and v.fecha = date '2026-03-10' and v.origen = 'Rosario' and v.destino = 'Mendoza'
      and v.camion_id = (public._test_get('camion_a_id'))::uuid
      and v.km_inicial = 1000.0 and v.km_final = 1500.5 and v.km_recorridos is null
      and v.observaciones = 'Carga completa' and v.ingreso = 250000,
    format('creado=%s tenant=%s fecha=%s km=%s/%s ingreso=%s', r.creado, v.transportista_id, v.fecha, v.km_inicial, v.km_final, v.ingreso));
exception when others then
  perform public._test_chk(
    '14.1 A crea un viaje con entregas: devuelve creado = true y el viaje queda en su tenant con todos los datos',
    false, sqlerrm);
end
$$;

do $$
declare v_n int; v_tids int; v_inc text[]; v_cli text[];
begin
  select count(*), count(*) filter (where e.transportista_id = (public._test_get('tenant_a_id'))::uuid),
         array_agg(e.incidencias order by e.created_at, e.id),
         array_agg(e.cliente_id::text order by e.created_at, e.id)
    into v_n, v_tids, v_inc, v_cli
    from public.entregas e
   where e.viaje_id = (public._test_get('viaje_f_id'))::uuid;
  perform public._test_chk(
    '14.2 Las 3 entregas quedan en el tenant de A, en el orden enviado y con las incidencias recortadas (vacías = NULL)',
    v_n = 3 and v_tids = 3
      and v_inc is not distinct from array['Faltante de 2 cajas', null, null]::text[]
      and v_cli = array[public._test_get('cliente_a_id'), public._test_get('cliente_a2_id'), public._test_get('cliente_a3_id')],
    format('n=%s tenant_a=%s incidencias=%s clientes=%s', v_n, v_tids, v_inc, v_cli));
end
$$;

-- Idempotencia: la misma llamada otra vez (reintento después de una respuesta perdida).
do $$
declare r record; v_viajes int; v_entregas int;
begin
  select * into r from public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_f'))::uuid,
    p_fecha => date '2026-03-10', p_origen => 'Rosario', p_destino => 'Mendoza',
    p_camion_id => (public._test_get('camion_a_id'))::uuid,
    p_km_inicial => 1000.0, p_km_final => 1500.5, p_observaciones => 'Carga completa', p_ingreso => 250000,
    p_entregas => jsonb_build_array(
      jsonb_build_object('cliente_id', public._test_get('cliente_a_id'),  'incidencias', '  Faltante de 2 cajas  '),
      jsonb_build_object('cliente_id', public._test_get('cliente_a2_id'), 'incidencias', '   '),
      jsonb_build_object('cliente_id', public._test_get('cliente_a3_id'))));
  select count(*) into v_viajes from public.viajes where client_ref = (public._test_get('vref_f'))::uuid;
  select count(*) into v_entregas from public.entregas where viaje_id = (public._test_get('viaje_f_id'))::uuid;
  perform public._test_chk(
    '14.3 Reintento con el mismo client_ref: devuelve el viaje existente con creado = false y no duplica el viaje ni las entregas',
    r.viaje_id = (public._test_get('viaje_f_id'))::uuid and r.creado is false and v_viajes = 1 and v_entregas = 3,
    format('viaje=%s creado=%s viajes=%s entregas=%s', r.viaje_id, r.creado, v_viajes, v_entregas));
exception when others then
  perform public._test_chk(
    '14.3 Reintento con el mismo client_ref: devuelve el viaje existente con creado = false y no duplica el viaje ni las entregas',
    false, sqlerrm);
end
$$;

-- Reintento con datos DISTINTOS: no se reaplican (ni siquiera se validan).
do $$
declare r record; v public.viajes%rowtype; v_entregas int;
begin
  select * into r from public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_f'))::uuid,
    p_fecha => date '2030-01-01', p_origen => 'Otro origen', p_destino => 'Otro destino',
    p_ingreso => 1,
    p_entregas => '[]'::jsonb);
  select * into v from public.viajes where id = (public._test_get('viaje_f_id'))::uuid;
  select count(*) into v_entregas from public.entregas where viaje_id = (public._test_get('viaje_f_id'))::uuid;
  perform public._test_chk(
    '14.4 Reintento con datos distintos: creado = false y el viaje conserva sus datos y sus 3 entregas (la creación no reaplica nada)',
    r.viaje_id = (public._test_get('viaje_f_id'))::uuid and r.creado is false
      and v.destino = 'Mendoza' and v.fecha = date '2026-03-10' and v.ingreso = 250000 and v_entregas = 3,
    format('creado=%s destino=%s fecha=%s ingreso=%s entregas=%s', r.creado, v.destino, v.fecha, v.ingreso, v_entregas));
exception when others then
  perform public._test_chk(
    '14.4 Reintento con datos distintos: creado = false y el viaje conserva sus datos y sus 3 entregas (la creación no reaplica nada)',
    false, sqlerrm);
end
$$;

-- Atomicidad 1: un cliente de OTRO tenant entre las entregas.
do $$
declare v_state text; v_msg text; v_n int; v_e0 int; v_e1 int;
begin
  select count(*) into v_e0 from public.entregas;
  perform public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_at1'))::uuid,
    p_fecha => current_date, p_origen => 'X', p_destino => 'Y',
    p_entregas => jsonb_build_array(
      jsonb_build_object('cliente_id', public._test_get('cliente_a_id')),
      jsonb_build_object('cliente_id', public._test_get('cliente_b_id'))));
  perform public._test_chk('14.5 Cliente de otro tenant entre las entregas: falla con 23503 y no queda ni el viaje ni ninguna entrega', false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  select count(*) into v_n from public.viajes where client_ref = (public._test_get('vref_at1'))::uuid;
  select count(*) into v_e1 from public.entregas;
  perform public._test_set('err_cliente_invalido', v_state || '|' || v_msg);
  perform public._test_chk('14.5 Cliente de otro tenant entre las entregas: falla con 23503 y no queda ni el viaje ni ninguna entrega',
    v_state = '23503' and v_n = 0 and v_e0 = v_e1,
    format('sqlstate=%s viajes=%s entregas antes=%s despues=%s :: %s', v_state, v_n, v_e0, v_e1, v_msg));
end
$$;

-- Sin oráculo: un cliente que NO EXISTE da exactamente el mismo error que uno de otro tenant.
do $$
declare v_state text; v_msg text; v_n int;
begin
  perform public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_at3'))::uuid,
    p_fecha => current_date, p_origen => 'X', p_destino => 'Y',
    p_entregas => jsonb_build_array(jsonb_build_object('cliente_id', gen_random_uuid()::text)));
  perform public._test_chk('14.6 Cliente inexistente: mismo SQLSTATE y mismo mensaje que un cliente de otro tenant (sin oráculo)', false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  select count(*) into v_n from public.viajes where client_ref = (public._test_get('vref_at3'))::uuid;
  perform public._test_chk('14.6 Cliente inexistente: mismo SQLSTATE y mismo mensaje que un cliente de otro tenant (sin oráculo)',
    (v_state || '|' || v_msg) = public._test_get('err_cliente_invalido') and v_n = 0,
    format('este=%s | el de otro tenant=%s | viajes=%s', v_state || '|' || v_msg, public._test_get('err_cliente_invalido'), v_n));
end
$$;

-- Atomicidad 2: la falla llega tarde (incidencias de 2001 caracteres en la 3ra entrega).
do $$
declare v_state text; v_msg text; v_n int; v_e0 int; v_e1 int;
begin
  select count(*) into v_e0 from public.entregas;
  perform public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_at2'))::uuid,
    p_fecha => current_date, p_origen => 'X', p_destino => 'Y',
    p_entregas => jsonb_build_array(
      jsonb_build_object('cliente_id', public._test_get('cliente_a_id'),  'incidencias', 'ok'),
      jsonb_build_object('cliente_id', public._test_get('cliente_a2_id'), 'incidencias', 'ok'),
      jsonb_build_object('cliente_id', public._test_get('cliente_a3_id'), 'incidencias', repeat('x', 2001))));
  perform public._test_chk('14.7 Incidencias de 2001 caracteres en la 3ra entrega: falla con 23514 y no queda ni el viaje ni las 2 primeras entregas', false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  select count(*) into v_n from public.viajes where client_ref = (public._test_get('vref_at2'))::uuid;
  select count(*) into v_e1 from public.entregas;
  perform public._test_chk('14.7 Incidencias de 2001 caracteres en la 3ra entrega: falla con 23514 y no queda ni el viaje ni las 2 primeras entregas',
    v_state = '23514' and v_msg like '%entregas_incidencias_chk%' and v_n = 0 and v_e0 = v_e1,
    format('sqlstate=%s viajes=%s entregas antes=%s despues=%s :: %s', v_state, v_n, v_e0, v_e1, v_msg));
end
$$;

-- Atomicidad 3 y 4: el viaje mismo es inválido (modo de km mezclado / camión de otro tenant).
do $$
declare v_state text; v_msg text; v_n int; v_e0 int; v_e1 int;
begin
  select count(*) into v_e0 from public.entregas;
  perform public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_km'))::uuid,
    p_fecha => current_date, p_origen => 'X', p_destino => 'Y',
    p_km_inicial => 10, p_km_recorridos => 100,
    p_entregas => jsonb_build_array(jsonb_build_object('cliente_id', public._test_get('cliente_a_id'))));
  perform public._test_chk('14.8 Viaje con km mezclados (recorridos + inicial): falla con 23514 viajes_chk_modo_km y no queda nada', false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  select count(*) into v_n from public.viajes where client_ref = (public._test_get('vref_km'))::uuid;
  select count(*) into v_e1 from public.entregas;
  perform public._test_chk('14.8 Viaje con km mezclados (recorridos + inicial): falla con 23514 viajes_chk_modo_km y no queda nada',
    v_state = '23514' and v_msg like '%viajes_chk_modo_km%' and v_n = 0 and v_e0 = v_e1,
    format('sqlstate=%s viajes=%s entregas antes=%s despues=%s :: %s', v_state, v_n, v_e0, v_e1, v_msg));
end
$$;

do $$
declare v_state text; v_msg text; v_n int; v_e0 int; v_e1 int;
begin
  select count(*) into v_e0 from public.entregas;
  perform public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_cam'))::uuid,
    p_fecha => current_date, p_origen => 'X', p_destino => 'Y',
    p_camion_id => (public._test_get('camion_b_id'))::uuid,
    p_entregas => jsonb_build_array(jsonb_build_object('cliente_id', public._test_get('cliente_a_id'))));
  perform public._test_chk('14.9 Camión de otro tenant: falla con 23503 (viajes_camion_fk) y no queda nada', false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  select count(*) into v_n from public.viajes where client_ref = (public._test_get('vref_cam'))::uuid;
  select count(*) into v_e1 from public.entregas;
  perform public._test_chk('14.9 Camión de otro tenant: falla con 23503 (viajes_camion_fk) y no queda nada',
    v_state = '23503' and v_msg like '%viajes_camion_fk%' and v_n = 0 and v_e0 = v_e1,
    format('sqlstate=%s viajes=%s entregas antes=%s despues=%s :: %s', v_state, v_n, v_e0, v_e1, v_msg));
end
$$;

-- Origen y destino obligatorios (los exigen la NOT NULL y los checks de la tabla).
do $$
declare v_a text; v_b text; v_c text; v_n int;
begin
  v_a := public._test_sqlstate(format($q$select * from public.crear_viaje_con_entregas(
    p_client_ref => %L::uuid, p_fecha => current_date, p_origen => '   ', p_destino => 'Y')$q$, public._test_get('vref_o1')));
  v_b := public._test_sqlstate(format($q$select * from public.crear_viaje_con_entregas(
    p_client_ref => %L::uuid, p_fecha => current_date, p_origen => 'X', p_destino => null)$q$, public._test_get('vref_o2')));
  v_c := public._test_sqlstate(format($q$select * from public.crear_viaje_con_entregas(
    p_client_ref => %L::uuid, p_fecha => current_date, p_origen => %L, p_destino => 'Y')$q$, public._test_get('vref_o3'), repeat('o', 201)));
  select count(*) into v_n from public.viajes
    where client_ref in ((public._test_get('vref_o1'))::uuid, (public._test_get('vref_o2'))::uuid, (public._test_get('vref_o3'))::uuid);
  perform public._test_chk(
    '14.10 Origen en blanco (23514 viajes_origen_chk), destino nulo (23502) y origen de 201 caracteres (23514): se rechazan y no queda nada',
    v_a like '23514|%viajes_origen_chk%' and v_b like '23502|%' and v_c like '23514|%viajes_origen_chk%' and v_n = 0,
    format('a=%s | b=%s | c=%s | viajes=%s', v_a, v_b, v_c, v_n));
end
$$;

-- Parámetros inválidos: todos 22023.
do $$
declare
  v_cli text := public._test_get('cliente_a_id');
  v_sqls text[];
  v_res text[] := '{}';
  v_s text; v_ok boolean := true;
begin
  v_sqls := array[
    -- 1) client_ref nulo
    $q$select * from public.crear_viaje_con_entregas(p_client_ref => null::uuid, p_fecha => current_date, p_origen => 'X', p_destino => 'Y')$q$,
    -- 2) fecha nula
    format($q$select * from public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => null::date, p_origen => 'X', p_destino => 'Y')$q$),
    -- 3) entregas nulo
    format($q$select * from public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => current_date, p_origen => 'X', p_destino => 'Y', p_entregas => null::jsonb)$q$),
    -- 4) entregas es un objeto y no una lista
    format($q$select * from public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => current_date, p_origen => 'X', p_destino => 'Y', p_entregas => '{"cliente_id":"x"}'::jsonb)$q$),
    -- 5) 101 entregas
    format($q$select * from public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => current_date, p_origen => 'X', p_destino => 'Y',
      p_entregas => (select jsonb_agg(jsonb_build_object('cliente_id', %L)) from generate_series(1, 101)))$q$, v_cli),
    -- 6) elemento sin cliente_id
    format($q$select * from public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => current_date, p_origen => 'X', p_destino => 'Y', p_entregas => '[{"incidencias":"x"}]'::jsonb)$q$),
    -- 7) cliente_id que no es un uuid
    format($q$select * from public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => current_date, p_origen => 'X', p_destino => 'Y', p_entregas => '[{"cliente_id":"no-es-un-uuid"}]'::jsonb)$q$),
    -- 8) incidencias que no es texto
    format($q$select * from public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => current_date, p_origen => 'X', p_destino => 'Y',
      p_entregas => jsonb_build_array(jsonb_build_object('cliente_id', %L, 'incidencias', 5)))$q$, v_cli),
    -- 9) elemento que no es un objeto
    format($q$select * from public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => current_date, p_origen => 'X', p_destino => 'Y', p_entregas => '[1]'::jsonb)$q$)
  ];
  foreach v_s in array v_sqls loop
    v_res := v_res || public._test_sqlstate(v_s);
  end loop;
  select bool_and(r like '22023|%') into v_ok from unnest(v_res) as r;
  perform public._test_chk(
    '14.11 Parámetros inválidos (client_ref/fecha nulos, entregas nulo/objeto/101/mal formadas/incidencias no texto): todos fallan con 22023',
    v_ok, array_to_string(v_res, E'\n'));
end
$$;

-- El límite es de 100: exactamente 100 entregas pasan (con created_at escalonado).
do $$
declare r record; v_n int; v_distintos int;
begin
  select * into r from public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_100'))::uuid,
    p_fecha => current_date, p_origen => 'X', p_destino => 'Y',
    p_entregas => (select jsonb_agg(jsonb_build_object('cliente_id', public._test_get('cliente_a_id'))) from generate_series(1, 100)));
  select count(*), count(distinct created_at) into v_n, v_distintos
    from public.entregas where viaje_id = r.viaje_id;
  perform public._test_chk('14.12 Exactamente 100 entregas se aceptan (creado = true, 100 entregas con created_at escalonado)',
    r.creado is true and v_n = 100 and v_distintos = 100,
    format('creado=%s entregas=%s created_at distintos=%s', r.creado, v_n, v_distintos));
exception when others then
  perform public._test_chk('14.12 Exactamente 100 entregas se aceptan (creado = true, 100 entregas con created_at escalonado)', false, sqlerrm);
end
$$;

-- El cliente nunca decide el tenant ni el id: las claves ajenas dentro de las entregas se ignoran.
do $$
declare r record; v_n int; v_tid uuid; v_id uuid; v_viaje uuid; v_vieja_viaje uuid;
begin
  select * into r from public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_ign'))::uuid,
    p_fecha => current_date, p_origen => 'X', p_destino => 'Y',
    p_entregas => jsonb_build_array(jsonb_build_object(
      'id', public._test_get('entrega_a_id'),
      'transportista_id', public._test_get('tenant_b_id'),
      'viaje_id', public._test_get('viaje_b_id'),
      'cliente_id', public._test_get('cliente_a_id'),
      'incidencias', 'con claves ajenas')));
  select count(*), min(e.id::text)::uuid, min(e.transportista_id::text)::uuid, min(e.viaje_id::text)::uuid
    into v_n, v_id, v_tid, v_viaje
    from public.entregas e where e.viaje_id = r.viaje_id;
  select viaje_id into v_vieja_viaje from public.entregas where id = (public._test_get('entrega_a_id'))::uuid;
  perform public._test_chk('14.13 Claves ajenas dentro de las entregas (id, transportista_id, viaje_id) se ignoran: la entrega nace en el viaje nuevo, en el tenant de A y con id nuevo',
    v_n = 1 and v_id <> (public._test_get('entrega_a_id'))::uuid
      and v_tid = (public._test_get('tenant_a_id'))::uuid and v_viaje = r.viaje_id
      and v_vieja_viaje = (public._test_get('viaje_a_id'))::uuid,
    format('n=%s tenant=%s viaje_de_la_entrega_vieja=%s', v_n, v_tid, v_vieja_viaje));
exception when others then
  perform public._test_chk('14.13 Claves ajenas dentro de las entregas (id, transportista_id, viaje_id) se ignoran: la entrega nace en el viaje nuevo, en el tenant de A y con id nuevo', false, sqlerrm);
end
$$;

-- Sin p_entregas (default []) el viaje se crea sin entregas.
do $$
declare r record; v_n int;
begin
  select * into r from public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_vac'))::uuid,
    p_fecha => current_date, p_origen => 'X', p_destino => 'Y');
  select count(*) into v_n from public.entregas where viaje_id = r.viaje_id;
  perform public._test_chk('14.14 Sin p_entregas (valor por defecto) se crea el viaje sin entregas',
    r.creado is true and v_n = 0, format('creado=%s entregas=%s', r.creado, v_n));
exception when others then
  perform public._test_chk('14.14 Sin p_entregas (valor por defecto) se crea el viaje sin entregas', false, sqlerrm);
end
$$;

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

-- B usa el MISMO client_ref que A (vref_f): sin oráculo, es una creación normal.
do $$
declare r record; v_n int; v_tid uuid;
begin
  select * into r from public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_f'))::uuid,
    p_fecha => current_date, p_origen => 'Origen de B', p_destino => 'Destino de B',
    p_entregas => jsonb_build_array(jsonb_build_object('cliente_id', public._test_get('cliente_b_id'))));
  select count(*), min(transportista_id::text)::uuid into v_n, v_tid
    from public.viajes where client_ref = (public._test_get('vref_f'))::uuid;
  perform public._test_chk(
    '14.15 B crea con el MISMO client_ref que A: creado = true (indistinguible de una creación normal), en su tenant, y ve una sola fila con ese client_ref',
    r.creado is true and r.viaje_id <> (public._test_get('viaje_f_id'))::uuid
      and v_n = 1 and v_tid = (public._test_get('tenant_b_id'))::uuid,
    format('creado=%s viajes_vistos=%s tenant=%s', r.creado, v_n, v_tid));
exception when others then
  perform public._test_chk(
    '14.15 B crea con el MISMO client_ref que A: creado = true (indistinguible de una creación normal), en su tenant, y ve una sola fila con ese client_ref',
    false, sqlerrm);
end
$$;

reset role;

-- Permisos: anon no puede ejecutar ninguna de las dos funciones.
set local role anon;

do $$
declare v_ok1 boolean := false; v_ok2 boolean := false; v_m1 text; v_m2 text;
begin
  begin
    perform public.crear_viaje_con_entregas(
      p_client_ref => gen_random_uuid(), p_fecha => current_date, p_origen => 'X', p_destino => 'Y');
  exception when insufficient_privilege then
    v_ok1 := true; v_m1 := sqlerrm;
  when others then
    v_m1 := 'otro error: ' || sqlerrm;
  end;
  begin
    perform public.actualizar_viaje_con_entregas(
      p_viaje_id => (public._test_get('viaje_a_id'))::uuid, p_fecha => current_date, p_origen => 'X', p_destino => 'Y',
      p_camion_id => null, p_km_inicial => null, p_km_final => null, p_km_recorridos => null,
      p_observaciones => null, p_ingreso => null, p_entregas => '[]'::jsonb);
  exception when insufficient_privilege then
    v_ok2 := true; v_m2 := sqlerrm;
  when others then
    v_m2 := 'otro error: ' || sqlerrm;
  end;
  perform public._test_chk('14.16 anon no puede ejecutar crear_viaje_con_entregas ni actualizar_viaje_con_entregas (permission denied)',
    v_ok1 and v_ok2, format('crear: %s | actualizar: %s', v_m1, v_m2));
end
$$;

reset role;

-- Un usuario autenticado sin transportista no puede usar ninguna de las dos.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_sin_tenant'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_a text; v_b text;
begin
  v_a := public._test_sqlstate($q$select * from public.crear_viaje_con_entregas(
    p_client_ref => gen_random_uuid(), p_fecha => current_date, p_origen => 'X', p_destino => 'Y')$q$);
  v_b := public._test_sqlstate(format($q$select public.actualizar_viaje_con_entregas(
    p_viaje_id => %L::uuid, p_fecha => current_date, p_origen => 'X', p_destino => 'Y', p_camion_id => null,
    p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
    p_entregas => '[]'::jsonb)$q$, public._test_get('viaje_a_id')));
  perform public._test_chk('14.17 Un usuario sin transportista no puede crear ni actualizar viajes con las funciones (42501)',
    v_a like '42501|%No perteneces%' and v_b like '42501|%No perteneces%', format('crear: %s | actualizar: %s', v_a, v_b));
end
$$;

reset role;

-- Como postgres: definición de las funciones y de sus privilegios.
do $$
declare v_n int; v_invoker int; v_path int; v_anon int; v_public int; v_auth int;
begin
  select count(*),
         count(*) filter (where not p.prosecdef),
         count(*) filter (where p.proconfig::text like '%search_path=public%'),
         count(*) filter (where has_function_privilege('anon', p.oid, 'execute')),
         count(*) filter (where has_function_privilege('public', p.oid, 'execute')),
         count(*) filter (where has_function_privilege('authenticated', p.oid, 'execute'))
    into v_n, v_invoker, v_path, v_anon, v_public, v_auth
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('crear_viaje_con_entregas', 'actualizar_viaje_con_entregas');
  perform public._test_chk(
    '14.18 Las 2 funciones son SECURITY INVOKER con search_path fijo, y EXECUTE solo para authenticated (no anon ni public)',
    v_n = 2 and v_invoker = 2 and v_path = 2 and v_anon = 0 and v_public = 0 and v_auth = 2,
    format('funciones=%s invoker=%s search_path=%s anon=%s public=%s authenticated=%s', v_n, v_invoker, v_path, v_anon, v_public, v_auth));
end
$$;

-- ---------------------------------------------------------------------
-- 15) actualizar_viaje_con_entregas (migración 007)
-- ---------------------------------------------------------------------
-- Reemplazo completo del viaje + sincronización de la lista de entregas:
-- con id se actualiza, sin id se inserta, las existentes que no vienen se
-- borran. Se prueba además que no toque entregas de otro viaje ni de otro
-- tenant, que no sirva de oráculo, que sea atómica, y el comportamiento de
-- las FK (borrar un viaje arrastra sus entregas; un gasto vinculado lo
-- frena).

select public._test_set('vref_u', 'eeeeeeee-0000-4000-8000-000000000021');

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

-- Viaje de trabajo U con 3 entregas (uno / dos / tres), creado con la función.
do $$
declare r record; v_ids uuid[];
begin
  select * into r from public.crear_viaje_con_entregas(
    p_client_ref => (public._test_get('vref_u'))::uuid,
    p_fecha => date '2026-04-01', p_origen => 'Santa Fe', p_destino => 'Salta', p_km_inicial => 500,
    p_entregas => jsonb_build_array(
      jsonb_build_object('cliente_id', public._test_get('cliente_a_id'),  'incidencias', 'uno'),
      jsonb_build_object('cliente_id', public._test_get('cliente_a2_id'), 'incidencias', 'dos'),
      jsonb_build_object('cliente_id', public._test_get('cliente_a3_id'), 'incidencias', 'tres')));
  perform public._test_set('viaje_u_id', r.viaje_id::text);
  select array_agg(e.id order by e.created_at, e.id) into v_ids from public.entregas e where e.viaje_id = r.viaje_id;
  perform public._test_set('entrega_u1_id', v_ids[1]::text);
  perform public._test_set('entrega_u2_id', v_ids[2]::text);
  perform public._test_set('entrega_u3_id', v_ids[3]::text);
  perform public._test_set('n_entregas_viaje_a',
    (select count(*)::text from public.entregas where viaje_id = (public._test_get('viaje_a_id'))::uuid));
  perform public._test_chk('15.0 setup: viaje U con 3 entregas (uno/dos/tres) creado con la función',
    r.creado is true and cardinality(v_ids) = 3, format('creado=%s entregas=%s', r.creado, cardinality(v_ids)));
exception when others then
  perform public._test_chk('15.0 setup: viaje U con 3 entregas (uno/dos/tres) creado con la función', false, sqlerrm);
end
$$;

-- Sincronización completa: e1 se edita, e2 desaparece (no viene), e3 cambia de
-- cliente y borra su incidencia (JSON null), y entra una entrega nueva. El viaje
-- se reemplaza entero (pasa del modo km inicial/final al modo km recorridos).
do $$
declare
  v public.viajes%rowtype; v_n int; v_tids int; v_e1 public.entregas%rowtype; v_e3 public.entregas%rowtype;
  v_e2_existe boolean; v_nuevas int; v_nueva_ok boolean;
begin
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('viaje_u_id'))::uuid,
    p_fecha => date '2026-04-02',
    p_origen => 'Santa Fe II',
    p_destino => 'Jujuy',
    p_camion_id => null,
    p_km_inicial => null,
    p_km_final => null,
    p_km_recorridos => 321.5,
    p_observaciones => null,
    p_ingreso => 99,
    p_entregas => jsonb_build_array(
      jsonb_build_object('id', public._test_get('entrega_u1_id'), 'cliente_id', public._test_get('cliente_a_id'), 'incidencias', 'uno editado'),
      jsonb_build_object('id', public._test_get('entrega_u3_id'), 'cliente_id', public._test_get('cliente_a_id'), 'incidencias', null::text),
      jsonb_build_object('cliente_id', public._test_get('cliente_a2_id'), 'incidencias', 'nueva')));
  select * into v from public.viajes where id = (public._test_get('viaje_u_id'))::uuid;
  select * into v_e1 from public.entregas where id = (public._test_get('entrega_u1_id'))::uuid;
  select * into v_e3 from public.entregas where id = (public._test_get('entrega_u3_id'))::uuid;
  select exists(select 1 from public.entregas where id = (public._test_get('entrega_u2_id'))::uuid) into v_e2_existe;
  select count(*), count(*) filter (where transportista_id = (public._test_get('tenant_a_id'))::uuid)
    into v_n, v_tids from public.entregas where viaje_id = (public._test_get('viaje_u_id'))::uuid;
  select count(*), coalesce(bool_and(e.cliente_id = (public._test_get('cliente_a2_id'))::uuid and e.incidencias = 'nueva'), false)
    into v_nuevas, v_nueva_ok
    from public.entregas e
   where e.viaje_id = (public._test_get('viaje_u_id'))::uuid
     and e.id not in ((public._test_get('entrega_u1_id'))::uuid, (public._test_get('entrega_u2_id'))::uuid, (public._test_get('entrega_u3_id'))::uuid);
  perform public._test_chk(
    '15.1 Sincronización: la entrega con id se actualiza, la que no viene se borra, la sin id se inserta (y los datos del viaje se reemplazan, null explícito incluido)',
    v.fecha = date '2026-04-02' and v.origen = 'Santa Fe II' and v.destino = 'Jujuy'
      and v.camion_id is null and v.km_inicial is null and v.km_final is null and v.km_recorridos = 321.5
      and v.observaciones is null and v.ingreso = 99
      and v.client_ref = (public._test_get('vref_u'))::uuid
      and v_e1.cliente_id = (public._test_get('cliente_a_id'))::uuid and v_e1.incidencias = 'uno editado'
      and v_e3.cliente_id = (public._test_get('cliente_a_id'))::uuid and v_e3.incidencias is null
      and not v_e2_existe and v_n = 3 and v_tids = 3 and v_nuevas = 1 and v_nueva_ok,
    format('viaje(%s/%s/%s km_rec=%s ingreso=%s) e1=%s/%s e3=%s/%s e2_existe=%s total=%s nuevas=%s',
      v.fecha, v.origen, v.destino, v.km_recorridos, v.ingreso, v_e1.cliente_id, v_e1.incidencias, v_e3.cliente_id, v_e3.incidencias,
      v_e2_existe, v_n, v_nuevas));
exception when others then
  perform public._test_chk(
    '15.1 Sincronización: la entrega con id se actualiza, la que no viene se borra, la sin id se inserta (y los datos del viaje se reemplazan, null explícito incluido)',
    false, sqlerrm);
end
$$;

-- No toca entregas de otros viajes del mismo tenant.
do $$
declare v_n_a int; v_viaje_vieja uuid; v_n_f int;
begin
  select count(*) into v_n_a from public.entregas where viaje_id = (public._test_get('viaje_a_id'))::uuid;
  select viaje_id into v_viaje_vieja from public.entregas where id = (public._test_get('entrega_a_id'))::uuid;
  select count(*) into v_n_f from public.entregas where viaje_id = (public._test_get('viaje_f_id'))::uuid;
  perform public._test_chk('15.2 Actualizar el viaje U no toca las entregas de otros viajes del mismo tenant (viaje del setup y viaje de 14.1)',
    v_n_a = (public._test_get('n_entregas_viaje_a'))::int
      and v_viaje_vieja = (public._test_get('viaje_a_id'))::uuid and v_n_f = 3,
    format('entregas del viaje del setup=%s (antes %s) entregas del viaje de 14.1=%s', v_n_a, public._test_get('n_entregas_viaje_a'), v_n_f));
end
$$;

-- Un id de entrega de OTRO viaje del mismo tenant no se mueve ni se borra: P0002.
do $$
declare v_state text; v_msg text; v_ids_antes uuid[]; v_ids_despues uuid[]; v_viaje_vieja uuid; v_destino text;
begin
  select array_agg(id order by id) into v_ids_antes from public.entregas where viaje_id = (public._test_get('viaje_u_id'))::uuid;
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('viaje_u_id'))::uuid, p_fecha => current_date, p_origen => 'X', p_destino => 'CAMBIO FALLIDO',
    p_camion_id => null, p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
    p_entregas => jsonb_build_array(
      jsonb_build_object('id', public._test_get('entrega_a_id'), 'cliente_id', public._test_get('cliente_a_id'))));
  perform public._test_chk('15.3 Un id de entrega de otro viaje del mismo tenant: falla con P0002 y no se mueve, ni se borra nada', false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  select array_agg(id order by id) into v_ids_despues from public.entregas where viaje_id = (public._test_get('viaje_u_id'))::uuid;
  select viaje_id into v_viaje_vieja from public.entregas where id = (public._test_get('entrega_a_id'))::uuid;
  select destino into v_destino from public.viajes where id = (public._test_get('viaje_u_id'))::uuid;
  perform public._test_chk('15.3 Un id de entrega de otro viaje del mismo tenant: falla con P0002 y no se mueve, ni se borra nada',
    v_state = 'P0002' and v_ids_antes = v_ids_despues and v_viaje_vieja = (public._test_get('viaje_a_id'))::uuid and v_destino = 'Jujuy',
    format('sqlstate=%s destino=%s :: %s', v_state, v_destino, v_msg));
end
$$;

-- Atomicidad: el viaje es válido pero una entrega nueva trae incidencias de 2001 caracteres.
do $$
declare v_state text; v_msg text; v_ids_antes uuid[]; v_ids_despues uuid[]; v_destino text; v_inc text;
begin
  select array_agg(id order by id) into v_ids_antes from public.entregas where viaje_id = (public._test_get('viaje_u_id'))::uuid;
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('viaje_u_id'))::uuid, p_fecha => current_date, p_origen => 'X', p_destino => 'CAMBIO FALLIDO',
    p_camion_id => null, p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
    p_entregas => jsonb_build_array(
      jsonb_build_object('id', public._test_get('entrega_u1_id'), 'cliente_id', public._test_get('cliente_a_id'), 'incidencias', 'tocada'),
      jsonb_build_object('cliente_id', public._test_get('cliente_a2_id'), 'incidencias', repeat('x', 2001))));
  perform public._test_chk('15.4 Atomicidad: una entrega nueva con incidencias de 2001 caracteres hace fallar todo (23514) y el viaje y las entregas quedan como estaban', false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  select array_agg(id order by id) into v_ids_despues from public.entregas where viaje_id = (public._test_get('viaje_u_id'))::uuid;
  select destino into v_destino from public.viajes where id = (public._test_get('viaje_u_id'))::uuid;
  select incidencias into v_inc from public.entregas where id = (public._test_get('entrega_u1_id'))::uuid;
  perform public._test_chk('15.4 Atomicidad: una entrega nueva con incidencias de 2001 caracteres hace fallar todo (23514) y el viaje y las entregas quedan como estaban',
    v_state = '23514' and v_msg like '%entregas_incidencias_chk%' and v_ids_antes = v_ids_despues
      and v_destino = 'Jujuy' and v_inc = 'uno editado',
    format('sqlstate=%s destino=%s incidencias_e1=%s :: %s', v_state, v_destino, v_inc, v_msg));
end
$$;

-- Un cliente de otro tenant: 23503 (mismo error que un cliente inexistente) y nada cambia.
do $$
declare v_state text; v_msg text; v_destino text; v_n int;
begin
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('viaje_u_id'))::uuid, p_fecha => current_date, p_origen => 'X', p_destino => 'CAMBIO FALLIDO',
    p_camion_id => null, p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
    p_entregas => jsonb_build_array(
      jsonb_build_object('id', public._test_get('entrega_u1_id'), 'cliente_id', public._test_get('cliente_b_id'))));
  perform public._test_chk('15.5 Cliente de otro tenant en una entrega existente: falla con 23503 (mismo error que en la creación) y nada cambia', false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  select destino into v_destino from public.viajes where id = (public._test_get('viaje_u_id'))::uuid;
  select count(*) into v_n from public.entregas where viaje_id = (public._test_get('viaje_u_id'))::uuid;
  perform public._test_chk('15.5 Cliente de otro tenant en una entrega existente: falla con 23503 (mismo error que en la creación) y nada cambia',
    (v_state || '|' || v_msg) = public._test_get('err_cliente_invalido') and v_destino = 'Jujuy' and v_n = 3,
    format('%s | destino=%s entregas=%s', v_state || '|' || v_msg, v_destino, v_n));
end
$$;

-- Parámetros inválidos: todos 22023.
do $$
declare
  v_viaje text := public._test_get('viaje_u_id');
  v_e1 text := public._test_get('entrega_u1_id');
  v_cli text := public._test_get('cliente_a_id');
  v_base text;
  v_sqls text[];
  v_res text[] := '{}';
  v_s text; v_ok boolean;
begin
  v_base := $q$select public.actualizar_viaje_con_entregas(p_viaje_id => %L::uuid, p_fecha => %s, p_origen => 'X', p_destino => 'Y',
    p_camion_id => null, p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
    p_entregas => %s)$q$;
  v_sqls := array[
    -- 1) ids repetidos
    format(v_base, v_viaje, 'current_date',
      format($q$jsonb_build_array(jsonb_build_object('id', %L, 'cliente_id', %L), jsonb_build_object('id', %L, 'cliente_id', %L))$q$, v_e1, v_cli, v_e1, v_cli)),
    -- 2) id que no es un uuid
    format(v_base, v_viaje, 'current_date',
      format($q$jsonb_build_array(jsonb_build_object('id', 'no-es-un-uuid', 'cliente_id', %L))$q$, v_cli)),
    -- 3) entregas nulo
    format(v_base, v_viaje, 'current_date', 'null::jsonb'),
    -- 4) entregas no es una lista
    format(v_base, v_viaje, 'current_date', $q$'{"cliente_id":"x"}'::jsonb$q$),
    -- 5) viaje_id nulo
    format(replace(v_base, '%L::uuid', '%s'), 'null::uuid', 'current_date', '''[]''::jsonb'),
    -- 6) fecha nula
    format(v_base, v_viaje, 'null::date', '''[]''::jsonb'),
    -- 7) 101 entregas
    format(v_base, v_viaje, 'current_date',
      format($q$(select jsonb_agg(jsonb_build_object('cliente_id', %L)) from generate_series(1, 101))$q$, v_cli))
  ];
  foreach v_s in array v_sqls loop
    v_res := v_res || public._test_sqlstate(v_s);
  end loop;
  select bool_and(r like '22023|%') into v_ok from unnest(v_res) as r;
  perform public._test_chk(
    '15.6 Parámetros inválidos (ids repetidos o mal formados, entregas nulo/objeto/101, viaje_id o fecha nulos): todos fallan con 22023',
    v_ok, array_to_string(v_res, E'\n'));
end
$$;

-- El viaje es inválido (km mezclados): falla y las entregas no se tocan.
do $$
declare v_state text; v_msg text; v_ids_antes uuid[]; v_ids_despues uuid[]; v_inc text;
begin
  select array_agg(id order by id) into v_ids_antes from public.entregas where viaje_id = (public._test_get('viaje_u_id'))::uuid;
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('viaje_u_id'))::uuid, p_fecha => current_date, p_origen => 'X', p_destino => 'Y',
    p_camion_id => null, p_km_inicial => 1, p_km_final => null, p_km_recorridos => 5, p_observaciones => null, p_ingreso => null,
    p_entregas => '[]'::jsonb);
  perform public._test_chk('15.7 Viaje con km mezclados: falla con 23514 viajes_chk_modo_km y las entregas no se tocan (la lista vacía no llegó a borrarlas)', false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  select array_agg(id order by id) into v_ids_despues from public.entregas where viaje_id = (public._test_get('viaje_u_id'))::uuid;
  perform public._test_chk('15.7 Viaje con km mezclados: falla con 23514 viajes_chk_modo_km y las entregas no se tocan (la lista vacía no llegó a borrarlas)',
    v_state = '23514' and v_msg like '%viajes_chk_modo_km%' and v_ids_antes = v_ids_despues and cardinality(v_ids_despues) = 3,
    format('sqlstate=%s entregas=%s :: %s', v_state, cardinality(v_ids_despues), v_msg));
end
$$;

-- Reemplazo completo: omitir un parámetro no borra datos en silencio, falla (42883).
do $$
declare v_res text; v_destino text;
begin
  v_res := public._test_sqlstate(format($q$select public.actualizar_viaje_con_entregas(
    p_viaje_id => %L::uuid, p_fecha => current_date, p_origen => 'X', p_destino => 'Y', p_camion_id => null,
    p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null,
    p_entregas => '[]'::jsonb)$q$, public._test_get('viaje_u_id')));  -- falta p_ingreso
  select destino into v_destino from public.viajes where id = (public._test_get('viaje_u_id'))::uuid;
  perform public._test_chk('15.8 Omitir un parámetro de la actualización falla (42883, función no encontrada) en vez de vaciar el campo en silencio',
    v_res like '42883|%' and v_destino = 'Jujuy', format('%s | destino=%s', v_res, v_destino));
end
$$;

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

-- B no puede actualizar el viaje de A, y el error es idéntico al de un viaje inexistente.
do $$
declare v_state text; v_msg text; v_state2 text; v_msg2 text;
begin
  begin
    perform public.actualizar_viaje_con_entregas(
      p_viaje_id => (public._test_get('viaje_u_id'))::uuid, p_fecha => current_date, p_origen => 'HACKEADO', p_destino => 'HACKEADO',
      p_camion_id => null, p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
      p_entregas => '[]'::jsonb);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  begin
    perform public.actualizar_viaje_con_entregas(
      p_viaje_id => gen_random_uuid(), p_fecha => current_date, p_origen => 'HACKEADO', p_destino => 'HACKEADO',
      p_camion_id => null, p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
      p_entregas => '[]'::jsonb);
  exception when others then
    get stacked diagnostics v_state2 = returned_sqlstate, v_msg2 = message_text;
  end;
  perform public._test_chk('15.9 B no puede actualizar el viaje de A: P0002 "No se encontró el viaje", idéntico al error de un viaje inexistente (sin oráculo)',
    v_state = 'P0002' and v_msg = 'No se encontró el viaje' and v_state = v_state2 and v_msg = v_msg2,
    format('viaje de A: %s|%s | inexistente: %s|%s', v_state, v_msg, v_state2, v_msg2));
end
$$;

-- B manda el id de una entrega de A dentro de SU PROPIO viaje: P0002, igual que un id inexistente.
do $$
declare v_state text; v_msg text; v_state2 text; v_msg2 text; v_destino text;
begin
  begin
    perform public.actualizar_viaje_con_entregas(
      p_viaje_id => (public._test_get('viaje_b_id'))::uuid, p_fecha => current_date, p_origen => 'X', p_destino => 'CAMBIO FALLIDO',
      p_camion_id => null, p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
      p_entregas => jsonb_build_array(jsonb_build_object('id', public._test_get('entrega_u1_id'), 'cliente_id', public._test_get('cliente_b_id'))));
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  begin
    perform public.actualizar_viaje_con_entregas(
      p_viaje_id => (public._test_get('viaje_b_id'))::uuid, p_fecha => current_date, p_origen => 'X', p_destino => 'CAMBIO FALLIDO',
      p_camion_id => null, p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
      p_entregas => jsonb_build_array(jsonb_build_object('id', gen_random_uuid()::text, 'cliente_id', public._test_get('cliente_b_id'))));
  exception when others then
    get stacked diagnostics v_state2 = returned_sqlstate, v_msg2 = message_text;
  end;
  select destino into v_destino from public.viajes where id = (public._test_get('viaje_b_id'))::uuid;
  perform public._test_chk('15.10 B manda el id de una entrega de A en su propio viaje: P0002, idéntico al de un id inexistente, y su viaje no cambia',
    v_state = 'P0002' and v_state = v_state2 and v_msg = v_msg2 and v_destino <> 'CAMBIO FALLIDO',
    format('entrega de A: %s|%s | inexistente: %s|%s | destino=%s', v_state, v_msg, v_state2, v_msg2, v_destino));
end
$$;

-- Camino feliz de B sobre su propio viaje (la función no lo "castiga" por existir A).
do $$
declare v_n int; v_tid uuid; v_inc text;
begin
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('viaje_b_id'))::uuid, p_fecha => date '2026-05-01', p_origen => 'Santa Fe', p_destino => 'Buenos Aires',
    p_camion_id => (public._test_get('camion_b_id'))::uuid, p_km_inicial => null, p_km_final => null, p_km_recorridos => 480,
    p_observaciones => null, p_ingreso => null,
    p_entregas => jsonb_build_array(jsonb_build_object('cliente_id', public._test_get('cliente_b_id'), 'incidencias', 'de B')));
  select count(*), min(transportista_id::text)::uuid, min(incidencias)
    into v_n, v_tid, v_inc from public.entregas where viaje_id = (public._test_get('viaje_b_id'))::uuid;
  perform public._test_chk('15.11 B actualiza su propio viaje y agrega una entrega: queda en el tenant de B',
    v_n = 1 and v_tid = (public._test_get('tenant_b_id'))::uuid and v_inc = 'de B',
    format('entregas=%s tenant=%s incidencias=%s', v_n, v_tid, v_inc));
exception when others then
  perform public._test_chk('15.11 B actualiza su propio viaje y agrega una entrega: queda en el tenant de B', false, sqlerrm);
end
$$;

reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

-- Lista vacía: se borran todas las entregas, el viaje y su client_ref siguen.
do $$
declare v_n int; v public.viajes%rowtype;
begin
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('viaje_u_id'))::uuid, p_fecha => date '2026-04-02', p_origen => 'Santa Fe II', p_destino => 'Jujuy',
    p_camion_id => null, p_km_inicial => null, p_km_final => null, p_km_recorridos => 321.5, p_observaciones => null, p_ingreso => 99,
    p_entregas => '[]'::jsonb);
  select count(*) into v_n from public.entregas where viaje_id = (public._test_get('viaje_u_id'))::uuid;
  select * into v from public.viajes where id = (public._test_get('viaje_u_id'))::uuid;
  perform public._test_chk('15.12 Con una lista vacía se borran todas las entregas del viaje; el viaje y su client_ref siguen',
    v_n = 0 and v.id is not null and v.client_ref = (public._test_get('vref_u'))::uuid and v.destino = 'Jujuy',
    format('entregas=%s destino=%s', v_n, v.destino));
exception when others then
  perform public._test_chk('15.12 Con una lista vacía se borran todas las entregas del viaje; el viaje y su client_ref siguen', false, sqlerrm);
end
$$;

-- FK: borrar un viaje (DELETE directo) arrastra sus entregas (CASCADE) y no toca las de otros viajes.
do $$
declare v_antes int; v_despues int; v_otra boolean;
begin
  select count(*) into v_antes from public.entregas where viaje_id = (public._test_get('viaje_f_id'))::uuid;
  delete from public.viajes where id = (public._test_get('viaje_f_id'))::uuid;
  select count(*) into v_despues from public.entregas where viaje_id = (public._test_get('viaje_f_id'))::uuid;
  select exists(select 1 from public.entregas where id = (public._test_get('entrega_a_id'))::uuid) into v_otra;
  perform public._test_chk('15.13 Borrar el viaje de 14.1 borra en cascada sus 3 entregas y no toca la entrega de otro viaje',
    v_antes = 3 and v_despues = 0 and v_otra, format('entregas antes=%s despues=%s otra_entrega_existe=%s', v_antes, v_despues, v_otra));
exception when others then
  perform public._test_chk('15.13 Borrar el viaje de 14.1 borra en cascada sus 3 entregas y no toca la entrega de otro viaje', false, sqlerrm);
end
$$;

-- FK: un gasto vinculado impide borrar el viaje (RESTRICT) y el viaje y sus entregas siguen.
do $$
declare v_state text; v_msg text; v_viaje boolean; v_n int;
begin
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('viaje_u_id'))::uuid, p_fecha => date '2026-04-02', p_origen => 'Santa Fe II', p_destino => 'Jujuy',
    p_camion_id => null, p_km_inicial => null, p_km_final => null, p_km_recorridos => 321.5, p_observaciones => null, p_ingreso => 99,
    p_entregas => jsonb_build_array(jsonb_build_object('cliente_id', public._test_get('cliente_a_id'), 'incidencias', 'queda')));
  insert into public.gastos (categoria_id, monto, viaje_id)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 500, (public._test_get('viaje_u_id'))::uuid);
  begin
    delete from public.viajes where id = (public._test_get('viaje_u_id'))::uuid;
    perform public._test_chk('15.14 Un gasto vinculado impide borrar el viaje (23503, RESTRICT de gastos_viaje_fk): el viaje y sus entregas siguen', false, 'no lanzó excepción');
    return;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  select exists(select 1 from public.viajes where id = (public._test_get('viaje_u_id'))::uuid) into v_viaje;
  select count(*) into v_n from public.entregas where viaje_id = (public._test_get('viaje_u_id'))::uuid;
  perform public._test_chk('15.14 Un gasto vinculado impide borrar el viaje (23503, RESTRICT de gastos_viaje_fk): el viaje y sus entregas siguen',
    v_state = '23503' and v_msg like '%gastos_viaje_fk%' and v_viaje and v_n = 1,
    format('sqlstate=%s viaje_existe=%s entregas=%s :: %s', v_state, v_viaje, v_n, v_msg));
exception when others then
  perform public._test_chk('15.14 Un gasto vinculado impide borrar el viaje (23503, RESTRICT de gastos_viaje_fk): el viaje y sus entregas siguen', false, sqlerrm);
end
$$;

reset role;

-- Como postgres: integridad general tras todo lo anterior.
do $$
declare v_cruzadas int; v_huerfanas int; v_destino_u text; v_destino_b text;
begin
  -- Ninguna entrega engancha un viaje de otro tenant ni un cliente de otro tenant.
  select count(*) into v_cruzadas
    from public.entregas e
    join public.viajes v on v.id = e.viaje_id
    join public.clientes c on c.id = e.cliente_id
   where e.transportista_id <> v.transportista_id or e.transportista_id <> c.transportista_id;
  select count(*) into v_huerfanas
    from public.entregas e where not exists (select 1 from public.viajes v where v.id = e.viaje_id);
  select destino into v_destino_u from public.viajes where id = (public._test_get('viaje_u_id'))::uuid;
  select destino into v_destino_b from public.viajes where id = (public._test_get('viaje_b_id'))::uuid;
  perform public._test_chk(
    '15.15 Como postgres: ninguna entrega cruza tenants (viaje o cliente), no hay huérfanas, y los viajes de A y de B solo tienen sus propios cambios',
    v_cruzadas = 0 and v_huerfanas = 0 and v_destino_u = 'Jujuy' and v_destino_b = 'Buenos Aires',
    format('cruzadas=%s huerfanas=%s destino_u=%s destino_b=%s', v_cruzadas, v_huerfanas, v_destino_u, v_destino_b));
end
$$;

-- ---------------------------------------------------------------------
-- 16) Vínculo gasto <-> viaje (Etapa 3, sin migración)
-- ---------------------------------------------------------------------
-- La Etapa 3 no agrega nada a la base: usa lo que ya existe desde 001 a 003
-- (gastos.viaje_id opcional, la FK compuesta gastos_viaje_fk
-- (transportista_id, viaje_id) -> viajes (transportista_id, id) con ON DELETE
-- RESTRICT, el índice gastos_transportista_viaje_idx y la policy por tenant de
-- gastos y viajes). El front va a: (a) vincular, cambiar y desvincular el
-- viaje de un gasto con un UPDATE de gastos.viaje_id; (b) listar los gastos de
-- un viaje (select ... where viaje_id = X) y embeber el viaje de cada gasto
-- (gastos -> viajes(origen, destino)); (c) borrar un viaje con gastos en dos
-- pasos idempotentes: "update gastos set viaje_id = null where viaje_id = X" y
-- después "delete from viajes where id = X" (las entregas se borran en
-- cascada; los gastos se conservan sin viaje). Esta sección prueba eso.
--
-- Datos propios (se crean acá; de las secciones anteriores solo se usan los
-- tenants y usuarios del setup y las categorías globales):
--   A: un cliente; viajes V1 a V5; gastos G1 y GC (sin viaje), GT (testigo,
--      en V1), G31/G32/G33 (en V3, con datos distintos: un peaje con método de
--      pago, un combustible con litros/odómetro/tanque lleno y un gasto con
--      client_ref) y G41 (en V4). V3 tiene 2 entregas, 1 devolución y 3
--      gastos; V4, 2 entregas y 1 gasto; V5, 1 entrega y ningún gasto.
--   B: un viaje VB con un gasto GB vinculado.
-- El INSERT de un gasto de B apuntando a un viaje de A ya lo cubre el caso 3.5
-- (no se repite). Acá se prueba el UPDATE, que es lo que va a usar el front.
--
-- Dos advertencias sobre estas pruebas:
-- * SQLSTATE de ON DELETE RESTRICT: en PostgreSQL 17 (la versión de Supabase
--   hoy) un DELETE que viola un RESTRICT da 23503 (foreign_key_violation), el
--   mismo código que una referencia inválida; en PostgreSQL 18 (p.ej. PGlite)
--   da 23001 (restrict_violation). El caso 15.14 y el 16.14 esperan 23503: si
--   Supabase sube a PostgreSQL 18 van a fallar a propósito (con el SQLSTATE
--   nuevo en el detalle) y habrá que mapear también 23001 en el front.
-- * La carrera del caso 16.14 se simula en orden (un gasto nuevo aparece entre
--   los dos pasos). Acá hay una sola conexión: no se puede reproducir el
--   solapamiento real de dos transacciones, que resuelve Postgres con locks de
--   fila (el INSERT del gasto toma FOR KEY SHARE sobre el viaje y el DELETE
--   necesita FOR UPDATE, así que se serializan y no puede quedar un gasto
--   apuntando a un viaje borrado).

-- Datos propios de A.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  v_peajes uuid := (public._test_get('categoria_global_peajes_id'))::uuid;
  v_comb uuid := (public._test_get('categoria_global_combustible_id'))::uuid;
  v_cli uuid; v_id uuid;
  v1 uuid; v2 uuid; v3 uuid; v4 uuid; v5 uuid;
begin
  insert into public.clientes (nombre) values ('Cliente A (sección 16)') returning id into v_cli;
  perform public._test_set('s16_cliente_a', v_cli::text);

  insert into public.viajes (origen, destino) values ('Origen V1', 'Destino V1') returning id into v1;
  insert into public.viajes (origen, destino) values ('Origen V2', 'Destino V2') returning id into v2;
  insert into public.viajes (origen, destino) values ('Origen V3', 'Destino V3') returning id into v3;
  insert into public.viajes (origen, destino) values ('Origen V4', 'Destino V4') returning id into v4;
  insert into public.viajes (origen, destino) values ('Origen V5', 'Destino V5') returning id into v5;
  perform public._test_set('s16_v1', v1::text);
  perform public._test_set('s16_v2', v2::text);
  perform public._test_set('s16_v3', v3::text);
  perform public._test_set('s16_v4', v4::text);
  perform public._test_set('s16_v5', v5::text);

  insert into public.entregas (viaje_id, cliente_id)
    values (v3, v_cli), (v3, v_cli), (v4, v_cli), (v4, v_cli), (v5, v_cli);
  insert into public.devoluciones (viaje_id, cliente_id, motivo) values (v3, v_cli, 'otro');

  -- Sin viaje: G1 (se vincula y se mueve en 16.2 y 16.3) y GC (la usa el chofer en 16.16).
  insert into public.gastos (categoria_id, monto, descripcion)
    values (v_peajes, 1000, 'G1 sin viaje') returning id into v_id;
  perform public._test_set('s16_g1', v_id::text);
  insert into public.gastos (categoria_id, monto, descripcion)
    values (v_peajes, 80, 'GC sin viaje') returning id into v_id;
  perform public._test_set('s16_gc', v_id::text);

  -- Testigo: vinculado a V1 durante toda la sección; no tiene que moverse nunca.
  insert into public.gastos (categoria_id, monto, viaje_id)
    values (v_peajes, 300, v1) returning id into v_id;
  perform public._test_set('s16_gt', v_id::text);

  -- Los 3 gastos de V3, con columnas distintas entre sí para poder comprobar que desvincular no toca nada más.
  insert into public.gastos (categoria_id, monto, viaje_id, descripcion, metodo_pago, fecha)
    values (v_peajes, 1000.50, v3, 'Peaje autopista', 'efectivo', date '2026-06-01') returning id into v_id;
  perform public._test_set('s16_g31', v_id::text);
  insert into public.gastos (categoria_id, monto, viaje_id, litros, precio_por_litro, km_odometro, tanque_lleno)
    values (v_comb, 60600, v3, 50.5, 1200, 123456.7, true) returning id into v_id;
  perform public._test_set('s16_g32', v_id::text);
  insert into public.gastos (categoria_id, monto, viaje_id, client_ref)
    values (v_peajes, 250.25, v3, 'ffffffff-0000-4000-8000-000000000001') returning id into v_id;
  perform public._test_set('s16_g33', v_id::text);

  -- El gasto de V4 (el viaje de la carrera de 16.14 y 16.15).
  insert into public.gastos (categoria_id, monto, viaje_id)
    values (v_peajes, 700, v4) returning id into v_id;
  perform public._test_set('s16_g41', v_id::text);
exception when others then
  perform public._test_set('s16_error_setup_a', sqlerrm);
end
$$;

reset role;

-- Datos propios de B.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_vb uuid; v_gb uuid;
begin
  insert into public.viajes (origen, destino) values ('Origen VB', 'Destino VB') returning id into v_vb;
  insert into public.gastos (categoria_id, monto)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 400) returning id into v_gb;
  perform public._test_set('s16_vb', v_vb::text);
  perform public._test_set('s16_gb', v_gb::text);
  -- Control positivo del lado de B: vincula su propio gasto a su propio viaje (queda verificado en 16.0).
  update public.gastos set viaje_id = v_vb where id = v_gb;
exception when others then
  perform public._test_set('s16_error_setup_b', sqlerrm);
end
$$;

reset role;

-- Como postgres: los datos de la sección quedaron como se describe arriba.
do $$
declare
  c_caso constant text := '16.0 setup: A y B crearon sin excepciones sus viajes, entregas, devolución y gastos de la sección, y los vínculos quedaron como se esperaba';
  v_ta uuid := (public._test_get('tenant_a_id'))::uuid;
  v_tb uuid := (public._test_get('tenant_b_id'))::uuid;
  v1 uuid := (public._test_get('s16_v1'))::uuid;
  v2 uuid := (public._test_get('s16_v2'))::uuid;
  v3 uuid := (public._test_get('s16_v3'))::uuid;
  v4 uuid := (public._test_get('s16_v4'))::uuid;
  v5 uuid := (public._test_get('s16_v5'))::uuid;
  vb uuid := (public._test_get('s16_vb'))::uuid;
  g1 uuid := (public._test_get('s16_g1'))::uuid;
  gc uuid := (public._test_get('s16_gc'))::uuid;
  gt uuid := (public._test_get('s16_gt'))::uuid;
  g31 uuid := (public._test_get('s16_g31'))::uuid;
  g32 uuid := (public._test_get('s16_g32'))::uuid;
  g33 uuid := (public._test_get('s16_g33'))::uuid;
  g41 uuid := (public._test_get('s16_g41'))::uuid;
  gb uuid := (public._test_get('s16_gb'))::uuid;
  v_viajes_a int; v_viaje_b int; v_e3 int; v_e4 int; v_e5 int; v_d3 int;
  v_g1 int; v_gc int; v_gt int; v_g3 int; v_g41 int; v_gb int;
begin
  select count(*) into v_viajes_a from public.viajes where transportista_id = v_ta and id in (v1, v2, v3, v4, v5);
  select count(*) into v_viaje_b from public.viajes where transportista_id = v_tb and id = vb;
  select count(*) into v_e3 from public.entregas where transportista_id = v_ta and viaje_id = v3;
  select count(*) into v_e4 from public.entregas where transportista_id = v_ta and viaje_id = v4;
  select count(*) into v_e5 from public.entregas where transportista_id = v_ta and viaje_id = v5;
  select count(*) into v_d3 from public.devoluciones where transportista_id = v_ta and viaje_id = v3;
  select count(*) filter (where id = g1 and viaje_id is null and transportista_id = v_ta),
         count(*) filter (where id = gc and viaje_id is null and transportista_id = v_ta),
         count(*) filter (where id = gt and viaje_id = v1 and transportista_id = v_ta),
         count(*) filter (where id in (g31, g32, g33) and viaje_id = v3 and transportista_id = v_ta),
         count(*) filter (where id = g41 and viaje_id = v4 and transportista_id = v_ta),
         count(*) filter (where id = gb and viaje_id = vb and transportista_id = v_tb)
    into v_g1, v_gc, v_gt, v_g3, v_g41, v_gb
    from public.gastos
   where id in (g1, gc, gt, g31, g32, g33, g41, gb);

  perform public._test_chk(c_caso,
    public._test_get('s16_error_setup_a') is null and public._test_get('s16_error_setup_b') is null
      and v_viajes_a = 5 and v_viaje_b = 1 and v_e3 = 2 and v_e4 = 2 and v_e5 = 1 and v_d3 = 1
      and v_g1 = 1 and v_gc = 1 and v_gt = 1 and v_g3 = 3 and v_g41 = 1 and v_gb = 1,
    format('error_a=%s error_b=%s viajes_a=%s viaje_b=%s entregas(v3/v4/v5)=%s/%s/%s devoluciones_v3=%s gastos(g1/gc/gt/g3x/g41/gb)=%s/%s/%s/%s/%s/%s',
      public._test_get('s16_error_setup_a'), public._test_get('s16_error_setup_b'),
      v_viajes_a, v_viaje_b, v_e3, v_e4, v_e5, v_d3, v_g1, v_gc, v_gt, v_g3, v_g41, v_gb));
end
$$;

-- Como postgres: las piezas que usa la Etapa 3 existen tal cual se espera (sin migración).
do $$
declare
  c_caso constant text := '16.1 Sin migración: gastos_viaje_fk es una FK compuesta (transportista_id, viaje_id) -> viajes (transportista_id, id) ON DELETE RESTRICT, existe gastos_transportista_viaje_idx, y gastos y viajes tienen RLS con UNA sola policy (ALL, por tenant)';
  v_fk boolean; v_idx boolean; v_rls int; v_pol_total int; v_pol_ok int;
begin
  select exists (
    select 1
      from pg_constraint c
     where c.conname = 'gastos_viaje_fk'
       and c.contype = 'f'
       and c.conrelid = 'public.gastos'::regclass
       and c.confrelid = 'public.viajes'::regclass
       and c.confdeltype = 'r'
       and c.confmatchtype = 's'
       and (select array_agg(a.attname::text order by k.ord)
              from unnest(c.conkey) with ordinality as k(attnum, ord)
              join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum)
           = array['transportista_id', 'viaje_id']
       and (select array_agg(a.attname::text order by k.ord)
              from unnest(c.confkey) with ordinality as k(attnum, ord)
              join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum)
           = array['transportista_id', 'id']
  ) into v_fk;

  select exists (
    select 1 from pg_indexes
     where schemaname = 'public' and tablename = 'gastos'
       and indexname = 'gastos_transportista_viaje_idx'
       and indexdef like '%(transportista_id, viaje_id)%'
  ) into v_idx;

  select count(*) into v_rls
    from pg_class
   where oid in ('public.gastos'::regclass, 'public.viajes'::regclass) and relrowsecurity;

  select count(*), count(*) filter (
           where cmd = 'ALL' and roles = '{authenticated}'::name[]
             and qual like '%get_mi_transportista_id%' and with_check like '%get_mi_transportista_id%')
    into v_pol_total, v_pol_ok
    from pg_policies
   where schemaname = 'public' and tablename in ('gastos', 'viajes');

  perform public._test_chk(c_caso,
    v_fk and v_idx and v_rls = 2 and v_pol_total = 2 and v_pol_ok = 2,
    format('fk=%s indice=%s tablas_con_rls=%s policies=%s (de las cuales ALL/tenant=%s)', v_fk, v_idx, v_rls, v_pol_total, v_pol_ok));
end
$$;

-- A: vincular, cambiar y desvincular con UPDATE; listar y embeber.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '16.2 A vincula un gasto propio a un viaje propio con UPDATE de viaje_id: queda el viaje_id y no cambia ni el tenant, ni el monto, ni la categoría';
  v_rows int; v_viaje uuid; v_tid uuid; v_monto numeric; v_cat uuid;
begin
  update public.gastos set viaje_id = (public._test_get('s16_v1'))::uuid
   where id = (public._test_get('s16_g1'))::uuid;
  get diagnostics v_rows = row_count;
  select viaje_id, transportista_id, monto, categoria_id into v_viaje, v_tid, v_monto, v_cat
    from public.gastos where id = (public._test_get('s16_g1'))::uuid;
  perform public._test_chk(c_caso,
    v_rows = 1 and v_viaje = (public._test_get('s16_v1'))::uuid
      and v_tid = (public._test_get('tenant_a_id'))::uuid and v_monto = 1000
      and v_cat = (public._test_get('categoria_global_peajes_id'))::uuid,
    format('filas=%s viaje=%s tenant=%s monto=%s categoria=%s', v_rows, v_viaje, v_tid, v_monto, v_cat));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '16.3 A cambia el gasto a otro viaje propio y después lo desvincula (viaje_id = null): ambos UPDATE funcionan y el gasto queda sin viaje, con el mismo monto';
  v_rows1 int; v_viaje1 uuid; v_rows2 int; v_viaje2 uuid; v_monto numeric;
begin
  update public.gastos set viaje_id = (public._test_get('s16_v2'))::uuid
   where id = (public._test_get('s16_g1'))::uuid;
  get diagnostics v_rows1 = row_count;
  select viaje_id into v_viaje1 from public.gastos where id = (public._test_get('s16_g1'))::uuid;

  update public.gastos set viaje_id = null
   where id = (public._test_get('s16_g1'))::uuid;
  get diagnostics v_rows2 = row_count;
  select viaje_id, monto into v_viaje2, v_monto
    from public.gastos where id = (public._test_get('s16_g1'))::uuid;

  perform public._test_chk(c_caso,
    v_rows1 = 1 and v_viaje1 = (public._test_get('s16_v2'))::uuid
      and v_rows2 = 1 and v_viaje2 is null and v_monto = 1000,
    format('cambio: filas=%s viaje=%s | desvincular: filas=%s viaje=%s monto=%s', v_rows1, v_viaje1, v_rows2, v_viaje2, v_monto));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- El "embed" de PostgREST (gastos -> viajes(origen, destino) por la FK compuesta)
-- se arma como un LEFT JOIN por (transportista_id, viaje_id): se reproduce acá.
do $$
declare
  c_caso constant text := '16.4 A lista los gastos de su viaje (where viaje_id = X) y ve exactamente los 3 de V3; el embed gastos -> viajes(origen, destino) trae el viaje correcto y vacío para un gasto sin viaje';
  v_ids uuid[]; v_n int; v_suma numeric; v_o1 text; v_d1 text; v_o2 text; v_d2 text;
begin
  select array_agg(id order by id), count(*), sum(monto) into v_ids, v_n, v_suma
    from public.gastos where viaje_id = (public._test_get('s16_v3'))::uuid;

  select v.origen, v.destino into v_o1, v_d1
    from public.gastos g
    left join public.viajes v on v.transportista_id = g.transportista_id and v.id = g.viaje_id
   where g.id = (public._test_get('s16_g31'))::uuid;
  select v.origen, v.destino into v_o2, v_d2
    from public.gastos g
    left join public.viajes v on v.transportista_id = g.transportista_id and v.id = g.viaje_id
   where g.id = (public._test_get('s16_g1'))::uuid;   -- G1 quedó sin viaje en 16.3

  perform public._test_chk(c_caso,
    v_n = 3
      and v_ids = (select array_agg(x order by x)
                     from unnest(array[(public._test_get('s16_g31'))::uuid, (public._test_get('s16_g32'))::uuid,
                                       (public._test_get('s16_g33'))::uuid]) as x)
      and v_suma = 61850.75
      and v_o1 = 'Origen V3' and v_d1 = 'Destino V3' and v_o2 is null and v_d2 is null,
    format('gastos de V3=%s suma=%s | embed de G31=%s -> %s | embed de G1 (sin viaje)=%s -> %s', v_n, v_suma, v_o1, v_d1, v_o2, v_d2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- B intenta engancharse a los viajes de A.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '16.5 B no puede apuntar con UPDATE un gasto PROPIO a un viaje de A: falla con 23503 (gastos_viaje_fk) y el gasto sigue vinculado a su viaje y en el tenant de B';
  v_state text; v_msg text; v_viaje uuid; v_tid uuid;
begin
  begin
    update public.gastos set viaje_id = (public._test_get('s16_v3'))::uuid
     where id = (public._test_get('s16_gb'))::uuid;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  select viaje_id, transportista_id into v_viaje, v_tid
    from public.gastos where id = (public._test_get('s16_gb'))::uuid;
  perform public._test_chk(c_caso,
    v_state = '23503' and v_msg like '%gastos_viaje_fk%'
      and v_viaje = (public._test_get('s16_vb'))::uuid and v_tid = (public._test_get('tenant_b_id'))::uuid,
    format('sqlstate=%s viaje_del_gasto=%s tenant=%s :: %s', v_state, v_viaje, v_tid, v_msg));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Sin oráculo de existencia: el error es el mismo para el viaje de A que para un viaje que no existe.
do $$
declare
  c_caso constant text := '16.6 El error de B al apuntar a un viaje de A es idéntico al de apuntar a un viaje inexistente (mismo SQLSTATE y mismo mensaje: no sirve de oráculo de existencia)';
  v_s1 text; v_m1 text; v_s2 text; v_m2 text;
begin
  begin
    update public.gastos set viaje_id = (public._test_get('s16_v3'))::uuid
     where id = (public._test_get('s16_gb'))::uuid;
  exception when others then
    get stacked diagnostics v_s1 = returned_sqlstate, v_m1 = message_text;
  end;
  begin
    update public.gastos set viaje_id = gen_random_uuid()
     where id = (public._test_get('s16_gb'))::uuid;
  exception when others then
    get stacked diagnostics v_s2 = returned_sqlstate, v_m2 = message_text;
  end;
  perform public._test_chk(c_caso,
    v_s1 is not null and v_s1 = v_s2 and v_m1 = v_m2,
    format('viaje de A: %s|%s | viaje inexistente: %s|%s', v_s1, v_m1, v_s2, v_m2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Un PATCH armado a mano que también manda transportista_id (mudar el gasto al tenant de A para engancharlo a su viaje).
do $$
declare
  c_caso constant text := '16.7 B no puede mudar un gasto propio al tenant de A (UPDATE de transportista_id y viaje_id de A): falla con 42501 y el gasto queda en B, con su viaje';
  v_state text; v_msg text; v_viaje uuid; v_tid uuid;
begin
  update public.gastos
     set transportista_id = (public._test_get('tenant_a_id'))::uuid,
         viaje_id = (public._test_get('s16_v3'))::uuid
   where id = (public._test_get('s16_gb'))::uuid;
  perform public._test_chk(c_caso, false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  select viaje_id, transportista_id into v_viaje, v_tid
    from public.gastos where id = (public._test_get('s16_gb'))::uuid;
  perform public._test_chk(c_caso,
    v_state = '42501' and v_msg like 'No se puede cambiar el transportista_id%'
      and v_viaje = (public._test_get('s16_vb'))::uuid and v_tid = (public._test_get('tenant_b_id'))::uuid,
    format('sqlstate=%s viaje_del_gasto=%s tenant=%s :: %s', v_state, v_viaje, v_tid, v_msg));
end
$$;

do $$
declare
  c_caso constant text := '16.8 B no ve los gastos de A al filtrar por el viaje_id de A (ni sumando transportista_id = A, ni con cualquiera de los viajes de A): 0 filas, aun sabiendo el id';
  v_n1 int; v_n2 int; v_n3 int; v_suma numeric;
begin
  select count(*), sum(monto) into v_n1, v_suma
    from public.gastos where viaje_id = (public._test_get('s16_v3'))::uuid;
  select count(*) into v_n2
    from public.gastos
   where viaje_id = (public._test_get('s16_v3'))::uuid
     and transportista_id = (public._test_get('tenant_a_id'))::uuid;
  select count(*) into v_n3
    from public.gastos
   where viaje_id in ((public._test_get('s16_v1'))::uuid, (public._test_get('s16_v2'))::uuid,
                      (public._test_get('s16_v3'))::uuid, (public._test_get('s16_v4'))::uuid,
                      (public._test_get('s16_v5'))::uuid);
  perform public._test_chk(c_caso,
    v_n1 = 0 and v_suma is null and v_n2 = 0 and v_n3 = 0,
    format('por viaje_id de A=%s (suma=%s) | con transportista_id de A=%s | por cualquier viaje de A=%s', v_n1, v_suma, v_n2, v_n3));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '16.9 El borrado en dos pasos hecho por B sobre un viaje de A (desvincular masivo y DELETE) afecta 0 filas en cada paso y no da error';
  v_r1 int; v_r2 int;
begin
  update public.gastos set viaje_id = null where viaje_id = (public._test_get('s16_v3'))::uuid;
  get diagnostics v_r1 = row_count;
  delete from public.viajes where id = (public._test_get('s16_v3'))::uuid;
  get diagnostics v_r2 = row_count;
  perform public._test_chk(c_caso, v_r1 = 0 and v_r2 = 0,
    format('desvincular afectó %s fila(s); DELETE afectó %s', v_r1, v_r2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Como postgres: nada de A ni de B cambió por los intentos de B.
do $$
declare
  c_caso constant text := '16.10 Como postgres, tras los intentos de B: V3 de A conserva sus 3 gastos vinculados, sus 2 entregas y su devolución, y el gasto y el viaje de B siguen como estaban';
  v_ids uuid[]; v_viaje_a boolean; v_e3 int; v_d3 int; v_gb_viaje uuid; v_gb_tid uuid; v_viaje_b boolean;
begin
  select array_agg(id order by id) into v_ids from public.gastos where viaje_id = (public._test_get('s16_v3'))::uuid;
  select exists(select 1 from public.viajes where id = (public._test_get('s16_v3'))::uuid) into v_viaje_a;
  select count(*) into v_e3 from public.entregas where viaje_id = (public._test_get('s16_v3'))::uuid;
  select count(*) into v_d3 from public.devoluciones where viaje_id = (public._test_get('s16_v3'))::uuid;
  select viaje_id, transportista_id into v_gb_viaje, v_gb_tid from public.gastos where id = (public._test_get('s16_gb'))::uuid;
  select exists(select 1 from public.viajes
                 where id = (public._test_get('s16_vb'))::uuid and transportista_id = (public._test_get('tenant_b_id'))::uuid)
    into v_viaje_b;
  perform public._test_chk(c_caso,
    v_ids = (select array_agg(x order by x)
               from unnest(array[(public._test_get('s16_g31'))::uuid, (public._test_get('s16_g32'))::uuid,
                                 (public._test_get('s16_g33'))::uuid]) as x)
      and v_viaje_a and v_e3 = 2 and v_d3 = 1
      and v_gb_viaje = (public._test_get('s16_vb'))::uuid and v_gb_tid = (public._test_get('tenant_b_id'))::uuid and v_viaje_b,
    format('gastos de V3=%s viaje_existe=%s entregas=%s devoluciones=%s | GB: viaje=%s tenant=%s viaje_de_B_existe=%s',
      coalesce(cardinality(v_ids), 0), v_viaje_a, v_e3, v_d3, v_gb_viaje, v_gb_tid, v_viaje_b));
end
$$;

-- A: borrado en dos pasos, idempotencia y carrera.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '16.11 A borra en dos pasos un viaje propio con 3 gastos, 2 entregas y 1 devolución: el viaje, sus entregas y su devolución desaparecen y los 3 gastos siguen, con viaje_id null y sin otros cambios';
  v1 uuid := (public._test_get('s16_v1'))::uuid;
  v3 uuid := (public._test_get('s16_v3'))::uuid;
  v4 uuid := (public._test_get('s16_v4'))::uuid;
  v_ids uuid[] := array[(public._test_get('s16_g31'))::uuid, (public._test_get('s16_g32'))::uuid, (public._test_get('s16_g33'))::uuid];
  v_antes jsonb; v_despues jsonb;
  v_total_antes int; v_total_despues int;
  v_r1 int; v_r2 int;
  v_viaje boolean; v_ent int; v_dev int; v_existen int; v_sin_viaje int;
  v_gt uuid; v_v1 boolean; v_e4 int;
begin
  select count(*) into v_total_antes from public.gastos;
  select jsonb_agg(to_jsonb(g) - 'viaje_id' - 'updated_at' order by g.id) into v_antes
    from public.gastos g where g.id = any (v_ids);

  -- Paso 1: desvincular. Paso 2: borrar el viaje.
  update public.gastos set viaje_id = null where viaje_id = v3;
  get diagnostics v_r1 = row_count;
  delete from public.viajes where id = v3;
  get diagnostics v_r2 = row_count;

  select exists(select 1 from public.viajes where id = v3) into v_viaje;
  select count(*) into v_ent from public.entregas where viaje_id = v3;
  select count(*) into v_dev from public.devoluciones where viaje_id = v3;
  select count(*), count(*) filter (where viaje_id is null) into v_existen, v_sin_viaje
    from public.gastos where id = any (v_ids);
  select jsonb_agg(to_jsonb(g) - 'viaje_id' - 'updated_at' order by g.id) into v_despues
    from public.gastos g where g.id = any (v_ids);
  select count(*) into v_total_despues from public.gastos;
  -- Testigos: el gasto de otro viaje sigue donde estaba y las entregas de otro viaje no se tocaron.
  select viaje_id into v_gt from public.gastos where id = (public._test_get('s16_gt'))::uuid;
  select exists(select 1 from public.viajes where id = v1) into v_v1;
  select count(*) into v_e4 from public.entregas where viaje_id = v4;

  perform public._test_chk(c_caso,
    v_r1 = 3 and v_r2 = 1 and not v_viaje and v_ent = 0 and v_dev = 0
      and v_existen = 3 and v_sin_viaje = 3
      and v_antes is not null and v_antes = v_despues
      and v_total_antes = v_total_despues
      and v_gt = v1 and v_v1 and v_e4 = 2,
    format('paso 1 afectó %s, paso 2 afectó %s | viaje_existe=%s entregas=%s devoluciones=%s | gastos existen=%s sin_viaje=%s sin_otros_cambios=%s | total de gastos %s -> %s | testigo en V1=%s viaje V1 existe=%s entregas de V4=%s',
      v_r1, v_r2, v_viaje, v_ent, v_dev, v_existen, v_sin_viaje, v_antes = v_despues,
      v_total_antes, v_total_despues, v_gt = v1, v_v1, v_e4));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '16.12 Borrar en dos pasos un viaje SIN gastos: el paso 1 afecta 0 filas sin error y el DELETE borra el viaje y su entrega';
  v5 uuid := (public._test_get('s16_v5'))::uuid;
  v_ent_antes int; v_r1 int; v_r2 int; v_viaje boolean; v_ent int;
begin
  select count(*) into v_ent_antes from public.entregas where viaje_id = v5;
  update public.gastos set viaje_id = null where viaje_id = v5;
  get diagnostics v_r1 = row_count;
  delete from public.viajes where id = v5;
  get diagnostics v_r2 = row_count;
  select exists(select 1 from public.viajes where id = v5) into v_viaje;
  select count(*) into v_ent from public.entregas where viaje_id = v5;
  perform public._test_chk(c_caso,
    v_ent_antes = 1 and v_r1 = 0 and v_r2 = 1 and not v_viaje and v_ent = 0,
    format('entregas antes=%s | paso 1 afectó %s, paso 2 afectó %s | viaje_existe=%s entregas despues=%s', v_ent_antes, v_r1, v_r2, v_viaje, v_ent));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '16.13 Idempotencia: repetir los dos pasos sobre los viajes ya borrados (V3 de 16.11 y V5 de 16.12) afecta 0 filas en cada paso y no da error';
  v3 uuid := (public._test_get('s16_v3'))::uuid;
  v5 uuid := (public._test_get('s16_v5'))::uuid;
  v_r1 int; v_r2 int; v_r3 int; v_r4 int;
begin
  update public.gastos set viaje_id = null where viaje_id = v3;
  get diagnostics v_r1 = row_count;
  delete from public.viajes where id = v3;
  get diagnostics v_r2 = row_count;
  update public.gastos set viaje_id = null where viaje_id = v5;
  get diagnostics v_r3 = row_count;
  delete from public.viajes where id = v5;
  get diagnostics v_r4 = row_count;
  perform public._test_chk(c_caso,
    v_r1 = 0 and v_r2 = 0 and v_r3 = 0 and v_r4 = 0,
    format('V3: desvincular=%s DELETE=%s | V5: desvincular=%s DELETE=%s', v_r1, v_r2, v_r3, v_r4));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Carrera: entre el paso 1 y el paso 2 aparece un gasto nuevo vinculado al viaje.
do $$
declare
  c_caso constant text := '16.14 Carrera: si entre la desvinculación y el DELETE aparece un gasto nuevo vinculado al viaje, el DELETE falla con 23503 (gastos_viaje_fk) y no borra nada: el viaje y sus 2 entregas siguen';
  -- 23503 en PostgreSQL 17 (Supabase); PostgreSQL 18 da 23001. Ver la nota al principio de la sección.
  v_esperado constant text := '23503';
  v4 uuid := (public._test_get('s16_v4'))::uuid;
  v_r1 int; v_g42 uuid; v_state text; v_msg text;
  v_viaje boolean; v_ent int; v_g41_viaje uuid; v_g42_viaje uuid;
begin
  -- Paso 1 del primer intento: desvincula el único gasto (G41).
  update public.gastos set viaje_id = null where viaje_id = v4;
  get diagnostics v_r1 = row_count;

  -- Aparece un gasto nuevo vinculado a V4 (p.ej. una carga que se sincroniza justo ahora desde otro dispositivo).
  insert into public.gastos (categoria_id, monto, viaje_id)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 90, v4)
    returning id into v_g42;
  perform public._test_set('s16_g42', v_g42::text);

  -- Paso 2: el DELETE tiene que fallar.
  begin
    delete from public.viajes where id = v4;
    perform public._test_chk(c_caso, false, 'no lanzó excepción: el viaje se borró con un gasto vinculado');
    return;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;

  select exists(select 1 from public.viajes where id = v4) into v_viaje;
  select count(*) into v_ent from public.entregas where viaje_id = v4;
  select viaje_id into v_g41_viaje from public.gastos where id = (public._test_get('s16_g41'))::uuid;
  select viaje_id into v_g42_viaje from public.gastos where id = v_g42;

  perform public._test_chk(c_caso,
    v_r1 = 1 and v_state = v_esperado and v_msg like '%gastos_viaje_fk%'
      and v_viaje and v_ent = 2 and v_g41_viaje is null and v_g42_viaje = v4,
    format('paso 1 afectó %s | sqlstate=%s viaje_existe=%s entregas=%s G41.viaje=%s G42.viaje=%s :: %s',
      v_r1, v_state, v_viaje, v_ent, v_g41_viaje, v_g42_viaje, v_msg));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '16.15 Carrera: repetir los dos pasos lo completa: el viaje y sus entregas desaparecen y los 2 gastos (el original y el nuevo) siguen, con viaje_id null';
  v4 uuid := (public._test_get('s16_v4'))::uuid;
  v_r1 int; v_r2 int; v_viaje boolean; v_ent int; v_existen int; v_sin_viaje int;
begin
  update public.gastos set viaje_id = null where viaje_id = v4;
  get diagnostics v_r1 = row_count;
  delete from public.viajes where id = v4;
  get diagnostics v_r2 = row_count;
  select exists(select 1 from public.viajes where id = v4) into v_viaje;
  select count(*) into v_ent from public.entregas where viaje_id = v4;
  select count(*), count(*) filter (where viaje_id is null) into v_existen, v_sin_viaje
    from public.gastos
   where id in ((public._test_get('s16_g41'))::uuid, (public._test_get('s16_g42'))::uuid);
  perform public._test_chk(c_caso,
    v_r1 = 1 and v_r2 = 1 and not v_viaje and v_ent = 0 and v_existen = 2 and v_sin_viaje = 2,
    format('paso 1 afectó %s, paso 2 afectó %s | viaje_existe=%s entregas=%s | gastos existen=%s sin_viaje=%s', v_r1, v_r2, v_viaje, v_ent, v_existen, v_sin_viaje));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- El chofer de A: la policy es por tenant, no por rol.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_chofer'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '16.16 El chofer de A (rol chofer) también vincula y desvincula gastos de A con UPDATE de viaje_id: la policy es por tenant, no por rol';
  v1 uuid := (public._test_get('s16_v1'))::uuid;
  gc uuid := (public._test_get('s16_gc'))::uuid;
  v_rol public.rol_miembro; v_r1 int; v_viaje1 uuid; v_vistos int; v_r2 int; v_viaje2 uuid;
begin
  select rol into v_rol from public.miembros where user_id = (public._test_get('uid_a_chofer'))::uuid;

  update public.gastos set viaje_id = v1 where id = gc;
  get diagnostics v_r1 = row_count;
  select viaje_id into v_viaje1 from public.gastos where id = gc;
  select count(*) into v_vistos from public.gastos where viaje_id = v1;   -- el testigo GT + GC

  update public.gastos set viaje_id = null where id = gc;
  get diagnostics v_r2 = row_count;
  select viaje_id into v_viaje2 from public.gastos where id = gc;

  perform public._test_chk(c_caso,
    v_rol = 'chofer' and v_r1 = 1 and v_viaje1 = v1 and v_vistos = 2 and v_r2 = 1 and v_viaje2 is null,
    format('rol=%s | vincular: filas=%s viaje=%s gastos vistos en V1=%s | desvincular: filas=%s viaje=%s', v_rol, v_r1, v_viaje1, v_vistos, v_r2, v_viaje2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Como postgres: integridad general de los vínculos en toda la base.
do $$
declare
  c_caso constant text := '16.17 Como postgres: ningún gasto de toda la base apunta a un viaje de otro tenant ni a un viaje inexistente (y hay gastos vinculados, para que el chequeo no sea vacío)';
  v_cruzados int; v_huerfanos int; v_vinculados int;
begin
  -- Se une solo por id (sin el tenant) a propósito: así un cruce entre tenants no se esconde detrás de la FK compuesta.
  select count(*) into v_cruzados
    from public.gastos g join public.viajes v on v.id = g.viaje_id
   where v.transportista_id <> g.transportista_id;
  select count(*) into v_huerfanos
    from public.gastos g
   where g.viaje_id is not null and not exists (select 1 from public.viajes v where v.id = g.viaje_id);
  select count(*) into v_vinculados from public.gastos where viaje_id is not null;
  perform public._test_chk(c_caso,
    v_cruzados = 0 and v_huerfanos = 0 and v_vinculados > 0,
    format('cruzados=%s huerfanos=%s gastos vinculados=%s', v_cruzados, v_huerfanos, v_vinculados));
end
$$;

-- ---------------------------------------------------------------------
-- 17) Devoluciones: CRUD, aislamiento y client_ref (migración 008)
-- ---------------------------------------------------------------------
-- Requiere 008_devoluciones_client_ref.sql aplicada. La Etapa 4 no usa
-- funciones de base: el front guarda cada devolución con un INSERT directo
-- con client_ref (si falla con 23505 en devoluciones_transportista_client_
-- ref_uidx, la devolución ya estaba guardada), la edita con UPDATE (por id,
-- o por client_ref si el usuario cambió datos entre intentos), la borra con
-- DELETE y la lista con SELECT. Esta sección prueba eso y que RLS, las FK
-- compuestas y los triggers de 002 y 008 lo sostienen entre tenants.
-- Lo que ya cubren otras secciones no se repite: el INSERT de B apuntando a
-- un viaje o a un cliente de A (3.3 y 3.4), que anon no lee devoluciones
-- (8.8) y el aislamiento básico por id (1.9, 1.16 y 1.21). El borrado en dos
-- pasos de un viaje con gastos y una devolución ya está en 16.11; acá se suma
-- solo lo que ese caso no mira.
--
-- Datos propios (se crean acá; de las secciones anteriores solo se usan los
-- tenants y usuarios del setup, y el helper _test_sqlstate de la sección 13):
--   A: clientes CA1, CA2, CA3 y CAR (CA3 y CAR sin ninguna entrega; CA2 con
--      una entrega solo en V2), viajes V1, V2 y VC (una entrega cada uno:
--      V1-CA1, V2-CA2 y VC-CA1) y una devolución DCH que usa el chofer.
--   B: un cliente CB y un viaje VB.
-- Referencias: X (la usan A y B, cada uno la suya), Y (la usa A; B la manda
-- forzando el transportista_id de A), W (solo A), N (un valor nuevo con el
-- que se intenta reescribir un client_ref) y CH (la usa el chofer).
--
-- SQLSTATE de ON DELETE RESTRICT: en PostgreSQL 17 (la versión de Supabase
-- hoy) un DELETE que viola un RESTRICT da 23503 (foreign_key_violation); en
-- PostgreSQL 18 (p.ej. PGlite 0.5.x) da 23001 (restrict_violation). El caso
-- nuevo de esta sección que depende de eso (17.18) acepta los dos códigos,
-- para que el archivo corra igual en las dos versiones sin parchear nada.
-- Los casos 15.14 y 16.14 siguen exigiendo 23503 (ver la nota de la 16).

select public._test_set('s17_ref_x',  'ffffffff-0000-4000-8000-000000001701');
select public._test_set('s17_ref_y',  'ffffffff-0000-4000-8000-000000001702');
select public._test_set('s17_ref_w',  'ffffffff-0000-4000-8000-000000001703');
select public._test_set('s17_ref_n',  'ffffffff-0000-4000-8000-000000001704');
select public._test_set('s17_ref_ch', 'ffffffff-0000-4000-8000-000000001705');

-- Helper de esta sección: ejecuta una sentencia y devuelve 'OK' o TODO lo que
-- PostgREST le expone al cliente de un error (code, message, details, hint),
-- más el constraint, en un texto de varias líneas. A diferencia de
-- _test_sqlstate (que usan las secciones 13 a 15 y no se toca) incluye el
-- DETAIL y el HINT. SECURITY INVOKER: corre con el rol activo de la sesión,
-- así que el DETAIL es el que vería el cliente real (con RLS, no el del owner).
create or replace function public._test_error_completo(p_sql text)
returns text language plpgsql as $$
declare v_state text; v_msg text; v_cons text; v_detail text; v_hint text;
begin
  execute p_sql;
  return 'OK';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_cons = constraint_name,
                          v_detail = pg_exception_detail, v_hint = pg_exception_hint;
  return 'sqlstate=' || v_state || E'\nconstraint=' || coalesce(v_cons, '')
      || E'\nmessage=' || coalesce(v_msg, '')
      || E'\ndetail=' || coalesce(v_detail, '')
      || E'\nhint=' || coalesce(v_hint, '');
end;
$$;

-- Datos propios de A.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare c1 uuid; c2 uuid; c3 uuid; cr uuid; v1 uuid; v2 uuid; vc uuid; v_dch uuid;
begin
  insert into public.clientes (nombre) values ('Cliente A1 (sección 17)') returning id into c1;
  insert into public.clientes (nombre) values ('Cliente A2 (sección 17)') returning id into c2;
  insert into public.clientes (nombre) values ('Cliente A3 sin entregas (sección 17)') returning id into c3;
  insert into public.clientes (nombre) values ('Cliente AR para el RESTRICT (sección 17)') returning id into cr;
  perform public._test_set('s17_ca1', c1::text);
  perform public._test_set('s17_ca2', c2::text);
  perform public._test_set('s17_ca3', c3::text);
  perform public._test_set('s17_car', cr::text);

  insert into public.viajes (origen, destino) values ('Origen S17-1', 'Destino S17-1') returning id into v1;
  insert into public.viajes (origen, destino) values ('Origen S17-2', 'Destino S17-2') returning id into v2;
  insert into public.viajes (origen, destino) values ('Origen S17-C', 'Destino S17-C') returning id into vc;
  perform public._test_set('s17_v1', v1::text);
  perform public._test_set('s17_v2', v2::text);
  perform public._test_set('s17_vc', vc::text);

  insert into public.entregas (viaje_id, cliente_id) values (v1, c1), (v2, c2), (vc, c1);

  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion)
    values (v1, c1, 'otro', 'DCH: la crea el admin y la usa el chofer') returning id into v_dch;
  perform public._test_set('s17_dch', v_dch::text);
exception when others then
  perform public._test_set('s17_error_setup_a', sqlerrm);
end
$$;

reset role;

-- Datos propios de B.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_cb uuid; v_vb uuid;
begin
  insert into public.clientes (nombre) values ('Cliente B (sección 17)') returning id into v_cb;
  insert into public.viajes (origen, destino) values ('Origen S17-B', 'Destino S17-B') returning id into v_vb;
  perform public._test_set('s17_cb', v_cb::text);
  perform public._test_set('s17_vb', v_vb::text);
exception when others then
  perform public._test_set('s17_error_setup_b', sqlerrm);
end
$$;

reset role;

-- Como postgres: los datos de la sección quedaron como se describe arriba.
do $$
declare
  c_caso constant text := '17.0 setup: A y B crearon sin excepciones los clientes, viajes, entregas y la devolución DCH de la sección (A: 4 clientes -CA3 y CAR sin ninguna entrega-, 3 viajes, 3 entregas y 1 devolución; B: 1 cliente y 1 viaje), todo en su tenant';
  v_ta uuid := (public._test_get('tenant_a_id'))::uuid;
  v_tb uuid := (public._test_get('tenant_b_id'))::uuid;
  ca1 uuid := (public._test_get('s17_ca1'))::uuid;
  ca2 uuid := (public._test_get('s17_ca2'))::uuid;
  ca3 uuid := (public._test_get('s17_ca3'))::uuid;
  car uuid := (public._test_get('s17_car'))::uuid;
  v1 uuid := (public._test_get('s17_v1'))::uuid;
  v2 uuid := (public._test_get('s17_v2'))::uuid;
  vc uuid := (public._test_get('s17_vc'))::uuid;
  cb uuid := (public._test_get('s17_cb'))::uuid;
  vb uuid := (public._test_get('s17_vb'))::uuid;
  v_clientes_a int; v_sin_entregas int; v_viajes_a int; v_entregas_a int; v_dev_a int; v_cliente_b int; v_viaje_b int;
begin
  select count(*) into v_clientes_a from public.clientes where transportista_id = v_ta and id in (ca1, ca2, ca3, car);
  select count(*) into v_sin_entregas from public.entregas where cliente_id in (ca3, car);
  select count(*) into v_viajes_a from public.viajes where transportista_id = v_ta and id in (v1, v2, vc);
  select count(*) into v_entregas_a from public.entregas where transportista_id = v_ta and viaje_id in (v1, v2, vc);
  select count(*) into v_dev_a from public.devoluciones
   where transportista_id = v_ta and id = (public._test_get('s17_dch'))::uuid and viaje_id = v1 and cliente_id = ca1;
  select count(*) into v_cliente_b from public.clientes where transportista_id = v_tb and id = cb;
  select count(*) into v_viaje_b from public.viajes where transportista_id = v_tb and id = vb;
  perform public._test_chk(c_caso,
    public._test_get('s17_error_setup_a') is null and public._test_get('s17_error_setup_b') is null
      and v_clientes_a = 4 and v_sin_entregas = 0 and v_viajes_a = 3 and v_entregas_a = 3 and v_dev_a = 1
      and v_cliente_b = 1 and v_viaje_b = 1,
    format('error_a=%s error_b=%s clientes_a=%s entregas_de_CA3_y_CAR=%s viajes_a=%s entregas_a=%s DCH=%s cliente_b=%s viaje_b=%s',
      public._test_get('s17_error_setup_a'), public._test_get('s17_error_setup_b'),
      v_clientes_a, v_sin_entregas, v_viajes_a, v_entregas_a, v_dev_a, v_cliente_b, v_viaje_b));
end
$$;

-- Como postgres: las piezas de la migración 008.
do $$
declare
  c_caso constant text := '17.1 Migración 008: devoluciones.client_ref existe, es uuid, admite NULL, no tiene default y tiene comentario';
  v_tipo text; v_notnull boolean; v_default boolean; v_comentario text;
begin
  select a.atttypid::regtype::text, a.attnotnull, a.atthasdef, col_description(a.attrelid, a.attnum)
    into v_tipo, v_notnull, v_default, v_comentario
    from pg_attribute a
   where a.attrelid = 'public.devoluciones'::regclass and a.attname = 'client_ref' and not a.attisdropped;
  perform public._test_chk(c_caso,
    v_tipo = 'uuid' and v_notnull is false and v_default is false and v_comentario is not null,
    format('tipo=%s not_null=%s default=%s comentario=%s', v_tipo, v_notnull, v_default, v_comentario is not null));
end
$$;

do $$
declare
  c_caso constant text := '17.2 Migración 008: devoluciones_transportista_client_ref_uidx es un índice ÚNICO y PARCIAL (where client_ref is not null) sobre (transportista_id, client_ref), en ese orden y sin otras columnas ni expresiones';
  v_unico boolean; v_valido boolean; v_pred text; v_nkeys int; v_expr boolean; v_cols text[];
begin
  select i.indisunique, i.indisvalid, pg_get_expr(i.indpred, i.indrelid), i.indnkeyatts, i.indexprs is not null,
         (select array_agg(a.attname::text order by k.ord)
            from unnest(i.indkey::int2[]) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum)
    into v_unico, v_valido, v_pred, v_nkeys, v_expr, v_cols
    from pg_index i
    join pg_class c on c.oid = i.indexrelid
   where i.indrelid = 'public.devoluciones'::regclass and c.relname = 'devoluciones_transportista_client_ref_uidx';
  perform public._test_chk(c_caso,
    v_unico and v_valido and v_pred = '(client_ref IS NOT NULL)' and v_nkeys = 2 and v_expr is false
      and v_cols = array['transportista_id', 'client_ref']::text[],
    format('unico=%s valido=%s predicado=%s columnas=%s (de clave: %s) expresiones=%s', v_unico, v_valido, v_pred, v_cols, v_nkeys, v_expr));
end
$$;

do $$
declare
  c_caso constant text := '17.3 Migración 008: fn_bloquear_cambio_client_ref_devolucion es SECURITY INVOKER con search_path fijo y sin EXECUTE para anon, authenticated ni public; trg_25_bloquear_cambio_client_ref es BEFORE UPDATE FOR EACH ROW sobre devoluciones y está habilitado; los BEFORE UPDATE de la tabla disparan en el orden trg_20 -> trg_25 -> trg_30';
  v_fn oid; v_invoker boolean; v_path boolean; v_anon boolean; v_auth boolean; v_public boolean;
  v_trg int; v_orden text[];
begin
  select p.oid, not p.prosecdef, coalesce(p.proconfig::text like '%search_path=public%', false),
         has_function_privilege('anon', p.oid, 'execute'),
         has_function_privilege('authenticated', p.oid, 'execute'),
         has_function_privilege('public', p.oid, 'execute')
    into v_fn, v_invoker, v_path, v_anon, v_auth, v_public
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_bloquear_cambio_client_ref_devolucion';

  -- tgtype: 1 = FOR EACH ROW, 2 = BEFORE, 4 = INSERT, 8 = DELETE, 16 = UPDATE, 32 = TRUNCATE.
  select count(*) into v_trg
    from pg_trigger t
   where t.tgrelid = 'public.devoluciones'::regclass
     and t.tgname = 'trg_25_bloquear_cambio_client_ref'
     and t.tgfoid = v_fn
     and not t.tgisinternal and t.tgenabled = 'O'
     and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16
     and (t.tgtype & (4 | 8 | 32)) = 0;

  select array_agg(t.tgname::text order by t.tgname) into v_orden
    from pg_trigger t
   where t.tgrelid = 'public.devoluciones'::regclass and not t.tgisinternal
     and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16;

  perform public._test_chk(c_caso,
    v_fn is not null and v_invoker and v_path and v_anon is false and v_auth is false and v_public is false
      and v_trg = 1
      and v_orden = array['trg_20_bloquear_cambio_transportista_id', 'trg_25_bloquear_cambio_client_ref', 'trg_30_set_updated_at']::text[],
    format('funcion=%s invoker=%s search_path=%s EXECUTE anon=%s authenticated=%s public=%s | trigger 25 ok=%s | BEFORE UPDATE en orden: %s',
      v_fn is not null, v_invoker, v_path, v_anon, v_auth, v_public, v_trg = 1, v_orden));
end
$$;

-- A: alta con client_ref, edición, validaciones y client_ref inmutable.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '17.4 A inserta devoluciones con motivo, descripción y client_ref (X, Y, W) sobre un viaje y un cliente propios: quedan en su tenant, con el client_ref intacto (la primera, con todos sus datos)';
  v_id uuid; v_tid uuid; v_ref uuid; v_motivo public.motivo_devolucion; v_desc text; v_viaje uuid; v_cli uuid;
  v_id_y uuid; v_tid_y uuid; v_ref_y uuid; v_id_w uuid; v_tid_w uuid; v_ref_w uuid;
begin
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion, client_ref)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca1'))::uuid,
            'rotura_danio', 'D1 original', (public._test_get('s17_ref_x'))::uuid)
    returning id, transportista_id, client_ref, motivo, descripcion, viaje_id, cliente_id
      into v_id, v_tid, v_ref, v_motivo, v_desc, v_viaje, v_cli;
  perform public._test_set('s17_d1', v_id::text);

  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion, client_ref)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca1'))::uuid,
            'otro', 'DY', (public._test_get('s17_ref_y'))::uuid)
    returning id, transportista_id, client_ref into v_id_y, v_tid_y, v_ref_y;
  perform public._test_set('s17_dy', v_id_y::text);

  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion, client_ref)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca1'))::uuid,
            'vencimiento', 'DW', (public._test_get('s17_ref_w'))::uuid)
    returning id, transportista_id, client_ref into v_id_w, v_tid_w, v_ref_w;
  perform public._test_set('s17_dw', v_id_w::text);

  perform public._test_chk(c_caso,
    v_tid = (public._test_get('tenant_a_id'))::uuid
      and v_tid_y = (public._test_get('tenant_a_id'))::uuid
      and v_tid_w = (public._test_get('tenant_a_id'))::uuid
      and v_ref = (public._test_get('s17_ref_x'))::uuid
      and v_ref_y = (public._test_get('s17_ref_y'))::uuid
      and v_ref_w = (public._test_get('s17_ref_w'))::uuid
      and v_motivo = 'rotura_danio' and v_desc = 'D1 original'
      and v_viaje = (public._test_get('s17_v1'))::uuid and v_cli = (public._test_get('s17_ca1'))::uuid,
    format('tenants=%s/%s/%s refs=%s/%s/%s motivo=%s desc=%s', v_tid, v_tid_y, v_tid_w, v_ref, v_ref_y, v_ref_w, v_motivo, v_desc));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '17.5 A edita su devolución (motivo, descripción y cliente) con UPDATE: se aplican los 3 cambios y no cambian ni el tenant, ni el client_ref, ni el viaje, ni el id';
  v_rows int; v_id uuid; v_tid uuid; v_ref uuid; v_motivo public.motivo_devolucion; v_desc text; v_viaje uuid; v_cli uuid;
begin
  update public.devoluciones
     set motivo = 'vencimiento', descripcion = 'D1 editada', cliente_id = (public._test_get('s17_ca2'))::uuid
   where id = (public._test_get('s17_d1'))::uuid;
  get diagnostics v_rows = row_count;
  select id, transportista_id, client_ref, motivo, descripcion, viaje_id, cliente_id
    into v_id, v_tid, v_ref, v_motivo, v_desc, v_viaje, v_cli
    from public.devoluciones where id = (public._test_get('s17_d1'))::uuid;
  perform public._test_chk(c_caso,
    v_rows = 1 and v_id = (public._test_get('s17_d1'))::uuid
      and v_motivo = 'vencimiento' and v_desc = 'D1 editada' and v_cli = (public._test_get('s17_ca2'))::uuid
      and v_tid = (public._test_get('tenant_a_id'))::uuid and v_ref = (public._test_get('s17_ref_x'))::uuid
      and v_viaje = (public._test_get('s17_v1'))::uuid,
    format('filas=%s motivo=%s desc=%s cliente=%s tenant=%s ref=%s viaje=%s', v_rows, v_motivo, v_desc, v_cli, v_tid, v_ref, v_viaje));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Decisión de producto: la base no relaciona la devolución con las entregas.
do $$
declare
  c_caso constant text := '17.6 La base NO exige que el cliente de la devolución tenga una entrega en ese viaje (decisión de producto: el front ofrece primero los clientes del viaje pero permite "Otros clientes"): un cliente propio sin ninguna entrega, o con entregas solo en otro viaje, se acepta';
  v_sin_entregas boolean; v_otro_viaje boolean; v_tid1 uuid; v_tid2 uuid;
begin
  select not exists (select 1 from public.entregas where cliente_id = (public._test_get('s17_ca3'))::uuid)
    into v_sin_entregas;
  select not exists (select 1 from public.entregas
                      where viaje_id = (public._test_get('s17_v1'))::uuid and cliente_id = (public._test_get('s17_ca2'))::uuid)
         and exists (select 1 from public.entregas
                      where viaje_id = (public._test_get('s17_v2'))::uuid and cliente_id = (public._test_get('s17_ca2'))::uuid)
    into v_otro_viaje;

  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca3'))::uuid, 'mercaderia_incorrecta', 'cliente sin entregas')
    returning transportista_id into v_tid1;
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca2'))::uuid, 'otro', 'cliente con entrega en otro viaje')
    returning transportista_id into v_tid2;

  perform public._test_chk(c_caso,
    v_sin_entregas and v_otro_viaje
      and v_tid1 = (public._test_get('tenant_a_id'))::uuid and v_tid2 = (public._test_get('tenant_a_id'))::uuid,
    format('CA3 sin entregas=%s | CA2 sin entrega en V1 y con una en V2=%s | tenants=%s/%s', v_sin_entregas, v_otro_viaje, v_tid1, v_tid2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '17.7 Reintento (INSERT directo) con el mismo client_ref falla con 23505 en el índice devoluciones_transportista_client_ref_uidx, sin DETAIL con los valores de la clave, y sigue habiendo 1 fila';
  v_state text; v_msg text; v_constraint text; v_detail text; v_n int;
begin
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion, client_ref)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca1'))::uuid,
            'rotura_danio', 'D1 original', (public._test_get('s17_ref_x'))::uuid);
  perform public._test_chk(c_caso, false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text,
                          v_constraint = constraint_name, v_detail = pg_exception_detail;
  select count(*) into v_n from public.devoluciones where client_ref = (public._test_get('s17_ref_x'))::uuid;
  perform public._test_chk(c_caso,
    v_state = '23505' and v_constraint = 'devoluciones_transportista_client_ref_uidx'
      and v_msg like '%devoluciones_transportista_client_ref_uidx%' and nullif(v_detail, '') is null and v_n = 1,
    format('sqlstate=%s constraint=%s detail=%s filas=%s :: %s', v_state, v_constraint, coalesce(v_detail, '(sin detalle)'), v_n, v_msg));
end
$$;

do $$
declare
  c_caso constant text := '17.8 Varias devoluciones con client_ref NULL conviven en el mismo tenant (omitido u omitido, o NULL explícito): el índice parcial las ignora';
  v_antes int; v_despues int; v_id uuid;
begin
  select count(*) into v_antes from public.devoluciones where client_ref is null;
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca1'))::uuid, 'otro', 'sin ref 1')
    returning id into v_id;
  perform public._test_set('s17_dnull', v_id::text);
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca1'))::uuid, 'otro', 'sin ref 2');
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion, client_ref)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca1'))::uuid, 'otro', 'sin ref 3', null);
  select count(*) into v_despues from public.devoluciones where client_ref is null;
  perform public._test_chk(c_caso, v_despues = v_antes + 3, format('antes=%s despues=%s', v_antes, v_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '17.9 UPDATE que cambia client_ref (valor -> otro valor) falla con 42501 y la fila queda exactamente igual';
  v_antes jsonb; v_despues jsonb; v_res text;
begin
  select to_jsonb(d) into v_antes from public.devoluciones d where d.id = (public._test_get('s17_d1'))::uuid;
  v_res := public._test_sqlstate(format(
    'update public.devoluciones set client_ref = %L::uuid where id = %L::uuid',
    public._test_get('s17_ref_n'), public._test_get('s17_d1')));
  select to_jsonb(d) into v_despues from public.devoluciones d where d.id = (public._test_get('s17_d1'))::uuid;
  perform public._test_chk(c_caso,
    v_res like '42501|%No se puede cambiar el client_ref de una devolución%' and v_antes is not null and v_antes = v_despues,
    format('resultado=%s | fila igual=%s', v_res, v_antes = v_despues));
end
$$;

do $$
declare
  c_caso constant text := '17.10 UPDATE que borra el client_ref (valor -> NULL) falla con 42501 y la fila queda exactamente igual';
  v_antes jsonb; v_despues jsonb; v_res text;
begin
  select to_jsonb(d) into v_antes from public.devoluciones d where d.id = (public._test_get('s17_d1'))::uuid;
  v_res := public._test_sqlstate(format(
    'update public.devoluciones set client_ref = null where id = %L::uuid', public._test_get('s17_d1')));
  select to_jsonb(d) into v_despues from public.devoluciones d where d.id = (public._test_get('s17_d1'))::uuid;
  perform public._test_chk(c_caso,
    v_res like '42501|%No se puede cambiar el client_ref de una devolución%' and v_antes is not null and v_antes = v_despues,
    format('resultado=%s | fila igual=%s', v_res, v_antes = v_despues));
end
$$;

do $$
declare
  c_caso constant text := '17.11 UPDATE que asigna client_ref a una devolución que no tenía (NULL -> valor) falla con 42501 y la fila queda exactamente igual';
  v_antes jsonb; v_despues jsonb; v_res text;
begin
  select to_jsonb(d) into v_antes from public.devoluciones d where d.id = (public._test_get('s17_dnull'))::uuid;
  v_res := public._test_sqlstate(format(
    'update public.devoluciones set client_ref = %L::uuid where id = %L::uuid',
    public._test_get('s17_ref_n'), public._test_get('s17_dnull')));
  select to_jsonb(d) into v_despues from public.devoluciones d where d.id = (public._test_get('s17_dnull'))::uuid;
  perform public._test_chk(c_caso,
    v_res like '42501|%No se puede cambiar el client_ref de una devolución%'
      and v_antes is not null and v_antes = v_despues and (v_despues ->> 'client_ref') is null,
    format('resultado=%s | fila igual=%s', v_res, v_antes = v_despues));
end
$$;

do $$
declare
  c_caso constant text := '17.12 UPDATE de otras columnas sigue funcionando: sin mencionar el client_ref, reenviando el MISMO valor, o reenviando NULL en una fila que no lo tenía (NULL -> NULL)';
  v_r1 int; v_r2 int; v_r3 int; v_ref uuid; v_motivo public.motivo_devolucion; v_desc text; v_ref_null uuid; v_desc_null text;
begin
  update public.devoluciones set descripcion = 'D1 editada 2'
   where id = (public._test_get('s17_d1'))::uuid;
  get diagnostics v_r1 = row_count;
  -- Reenviar el mismo client_ref (como haría un formulario que manda todo) tampoco molesta.
  update public.devoluciones set motivo = 'otro', client_ref = (public._test_get('s17_ref_x'))::uuid
   where id = (public._test_get('s17_d1'))::uuid;
  get diagnostics v_r2 = row_count;
  update public.devoluciones set descripcion = 'sin ref 1 editada', client_ref = null
   where id = (public._test_get('s17_dnull'))::uuid;
  get diagnostics v_r3 = row_count;
  select client_ref, motivo, descripcion into v_ref, v_motivo, v_desc
    from public.devoluciones where id = (public._test_get('s17_d1'))::uuid;
  select client_ref, descripcion into v_ref_null, v_desc_null
    from public.devoluciones where id = (public._test_get('s17_dnull'))::uuid;
  perform public._test_chk(c_caso,
    v_r1 = 1 and v_r2 = 1 and v_r3 = 1
      and v_ref = (public._test_get('s17_ref_x'))::uuid and v_motivo = 'otro' and v_desc = 'D1 editada 2'
      and v_ref_null is null and v_desc_null = 'sin ref 1 editada',
    format('filas=%s/%s/%s | D1: ref=%s motivo=%s desc=%s | sin ref: ref=%s desc=%s', v_r1, v_r2, v_r3, v_ref, v_motivo, v_desc, v_ref_null, v_desc_null));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '17.13 UPDATE ... WHERE client_ref = W del dueño (A) -el reintento con datos cambiados- afecta 1 fila y cambia solo lo pedido';
  v_rows int; v_desc text; v_motivo public.motivo_devolucion; v_ref uuid; v_tid uuid; v_viaje uuid; v_cli uuid;
begin
  update public.devoluciones set descripcion = 'DW editada por A', motivo = 'rotura_danio'
   where client_ref = (public._test_get('s17_ref_w'))::uuid;
  get diagnostics v_rows = row_count;
  select descripcion, motivo, client_ref, transportista_id, viaje_id, cliente_id
    into v_desc, v_motivo, v_ref, v_tid, v_viaje, v_cli
    from public.devoluciones where id = (public._test_get('s17_dw'))::uuid;
  perform public._test_chk(c_caso,
    v_rows = 1 and v_desc = 'DW editada por A' and v_motivo = 'rotura_danio'
      and v_ref = (public._test_get('s17_ref_w'))::uuid and v_tid = (public._test_get('tenant_a_id'))::uuid
      and v_viaje = (public._test_get('s17_v1'))::uuid and v_cli = (public._test_get('s17_ca1'))::uuid,
    format('filas=%s desc=%s motivo=%s ref=%s tenant=%s', v_rows, v_desc, v_motivo, v_ref, v_tid));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Validaciones de la tabla que el front espeja.
do $$
declare
  c_caso constant text := '17.14 Descripción: 2000 caracteres (contados como caracteres, no bytes) y NULL se aceptan; 2001 falla con 23514 (devoluciones_descripcion_chk) en INSERT y en UPDATE, y el UPDATE fallido no cambia la fila';
  v_id_max uuid; v_id_null uuid; v_largo text; v_upd text; v_largo_fila int;
begin
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca1'))::uuid, 'otro', repeat('ñ', 2000))
    returning id into v_id_max;
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca1'))::uuid, 'otro', null)
    returning id into v_id_null;
  v_largo := public._test_sqlstate(format(
    'insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion) values (%L::uuid, %L::uuid, ''otro'', %L)',
    public._test_get('s17_v1'), public._test_get('s17_ca1'), repeat('ñ', 2001)));
  v_upd := public._test_sqlstate(format(
    'update public.devoluciones set descripcion = %L where id = %L::uuid', repeat('ñ', 2001), v_id_max));
  select length(descripcion) into v_largo_fila from public.devoluciones where id = v_id_max;
  -- Se limpian las dos filas de prueba.
  delete from public.devoluciones where id in (v_id_max, v_id_null);
  perform public._test_chk(c_caso,
    v_largo like '23514|devoluciones_descripcion_chk|%' and v_upd like '23514|devoluciones_descripcion_chk|%' and v_largo_fila = 2000,
    format('insert 2001: %s | update 2001: %s | largo de la fila tras el update fallido=%s', v_largo, v_upd, v_largo_fila));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '17.15 Motivo: un valor fuera del enum falla con 22P02 y motivo NULL con 23502, tanto en INSERT como en UPDATE; el UPDATE fallido no cambia la fila';
  v_a text; v_b text; v_c text; v_d text; v_antes jsonb; v_despues jsonb;
begin
  select to_jsonb(d) into v_antes from public.devoluciones d where d.id = (public._test_get('s17_d1'))::uuid;
  v_a := public._test_sqlstate(format(
    'insert into public.devoluciones (viaje_id, cliente_id, motivo) values (%L::uuid, %L::uuid, ''no_existe'')',
    public._test_get('s17_v1'), public._test_get('s17_ca1')));
  v_b := public._test_sqlstate(format(
    'insert into public.devoluciones (viaje_id, cliente_id, motivo) values (%L::uuid, %L::uuid, null)',
    public._test_get('s17_v1'), public._test_get('s17_ca1')));
  v_c := public._test_sqlstate(format(
    'update public.devoluciones set motivo = ''no_existe'' where id = %L::uuid', public._test_get('s17_d1')));
  v_d := public._test_sqlstate(format(
    'update public.devoluciones set motivo = null where id = %L::uuid', public._test_get('s17_d1')));
  select to_jsonb(d) into v_despues from public.devoluciones d where d.id = (public._test_get('s17_d1'))::uuid;
  perform public._test_chk(c_caso,
    v_a like '22P02|%' and v_b like '23502|%' and v_c like '22P02|%' and v_d like '23502|%'
      and v_antes is not null and v_antes = v_despues,
    format('insert enum inválido: %s | insert NULL: %s | update enum inválido: %s | update NULL: %s | fila igual=%s',
      v_a, v_b, v_c, v_d, v_antes = v_despues));
end
$$;

-- Borrar: solo la fila pedida.
do $$
declare
  c_caso constant text := '17.16 A borra una devolución propia con DELETE: afecta 1 fila, desaparece, y no se borra ninguna otra devolución del tenant';
  v_antes int; v_despues int; v_id uuid; v_rows int; v_existe boolean; v_d1 boolean; v_dw boolean;
begin
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion, client_ref)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca1'))::uuid, 'otro', 'para borrar', gen_random_uuid())
    returning id into v_id;
  select count(*) into v_antes from public.devoluciones;   -- incluye la recién creada
  delete from public.devoluciones where id = v_id;
  get diagnostics v_rows = row_count;
  select exists(select 1 from public.devoluciones where id = v_id) into v_existe;
  select count(*) into v_despues from public.devoluciones;
  select exists(select 1 from public.devoluciones where id = (public._test_get('s17_d1'))::uuid) into v_d1;
  select exists(select 1 from public.devoluciones where id = (public._test_get('s17_dw'))::uuid) into v_dw;
  perform public._test_chk(c_caso,
    v_rows = 1 and not v_existe and v_despues = v_antes - 1 and v_d1 and v_dw,
    format('filas=%s existe=%s total %s -> %s D1=%s DW=%s', v_rows, v_existe, v_antes, v_despues, v_d1, v_dw));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '17.17 Borrar un viaje propio con 2 devoluciones y 1 entrega las borra en cascada con la entrega, y no toca las devoluciones de otros viajes del mismo tenant ni los clientes (16.11 ya cubre el borrado en dos pasos con gastos)';
  vc uuid := (public._test_get('s17_vc'))::uuid;
  v_otras_antes uuid[]; v_otras_despues uuid[]; v_dev_antes int; v_ent_antes int; v_r int;
  v_viaje boolean; v_dev_despues int; v_ent_despues int; v_clientes int;
begin
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion)
    values (vc, (public._test_get('s17_ca1'))::uuid, 'otro', 'DC1'),
           (vc, (public._test_get('s17_ca2'))::uuid, 'vencimiento', 'DC2');
  select array_agg(id order by id) into v_otras_antes from public.devoluciones where viaje_id <> vc;
  select count(*) into v_dev_antes from public.devoluciones where viaje_id = vc;
  select count(*) into v_ent_antes from public.entregas where viaje_id = vc;

  delete from public.viajes where id = vc;
  get diagnostics v_r = row_count;

  select exists(select 1 from public.viajes where id = vc) into v_viaje;
  select count(*) into v_dev_despues from public.devoluciones where viaje_id = vc;
  select count(*) into v_ent_despues from public.entregas where viaje_id = vc;
  select array_agg(id order by id) into v_otras_despues from public.devoluciones where viaje_id <> vc;
  select count(*) into v_clientes from public.clientes
   where id in ((public._test_get('s17_ca1'))::uuid, (public._test_get('s17_ca2'))::uuid,
                (public._test_get('s17_ca3'))::uuid, (public._test_get('s17_car'))::uuid);
  perform public._test_chk(c_caso,
    v_dev_antes = 2 and v_ent_antes = 1 and v_r = 1 and not v_viaje and v_dev_despues = 0 and v_ent_despues = 0
      and v_otras_antes is not null and v_otras_antes = v_otras_despues and v_clientes = 4,
    format('antes: devoluciones=%s entregas=%s | DELETE afectó %s | viaje_existe=%s devoluciones=%s entregas=%s | otras devoluciones del tenant iguales=%s (%s) | clientes de la sección=%s',
      v_dev_antes, v_ent_antes, v_r, v_viaje, v_dev_despues, v_ent_despues,
      v_otras_antes = v_otras_despues, coalesce(cardinality(v_otras_antes), 0), v_clientes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- ON DELETE RESTRICT de devoluciones_cliente_fk (código distinto en PG17 y PG18: ver la nota de la sección).
do $$
declare
  c_caso constant text := '17.18 Un cliente con devoluciones no se puede borrar (ON DELETE RESTRICT de devoluciones_cliente_fk: 23503 en PostgreSQL 17, 23001 en PostgreSQL 18): el cliente y la devolución siguen, y sin la devolución el cliente sí se borra';
  cr uuid := (public._test_get('s17_car'))::uuid;
  v_dev uuid; v_state text; v_msg text; v_cli_existe boolean; v_dev_existe boolean; v_r1 int; v_r2 int;
begin
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion)
    values ((public._test_get('s17_v1'))::uuid, cr, 'otro', 'devolución del cliente AR')
    returning id into v_dev;
  begin
    delete from public.clientes where id = cr;
    perform public._test_chk(c_caso, false, 'no lanzó excepción: el cliente se borró teniendo una devolución');
    return;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  select exists(select 1 from public.clientes where id = cr) into v_cli_existe;
  select exists(select 1 from public.devoluciones where id = v_dev) into v_dev_existe;
  -- Control positivo: sin la devolución, el único freno desaparece y el cliente se borra.
  delete from public.devoluciones where id = v_dev;
  get diagnostics v_r1 = row_count;
  delete from public.clientes where id = cr;
  get diagnostics v_r2 = row_count;
  perform public._test_chk(c_caso,
    v_state in ('23503', '23001') and v_msg like '%devoluciones_cliente_fk%'
      and v_cli_existe and v_dev_existe and v_r1 = 1 and v_r2 = 1,
    format('sqlstate=%s cliente_existe=%s devolucion_existe=%s | tras borrar la devolución: filas=%s, cliente borrado=%s :: %s',
      v_state, v_cli_existe, v_dev_existe, v_r1, v_r2, v_msg));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- B: mismo client_ref que A, sin oráculo, y no puede tocar nada de A.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '17.19 B inserta con el MISMO client_ref X que ya usó A: funciona, queda en su tenant y B ve una sola fila con ese client_ref (la suya)';
  v_id uuid; v_tid uuid; v_ref uuid; v_n int; v_tid_vista uuid; v_desc text;
begin
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion, client_ref)
    values ((public._test_get('s17_vb'))::uuid, (public._test_get('s17_cb'))::uuid,
            'otro', 'devolución de B', (public._test_get('s17_ref_x'))::uuid)
    returning id, transportista_id, client_ref into v_id, v_tid, v_ref;
  perform public._test_set('s17_db_x', v_id::text);
  select count(*), min(transportista_id::text)::uuid, min(descripcion) into v_n, v_tid_vista, v_desc
    from public.devoluciones where client_ref = (public._test_get('s17_ref_x'))::uuid;
  perform public._test_chk(c_caso,
    v_tid = (public._test_get('tenant_b_id'))::uuid and v_ref = (public._test_get('s17_ref_x'))::uuid
      and v_n = 1 and v_tid_vista = (public._test_get('tenant_b_id'))::uuid and v_desc = 'devolución de B',
    format('tenant=%s filas vistas=%s vista_de=%s desc=%s', v_tid, v_n, v_tid_vista, v_desc));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '17.20 Un segundo INSERT de B con ese mismo client_ref X falla con 23505 en devoluciones_transportista_client_ref_uidx (contra su propia fila), sin DETAIL, y B sigue con 1 sola fila';
  v_state text; v_msg text; v_constraint text; v_detail text; v_n int;
begin
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion, client_ref)
    values ((public._test_get('s17_vb'))::uuid, (public._test_get('s17_cb'))::uuid,
            'otro', 'reintento de B', (public._test_get('s17_ref_x'))::uuid);
  perform public._test_chk(c_caso, false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text,
                          v_constraint = constraint_name, v_detail = pg_exception_detail;
  select count(*) into v_n from public.devoluciones where client_ref = (public._test_get('s17_ref_x'))::uuid;
  perform public._test_chk(c_caso,
    v_state = '23505' and v_constraint = 'devoluciones_transportista_client_ref_uidx'
      and nullif(v_detail, '') is null and v_n = 1,
    format('sqlstate=%s constraint=%s detail=%s filas=%s :: %s', v_state, v_constraint, coalesce(v_detail, '(sin detalle)'), v_n, v_msg));
end
$$;

-- Sin oráculo de existencia: B manda el transportista_id de A y un client_ref que A ya usó (Y).
-- Si el índice se evaluara contra el tenant de A, daría 23505 y B sabría que Y existe en A.
do $$
declare
  c_caso constant text := '17.21 B forzando el transportista_id de A + un client_ref que A ya usó (Y): sin error (sin oráculo) y la devolución queda en B';
  v_tid uuid;
begin
  insert into public.devoluciones (transportista_id, viaje_id, cliente_id, motivo, descripcion, client_ref)
    values ((public._test_get('tenant_a_id'))::uuid, (public._test_get('s17_vb'))::uuid, (public._test_get('s17_cb'))::uuid,
            'otro', 'B forzando el tenant de A', (public._test_get('s17_ref_y'))::uuid)
    returning transportista_id into v_tid;
  perform public._test_chk(c_caso, v_tid = (public._test_get('tenant_b_id'))::uuid, 'quedó en ' || v_tid);
exception
  when unique_violation then
    perform public._test_chk(c_caso, false, 'B recibió 23505: hay oráculo de existencia :: ' || sqlerrm);
  when others then
    perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '17.22 B no ve ninguna devolución de A: ni por id, ni por el viaje de A, ni por un client_ref de A, y todo lo que ve es de su tenant (y ve las suyas)';
  v_ajenas int; v_por_id int; v_por_viaje int; v_por_ref int; v_propias int;
begin
  select count(*) into v_ajenas from public.devoluciones where transportista_id <> (public._test_get('tenant_b_id'))::uuid;
  select count(*) into v_por_id from public.devoluciones
   where id in ((public._test_get('s17_d1'))::uuid, (public._test_get('s17_dy'))::uuid,
                (public._test_get('s17_dw'))::uuid, (public._test_get('s17_dch'))::uuid);
  select count(*) into v_por_viaje from public.devoluciones where viaje_id = (public._test_get('s17_v1'))::uuid;
  select count(*) into v_por_ref from public.devoluciones where client_ref = (public._test_get('s17_ref_w'))::uuid;
  select count(*) into v_propias from public.devoluciones where transportista_id = (public._test_get('tenant_b_id'))::uuid;
  perform public._test_chk(c_caso,
    v_ajenas = 0 and v_por_id = 0 and v_por_viaje = 0 and v_por_ref = 0 and v_propias >= 1,
    format('de otros tenants=%s | por id de A=%s | por el viaje de A=%s | por client_ref W=%s | propias=%s',
      v_ajenas, v_por_id, v_por_viaje, v_por_ref, v_propias));
end
$$;

do $$
declare
  c_caso constant text := '17.23 UPDATE y DELETE de B sobre devoluciones de A afectan 0 filas y sin error: por id, por el viaje de A, por client_ref, borrando su client_ref y "mudándolas" al tenant de B';
  d1 uuid := (public._test_get('s17_d1'))::uuid;
  v1 uuid := (public._test_get('s17_v1'))::uuid;
  w uuid := (public._test_get('s17_ref_w'))::uuid;
  v_r1 int; v_r2 int; v_r3 int; v_r4 int; v_r5 int; v_r6 int; v_r7 int;
begin
  update public.devoluciones set descripcion = 'Hackeada por B' where id = d1;
  get diagnostics v_r1 = row_count;
  update public.devoluciones set descripcion = 'Hackeada por B' where viaje_id = v1;
  get diagnostics v_r2 = row_count;
  update public.devoluciones set descripcion = 'Hackeada por B' where client_ref = w;
  get diagnostics v_r3 = row_count;
  -- RLS descarta la fila antes de que corra el trigger de client_ref: 0 filas y sin error (no es un oráculo).
  update public.devoluciones set client_ref = null where id = d1;
  get diagnostics v_r4 = row_count;
  update public.devoluciones set transportista_id = (public._test_get('tenant_b_id'))::uuid where id = d1;
  get diagnostics v_r5 = row_count;
  delete from public.devoluciones where id = d1;
  get diagnostics v_r6 = row_count;
  delete from public.devoluciones where client_ref = w;
  get diagnostics v_r7 = row_count;
  perform public._test_chk(c_caso,
    v_r1 = 0 and v_r2 = 0 and v_r3 = 0 and v_r4 = 0 and v_r5 = 0 and v_r6 = 0 and v_r7 = 0,
    format('UPDATE por id=%s, por viaje=%s, por client_ref=%s, client_ref a NULL=%s, mudar de tenant=%s | DELETE por id=%s, por client_ref=%s',
      v_r1, v_r2, v_r3, v_r4, v_r5, v_r6, v_r7));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '17.24 UPDATE ... WHERE client_ref = X (el reintento con datos cambiados) de B afecta 1 sola fila: la de B (A tiene su propia fila con X y no se toca)';
  v_rows int; v_n int; v_desc text; v_tid uuid;
begin
  update public.devoluciones set descripcion = 'B reedita X'
   where client_ref = (public._test_get('s17_ref_x'))::uuid;
  get diagnostics v_rows = row_count;
  select count(*), min(descripcion), min(transportista_id::text)::uuid into v_n, v_desc, v_tid
    from public.devoluciones where client_ref = (public._test_get('s17_ref_x'))::uuid;
  perform public._test_chk(c_caso,
    v_rows = 1 and v_n = 1 and v_desc = 'B reedita X' and v_tid = (public._test_get('tenant_b_id'))::uuid,
    format('filas=%s vistas=%s desc=%s tenant=%s', v_rows, v_n, v_desc, v_tid));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Referencias cruzadas: el INSERT ya lo cubren 3.3 y 3.4; acá se prueba el UPDATE, que es lo que usa el front al editar.
do $$
declare
  c_caso constant text := '17.25 B no puede apuntar con UPDATE una devolución PROPIA a un viaje de A (23503, devoluciones_viaje_fk) ni a un cliente de A (23503, devoluciones_cliente_fk): la fila queda exactamente igual';
  v_antes jsonb; v_despues jsonb; v_a text; v_b text;
begin
  select to_jsonb(d) into v_antes from public.devoluciones d where d.id = (public._test_get('s17_db_x'))::uuid;
  v_a := public._test_sqlstate(format(
    'update public.devoluciones set viaje_id = %L::uuid where id = %L::uuid',
    public._test_get('s17_v1'), public._test_get('s17_db_x')));
  v_b := public._test_sqlstate(format(
    'update public.devoluciones set cliente_id = %L::uuid where id = %L::uuid',
    public._test_get('s17_ca1'), public._test_get('s17_db_x')));
  select to_jsonb(d) into v_despues from public.devoluciones d where d.id = (public._test_get('s17_db_x'))::uuid;
  perform public._test_chk(c_caso,
    v_a like '23503|%devoluciones_viaje_fk%' and v_b like '23503|%devoluciones_cliente_fk%'
      and v_antes is not null and v_antes = v_despues,
    format('viaje de A: %s | cliente de A: %s | fila igual=%s', v_a, v_b, v_antes = v_despues));
end
$$;

-- Sin oráculo de existencia: el error es el mismo para un viaje o cliente de A que para uno inexistente.
-- PostgREST le muestra al cliente el código, el mensaje, el DETAIL ("details") y el HINT ("hint"): se
-- comparan todos (y el constraint). El DETAIL de una FK, si lo trae, nombra la clave consultada
-- (transportista_id, viaje_id)=(<tenant>, <id>), que es distinta en cada intento: por eso se comparan con
-- los uuids normalizados. Además, ninguna parte del error puede nombrar al tenant de A ni a su viaje o cliente.
do $$
declare
  c_caso constant text := '17.26 El error de B al apuntar a un viaje o a un cliente de A es idéntico al de apuntar a uno inexistente (mismo SQLSTATE, constraint, mensaje, DETAIL y HINT, con los uuids normalizados; en UPDATE y en INSERT) y ninguna parte del error nombra a A: no sirve de oráculo de existencia';
  c_uuid constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  v_db text := public._test_get('s17_db_x');
  v_a text[]; v_b text[]; v_ok boolean; v_nombra_a boolean;
begin
  v_a := array[
    -- UPDATE: viaje / cliente de A
    public._test_error_completo(format('update public.devoluciones set viaje_id = %L::uuid where id = %L::uuid', public._test_get('s17_v1'), v_db)),
    public._test_error_completo(format('update public.devoluciones set cliente_id = %L::uuid where id = %L::uuid', public._test_get('s17_ca1'), v_db)),
    -- INSERT: viaje / cliente de A
    public._test_error_completo(format('insert into public.devoluciones (viaje_id, cliente_id, motivo) values (%L::uuid, %L::uuid, ''otro'')', public._test_get('s17_v1'), public._test_get('s17_cb'))),
    public._test_error_completo(format('insert into public.devoluciones (viaje_id, cliente_id, motivo) values (%L::uuid, %L::uuid, ''otro'')', public._test_get('s17_vb'), public._test_get('s17_ca1')))
  ];
  v_b := array[
    -- los mismos cuatro con un id que no existe en ningún tenant
    public._test_error_completo(format('update public.devoluciones set viaje_id = gen_random_uuid() where id = %L::uuid', v_db)),
    public._test_error_completo(format('update public.devoluciones set cliente_id = gen_random_uuid() where id = %L::uuid', v_db)),
    public._test_error_completo(format('insert into public.devoluciones (viaje_id, cliente_id, motivo) values (gen_random_uuid(), %L::uuid, ''otro'')', public._test_get('s17_cb'))),
    public._test_error_completo(format('insert into public.devoluciones (viaje_id, cliente_id, motivo) values (%L::uuid, gen_random_uuid(), ''otro'')', public._test_get('s17_vb')))
  ];
  select bool_and(a like 'sqlstate=23503%' and regexp_replace(a, c_uuid, '<uuid>', 'gi') = regexp_replace(b, c_uuid, '<uuid>', 'gi'))
    into v_ok
    from unnest(v_a, v_b) as t(a, b);
  -- B nunca manda el tenant de A, así que no tiene por qué aparecer; los ids de A que B sí mandó tampoco
  -- (si algún día Postgres repitiera la clave en el DETAIL, este caso falla a propósito y hay que revisarlo).
  select coalesce(bool_or(strpos(x, (public._test_get('tenant_a_id'))) > 0
                          or strpos(x, (public._test_get('s17_v1'))) > 0
                          or strpos(x, (public._test_get('s17_ca1'))) > 0), false)
    into v_nombra_a
    from unnest(v_a || v_b) as t(x);
  perform public._test_chk(c_caso, v_ok and not v_nombra_a,
    format('nombra a A=%s | de A: %s || inexistentes: %s', v_nombra_a,
      replace(array_to_string(v_a, ' // '), E'\n', ' ; '), replace(array_to_string(v_b, ' // '), E'\n', ' ; ')));
end
$$;

do $$
declare
  c_caso constant text := '17.27 B no puede cambiar el transportista_id de una devolución propia (42501): la fila queda en B';
  v_res text; v_tid uuid; v_ref uuid;
begin
  v_res := public._test_sqlstate(format(
    'update public.devoluciones set transportista_id = %L::uuid where id = %L::uuid',
    public._test_get('tenant_a_id'), public._test_get('s17_db_x')));
  select transportista_id, client_ref into v_tid, v_ref
    from public.devoluciones where id = (public._test_get('s17_db_x'))::uuid;
  perform public._test_chk(c_caso,
    v_res like '42501|%No se puede cambiar el transportista_id%'
      and v_tid = (public._test_get('tenant_b_id'))::uuid and v_ref = (public._test_get('s17_ref_x'))::uuid,
    format('resultado=%s | tenant de la fila=%s', v_res, v_tid));
end
$$;

reset role;

-- El chofer de A: la policy es por tenant, no por rol.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_chofer'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '17.28 El chofer de A (rol chofer) también crea, edita y borra devoluciones de A, incluida una que creó el admin (la policy es por tenant, no por rol), y no puede tocar las de B';
  dch uuid := (public._test_get('s17_dch'))::uuid;
  v_rol public.rol_miembro; v_ve int; v_id uuid; v_tid uuid; v_r_edit int; v_r_edit_admin int; v_desc_admin text;
  v_r_del int; v_r_del_admin int; v_dch_existe boolean; v_r_b int;
begin
  select rol into v_rol from public.miembros where user_id = (public._test_get('uid_a_chofer'))::uuid;
  select count(*) into v_ve from public.devoluciones where id = dch;

  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion, client_ref)
    values ((public._test_get('s17_v1'))::uuid, (public._test_get('s17_ca1'))::uuid,
            'otro', 'creada por el chofer', (public._test_get('s17_ref_ch'))::uuid)
    returning id, transportista_id into v_id, v_tid;
  update public.devoluciones set motivo = 'vencimiento', descripcion = 'editada por el chofer' where id = v_id;
  get diagnostics v_r_edit = row_count;
  update public.devoluciones set descripcion = 'editada por el chofer (la creó el admin)' where id = dch;
  get diagnostics v_r_edit_admin = row_count;
  select descripcion into v_desc_admin from public.devoluciones where id = dch;

  delete from public.devoluciones where id = v_id;
  get diagnostics v_r_del = row_count;
  delete from public.devoluciones where id = dch;
  get diagnostics v_r_del_admin = row_count;
  select exists(select 1 from public.devoluciones where id = dch) into v_dch_existe;

  update public.devoluciones set descripcion = 'Hackeada por el chofer de A'
   where id = (public._test_get('s17_db_x'))::uuid;
  get diagnostics v_r_b = row_count;

  perform public._test_chk(c_caso,
    v_rol = 'chofer' and v_ve = 1 and v_tid = (public._test_get('tenant_a_id'))::uuid
      and v_r_edit = 1 and v_r_edit_admin = 1 and v_desc_admin = 'editada por el chofer (la creó el admin)'
      and v_r_del = 1 and v_r_del_admin = 1 and not v_dch_existe and v_r_b = 0,
    format('rol=%s ve la del admin=%s | tenant de la creada=%s | editar: propia=%s, del admin=%s | borrar: propia=%s, del admin=%s (existe=%s) | UPDATE sobre la de B=%s',
      v_rol, v_ve, v_tid, v_r_edit, v_r_edit_admin, v_r_del, v_r_del_admin, v_dch_existe, v_r_b));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Un usuario autenticado sin tenant.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_sin_tenant'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '17.29 Un usuario sin tenant no ve devoluciones ni puede crearlas (42501), ni siquiera mandando el transportista_id de A';
  v_n int; v_a text; v_b text;
begin
  select count(*) into v_n from public.devoluciones;
  v_a := public._test_sqlstate(format(
    $q$insert into public.devoluciones (viaje_id, cliente_id, motivo) values (%L::uuid, %L::uuid, 'otro')$q$,
    public._test_get('s17_v1'), public._test_get('s17_ca1')));
  v_b := public._test_sqlstate(format(
    $q$insert into public.devoluciones (transportista_id, viaje_id, cliente_id, motivo) values (%L::uuid, %L::uuid, %L::uuid, 'otro')$q$,
    public._test_get('tenant_a_id'), public._test_get('s17_v1'), public._test_get('s17_ca1')));
  perform public._test_chk(c_caso,
    v_n = 0 and v_a like '42501|%' and v_b like '42501|%',
    format('vio %s | insert sin tenant: %s | insert con el tenant de A: %s', v_n, v_a, v_b));
end
$$;

reset role;

-- Como postgres: integridad general tras todo lo anterior.
do $$
declare
  c_caso constant text := '17.30 Como postgres: ninguna devolución de toda la base apunta a un viaje o a un cliente de otro tenant, ni a uno inexistente (y hay devoluciones, para que el chequeo no sea vacío)';
  v_cruzadas int; v_viaje_inexistente int; v_cliente_inexistente int; v_total int;
begin
  -- Se une solo por id (sin el tenant) a propósito: así un cruce entre tenants no se esconde detrás de la FK compuesta.
  select count(*) into v_cruzadas
    from public.devoluciones d
    join public.viajes v on v.id = d.viaje_id
    join public.clientes c on c.id = d.cliente_id
   where d.transportista_id <> v.transportista_id or d.transportista_id <> c.transportista_id;
  select count(*) into v_viaje_inexistente
    from public.devoluciones d where not exists (select 1 from public.viajes v where v.id = d.viaje_id);
  select count(*) into v_cliente_inexistente
    from public.devoluciones d where not exists (select 1 from public.clientes c where c.id = d.cliente_id);
  select count(*) into v_total from public.devoluciones;
  perform public._test_chk(c_caso,
    v_cruzadas = 0 and v_viaje_inexistente = 0 and v_cliente_inexistente = 0 and v_total > 0,
    format('cruzadas=%s con viaje inexistente=%s con cliente inexistente=%s devoluciones en la base=%s',
      v_cruzadas, v_viaje_inexistente, v_cliente_inexistente, v_total));
end
$$;

do $$
declare
  c_caso constant text := '17.31 Como postgres, tras los intentos de B: X e Y existen una vez por tenant, W solo en A, no hay duplicados por (tenant, client_ref), y cada devolución conserva su propia edición (la de A la de A, la de B la de B)';
  v_x int; v_y int; v_w int; v_dups int;
  v_d1_desc text; v_d1_tid uuid; v_d1_ref uuid; v_dw_desc text; v_dw_ref uuid; v_db_desc text; v_db_tid uuid;
begin
  select count(*) into v_x from public.devoluciones where client_ref = (public._test_get('s17_ref_x'))::uuid;
  select count(*) into v_y from public.devoluciones where client_ref = (public._test_get('s17_ref_y'))::uuid;
  select count(*) into v_w from public.devoluciones where client_ref = (public._test_get('s17_ref_w'))::uuid;
  select count(*) into v_dups from (
    select transportista_id, client_ref from public.devoluciones
     where client_ref is not null group by 1, 2 having count(*) > 1
  ) d;
  select descripcion, transportista_id, client_ref into v_d1_desc, v_d1_tid, v_d1_ref
    from public.devoluciones where id = (public._test_get('s17_d1'))::uuid;
  select descripcion, client_ref into v_dw_desc, v_dw_ref
    from public.devoluciones where id = (public._test_get('s17_dw'))::uuid;
  select descripcion, transportista_id into v_db_desc, v_db_tid
    from public.devoluciones where id = (public._test_get('s17_db_x'))::uuid;
  perform public._test_chk(c_caso,
    v_x = 2 and v_y = 2 and v_w = 1 and v_dups = 0
      and v_d1_desc = 'D1 editada 2' and v_d1_tid = (public._test_get('tenant_a_id'))::uuid
      and v_d1_ref = (public._test_get('s17_ref_x'))::uuid
      and v_dw_desc = 'DW editada por A' and v_dw_ref = (public._test_get('s17_ref_w'))::uuid
      and v_db_desc = 'B reedita X' and v_db_tid = (public._test_get('tenant_b_id'))::uuid,
    format('X=%s Y=%s W=%s duplicados=%s | D1: desc=%s tenant=%s | DW: desc=%s | DB: desc=%s tenant=%s',
      v_x, v_y, v_w, v_dups, v_d1_desc, v_d1_tid, v_dw_desc, v_db_desc, v_db_tid));
end
$$;

-- ---------------------------------------------------------------------
-- 18) Clientes: CRUD, aislamiento y client_ref (migración 009)
-- ---------------------------------------------------------------------
-- Requiere 009_clientes_client_ref.sql aplicada. La Etapa 5a no usa
-- funciones de base: el front guarda cada cliente (la pantalla de alta y el
-- "+ Nuevo cliente" al vuelo desde el viaje) con un INSERT directo con
-- client_ref (si falla con 23505 en clientes_transportista_client_ref_uidx,
-- el cliente ya estaba guardado), lo edita con UPDATE (nombre, teléfono,
-- email y dirección; por id, o por client_ref si el usuario cambió datos
-- entre intentos), lo borra con DELETE y lo lista con SELECT. Esta sección
-- prueba eso y que RLS, las FK compuestas y los triggers de 002 y 009 lo
-- sostienen entre tenants.
-- Lo que ya cubren otras secciones no se repite: el aislamiento básico por
-- id (1.5, 1.12, 1.18 y 1.24), el INSERT de una entrega o una devolución de
-- B apuntando a un cliente de A (3.2 y 3.4), el oráculo por PK al insertar
-- un cliente con el id de otro tenant (3.9), que anon no lee clientes (8.1)
-- y que un usuario sin tenant no los ve (8.10). El RESTRICT de
-- devoluciones_cliente_fk ya está en 17.18; acá se repite junto al de
-- entregas_cliente_fk, mirando además el nombre del constraint.
--
-- Datos propios (se crean acá; de las secciones anteriores solo se usan los
-- tenants y usuarios del setup y el helper _test_sqlstate de la sección 13):
--   A: un viaje V (para la entrega y la devolución de los casos de RESTRICT)
--      y un cliente CCH sin client_ref (lo edita y lo borra el chofer). Los
--      demás clientes los crea cada caso.
--   B: nada previo (sus clientes los crea cada caso).
-- Referencias: X (la usan A y B, cada uno la suya), Y (la usa A; B la manda
-- forzando el transportista_id de A), W (solo A), N (un valor nuevo con el
-- que se intenta reescribir un client_ref) y CH (la usa el chofer).
--
-- SQLSTATE de ON DELETE RESTRICT: en PostgreSQL 17 (la versión de Supabase
-- hoy) un DELETE que viola un RESTRICT da 23503 (foreign_key_violation); en
-- PostgreSQL 18 (p.ej. PGlite 0.5.x) da 23001 (restrict_violation). Los casos
-- de esta sección que dependen de eso (18.12 y 18.13) aceptan los dos
-- códigos y, para no confundirlo con otro error de FK, exigen además el
-- nombre del constraint: el archivo corre igual en las dos versiones sin
-- parchear nada.

select public._test_set('s18_ref_x',  'ffffffff-0000-4000-8000-000000001801');
select public._test_set('s18_ref_y',  'ffffffff-0000-4000-8000-000000001802');
select public._test_set('s18_ref_w',  'ffffffff-0000-4000-8000-000000001803');
select public._test_set('s18_ref_n',  'ffffffff-0000-4000-8000-000000001804');
select public._test_set('s18_ref_ch', 'ffffffff-0000-4000-8000-000000001805');

-- Datos propios de A.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_v uuid; v_cch uuid;
begin
  insert into public.viajes (origen, destino) values ('Origen S18', 'Destino S18') returning id into v_v;
  perform public._test_set('s18_v', v_v::text);
  insert into public.clientes (nombre) values ('Cliente CCH para el chofer (sección 18)') returning id into v_cch;
  perform public._test_set('s18_cch', v_cch::text);
exception when others then
  perform public._test_set('s18_error_setup_a', sqlerrm);
end
$$;

reset role;

-- Como postgres: los datos de la sección quedaron como se describe arriba.
do $$
declare
  c_caso constant text := '18.0 setup: A creó sin excepciones el viaje V y el cliente CCH de la sección, los dos en su tenant';
  v_ta uuid := (public._test_get('tenant_a_id'))::uuid;
  v_viaje int; v_cch int;
begin
  select count(*) into v_viaje from public.viajes
   where transportista_id = v_ta and id = (public._test_get('s18_v'))::uuid;
  select count(*) into v_cch from public.clientes
   where transportista_id = v_ta and id = (public._test_get('s18_cch'))::uuid;
  perform public._test_chk(c_caso,
    public._test_get('s18_error_setup_a') is null and v_viaje = 1 and v_cch = 1,
    format('error_a=%s viaje=%s cliente CCH=%s', public._test_get('s18_error_setup_a'), v_viaje, v_cch));
end
$$;

-- Como postgres: las piezas de la migración 009.
do $$
declare
  c_caso constant text := '18.1 Migración 009: clientes.client_ref existe, es uuid, admite NULL, no tiene default y tiene comentario';
  v_tipo text; v_notnull boolean; v_default boolean; v_comentario text;
begin
  select a.atttypid::regtype::text, a.attnotnull, a.atthasdef, col_description(a.attrelid, a.attnum)
    into v_tipo, v_notnull, v_default, v_comentario
    from pg_attribute a
   where a.attrelid = 'public.clientes'::regclass and a.attname = 'client_ref' and not a.attisdropped;
  perform public._test_chk(c_caso,
    v_tipo = 'uuid' and v_notnull is false and v_default is false and v_comentario is not null,
    format('tipo=%s not_null=%s default=%s comentario=%s', v_tipo, v_notnull, v_default, v_comentario is not null));
end
$$;

do $$
declare
  c_caso constant text := '18.2 Migración 009: clientes_transportista_client_ref_uidx es un índice ÚNICO y PARCIAL (where client_ref is not null) sobre (transportista_id, client_ref), en ese orden y sin otras columnas ni expresiones';
  v_unico boolean; v_valido boolean; v_pred text; v_nkeys int; v_expr boolean; v_cols text[];
begin
  select i.indisunique, i.indisvalid, pg_get_expr(i.indpred, i.indrelid), i.indnkeyatts, i.indexprs is not null,
         (select array_agg(a.attname::text order by k.ord)
            from unnest(i.indkey::int2[]) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum)
    into v_unico, v_valido, v_pred, v_nkeys, v_expr, v_cols
    from pg_index i
    join pg_class c on c.oid = i.indexrelid
   where i.indrelid = 'public.clientes'::regclass and c.relname = 'clientes_transportista_client_ref_uidx';
  perform public._test_chk(c_caso,
    v_unico and v_valido and v_pred = '(client_ref IS NOT NULL)' and v_nkeys = 2 and v_expr is false
      and v_cols = array['transportista_id', 'client_ref']::text[],
    format('unico=%s valido=%s predicado=%s columnas=%s (de clave: %s) expresiones=%s', v_unico, v_valido, v_pred, v_cols, v_nkeys, v_expr));
end
$$;

do $$
declare
  c_caso constant text := '18.3 Migración 009: fn_bloquear_cambio_client_ref_cliente es SECURITY INVOKER con search_path fijo y sin EXECUTE para anon, authenticated ni public; trg_25_bloquear_cambio_client_ref es BEFORE UPDATE FOR EACH ROW sobre clientes y está habilitado; los BEFORE UPDATE de la tabla disparan en el orden trg_20 -> trg_25 -> trg_30';
  v_fn oid; v_invoker boolean; v_path boolean; v_anon boolean; v_auth boolean; v_public boolean;
  v_trg int; v_orden text[];
begin
  select p.oid, not p.prosecdef, coalesce(p.proconfig::text like '%search_path=public%', false),
         has_function_privilege('anon', p.oid, 'execute'),
         has_function_privilege('authenticated', p.oid, 'execute'),
         has_function_privilege('public', p.oid, 'execute')
    into v_fn, v_invoker, v_path, v_anon, v_auth, v_public
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_bloquear_cambio_client_ref_cliente';

  -- tgtype: 1 = FOR EACH ROW, 2 = BEFORE, 4 = INSERT, 8 = DELETE, 16 = UPDATE, 32 = TRUNCATE.
  select count(*) into v_trg
    from pg_trigger t
   where t.tgrelid = 'public.clientes'::regclass
     and t.tgname = 'trg_25_bloquear_cambio_client_ref'
     and t.tgfoid = v_fn
     and not t.tgisinternal and t.tgenabled = 'O'
     and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16
     and (t.tgtype & (4 | 8 | 32)) = 0;

  select array_agg(t.tgname::text order by t.tgname) into v_orden
    from pg_trigger t
   where t.tgrelid = 'public.clientes'::regclass and not t.tgisinternal
     and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16;

  perform public._test_chk(c_caso,
    v_fn is not null and v_invoker and v_path and v_anon is false and v_auth is false and v_public is false
      and v_trg = 1
      and v_orden = array['trg_20_bloquear_cambio_transportista_id', 'trg_25_bloquear_cambio_client_ref', 'trg_30_set_updated_at']::text[],
    format('funcion=%s invoker=%s search_path=%s EXECUTE anon=%s authenticated=%s public=%s | trigger 25 ok=%s | BEFORE UPDATE en orden: %s',
      v_fn is not null, v_invoker, v_path, v_anon, v_auth, v_public, v_trg = 1, v_orden));
end
$$;

-- A: alta con client_ref, edición, client_ref inmutable y borrado.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '18.4 A da de alta clientes con nombre, teléfono, email, dirección y client_ref (X, Y, W): quedan en su tenant, con el client_ref intacto (el primero, con todos sus datos)';
  v_id uuid; v_tid uuid; v_ref uuid; v_nombre text; v_tel text; v_mail text; v_dir text;
  v_id_y uuid; v_tid_y uuid; v_ref_y uuid; v_id_w uuid; v_tid_w uuid; v_ref_w uuid;
begin
  insert into public.clientes (nombre, contacto_telefono, contacto_email, direccion, client_ref)
    values ('Cliente X de A (sección 18)', '0341-111', 'x@test.elan', 'Calle X 1', (public._test_get('s18_ref_x'))::uuid)
    returning id, transportista_id, client_ref, nombre, contacto_telefono, contacto_email, direccion
      into v_id, v_tid, v_ref, v_nombre, v_tel, v_mail, v_dir;
  perform public._test_set('s18_cx', v_id::text);

  insert into public.clientes (nombre, client_ref)
    values ('Cliente Y de A (sección 18)', (public._test_get('s18_ref_y'))::uuid)
    returning id, transportista_id, client_ref into v_id_y, v_tid_y, v_ref_y;
  perform public._test_set('s18_cy', v_id_y::text);

  insert into public.clientes (nombre, client_ref)
    values ('Cliente W de A (sección 18)', (public._test_get('s18_ref_w'))::uuid)
    returning id, transportista_id, client_ref into v_id_w, v_tid_w, v_ref_w;
  perform public._test_set('s18_cw', v_id_w::text);

  perform public._test_chk(c_caso,
    v_tid = (public._test_get('tenant_a_id'))::uuid
      and v_tid_y = (public._test_get('tenant_a_id'))::uuid
      and v_tid_w = (public._test_get('tenant_a_id'))::uuid
      and v_ref = (public._test_get('s18_ref_x'))::uuid
      and v_ref_y = (public._test_get('s18_ref_y'))::uuid
      and v_ref_w = (public._test_get('s18_ref_w'))::uuid
      and v_nombre = 'Cliente X de A (sección 18)' and v_tel = '0341-111'
      and v_mail = 'x@test.elan' and v_dir = 'Calle X 1',
    format('tenants=%s/%s/%s refs=%s/%s/%s nombre=%s tel=%s mail=%s dir=%s',
      v_tid, v_tid_y, v_tid_w, v_ref, v_ref_y, v_ref_w, v_nombre, v_tel, v_mail, v_dir));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '18.5 Reintento (INSERT directo) con el mismo client_ref falla con 23505 en el índice clientes_transportista_client_ref_uidx, sin DETAIL con los valores de la clave, y sigue habiendo 1 fila';
  v_state text; v_msg text; v_constraint text; v_detail text; v_n int;
begin
  insert into public.clientes (nombre, contacto_telefono, contacto_email, direccion, client_ref)
    values ('Cliente X de A (sección 18)', '0341-111', 'x@test.elan', 'Calle X 1', (public._test_get('s18_ref_x'))::uuid);
  perform public._test_chk(c_caso, false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text,
                          v_constraint = constraint_name, v_detail = pg_exception_detail;
  -- Bloque propio: sin la columna (009 sin aplicar) el caso falla en vez de cortar el script.
  begin
    select count(*) into v_n from public.clientes where client_ref = (public._test_get('s18_ref_x'))::uuid;
  exception when others then
    v_n := null;
  end;
  perform public._test_chk(c_caso,
    v_state = '23505' and v_constraint = 'clientes_transportista_client_ref_uidx'
      and v_msg like '%clientes_transportista_client_ref_uidx%' and nullif(v_detail, '') is null and v_n = 1,
    format('sqlstate=%s constraint=%s detail=%s filas=%s :: %s', v_state, v_constraint, coalesce(v_detail, '(sin detalle)'), v_n, v_msg));
end
$$;

do $$
declare
  c_caso constant text := '18.6 Varios clientes con client_ref NULL conviven en el mismo tenant (omitido u omitido, o NULL explícito): el índice parcial los ignora';
  v_antes int; v_despues int; v_id uuid;
begin
  select count(*) into v_antes from public.clientes where client_ref is null;
  insert into public.clientes (nombre) values ('Cliente sin ref 1 (sección 18)') returning id into v_id;
  perform public._test_set('s18_cnull', v_id::text);
  insert into public.clientes (nombre) values ('Cliente sin ref 2 (sección 18)');
  insert into public.clientes (nombre, client_ref) values ('Cliente sin ref 3 (sección 18)', null);
  select count(*) into v_despues from public.clientes where client_ref is null;
  perform public._test_chk(c_caso, v_despues = v_antes + 3, format('antes=%s despues=%s', v_antes, v_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '18.7 UPDATE que cambia client_ref (valor -> otro valor) falla con 42501 y la fila queda exactamente igual';
  v_antes jsonb; v_despues jsonb; v_res text;
begin
  select to_jsonb(c) into v_antes from public.clientes c where c.id = (public._test_get('s18_cx'))::uuid;
  v_res := public._test_sqlstate(format(
    'update public.clientes set client_ref = %L::uuid where id = %L::uuid',
    public._test_get('s18_ref_n'), public._test_get('s18_cx')));
  select to_jsonb(c) into v_despues from public.clientes c where c.id = (public._test_get('s18_cx'))::uuid;
  perform public._test_chk(c_caso,
    v_res like '42501|%No se puede cambiar el client_ref de un cliente%' and v_antes is not null and v_antes = v_despues,
    format('resultado=%s | fila igual=%s', v_res, v_antes = v_despues));
end
$$;

do $$
declare
  c_caso constant text := '18.8 UPDATE que borra el client_ref (valor -> NULL) falla con 42501 y la fila queda exactamente igual';
  v_antes jsonb; v_despues jsonb; v_res text;
begin
  select to_jsonb(c) into v_antes from public.clientes c where c.id = (public._test_get('s18_cx'))::uuid;
  v_res := public._test_sqlstate(format(
    'update public.clientes set client_ref = null where id = %L::uuid', public._test_get('s18_cx')));
  select to_jsonb(c) into v_despues from public.clientes c where c.id = (public._test_get('s18_cx'))::uuid;
  perform public._test_chk(c_caso,
    v_res like '42501|%No se puede cambiar el client_ref de un cliente%' and v_antes is not null and v_antes = v_despues,
    format('resultado=%s | fila igual=%s', v_res, v_antes = v_despues));
end
$$;

do $$
declare
  c_caso constant text := '18.9 UPDATE que asigna client_ref a un cliente que no tenía (NULL -> valor) falla con 42501 y la fila queda exactamente igual';
  v_antes jsonb; v_despues jsonb; v_res text;
begin
  select to_jsonb(c) into v_antes from public.clientes c where c.id = (public._test_get('s18_cnull'))::uuid;
  v_res := public._test_sqlstate(format(
    'update public.clientes set client_ref = %L::uuid where id = %L::uuid',
    public._test_get('s18_ref_n'), public._test_get('s18_cnull')));
  select to_jsonb(c) into v_despues from public.clientes c where c.id = (public._test_get('s18_cnull'))::uuid;
  perform public._test_chk(c_caso,
    v_res like '42501|%No se puede cambiar el client_ref de un cliente%'
      and v_antes is not null and v_antes = v_despues and (v_despues ->> 'client_ref') is null,
    format('resultado=%s | fila igual=%s', v_res, v_antes = v_despues));
end
$$;

do $$
declare
  c_caso constant text := '18.10 A edita nombre, teléfono, email y dirección con UPDATE (sin mencionar el client_ref, reenviando el MISMO valor, vaciando un dato de contacto, o reenviando NULL en un cliente que no lo tenía): se aplican los cambios y no cambian ni el tenant, ni el client_ref, ni el id';
  v_r1 int; v_r2 int; v_r3 int;
  v_id uuid; v_tid uuid; v_ref uuid; v_nombre text; v_tel text; v_mail text; v_dir text;
  v_ref_null uuid; v_dir_null text;
begin
  update public.clientes
     set nombre = 'Cliente X editado (sección 18)', contacto_telefono = '0341-222',
         contacto_email = 'x2@test.elan', direccion = 'Calle X 2'
   where id = (public._test_get('s18_cx'))::uuid;
  get diagnostics v_r1 = row_count;
  -- Reenviar el mismo client_ref (como haría un formulario que manda todo) tampoco molesta; vaciar el email también vale.
  update public.clientes set contacto_email = null, client_ref = (public._test_get('s18_ref_x'))::uuid
   where id = (public._test_get('s18_cx'))::uuid;
  get diagnostics v_r2 = row_count;
  update public.clientes set direccion = 'Dirección del cliente sin ref', client_ref = null
   where id = (public._test_get('s18_cnull'))::uuid;
  get diagnostics v_r3 = row_count;
  select id, transportista_id, client_ref, nombre, contacto_telefono, contacto_email, direccion
    into v_id, v_tid, v_ref, v_nombre, v_tel, v_mail, v_dir
    from public.clientes where id = (public._test_get('s18_cx'))::uuid;
  select client_ref, direccion into v_ref_null, v_dir_null
    from public.clientes where id = (public._test_get('s18_cnull'))::uuid;
  perform public._test_chk(c_caso,
    v_r1 = 1 and v_r2 = 1 and v_r3 = 1
      and v_id = (public._test_get('s18_cx'))::uuid and v_tid = (public._test_get('tenant_a_id'))::uuid
      and v_ref = (public._test_get('s18_ref_x'))::uuid
      and v_nombre = 'Cliente X editado (sección 18)' and v_tel = '0341-222' and v_mail is null and v_dir = 'Calle X 2'
      and v_ref_null is null and v_dir_null = 'Dirección del cliente sin ref',
    format('filas=%s/%s/%s | X: tenant=%s ref=%s nombre=%s tel=%s mail=%s dir=%s | sin ref: ref=%s dir=%s',
      v_r1, v_r2, v_r3, v_tid, v_ref, v_nombre, v_tel, v_mail, v_dir, v_ref_null, v_dir_null));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '18.11 UPDATE ... WHERE client_ref = W del dueño (A) -el reintento con datos cambiados- afecta 1 fila y cambia solo lo pedido';
  v_rows int; v_nombre text; v_tel text; v_ref uuid; v_tid uuid;
begin
  update public.clientes set nombre = 'Cliente W editado por A (sección 18)', contacto_telefono = '0341-333'
   where client_ref = (public._test_get('s18_ref_w'))::uuid;
  get diagnostics v_rows = row_count;
  select nombre, contacto_telefono, client_ref, transportista_id into v_nombre, v_tel, v_ref, v_tid
    from public.clientes where id = (public._test_get('s18_cw'))::uuid;
  perform public._test_chk(c_caso,
    v_rows = 1 and v_nombre = 'Cliente W editado por A (sección 18)' and v_tel = '0341-333'
      and v_ref = (public._test_get('s18_ref_w'))::uuid and v_tid = (public._test_get('tenant_a_id'))::uuid,
    format('filas=%s nombre=%s tel=%s ref=%s tenant=%s', v_rows, v_nombre, v_tel, v_ref, v_tid));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- ON DELETE RESTRICT de entregas_cliente_fk y devoluciones_cliente_fk (código distinto en PG17 y PG18: ver la nota de la sección).
do $$
declare
  c_caso constant text := '18.12 Un cliente con una entrega no se puede borrar (ON DELETE RESTRICT de entregas_cliente_fk: 23503 en PostgreSQL 17, 23001 en PostgreSQL 18, y el error nombra entregas_cliente_fk): el cliente y la entrega siguen, y sin la entrega el cliente sí se borra';
  v_cli uuid; v_ent uuid; v_state text; v_msg text; v_cons text;
  v_cli_existe boolean; v_ent_existe boolean; v_r1 int; v_r2 int;
begin
  insert into public.clientes (nombre) values ('Cliente con entrega (sección 18)') returning id into v_cli;
  insert into public.entregas (viaje_id, cliente_id)
    values ((public._test_get('s18_v'))::uuid, v_cli) returning id into v_ent;
  begin
    delete from public.clientes where id = v_cli;
    perform public._test_chk(c_caso, false, 'no lanzó excepción: el cliente se borró teniendo una entrega');
    return;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_cons = constraint_name;
  end;
  select exists(select 1 from public.clientes where id = v_cli) into v_cli_existe;
  select exists(select 1 from public.entregas where id = v_ent) into v_ent_existe;
  -- Control positivo: sin la entrega, el único freno desaparece y el cliente se borra.
  delete from public.entregas where id = v_ent;
  get diagnostics v_r1 = row_count;
  delete from public.clientes where id = v_cli;
  get diagnostics v_r2 = row_count;
  perform public._test_chk(c_caso,
    v_state in ('23503', '23001') and v_cons = 'entregas_cliente_fk' and v_msg like '%entregas_cliente_fk%'
      and v_cli_existe and v_ent_existe and v_r1 = 1 and v_r2 = 1,
    format('sqlstate=%s constraint=%s cliente_existe=%s entrega_existe=%s | tras borrar la entrega: filas=%s, cliente borrado=%s :: %s',
      v_state, v_cons, v_cli_existe, v_ent_existe, v_r1, v_r2, v_msg));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '18.13 Un cliente con una devolución (y sin entregas) no se puede borrar (ON DELETE RESTRICT de devoluciones_cliente_fk: 23503 en PostgreSQL 17, 23001 en PostgreSQL 18, y el error nombra devoluciones_cliente_fk): el cliente y la devolución siguen, y sin la devolución el cliente sí se borra';
  v_cli uuid; v_dev uuid; v_state text; v_msg text; v_cons text;
  v_sin_entregas boolean; v_cli_existe boolean; v_dev_existe boolean; v_r1 int; v_r2 int;
begin
  insert into public.clientes (nombre) values ('Cliente con devolución (sección 18)') returning id into v_cli;
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion)
    values ((public._test_get('s18_v'))::uuid, v_cli, 'otro', 'devolución del RESTRICT (sección 18)') returning id into v_dev;
  select not exists(select 1 from public.entregas where cliente_id = v_cli) into v_sin_entregas;
  begin
    delete from public.clientes where id = v_cli;
    perform public._test_chk(c_caso, false, 'no lanzó excepción: el cliente se borró teniendo una devolución');
    return;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_cons = constraint_name;
  end;
  select exists(select 1 from public.clientes where id = v_cli) into v_cli_existe;
  select exists(select 1 from public.devoluciones where id = v_dev) into v_dev_existe;
  delete from public.devoluciones where id = v_dev;
  get diagnostics v_r1 = row_count;
  delete from public.clientes where id = v_cli;
  get diagnostics v_r2 = row_count;
  perform public._test_chk(c_caso,
    v_sin_entregas and v_state in ('23503', '23001') and v_cons = 'devoluciones_cliente_fk'
      and v_msg like '%devoluciones_cliente_fk%'
      and v_cli_existe and v_dev_existe and v_r1 = 1 and v_r2 = 1,
    format('sin entregas=%s sqlstate=%s constraint=%s cliente_existe=%s devolucion_existe=%s | tras borrar la devolución: filas=%s, cliente borrado=%s :: %s',
      v_sin_entregas, v_state, v_cons, v_cli_existe, v_dev_existe, v_r1, v_r2, v_msg));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '18.14 A borra un cliente propio sin entregas ni devoluciones (con client_ref): afecta 1 fila, desaparece, y no se borra ningún otro cliente del tenant';
  v_id uuid; v_antes int; v_despues int; v_rows int; v_existe boolean; v_otros int;
begin
  insert into public.clientes (nombre, client_ref) values ('Cliente para borrar (sección 18)', gen_random_uuid())
    returning id into v_id;
  select count(*) into v_antes from public.clientes;   -- incluye el recién creado
  delete from public.clientes where id = v_id;
  get diagnostics v_rows = row_count;
  select exists(select 1 from public.clientes where id = v_id) into v_existe;
  select count(*) into v_despues from public.clientes;
  select count(*) into v_otros from public.clientes
   where id in ((public._test_get('s18_cx'))::uuid, (public._test_get('s18_cy'))::uuid,
                (public._test_get('s18_cw'))::uuid, (public._test_get('s18_cnull'))::uuid,
                (public._test_get('s18_cch'))::uuid);
  perform public._test_chk(c_caso,
    v_rows = 1 and not v_existe and v_despues = v_antes - 1 and v_otros = 5,
    format('filas=%s existe=%s total %s -> %s clientes de la sección que siguen=%s', v_rows, v_existe, v_antes, v_despues, v_otros));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- B: mismo client_ref que A, sin oráculo, y no puede tocar nada de A.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '18.15 B da de alta un cliente con el MISMO client_ref X que ya usó A: funciona, queda en su tenant y B ve una sola fila con ese client_ref (la suya)';
  v_id uuid; v_tid uuid; v_ref uuid; v_n int; v_tid_vista uuid; v_nombre text;
begin
  insert into public.clientes (nombre, client_ref)
    values ('Cliente X de B (sección 18)', (public._test_get('s18_ref_x'))::uuid)
    returning id, transportista_id, client_ref into v_id, v_tid, v_ref;
  perform public._test_set('s18_cbx', v_id::text);
  select count(*), min(transportista_id::text)::uuid, min(nombre) into v_n, v_tid_vista, v_nombre
    from public.clientes where client_ref = (public._test_get('s18_ref_x'))::uuid;
  perform public._test_chk(c_caso,
    v_tid = (public._test_get('tenant_b_id'))::uuid and v_ref = (public._test_get('s18_ref_x'))::uuid
      and v_n = 1 and v_tid_vista = (public._test_get('tenant_b_id'))::uuid and v_nombre = 'Cliente X de B (sección 18)',
    format('tenant=%s filas vistas=%s vista_de=%s nombre=%s', v_tid, v_n, v_tid_vista, v_nombre));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '18.16 Un segundo INSERT de B con ese mismo client_ref X falla con 23505 en clientes_transportista_client_ref_uidx (contra su propia fila), sin DETAIL, y B sigue con 1 sola fila';
  v_state text; v_msg text; v_constraint text; v_detail text; v_n int;
begin
  insert into public.clientes (nombre, client_ref)
    values ('Reintento de B (sección 18)', (public._test_get('s18_ref_x'))::uuid);
  perform public._test_chk(c_caso, false, 'no lanzó excepción');
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text,
                          v_constraint = constraint_name, v_detail = pg_exception_detail;
  begin
    select count(*) into v_n from public.clientes where client_ref = (public._test_get('s18_ref_x'))::uuid;
  exception when others then
    v_n := null;
  end;
  perform public._test_chk(c_caso,
    v_state = '23505' and v_constraint = 'clientes_transportista_client_ref_uidx'
      and nullif(v_detail, '') is null and v_n = 1,
    format('sqlstate=%s constraint=%s detail=%s filas=%s :: %s', v_state, v_constraint, coalesce(v_detail, '(sin detalle)'), v_n, v_msg));
end
$$;

-- Sin oráculo de existencia: B manda el transportista_id de A y un client_ref que A ya usó (Y).
-- Si el índice se evaluara contra el tenant de A, daría 23505 y B sabría que Y existe en A.
do $$
declare
  c_caso constant text := '18.17 B forzando el transportista_id de A + un client_ref que A ya usó (Y): sin error (sin oráculo) y el cliente queda en B';
  v_tid uuid;
begin
  insert into public.clientes (transportista_id, nombre, client_ref)
    values ((public._test_get('tenant_a_id'))::uuid, 'B forzando el tenant de A (sección 18)', (public._test_get('s18_ref_y'))::uuid)
    returning transportista_id into v_tid;
  perform public._test_chk(c_caso, v_tid = (public._test_get('tenant_b_id'))::uuid, 'quedó en ' || v_tid);
exception
  when unique_violation then
    perform public._test_chk(c_caso, false, 'B recibió 23505: hay oráculo de existencia :: ' || sqlerrm);
  when others then
    perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '18.18 B no ve ningún cliente de A: ni por id, ni por un client_ref que solo usó A, y todo lo que ve es de su tenant (y ve los suyos)';
  v_ajenos int; v_por_id int; v_por_ref int; v_propios int;
begin
  select count(*) into v_ajenos from public.clientes where transportista_id <> (public._test_get('tenant_b_id'))::uuid;
  select count(*) into v_por_id from public.clientes
   where id in ((public._test_get('s18_cx'))::uuid, (public._test_get('s18_cy'))::uuid,
                (public._test_get('s18_cw'))::uuid, (public._test_get('s18_cnull'))::uuid,
                (public._test_get('s18_cch'))::uuid);
  select count(*) into v_por_ref from public.clientes where client_ref = (public._test_get('s18_ref_w'))::uuid;
  select count(*) into v_propios from public.clientes where transportista_id = (public._test_get('tenant_b_id'))::uuid;
  perform public._test_chk(c_caso,
    v_ajenos = 0 and v_por_id = 0 and v_por_ref = 0 and v_propios >= 2,
    format('de otros tenants=%s | por id de A=%s | por client_ref W=%s | propios=%s', v_ajenos, v_por_id, v_por_ref, v_propios));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '18.19 UPDATE y DELETE de B sobre clientes de A afectan 0 filas y sin error: por id, por client_ref, borrando su client_ref y "mudándolos" al tenant de B';
  cx uuid := (public._test_get('s18_cx'))::uuid;
  w uuid := (public._test_get('s18_ref_w'))::uuid;
  v_r1 int; v_r2 int; v_r3 int; v_r4 int; v_r5 int; v_r6 int;
begin
  update public.clientes set nombre = 'Hackeado por B' where id = cx;
  get diagnostics v_r1 = row_count;
  update public.clientes set nombre = 'Hackeado por B' where client_ref = w;
  get diagnostics v_r2 = row_count;
  -- RLS descarta la fila antes de que corra el trigger de client_ref: 0 filas y sin error (no es un oráculo).
  update public.clientes set client_ref = null where id = cx;
  get diagnostics v_r3 = row_count;
  update public.clientes set transportista_id = (public._test_get('tenant_b_id'))::uuid where id = cx;
  get diagnostics v_r4 = row_count;
  delete from public.clientes where id = cx;
  get diagnostics v_r5 = row_count;
  delete from public.clientes where client_ref = w;
  get diagnostics v_r6 = row_count;
  perform public._test_chk(c_caso,
    v_r1 = 0 and v_r2 = 0 and v_r3 = 0 and v_r4 = 0 and v_r5 = 0 and v_r6 = 0,
    format('UPDATE por id=%s, por client_ref=%s, client_ref a NULL=%s, mudar de tenant=%s | DELETE por id=%s, por client_ref=%s',
      v_r1, v_r2, v_r3, v_r4, v_r5, v_r6));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '18.20 UPDATE ... WHERE client_ref = X (el reintento con datos cambiados) de B afecta 1 sola fila: la de B (A tiene su propia fila con X y no se toca)';
  v_rows int; v_n int; v_nombre text; v_tid uuid;
begin
  update public.clientes set nombre = 'B reedita X (sección 18)'
   where client_ref = (public._test_get('s18_ref_x'))::uuid;
  get diagnostics v_rows = row_count;
  select count(*), min(nombre), min(transportista_id::text)::uuid into v_n, v_nombre, v_tid
    from public.clientes where client_ref = (public._test_get('s18_ref_x'))::uuid;
  perform public._test_chk(c_caso,
    v_rows = 1 and v_n = 1 and v_nombre = 'B reedita X (sección 18)' and v_tid = (public._test_get('tenant_b_id'))::uuid,
    format('filas=%s vistas=%s nombre=%s tenant=%s', v_rows, v_n, v_nombre, v_tid));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- El chofer de A: la policy clientes_tenant_isolation (003) es por tenant, no por rol.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_chofer'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '18.21 El chofer de A (rol chofer) también crea (con client_ref), edita y borra clientes de A, incluido uno que creó el admin (la policy es por tenant, no por rol), y no puede tocar los de B';
  cch uuid := (public._test_get('s18_cch'))::uuid;
  cbx uuid := (public._test_get('s18_cbx'))::uuid;
  v_rol public.rol_miembro; v_ve int; v_id uuid; v_tid uuid; v_ref uuid; v_r_edit int; v_r_edit_admin int; v_nombre_admin text;
  v_r_del int; v_r_del_admin int; v_cch_existe boolean; v_r_b_upd int; v_r_b_del int;
begin
  select rol into v_rol from public.miembros where user_id = (public._test_get('uid_a_chofer'))::uuid;
  select count(*) into v_ve from public.clientes where id = cch;

  insert into public.clientes (nombre, client_ref)
    values ('Cliente creado por el chofer (sección 18)', (public._test_get('s18_ref_ch'))::uuid)
    returning id, transportista_id, client_ref into v_id, v_tid, v_ref;
  update public.clientes set nombre = 'Editado por el chofer (sección 18)', contacto_telefono = '0341-444' where id = v_id;
  get diagnostics v_r_edit = row_count;
  update public.clientes set nombre = 'Editado por el chofer (lo creó el admin)' where id = cch;
  get diagnostics v_r_edit_admin = row_count;
  select nombre into v_nombre_admin from public.clientes where id = cch;

  delete from public.clientes where id = v_id;
  get diagnostics v_r_del = row_count;
  delete from public.clientes where id = cch;
  get diagnostics v_r_del_admin = row_count;
  select exists(select 1 from public.clientes where id = cch) into v_cch_existe;

  update public.clientes set nombre = 'Hackeado por el chofer de A' where id = cbx;
  get diagnostics v_r_b_upd = row_count;
  delete from public.clientes where id = cbx;
  get diagnostics v_r_b_del = row_count;

  perform public._test_chk(c_caso,
    v_rol = 'chofer' and v_ve = 1 and v_tid = (public._test_get('tenant_a_id'))::uuid
      and v_ref = (public._test_get('s18_ref_ch'))::uuid
      and v_r_edit = 1 and v_r_edit_admin = 1 and v_nombre_admin = 'Editado por el chofer (lo creó el admin)'
      and v_r_del = 1 and v_r_del_admin = 1 and not v_cch_existe and v_r_b_upd = 0 and v_r_b_del = 0,
    format('rol=%s ve el del admin=%s | tenant del creado=%s ref=%s | editar: propio=%s, del admin=%s | borrar: propio=%s, del admin=%s (existe=%s) | sobre el de B: UPDATE=%s DELETE=%s',
      v_rol, v_ve, v_tid, v_ref, v_r_edit, v_r_edit_admin, v_r_del, v_r_del_admin, v_cch_existe, v_r_b_upd, v_r_b_del));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Un usuario autenticado sin tenant.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_sin_tenant'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '18.22 Un usuario sin tenant no ve clientes ni puede crearlos (42501): ni solo con el nombre, ni mandando el transportista_id de A, ni con un client_ref que A ya usó (no da 23505: sin oráculo)';
  v_n int; v_a text; v_b text; v_c text;
begin
  select count(*) into v_n from public.clientes;
  v_a := public._test_sqlstate($q$insert into public.clientes (nombre) values ('Cliente sin tenant')$q$);
  v_b := public._test_sqlstate(format(
    $q$insert into public.clientes (transportista_id, nombre) values (%L::uuid, 'Cliente sin tenant')$q$,
    public._test_get('tenant_a_id')));
  v_c := public._test_sqlstate(format(
    $q$insert into public.clientes (nombre, client_ref) values ('Cliente sin tenant', %L::uuid)$q$,
    public._test_get('s18_ref_w')));
  perform public._test_chk(c_caso,
    v_n = 0 and v_a like '42501|%' and v_b like '42501|%' and v_c like '42501|%',
    format('vio %s | insert: %s | con el tenant de A: %s | con el client_ref W: %s', v_n, v_a, v_b, v_c));
end
$$;

reset role;

-- Como postgres: integridad general tras todo lo anterior.
do $$
declare
  c_caso constant text := '18.23 Como postgres, tras los intentos de B: X e Y existen una vez por tenant, W solo en A, el client_ref del chofer ya no está (lo borró), no hay duplicados por (tenant, client_ref), y cada cliente conserva su propia edición (los de A la de A, el de B la de B)';
  v_x int; v_y int; v_w int; v_ch int; v_dups int;
  v_cx_nombre text; v_cx_tid uuid; v_cx_ref uuid; v_cw_nombre text; v_cw_ref uuid; v_cbx_nombre text; v_cbx_tid uuid;
begin
  select count(*) into v_x from public.clientes where client_ref = (public._test_get('s18_ref_x'))::uuid;
  select count(*) into v_y from public.clientes where client_ref = (public._test_get('s18_ref_y'))::uuid;
  select count(*) into v_w from public.clientes where client_ref = (public._test_get('s18_ref_w'))::uuid;
  select count(*) into v_ch from public.clientes where client_ref = (public._test_get('s18_ref_ch'))::uuid;
  select count(*) into v_dups from (
    select transportista_id, client_ref from public.clientes
     where client_ref is not null group by 1, 2 having count(*) > 1
  ) d;
  select nombre, transportista_id, client_ref into v_cx_nombre, v_cx_tid, v_cx_ref
    from public.clientes where id = (public._test_get('s18_cx'))::uuid;
  select nombre, client_ref into v_cw_nombre, v_cw_ref
    from public.clientes where id = (public._test_get('s18_cw'))::uuid;
  select nombre, transportista_id into v_cbx_nombre, v_cbx_tid
    from public.clientes where id = (public._test_get('s18_cbx'))::uuid;
  perform public._test_chk(c_caso,
    v_x = 2 and v_y = 2 and v_w = 1 and v_ch = 0 and v_dups = 0
      and v_cx_nombre = 'Cliente X editado (sección 18)' and v_cx_tid = (public._test_get('tenant_a_id'))::uuid
      and v_cx_ref = (public._test_get('s18_ref_x'))::uuid
      and v_cw_nombre = 'Cliente W editado por A (sección 18)' and v_cw_ref = (public._test_get('s18_ref_w'))::uuid
      and v_cbx_nombre = 'B reedita X (sección 18)' and v_cbx_tid = (public._test_get('tenant_b_id'))::uuid,
    format('X=%s Y=%s W=%s CH=%s duplicados=%s | CX: nombre=%s tenant=%s | CW: nombre=%s | CBX: nombre=%s tenant=%s',
      v_x, v_y, v_w, v_ch, v_dups, v_cx_nombre, v_cx_tid, v_cw_nombre, v_cbx_nombre, v_cbx_tid));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '18.24 Como postgres: ninguna entrega ni devolución de toda la base apunta a un cliente de otro tenant ni a uno inexistente (y hay entregas y devoluciones, para que el chequeo no sea vacío)';
  v_ent_cruzadas int; v_ent_huerfanas int; v_dev_cruzadas int; v_dev_huerfanas int; v_ent int; v_dev int;
begin
  -- Se une solo por id (sin el tenant) a propósito: así un cruce entre tenants no se esconde detrás de la FK compuesta.
  select count(*) into v_ent_cruzadas
    from public.entregas e join public.clientes c on c.id = e.cliente_id
   where c.transportista_id <> e.transportista_id;
  select count(*) into v_ent_huerfanas
    from public.entregas e where not exists (select 1 from public.clientes c where c.id = e.cliente_id);
  select count(*) into v_dev_cruzadas
    from public.devoluciones d join public.clientes c on c.id = d.cliente_id
   where c.transportista_id <> d.transportista_id;
  select count(*) into v_dev_huerfanas
    from public.devoluciones d where not exists (select 1 from public.clientes c where c.id = d.cliente_id);
  select count(*) into v_ent from public.entregas;
  select count(*) into v_dev from public.devoluciones;
  perform public._test_chk(c_caso,
    v_ent_cruzadas = 0 and v_ent_huerfanas = 0 and v_dev_cruzadas = 0 and v_dev_huerfanas = 0 and v_ent > 0 and v_dev > 0,
    format('entregas: cruzadas=%s huerfanas=%s (de %s) | devoluciones: cruzadas=%s huerfanas=%s (de %s)',
      v_ent_cruzadas, v_ent_huerfanas, v_ent, v_dev_cruzadas, v_dev_huerfanas, v_dev));
end
$$;

-- ---------------------------------------------------------------------
-- 19) Camiones: varios por tenant, gastos.camion_id, archivado,
--     coherencia, propagación, camión por defecto y crear_camion (migración 010)
-- ---------------------------------------------------------------------
-- Requiere 010_varios_camiones.sql aplicada (y la 007 para las funciones de
-- viajes, que la 010 no toca). El front da de alta camiones con
-- crear_camion (RPC), los edita, archiva y reactiva con UPDATE directo
-- (solo admin), manda gastos.camion_id en el INSERT/UPDATE de gastos y
-- viajes.camion_id por las funciones de viajes. Esta sección prueba eso y
-- las reglas de los triggers de la 010, entre tenants y por rol.
-- Lo que ya cubren otras secciones no se repite: B no ve, no edita ni borra
-- el camión de A por id (1.x), un viaje de B con el camión de A (3.7 y 14.9)
-- y que anon no lee camiones (8.5).
-- No hay casos anteriores que prueben el límite de un camión por tenant
-- (camiones_un_por_transportista): el setup crea un solo camión por tenant,
-- que sigue siendo válido. El caso 19.7 prueba que ahora se puede un segundo.
--
-- Camión por defecto: desde la 010, un viaje nuevo sin camión recibe el
-- único camión activo del tenant. En las secciones 13 a 18 A y B tienen un
-- solo camión (el del setup), así que sus viajes nuevos ya lo reciben; esas
-- secciones no miran el camión de sus viajes (salvo 14 y 15, que lo mandan
-- explícito) y pasan igual.
--
-- Datos propios (se crean acá; de las secciones anteriores solo se usan los
-- tenants, usuarios, camiones y categorías del setup y los helpers
-- _test_sqlstate de la sección 13 y _test_error_completo de la 17):
--   A: camiones A2 (por crear_camion), A3 (INSERT directo) y, más adelante,
--      AARCH (archivado) y A4/A5/A6 (para el RESTRICT); viajes VX (con el
--      camión del setup), VN y VNN (sin camión), y gastos sobre ellos.
--   B: dos camiones con patentes que también usa A.
--   C: un tenant nuevo (usuario propio) con 3 viajes y 3 gastos cargados SIN
--      camión (2 con litros): es el caso real de hoy. Se crea su primer camión.
--   D: un tenant nuevo cuyo primer camión se archiva antes de crear el segundo.
--
-- SQLSTATE de ON DELETE RESTRICT: en PostgreSQL 17 (la versión de Supabase
-- hoy) un DELETE que viola un RESTRICT da 23503 (foreign_key_violation); en
-- PostgreSQL 18 (p.ej. PGlite 0.5.x) da 23001 (restrict_violation). El caso
-- de esta sección que depende de eso (19.22) acepta los dos códigos y exige
-- además el nombre del constraint: el archivo corre igual en las dos
-- versiones sin parchear nada.
-- Concurrencia: el advisory lock de crear_camion y el FOR SHARE de la
-- coherencia solo se pueden probar con dos conexiones; acá se comprueba que
-- estén en el código (19.4 y 19.5), no su efecto.

-- Esta sección describe la 010 SOLA (gastos con litros y sin camión todavía
-- permitidos). Si la 011 ya está aplicada, se suelta su constraint dentro de
-- esta transacción de prueba (el ROLLBACK final lo devuelve); la sección 20 lo
-- vuelve a crear con las sentencias de la 011.
alter table public.gastos drop constraint if exists gastos_litros_camion_chk;

select public._test_set('uid_c_admin', 'c0c0c0c0-0000-0000-0000-000000000019');
select public._test_set('uid_d_admin', 'd0d0d0d0-0000-0000-0000-000000000019');

insert into auth.users (instance_id, id, aud, role, email)
values
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_c_admin'))::uuid, 'authenticated','authenticated','admin-c-s19@test.elan'),
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_d_admin'))::uuid, 'authenticated','authenticated','admin-d-s19@test.elan');

-- C: alta del tenant y lo que ya tenía cargado sin camión.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_c_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_tid uuid; v1 uuid; v2 uuid; v3 uuid; v_id uuid;
  v_comb uuid := (public._test_get('categoria_global_combustible_id'))::uuid;
  v_peajes uuid := (public._test_get('categoria_global_peajes_id'))::uuid;
begin
  v_tid := public.create_transportista('Transportes C (sección 19)');
  perform public._test_set('s19_tenant_c', v_tid::text);
  insert into public.viajes (origen, destino) values ('Origen C1', 'Destino C1') returning id into v1;
  insert into public.viajes (origen, destino) values ('Origen C2', 'Destino C2') returning id into v2;
  insert into public.viajes (origen, destino) values ('Origen C3', 'Destino C3') returning id into v3;
  perform public._test_set('s19_vc1', v1::text);
  perform public._test_set('s19_vc2', v2::text);
  perform public._test_set('s19_vc3', v3::text);
  insert into public.gastos (categoria_id, monto, litros, km_odometro, tanque_lleno)
    values (v_comb, 40000, 40, 100000, true) returning id into v_id;
  perform public._test_set('s19_gc_l1', v_id::text);
  insert into public.gastos (categoria_id, monto, litros, viaje_id)
    values (v_comb, 30000, 30, v1) returning id into v_id;
  perform public._test_set('s19_gc_l2', v_id::text);
  insert into public.gastos (categoria_id, monto, viaje_id)
    values (v_peajes, 900, v2) returning id into v_id;
  perform public._test_set('s19_gc_p', v_id::text);
exception when others then
  perform public._test_set('s19_error_setup_c', sqlerrm);
end
$$;

reset role;

-- D: solo el alta del tenant.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_d_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_tid uuid;
begin
  v_tid := public.create_transportista('Transportes D (sección 19)');
  perform public._test_set('s19_tenant_d', v_tid::text);
exception when others then
  perform public._test_set('s19_error_setup_d', sqlerrm);
end
$$;

reset role;

-- Como postgres: los datos de la sección quedaron como se describe arriba.
do $$
declare
  c_caso constant text := '19.0 setup: C y D son tenants nuevos y distintos de A y B; C tiene 0 camiones, 3 viajes sin camión y 3 gastos sin camión (2 con litros: la 010 todavía no exige camión para los litros, eso es la 011); D tiene 0 camiones; A y B tienen 1 camión cada uno (el del setup)';
  v_tc uuid := (public._test_get('s19_tenant_c'))::uuid;
  v_td uuid := (public._test_get('s19_tenant_d'))::uuid;
  v_cam_c int; v_viajes_c int; v_gastos_c int; v_litros_c int; v_cam_d int; v_cam_a int; v_cam_b int;
begin
  select count(*) into v_cam_c from public.camiones where transportista_id = v_tc;
  select count(*) into v_viajes_c from public.viajes where transportista_id = v_tc and camion_id is null;
  select count(*), count(*) filter (where litros is not null) into v_gastos_c, v_litros_c
    from public.gastos where transportista_id = v_tc and camion_id is null;
  select count(*) into v_cam_d from public.camiones where transportista_id = v_td;
  select count(*) into v_cam_a from public.camiones where transportista_id = (public._test_get('tenant_a_id'))::uuid;
  select count(*) into v_cam_b from public.camiones where transportista_id = (public._test_get('tenant_b_id'))::uuid;
  perform public._test_chk(c_caso,
    public._test_get('s19_error_setup_c') is null and public._test_get('s19_error_setup_d') is null
      and v_tc is not null and v_td is not null and v_tc <> v_td
      and v_tc not in ((public._test_get('tenant_a_id'))::uuid, (public._test_get('tenant_b_id'))::uuid)
      and v_cam_c = 0 and v_viajes_c = 3 and v_gastos_c = 3 and v_litros_c = 2
      and v_cam_d = 0 and v_cam_a = 1 and v_cam_b = 1,
    format('error_c=%s error_d=%s | C: camiones=%s viajes sin camión=%s gastos sin camión=%s (con litros %s) | D: camiones=%s | A: %s B: %s',
      public._test_get('s19_error_setup_c'), public._test_get('s19_error_setup_d'),
      v_cam_c, v_viajes_c, v_gastos_c, v_litros_c, v_cam_d, v_cam_a, v_cam_b));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Como postgres: las piezas de la migración 010.
do $$
declare
  c_caso constant text := '19.1 Migración 010: camiones.activa es boolean NOT NULL con default true y comentario; camiones_un_por_transportista ya no existe ni queda ningún único sobre (transportista_id) solo; camiones_transportista_id_key (transportista_id, id) sigue (sostiene las FK compuestas)';
  v_tipo text; v_notnull boolean; v_default text; v_comentario text; v_viejo int; v_unico_tenant int; v_key int;
begin
  select a.atttypid::regtype::text, a.attnotnull, pg_get_expr(d.adbin, d.adrelid), col_description(a.attrelid, a.attnum)
    into v_tipo, v_notnull, v_default, v_comentario
    from pg_attribute a
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attrelid = 'public.camiones'::regclass and a.attname = 'activa' and not a.attisdropped;
  select count(*) into v_viejo from pg_constraint
   where conrelid = 'public.camiones'::regclass and conname = 'camiones_un_por_transportista';
  select count(*) into v_unico_tenant from pg_index i
   where i.indrelid = 'public.camiones'::regclass and i.indisunique and i.indnkeyatts = 1
     and i.indkey[0] = (select attnum from pg_attribute where attrelid = 'public.camiones'::regclass and attname = 'transportista_id');
  select count(*) into v_key from pg_constraint c
   where c.conrelid = 'public.camiones'::regclass and c.conname = 'camiones_transportista_id_key' and c.contype = 'u'
     and (select array_agg(a.attname::text order by k.ord)
            from unnest(c.conkey) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) = array['transportista_id', 'id']::text[];
  perform public._test_chk(c_caso,
    v_tipo = 'boolean' and v_notnull and v_default = 'true' and v_comentario is not null
      and v_viejo = 0 and v_unico_tenant = 0 and v_key = 1,
    format('activa: tipo=%s not_null=%s default=%s comentario=%s | un_por_transportista=%s | únicos sobre (transportista_id)=%s | (transportista_id, id)=%s',
      v_tipo, v_notnull, v_default, v_comentario is not null, v_viejo, v_unico_tenant, v_key));
end
$$;

do $$
declare
  c_caso constant text := '19.2 Migración 010: camiones_patente_normalizada_chk exige ^[A-Z0-9]{1,20}$ y está validado; camiones_transportista_patente_key es un único (no parcial) sobre (transportista_id, patente), en ese orden; camiones_patente_chk de 001 sigue';
  v_chk text; v_chk_valido boolean; v_cols text[]; v_parcial boolean; v_viejo int;
begin
  select pg_get_constraintdef(c.oid), c.convalidated into v_chk, v_chk_valido
    from pg_constraint c
   where c.conrelid = 'public.camiones'::regclass and c.conname = 'camiones_patente_normalizada_chk' and c.contype = 'c';
  select (select array_agg(a.attname::text order by k.ord)
            from unnest(c.conkey) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum),
         i.indpred is not null
    into v_cols, v_parcial
    from pg_constraint c
    join pg_index i on i.indexrelid = c.conindid
   where c.conrelid = 'public.camiones'::regclass and c.conname = 'camiones_transportista_patente_key' and c.contype = 'u';
  select count(*) into v_viejo from pg_constraint
   where conrelid = 'public.camiones'::regclass and conname = 'camiones_patente_chk' and contype = 'c';
  perform public._test_chk(c_caso,
    v_chk like '%^[A-Z0-9]{1,20}$%' and v_chk_valido
      and v_cols = array['transportista_id', 'patente']::text[] and v_parcial is false and v_viejo = 1,
    format('check=%s validado=%s | único columnas=%s parcial=%s | camiones_patente_chk=%s', v_chk, v_chk_valido, v_cols, v_parcial, v_viejo));
end
$$;

do $$
declare
  c_caso constant text := '19.3 Migración 010: gastos.camion_id es uuid, admite NULL, sin default y con comentario; gastos_camion_fk es MATCH SIMPLE (transportista_id, camion_id) -> camiones (transportista_id, id) con ON DELETE RESTRICT y validada; gastos_transportista_camion_idx indexa (transportista_id, camion_id); viajes_camion_fk sigue igual';
  v_tipo text; v_notnull boolean; v_default boolean; v_comentario text;
  v_cols text[]; v_ref text; v_refcols text[]; v_del "char"; v_match "char"; v_valida boolean;
  v_idx text[]; v_idx_parcial boolean; v_viajes_fk "char";
begin
  select a.atttypid::regtype::text, a.attnotnull, a.atthasdef, col_description(a.attrelid, a.attnum)
    into v_tipo, v_notnull, v_default, v_comentario
    from pg_attribute a
   where a.attrelid = 'public.gastos'::regclass and a.attname = 'camion_id' and not a.attisdropped;
  select (select array_agg(a.attname::text order by k.ord)
            from unnest(c.conkey) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum),
         c.confrelid::regclass::text,
         (select array_agg(a.attname::text order by k.ord)
            from unnest(c.confkey) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum),
         c.confdeltype, c.confmatchtype, c.convalidated
    into v_cols, v_ref, v_refcols, v_del, v_match, v_valida
    from pg_constraint c
   where c.conrelid = 'public.gastos'::regclass and c.conname = 'gastos_camion_fk' and c.contype = 'f';
  select (select array_agg(a.attname::text order by k.ord)
            from unnest(i.indkey::int2[]) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum),
         i.indpred is not null
    into v_idx, v_idx_parcial
    from pg_index i join pg_class c on c.oid = i.indexrelid
   where i.indrelid = 'public.gastos'::regclass and c.relname = 'gastos_transportista_camion_idx';
  select c.confdeltype into v_viajes_fk from pg_constraint c
   where c.conrelid = 'public.viajes'::regclass and c.conname = 'viajes_camion_fk';
  perform public._test_chk(c_caso,
    v_tipo = 'uuid' and v_notnull is false and v_default is false and v_comentario is not null
      and v_cols = array['transportista_id', 'camion_id']::text[] and v_ref = 'camiones'
      and v_refcols = array['transportista_id', 'id']::text[] and v_del = 'r' and v_match = 's' and v_valida
      and v_idx = array['transportista_id', 'camion_id']::text[] and v_idx_parcial is false and v_viajes_fk = 'r',
    format('columna: tipo=%s not_null=%s default=%s comentario=%s | FK %s -> %s %s on delete=%s match=%s validada=%s | índice=%s parcial=%s | viajes_camion_fk on delete=%s',
      v_tipo, v_notnull, v_default, v_comentario is not null, v_cols, v_ref, v_refcols, v_del, v_match, v_valida, v_idx, v_idx_parcial, v_viajes_fk));
end
$$;

do $$
declare
  c_caso constant text := '19.4 Migración 010: fn_camion_por_defecto, fn_validar_camion y fn_propagar_camion_viaje son SECURITY INVOKER con search_path fijo y sin EXECUTE para anon, authenticated ni public (fn_validar_camion lee el viaje FOR SHARE); los triggers trg_21/trg_22/trg_50 son FOR EACH ROW, están habilitados, llaman a su función y disparan en este orden: gastos BEFORE INSERT 10-15-21-22, gastos BEFORE UPDATE 15-20-21-22-25-30, viajes BEFORE INSERT 10-21-22, viajes BEFORE UPDATE 20-22-25-30, viajes AFTER UPDATE solo trg_50 y ningún AFTER propio en gastos';
  v_n_fns int; v_mal text[]; v_share boolean; v_bind int;
  v_gi text[]; v_gu text[]; v_vi text[]; v_vu text[]; v_va text[]; v_ga text[];
begin
  select count(*) into v_n_fns from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('fn_camion_por_defecto', 'fn_validar_camion', 'fn_propagar_camion_viaje');
  select array_agg(p.proname::text order by p.proname) into v_mal
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('fn_camion_por_defecto', 'fn_validar_camion', 'fn_propagar_camion_viaje')
     and (p.prosecdef
          or not coalesce(p.proconfig::text like '%search_path=public%', false)
          or has_function_privilege('anon', p.oid, 'execute')
          or has_function_privilege('authenticated', p.oid, 'execute')
          or has_function_privilege('public', p.oid, 'execute'));
  -- Atado al SELECT del viaje (no a cualquier mención, que podría ser un comentario).
  select coalesce(bool_or(p.prosrc ~* 'v\.id\s*=\s*new\.viaje_id\s+for\s+share'), false) into v_share
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_validar_camion';

  -- tgtype: 1 = FOR EACH ROW, 2 = BEFORE, 4 = INSERT, 8 = DELETE, 16 = UPDATE, 32 = TRUNCATE, 64 = INSTEAD.
  select count(*) into v_bind
    from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal and t.tgenabled = 'O' and (t.tgtype & 1) = 1
     and (   (t.tgrelid = 'public.viajes'::regclass and t.tgname = 'trg_21_camion_por_defecto' and p.proname = 'fn_camion_por_defecto')
          or (t.tgrelid = 'public.gastos'::regclass and t.tgname = 'trg_21_camion_por_defecto' and p.proname = 'fn_camion_por_defecto')
          or (t.tgrelid = 'public.viajes'::regclass and t.tgname = 'trg_22_validar_camion' and p.proname = 'fn_validar_camion')
          or (t.tgrelid = 'public.gastos'::regclass and t.tgname = 'trg_22_validar_camion' and p.proname = 'fn_validar_camion')
          or (t.tgrelid = 'public.viajes'::regclass and t.tgname = 'trg_50_propagar_camion_a_gastos' and p.proname = 'fn_propagar_camion_viaje'
              and (t.tgtype & (4 | 8 | 32)) = 0));

  select array_agg(t.tgname::text order by t.tgname) into v_gi from pg_trigger t
   where t.tgrelid = 'public.gastos'::regclass and not t.tgisinternal and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4;
  select array_agg(t.tgname::text order by t.tgname) into v_gu from pg_trigger t
   where t.tgrelid = 'public.gastos'::regclass and not t.tgisinternal and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16;
  select array_agg(t.tgname::text order by t.tgname) into v_vi from pg_trigger t
   where t.tgrelid = 'public.viajes'::regclass and not t.tgisinternal and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4;
  select array_agg(t.tgname::text order by t.tgname) into v_vu from pg_trigger t
   where t.tgrelid = 'public.viajes'::regclass and not t.tgisinternal and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16;
  select array_agg(t.tgname::text order by t.tgname) into v_va from pg_trigger t
   where t.tgrelid = 'public.viajes'::regclass and not t.tgisinternal and (t.tgtype & (2 | 64)) = 0;
  select array_agg(t.tgname::text order by t.tgname) into v_ga from pg_trigger t
   where t.tgrelid = 'public.gastos'::regclass and not t.tgisinternal and (t.tgtype & (2 | 64)) = 0;

  perform public._test_chk(c_caso,
    v_n_fns = 3 and v_mal is null and v_share and v_bind = 5
      and v_gi = array['trg_10_forzar_transportista_id', 'trg_15_validar_categoria_gasto', 'trg_21_camion_por_defecto', 'trg_22_validar_camion']::text[]
      and v_gu = array['trg_15_validar_categoria_gasto', 'trg_20_bloquear_cambio_transportista_id', 'trg_21_camion_por_defecto',
                       'trg_22_validar_camion', 'trg_25_bloquear_cambio_client_ref', 'trg_30_set_updated_at']::text[]
      and v_vi = array['trg_10_forzar_transportista_id', 'trg_21_camion_por_defecto', 'trg_22_validar_camion']::text[]
      and v_vu = array['trg_20_bloquear_cambio_transportista_id', 'trg_22_validar_camion', 'trg_25_bloquear_cambio_client_ref', 'trg_30_set_updated_at']::text[]
      and v_va = array['trg_50_propagar_camion_a_gastos']::text[]
      and v_ga is null,
    format('funciones=%s con problemas=%s FOR SHARE=%s | triggers bien atados=%s/5 | gastos BI=%s BU=%s AFTER=%s | viajes BI=%s BU=%s AFTER=%s',
      v_n_fns, v_mal, v_share, v_bind, v_gi, v_gu, v_ga, v_vi, v_vu, v_va));
end
$$;

do $$
declare
  c_caso constant text := '19.5 Migración 010: crear_camion es una sola función (sin sobrecargas), SECURITY INVOKER con search_path fijo, EXECUTE solo para authenticated (no anon ni public), con parámetros (p_patente, p_marca, p_modelo, p_anio) y salida (camion_id, creado, viajes_asignados, gastos_asignados, activa), y toma el advisory lock por tenant';
  v_n int; v_invoker boolean; v_path boolean; v_anon boolean; v_auth boolean; v_public boolean;
  v_in text[]; v_out text[]; v_lock boolean;
begin
  select count(*) into v_n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crear_camion';
  select not p.prosecdef, coalesce(p.proconfig::text like '%search_path=public%', false),
         has_function_privilege('anon', p.oid, 'execute'),
         has_function_privilege('authenticated', p.oid, 'execute'),
         has_function_privilege('public', p.oid, 'execute'),
         (select array_agg(a.n order by a.o) from unnest(p.proargnames, p.proargmodes::text[]) with ordinality as a(n, m, o) where a.m = 'i'),
         (select array_agg(a.n order by a.o) from unnest(p.proargnames, p.proargmodes::text[]) with ordinality as a(n, m, o) where a.m = 't'),
         p.prosrc ~* 'perform\s+pg_advisory_xact_lock\s*\('
    into v_invoker, v_path, v_anon, v_auth, v_public, v_in, v_out, v_lock
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'crear_camion';
  perform public._test_chk(c_caso,
    v_n = 1 and v_invoker and v_path and v_anon is false and v_auth and v_public is false
      and v_in = array['p_patente', 'p_marca', 'p_modelo', 'p_anio']::text[]
      and v_out = array['camion_id', 'creado', 'viajes_asignados', 'gastos_asignados', 'activa']::text[]
      and v_lock,
    format('funciones=%s invoker=%s search_path=%s EXECUTE anon=%s authenticated=%s public=%s | entrada=%s salida=%s | advisory lock=%s',
      v_n, v_invoker, v_path, v_anon, v_auth, v_public, v_in, v_out, v_lock));
end
$$;

do $$
declare
  c_caso constant text := '19.6 Migración 010: camiones tiene RLS y exactamente 4 policies permisivas para authenticated (camiones_select, camiones_insert_admin, camiones_update_admin, camiones_delete_admin): la de SELECT es solo por tenant y las de escritura exigen admin; camiones_tenant_isolation ya no existe';
  v_rls boolean; v_pols text[]; v_roles boolean; v_perm boolean; v_sel_admin boolean; v_esc_admin boolean;
begin
  select relrowsecurity into v_rls from pg_class where oid = 'public.camiones'::regclass;
  select array_agg(p.policyname::text || ':' || p.cmd order by p.policyname),
         bool_and(p.roles = array['authenticated']::name[]),
         bool_and(p.permissive = 'PERMISSIVE'),
         bool_or(p.cmd = 'SELECT' and coalesce(p.qual, '') like '%admin%'),
         bool_and(p.cmd = 'SELECT'
                  or (p.cmd = 'INSERT' and coalesce(p.with_check, '') like '%admin%')
                  or (p.cmd in ('UPDATE', 'DELETE') and coalesce(p.qual, '') like '%admin%'))
    into v_pols, v_roles, v_perm, v_sel_admin, v_esc_admin
    from pg_policies p
   where p.schemaname = 'public' and p.tablename = 'camiones';
  perform public._test_chk(c_caso,
    v_rls and v_roles and v_perm and v_sel_admin is false and v_esc_admin
      and v_pols = array['camiones_delete_admin:DELETE', 'camiones_insert_admin:INSERT', 'camiones_select:SELECT', 'camiones_update_admin:UPDATE']::text[],
    format('rls=%s policies=%s roles ok=%s permisivas=%s | SELECT exige admin=%s | escrituras exigen admin=%s', v_rls, v_pols, v_roles, v_perm, v_sel_admin, v_esc_admin));
end
$$;

-- A (admin): segundo camión, patentes, gastos con camión, default, coherencia,
-- propagación, archivado y RESTRICT.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '19.7 Regresión del límite de un camión: A, que ya tiene el del setup, crea un segundo con crear_camion (patente "ab 123-cd" normalizada a AB123CD, marca recortada, modelo vacío como NULL; creado = true, 0 viajes y 0 gastos asignados porque no es el primero, activa) y un tercero por INSERT directo: A queda con 3 camiones';
  r record; v_patente text; v_marca text; v_modelo text; v_anio int; v_tid uuid; v_id3 uuid; v_n int;
begin
  select * into r from public.crear_camion('ab 123-cd', '  Iveco ', '', 2020);
  perform public._test_set('s19_a2', r.camion_id::text);
  select patente, marca, modelo, anio, transportista_id into v_patente, v_marca, v_modelo, v_anio, v_tid
    from public.camiones where id = r.camion_id;
  insert into public.camiones (patente, marca) values ('AC456EF', 'Scania') returning id into v_id3;
  perform public._test_set('s19_a3', v_id3::text);
  select count(*) into v_n from public.camiones;
  perform public._test_chk(c_caso,
    r.creado and r.viajes_asignados = 0 and r.gastos_asignados = 0 and r.activa
      and v_patente = 'AB123CD' and v_marca = 'Iveco' and v_modelo is null and v_anio = 2020
      and v_tid = (public._test_get('tenant_a_id'))::uuid and v_id3 is not null and v_n = 3,
    format('crear_camion=%s | patente=%s marca=%s modelo=%s anio=%s tenant=%s | tercero=%s | camiones de A=%s',
      r, v_patente, v_marca, v_modelo, v_anio, v_tid, v_id3, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.8 Patente inválida (23514): un INSERT directo en minúsculas o con espacios (camiones_patente_normalizada_chk), crear_camion con una patente que queda vacía o de 21 caracteres (camiones_patente_chk) y un UPDATE a minúsculas; no se crea nada y la fila editada queda igual';
  v_a text; v_b text; v_c text; v_d text; v_e text; v_antes jsonb; v_despues jsonb; v_n int;
begin
  select to_jsonb(c) into v_antes from public.camiones c where c.id = (public._test_get('s19_a2'))::uuid;
  v_a := public._test_sqlstate($q$insert into public.camiones (patente) values ('ab123zz')$q$);
  v_b := public._test_sqlstate($q$insert into public.camiones (patente) values ('AB 123 ZZ')$q$);
  v_c := public._test_sqlstate($q$select * from public.crear_camion(' - ')$q$);
  v_d := public._test_sqlstate(format('select * from public.crear_camion(%L)', repeat('A', 21)));
  v_e := public._test_sqlstate(format(
    $q$update public.camiones set patente = 'ab123cd' where id = %L::uuid$q$, public._test_get('s19_a2')));
  select to_jsonb(c) into v_despues from public.camiones c where c.id = (public._test_get('s19_a2'))::uuid;
  select count(*) into v_n from public.camiones;
  perform public._test_chk(c_caso,
    v_a like '23514|camiones_patente_normalizada_chk|%' and v_b like '23514|camiones_patente_normalizada_chk|%'
      and v_c like '23514|camiones_patente_chk|%' and v_d like '23514|camiones_patente_chk|%'
      and v_e like '23514|camiones_patente_normalizada_chk|%'
      and v_antes is not null and v_antes = v_despues and v_n = 3,
    format('minúsculas: %s | espacios: %s | vacía: %s | 21: %s | update: %s | fila igual=%s camiones=%s', v_a, v_b, v_c, v_d, v_e, v_antes = v_despues, v_n));
end
$$;

do $$
declare
  c_caso constant text := '19.9 Patente repetida en el tenant (23505 en camiones_transportista_patente_key, sin DETAIL con los valores de la clave): por INSERT directo y por UPDATE de otro camión; la fila editada queda igual';
  v_ins text; v_upd text; v_antes jsonb; v_despues jsonb; v_n int;
begin
  select to_jsonb(c) into v_antes from public.camiones c where c.id = (public._test_get('s19_a3'))::uuid;
  v_ins := public._test_error_completo($q$insert into public.camiones (patente) values ('AB123CD')$q$);
  v_upd := public._test_error_completo(format(
    $q$update public.camiones set patente = 'AB123CD' where id = %L::uuid$q$, public._test_get('s19_a3')));
  select to_jsonb(c) into v_despues from public.camiones c where c.id = (public._test_get('s19_a3'))::uuid;
  select count(*) into v_n from public.camiones where patente = 'AB123CD';
  perform public._test_chk(c_caso,
    v_ins like E'sqlstate=23505\nconstraint=camiones_transportista_patente_key\n%' and v_ins like E'%\ndetail=\nhint=%'
      and v_upd like E'sqlstate=23505\nconstraint=camiones_transportista_patente_key\n%' and v_upd like E'%\ndetail=\nhint=%'
      and v_antes is not null and v_antes = v_despues and v_n = 1,
    format('insert: %s || update: %s || fila igual=%s filas con AB123CD=%s',
      replace(v_ins, E'\n', ' ; '), replace(v_upd, E'\n', ' ; '), v_antes = v_despues, v_n));
end
$$;

do $$
declare
  c_caso constant text := '19.10 crear_camion es idempotente por patente: el reintento con "AB-123-CD" (y otra marca) devuelve el mismo camión con creado = false, 0 y 0, activa, sin tocarlo, y sigue habiendo una sola fila con esa patente';
  r record; v_n int; v_marca text;
begin
  select * into r from public.crear_camion('AB-123-CD', 'Otra marca');
  select count(*) into v_n from public.camiones where patente = 'AB123CD';
  select marca into v_marca from public.camiones where id = (public._test_get('s19_a2'))::uuid;
  perform public._test_chk(c_caso,
    r.camion_id = (public._test_get('s19_a2'))::uuid and r.creado is false
      and r.viajes_asignados = 0 and r.gastos_asignados = 0 and r.activa and v_n = 1 and v_marca = 'Iveco',
    format('resultado=%s filas=%s marca=%s', r, v_n, v_marca));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.11 A carga un gasto (peaje, sin viaje) con un camión propio: queda en su tenant con ese camión';
  v_id uuid; v_tid uuid; v_cam uuid;
begin
  insert into public.gastos (categoria_id, monto, camion_id)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 1500, (public._test_get('s19_a2'))::uuid)
    returning id, transportista_id, camion_id into v_id, v_tid, v_cam;
  perform public._test_set('s19_g_own', v_id::text);
  perform public._test_chk(c_caso,
    v_tid = (public._test_get('tenant_a_id'))::uuid and v_cam = (public._test_get('s19_a2'))::uuid,
    format('tenant=%s camion=%s', v_tid, v_cam));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Datos propios de A para los casos que siguen (A ya tiene 3 camiones activos).
do $$
declare v_id uuid;
  v_comb uuid := (public._test_get('categoria_global_combustible_id'))::uuid;
  v_peajes uuid := (public._test_get('categoria_global_peajes_id'))::uuid;
  v_c1 uuid := (public._test_get('camion_a_id'))::uuid;
begin
  insert into public.viajes (origen, destino, camion_id) values ('Origen S19-X', 'Destino S19-X', v_c1) returning id into v_id;
  perform public._test_set('s19_vx', v_id::text);
  insert into public.viajes (origen, destino) values ('Origen S19-N', 'Destino S19-N') returning id into v_id;
  perform public._test_set('s19_vn', v_id::text);
  insert into public.viajes (origen, destino) values ('Origen S19-NN (no se toca)', 'Destino S19-NN') returning id into v_id;
  perform public._test_set('s19_vnn', v_id::text);
  insert into public.gastos (categoria_id, monto, litros, viaje_id, camion_id)
    values (v_comb, 50000, 45, (public._test_get('s19_vx'))::uuid, v_c1) returning id into v_id;
  perform public._test_set('s19_gx_l', v_id::text);
  insert into public.gastos (categoria_id, monto, viaje_id)
    values (v_peajes, 700, (public._test_get('s19_vx'))::uuid) returning id into v_id;
  perform public._test_set('s19_gx_p', v_id::text);
  -- Un viaje sin camión por la función de la 007 (se mira en 19.12: en la misma
  -- sentencia que la llama no se vería la fila que inserta).
  perform public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => current_date,
                                          p_origen => 'Origen S19-F', p_destino => 'Destino S19-F');
exception when others then
  perform public._test_set('s19_error_datos_a', sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.12 Camión por defecto con MÁS de un camión activo (A tiene 3): un viaje sin camión (INSERT directo o crear_viaje_con_entregas) queda sin camión, y un gasto con litros sin camión ni viaje también; un gasto con litros sin camión en un viaje con camión activo toma el del viaje; un peaje sin camión queda sin camión';
  v_c1 uuid := (public._test_get('camion_a_id'))::uuid;
  v_vn uuid; v_vx uuid; v_gx_l uuid; v_gx_p uuid; v_f int; v_g_nulo uuid; v_g_def uuid; v_g_def_cam uuid;
begin
  select camion_id into v_vn from public.viajes where id = (public._test_get('s19_vn'))::uuid;
  select camion_id into v_vx from public.viajes where id = (public._test_get('s19_vx'))::uuid;
  select camion_id into v_gx_l from public.gastos where id = (public._test_get('s19_gx_l'))::uuid;
  select camion_id into v_gx_p from public.gastos where id = (public._test_get('s19_gx_p'))::uuid;
  select count(*) into v_f from public.viajes where origen = 'Origen S19-F' and camion_id is null;
  insert into public.gastos (categoria_id, monto, litros)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 1000, 10) returning camion_id into v_g_nulo;
  insert into public.gastos (categoria_id, monto, litros, viaje_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 2000, 20, (public._test_get('s19_vx'))::uuid)
    returning id, camion_id into v_g_def, v_g_def_cam;
  perform public._test_set('s19_gx_def', v_g_def::text);
  perform public._test_chk(c_caso,
    public._test_get('s19_error_datos_a') is null
      and v_vn is null and v_f = 1 and v_vx = v_c1 and v_gx_l = v_c1 and v_gx_p is null
      and v_g_nulo is null and v_g_def_cam = v_c1,
    format('error_datos=%s | VN=%s viaje de la función sin camión=%s VX=%s GX_L=%s GX_P=%s | litros sin viaje=%s | litros en VX=%s',
      public._test_get('s19_error_datos_a'), v_vn, v_f, v_vx, v_gx_l, v_gx_p, v_g_nulo, v_g_def_cam));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.13 Coherencia gasto <-> viaje: un gasto con un camión distinto del de su viaje falla con 23514 (gastos_camion_viaje_chk) al insertarlo, al cambiarle el camión y al vincularlo a ese viaje; no se crea nada y las filas quedan iguales';
  v_a text; v_b text; v_c text; v_gl_antes jsonb; v_gl_despues jsonb; v_go_antes jsonb; v_go_despues jsonb; v_n int;
begin
  select to_jsonb(g) into v_gl_antes from public.gastos g where g.id = (public._test_get('s19_gx_l'))::uuid;
  select to_jsonb(g) into v_go_antes from public.gastos g where g.id = (public._test_get('s19_g_own'))::uuid;
  v_a := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros, viaje_id, camion_id) values (%L::uuid, 3000, 30, %L::uuid, %L::uuid)',
    public._test_get('categoria_global_combustible_id'), public._test_get('s19_vx'), public._test_get('s19_a2')));
  v_b := public._test_sqlstate(format(
    'update public.gastos set camion_id = %L::uuid where id = %L::uuid', public._test_get('s19_a2'), public._test_get('s19_gx_l')));
  v_c := public._test_sqlstate(format(
    'update public.gastos set viaje_id = %L::uuid where id = %L::uuid', public._test_get('s19_vx'), public._test_get('s19_g_own')));
  select to_jsonb(g) into v_gl_despues from public.gastos g where g.id = (public._test_get('s19_gx_l'))::uuid;
  select to_jsonb(g) into v_go_despues from public.gastos g where g.id = (public._test_get('s19_g_own'))::uuid;
  select count(*) into v_n from public.gastos where monto = 3000 and viaje_id = (public._test_get('s19_vx'))::uuid;
  perform public._test_chk(c_caso,
    v_a like '23514|%gastos_camion_viaje_chk%' and v_b like '23514|%gastos_camion_viaje_chk%' and v_c like '23514|%gastos_camion_viaje_chk%'
      and v_gl_antes = v_gl_despues and v_go_antes = v_go_despues and v_n = 0,
    format('insert: %s | cambiar camión: %s | vincular: %s | filas iguales=%s/%s creados=%s',
      v_a, v_b, v_c, v_gl_antes = v_gl_despues, v_go_antes = v_go_despues, v_n));
end
$$;

do $$
declare
  c_caso constant text := '19.14 Coherencia, lo que SÍ se permite: un gasto con camión en un viaje SIN camión, un gasto con camión sin viaje, y editar un peaje de un viaje con camión sin darle camión (el default solo aplica a gastos con litros)';
  v_g_vn uuid; v_cam uuid; v_sin_viaje uuid; v_rows int; v_peaje uuid;
begin
  insert into public.gastos (categoria_id, monto, litros, viaje_id, camion_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 4000, 40, (public._test_get('s19_vn'))::uuid,
            (public._test_get('s19_a2'))::uuid)
    returning id, camion_id into v_g_vn, v_cam;
  perform public._test_set('s19_g_vn', v_g_vn::text);
  insert into public.gastos (categoria_id, monto, camion_id)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 600, (public._test_get('s19_a3'))::uuid)
    returning camion_id into v_sin_viaje;
  update public.gastos set descripcion = 'peaje editado' where id = (public._test_get('s19_gx_p'))::uuid;
  get diagnostics v_rows = row_count;
  select camion_id into v_peaje from public.gastos where id = (public._test_get('s19_gx_p'))::uuid;
  perform public._test_chk(c_caso,
    v_cam = (public._test_get('s19_a2'))::uuid and v_sin_viaje = (public._test_get('s19_a3'))::uuid
      and v_rows = 1 and v_peaje is null,
    format('en viaje sin camión=%s | sin viaje=%s | peaje editado: filas=%s camión=%s', v_cam, v_sin_viaje, v_rows, v_peaje));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.15 Propagación: actualizar_viaje_con_entregas cambia el camión del viaje VX y sus gastos CON camión lo siguen; el peaje sin camión de VX sigue sin camión y no se tocan los gastos de otros viajes ni los sin viaje';
  v_a2 uuid := (public._test_get('s19_a2'))::uuid;
  v_vx uuid; v_gl uuid; v_gd uuid; v_gp uuid; v_go uuid; v_gvn uuid;
begin
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('s19_vx'))::uuid, p_fecha => current_date,
    p_origen => 'Origen S19-X', p_destino => 'Destino S19-X', p_camion_id => v_a2,
    p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
    p_entregas => '[]'::jsonb);
  select camion_id into v_vx from public.viajes where id = (public._test_get('s19_vx'))::uuid;
  select camion_id into v_gl from public.gastos where id = (public._test_get('s19_gx_l'))::uuid;
  select camion_id into v_gd from public.gastos where id = (public._test_get('s19_gx_def'))::uuid;
  select camion_id into v_gp from public.gastos where id = (public._test_get('s19_gx_p'))::uuid;
  select camion_id into v_go from public.gastos where id = (public._test_get('s19_g_own'))::uuid;
  select camion_id into v_gvn from public.gastos where id = (public._test_get('s19_g_vn'))::uuid;
  perform public._test_chk(c_caso,
    v_vx = v_a2 and v_gl = v_a2 and v_gd = v_a2 and v_gp is null and v_go = v_a2 and v_gvn = v_a2,
    format('VX=%s GX_L=%s GX_DEF=%s GX_P=%s | sin viaje=%s | de VN=%s', v_vx, v_gl, v_gd, v_gp, v_go, v_gvn));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.16 Propagación: dejar VX sin camión no toca sus gastos; un UPDATE directo que le pone otro camión los mueve (el peaje sigue sin camión); y un viaje que no tenía camión (VN) al recibir uno arrastra a sus gastos con camión';
  v_a2 uuid := (public._test_get('s19_a2'))::uuid;
  v_a3 uuid := (public._test_get('s19_a3'))::uuid;
  v_c1 uuid := (public._test_get('camion_a_id'))::uuid;
  v_gl1 uuid; v_gd1 uuid; v_vx2 uuid; v_gl2 uuid; v_gd2 uuid; v_gp2 uuid; v_vn uuid; v_gvn uuid;
begin
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('s19_vx'))::uuid, p_fecha => current_date,
    p_origen => 'Origen S19-X', p_destino => 'Destino S19-X', p_camion_id => null,
    p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
    p_entregas => '[]'::jsonb);
  select camion_id into v_gl1 from public.gastos where id = (public._test_get('s19_gx_l'))::uuid;
  select camion_id into v_gd1 from public.gastos where id = (public._test_get('s19_gx_def'))::uuid;

  update public.viajes set camion_id = v_c1 where id = (public._test_get('s19_vx'))::uuid;
  select camion_id into v_vx2 from public.viajes where id = (public._test_get('s19_vx'))::uuid;
  select camion_id into v_gl2 from public.gastos where id = (public._test_get('s19_gx_l'))::uuid;
  select camion_id into v_gd2 from public.gastos where id = (public._test_get('s19_gx_def'))::uuid;
  select camion_id into v_gp2 from public.gastos where id = (public._test_get('s19_gx_p'))::uuid;

  update public.viajes set camion_id = v_a3 where id = (public._test_get('s19_vn'))::uuid;
  select camion_id into v_vn from public.viajes where id = (public._test_get('s19_vn'))::uuid;
  select camion_id into v_gvn from public.gastos where id = (public._test_get('s19_g_vn'))::uuid;
  perform public._test_chk(c_caso,
    v_gl1 = v_a2 and v_gd1 = v_a2 and v_vx2 = v_c1 and v_gl2 = v_c1 and v_gd2 = v_c1 and v_gp2 is null
      and v_vn = v_a3 and v_gvn = v_a3,
    format('VX sin camión: GX_L=%s GX_DEF=%s | VX -> C1: viaje=%s GX_L=%s GX_DEF=%s GX_P=%s | VN -> A3: viaje=%s gasto=%s',
      v_gl1, v_gd1, v_vx2, v_gl2, v_gd2, v_gp2, v_vn, v_gvn));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.17 El admin archiva un camión (UPDATE de activa a false, 1 fila) y crear_camion con esa patente (escrita distinto) devuelve el camión archivado con creado = false y activa = false';
  v_rows int; r record;
begin
  update public.camiones set activa = false where id = (public._test_get('s19_a3'))::uuid;
  get diagnostics v_rows = row_count;
  select * into r from public.crear_camion('ac-456 ef');
  perform public._test_chk(c_caso,
    v_rows = 1 and r.camion_id = (public._test_get('s19_a3'))::uuid and r.creado is false
      and r.viajes_asignados = 0 and r.gastos_asignados = 0 and r.activa is false,
    format('filas=%s crear_camion=%s', v_rows, r));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.18 Un camión archivado no se asigna a nada nuevo (55000, mensaje con camion_archivado y hint "Reactivalo o elegí otro camión."): gasto nuevo, viaje nuevo por INSERT directo y por crear_viaje_con_entregas, cambiar el camión de un gasto y el de un viaje con actualizar_viaje_con_entregas; no se crea nada y las filas quedan iguales';
  v_ref uuid := gen_random_uuid();
  v_a text; v_b text; v_c text; v_d text; v_e text; v_n_viaje int;
  v_go_antes jsonb; v_go_despues jsonb; v_vx_antes jsonb; v_vx_despues jsonb; v_gx_antes jsonb; v_gx_despues jsonb;
begin
  select to_jsonb(g) into v_go_antes from public.gastos g where g.id = (public._test_get('s19_g_own'))::uuid;
  select to_jsonb(v) into v_vx_antes from public.viajes v where v.id = (public._test_get('s19_vx'))::uuid;
  select to_jsonb(g) into v_gx_antes from public.gastos g where g.id = (public._test_get('s19_gx_l'))::uuid;
  v_a := public._test_error_completo(format(
    'insert into public.gastos (categoria_id, monto, camion_id) values (%L::uuid, 100, %L::uuid)',
    public._test_get('categoria_global_peajes_id'), public._test_get('s19_a3')));
  v_b := public._test_error_completo(format(
    $q$insert into public.viajes (origen, destino, camion_id) values ('O', 'D', %L::uuid)$q$, public._test_get('s19_a3')));
  v_c := public._test_error_completo(format(
    $q$select * from public.crear_viaje_con_entregas(p_client_ref => %L::uuid, p_fecha => current_date, p_origen => 'O', p_destino => 'D', p_camion_id => %L::uuid)$q$,
    v_ref, public._test_get('s19_a3')));
  v_d := public._test_error_completo(format(
    'update public.gastos set camion_id = %L::uuid where id = %L::uuid', public._test_get('s19_a3'), public._test_get('s19_g_own')));
  v_e := public._test_error_completo(format(
    $q$select public.actualizar_viaje_con_entregas(p_viaje_id => %L::uuid, p_fecha => current_date, p_origen => 'Origen S19-X', p_destino => 'Destino S19-X', p_camion_id => %L::uuid, p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null, p_entregas => '[]'::jsonb)$q$,
    public._test_get('s19_vx'), public._test_get('s19_a3')));
  select count(*) into v_n_viaje from public.viajes where client_ref = v_ref;
  select to_jsonb(g) into v_go_despues from public.gastos g where g.id = (public._test_get('s19_g_own'))::uuid;
  select to_jsonb(v) into v_vx_despues from public.viajes v where v.id = (public._test_get('s19_vx'))::uuid;
  select to_jsonb(g) into v_gx_despues from public.gastos g where g.id = (public._test_get('s19_gx_l'))::uuid;
  perform public._test_chk(c_caso,
    (select bool_and(x like E'sqlstate=55000\n%' and x like '%camion_archivado%' and x like E'%\nhint=Reactivalo o elegí otro camión.')
       from unnest(array[v_a, v_b, v_c, v_d, v_e]) as t(x))
      and v_n_viaje = 0 and v_go_antes = v_go_despues and v_vx_antes = v_vx_despues and v_gx_antes = v_gx_despues,
    format('gasto: %s || viaje: %s || crear_viaje: %s || cambiar gasto: %s || actualizar viaje: %s || viaje creado=%s filas iguales=%s/%s/%s',
      replace(v_a, E'\n', ' ; '), replace(v_b, E'\n', ' ; '), replace(v_c, E'\n', ' ; '), replace(v_d, E'\n', ' ; '), replace(v_e, E'\n', ' ; '),
      v_n_viaje, v_go_antes = v_go_despues, v_vx_antes = v_vx_despues, v_gx_antes = v_gx_despues));
end
$$;

do $$
declare
  c_caso constant text := '19.19 Los registros viejos conservan su camión archivado y se siguen editando: un UPDATE del monto de un gasto, actualizar_viaje_con_entregas reenviando el mismo camión archivado y un UPDATE directo del viaje funcionan y el camión no cambia';
  v_a3 uuid := (public._test_get('s19_a3'))::uuid;
  v_r1 int; v_r2 int; v_monto numeric; v_gcam uuid; v_origen text; v_obs text; v_vcam uuid;
begin
  update public.gastos set monto = 4100 where id = (public._test_get('s19_g_vn'))::uuid;
  get diagnostics v_r1 = row_count;
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('s19_vn'))::uuid, p_fecha => current_date,
    p_origen => 'Origen S19-N editado', p_destino => 'Destino S19-N', p_camion_id => v_a3,
    p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
    p_entregas => '[]'::jsonb);
  update public.viajes set observaciones = 'editado con el camión archivado' where id = (public._test_get('s19_vn'))::uuid;
  get diagnostics v_r2 = row_count;
  select monto, camion_id into v_monto, v_gcam from public.gastos where id = (public._test_get('s19_g_vn'))::uuid;
  select origen, observaciones, camion_id into v_origen, v_obs, v_vcam from public.viajes where id = (public._test_get('s19_vn'))::uuid;
  perform public._test_chk(c_caso,
    v_r1 = 1 and v_r2 = 1 and v_monto = 4100 and v_gcam = v_a3
      and v_origen = 'Origen S19-N editado' and v_obs = 'editado con el camión archivado' and v_vcam = v_a3,
    format('gasto: filas=%s monto=%s camión=%s | viaje: filas=%s origen=%s obs=%s camión=%s', v_r1, v_monto, v_gcam, v_r2, v_origen, v_obs, v_vcam));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.20 El default no adivina: un gasto con litros y sin camión en un viaje cuyo camión está archivado queda sin camión (no toma otro, que sería incoherente con el viaje)';
  v_cam uuid; v_id uuid;
begin
  insert into public.gastos (categoria_id, monto, litros, viaje_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 5000, 50, (public._test_get('s19_vn'))::uuid)
    returning id, camion_id into v_id, v_cam;
  perform public._test_chk(c_caso, v_id is not null and v_cam is null, format('camión=%s', v_cam));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.21 Reactivar es un UPDATE de activa a true (1 fila) y después el camión se vuelve a asignar; además A deja un camión AARCH archivado para los casos de B';
  v_rows int; v_cam uuid; r record; v_rows_arch int;
begin
  update public.camiones set activa = true where id = (public._test_get('s19_a3'))::uuid;
  get diagnostics v_rows = row_count;
  insert into public.gastos (categoria_id, monto, camion_id)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 650, (public._test_get('s19_a3'))::uuid)
    returning camion_id into v_cam;
  select * into r from public.crear_camion('AG1');
  perform public._test_set('s19_a_arch', r.camion_id::text);
  update public.camiones set activa = false where id = r.camion_id;
  get diagnostics v_rows_arch = row_count;
  perform public._test_chk(c_caso,
    v_rows = 1 and v_cam = (public._test_get('s19_a3'))::uuid and r.creado and v_rows_arch = 1,
    format('reactivar: filas=%s | gasto con el camión=%s | AARCH=%s archivado: filas=%s', v_rows, v_cam, r, v_rows_arch));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- ON DELETE RESTRICT de viajes_camion_fk y gastos_camion_fk (código distinto en PG17 y PG18: ver la nota de la sección).
do $$
declare
  c_caso constant text := '19.22 Borrar un camión con viajes (viajes_camion_fk) o con gastos (gastos_camion_fk) falla por ON DELETE RESTRICT (23503 en PostgreSQL 17, 23001 en PostgreSQL 18, y el error nombra la FK) y el camión sigue; sin referencias se borra (también esos dos, después de quitarles el viaje y el gasto)';
  v_a4 uuid; v_a5 uuid; v_a6 uuid; v_viaje uuid; v_gasto uuid;
  v_s1 text; v_m1 text; v_c1 text; v_s2 text; v_m2 text; v_c2 text;
  v_e4 boolean; v_e5 boolean; v_r6 int; v_r4 int; v_r5 int;
begin
  select r.camion_id into v_a4 from public.crear_camion('AD1') r;
  select r.camion_id into v_a5 from public.crear_camion('AE1') r;
  select r.camion_id into v_a6 from public.crear_camion('AF1') r;
  insert into public.viajes (origen, destino, camion_id) values ('Origen S19-A4', 'Destino S19-A4', v_a4) returning id into v_viaje;
  insert into public.gastos (categoria_id, monto, camion_id)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 300, v_a5) returning id into v_gasto;
  begin
    delete from public.camiones where id = v_a4;
    v_s1 := 'no lanzó excepción';
  exception when others then
    get stacked diagnostics v_s1 = returned_sqlstate, v_m1 = message_text, v_c1 = constraint_name;
  end;
  begin
    delete from public.camiones where id = v_a5;
    v_s2 := 'no lanzó excepción';
  exception when others then
    get stacked diagnostics v_s2 = returned_sqlstate, v_m2 = message_text, v_c2 = constraint_name;
  end;
  select exists(select 1 from public.camiones where id = v_a4) into v_e4;
  select exists(select 1 from public.camiones where id = v_a5) into v_e5;
  delete from public.camiones where id = v_a6;
  get diagnostics v_r6 = row_count;
  -- Control positivo: sin el viaje y sin el gasto, los dos se borran.
  delete from public.viajes where id = v_viaje;
  delete from public.camiones where id = v_a4;
  get diagnostics v_r4 = row_count;
  delete from public.gastos where id = v_gasto;
  delete from public.camiones where id = v_a5;
  get diagnostics v_r5 = row_count;
  perform public._test_chk(c_caso,
    v_s1 in ('23503', '23001') and v_c1 = 'viajes_camion_fk' and v_m1 like '%viajes_camion_fk%'
      and v_s2 in ('23503', '23001') and v_c2 = 'gastos_camion_fk' and v_m2 like '%gastos_camion_fk%'
      and v_e4 and v_e5 and v_r6 = 1 and v_r4 = 1 and v_r5 = 1,
    format('con viaje: %s %s (sigue=%s) :: %s | con gasto: %s %s (sigue=%s) :: %s | sin referencias: %s | después: %s y %s',
      v_s1, v_c1, v_e4, v_m1, v_s2, v_c2, v_e5, v_m2, v_r6, v_r4, v_r5));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- El chofer de A: lee los camiones del tenant pero no los escribe.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_chofer'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '19.23 El chofer de A ve los camiones de A pero no los crea (crear_camion: 42501 "Solo el administrador"; INSERT directo: 42501), ni los archiva, edita o borra (0 filas, sin error); sí carga un gasto de combustible con camión en un viaje con ese camión';
  v_rol public.rol_miembro; v_ve int; v_a text; v_b text; v_r1 int; v_r2 int; v_r3 int;
  v_activa boolean; v_patente text; v_existe boolean; v_gcam uuid;
begin
  select rol into v_rol from public.miembros where user_id = (public._test_get('uid_a_chofer'))::uuid;
  select count(*) into v_ve from public.camiones
   where id in ((public._test_get('camion_a_id'))::uuid, (public._test_get('s19_a2'))::uuid,
                (public._test_get('s19_a3'))::uuid, (public._test_get('s19_a_arch'))::uuid);
  v_a := public._test_sqlstate($q$select * from public.crear_camion('ZZ9')$q$);
  v_b := public._test_sqlstate($q$insert into public.camiones (patente) values ('ZZ9')$q$);
  update public.camiones set activa = false where id = (public._test_get('s19_a2'))::uuid;
  get diagnostics v_r1 = row_count;
  update public.camiones set patente = 'ZZ9' where id = (public._test_get('s19_a2'))::uuid;
  get diagnostics v_r2 = row_count;
  delete from public.camiones where id = (public._test_get('s19_a_arch'))::uuid;
  get diagnostics v_r3 = row_count;
  select activa, patente into v_activa, v_patente from public.camiones where id = (public._test_get('s19_a2'))::uuid;
  select exists(select 1 from public.camiones where id = (public._test_get('s19_a_arch'))::uuid) into v_existe;
  insert into public.gastos (categoria_id, monto, litros, viaje_id, camion_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 7000, 70, (public._test_get('s19_vx'))::uuid,
            (public._test_get('camion_a_id'))::uuid)
    returning camion_id into v_gcam;
  perform public._test_chk(c_caso,
    v_rol = 'chofer' and v_ve = 4 and v_a like '42501|%Solo el administrador%' and v_b like '42501|%'
      and v_r1 = 0 and v_r2 = 0 and v_r3 = 0 and v_activa and v_patente = 'AB123CD' and v_existe
      and v_gcam = (public._test_get('camion_a_id'))::uuid,
    format('rol=%s ve=%s | crear_camion: %s | insert: %s | archivar=%s editar=%s borrar=%s | A2 activa=%s patente=%s AARCH existe=%s | gasto con camión=%s',
      v_rol, v_ve, v_a, v_b, v_r1, v_r2, v_r3, v_activa, v_patente, v_existe, v_gcam));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- B: mismas patentes que A, sin oráculo, y no puede tocar ni usar los camiones de A.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '19.24 B usa patentes que ya tiene A: crear_camion("ab123cd") crea el suyo (creado = true; 0 y 0 porque B ya tenía el del setup) y un INSERT directo con AC456EF también funciona; B ve solo sus filas con esas patentes';
  r record; v_tid uuid; v_tid2 uuid; v_n int; v_ajenas int;
begin
  select * into r from public.crear_camion('ab123cd');
  perform public._test_set('s19_b2', r.camion_id::text);
  select transportista_id into v_tid from public.camiones where id = r.camion_id;
  insert into public.camiones (patente) values ('AC456EF') returning transportista_id into v_tid2;
  select count(*), count(*) filter (where transportista_id <> (public._test_get('tenant_b_id'))::uuid) into v_n, v_ajenas
    from public.camiones where patente in ('AB123CD', 'AC456EF');
  perform public._test_chk(c_caso,
    r.creado and r.viajes_asignados = 0 and r.gastos_asignados = 0 and r.activa
      and v_tid = (public._test_get('tenant_b_id'))::uuid and v_tid2 = (public._test_get('tenant_b_id'))::uuid
      and v_n = 2 and v_ajenas = 0,
    format('crear_camion=%s tenant=%s | insert directo tenant=%s | filas vistas=%s ajenas=%s', r, v_tid, v_tid2, v_n, v_ajenas));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.25 B no ve los camiones de A (por id) y sus UPDATE y DELETE sobre ellos afectan 0 filas y sin error: archivar, reactivar el archivado, cambiar la patente, "mudarlo" al tenant de B y borrar';
  a2 uuid := (public._test_get('s19_a2'))::uuid;
  aarch uuid := (public._test_get('s19_a_arch'))::uuid;
  v_ve int; v_r1 int; v_r2 int; v_r3 int; v_r4 int; v_r5 int;
begin
  select count(*) into v_ve from public.camiones where id in (a2, aarch, (public._test_get('s19_a3'))::uuid);
  update public.camiones set activa = false where id = a2;
  get diagnostics v_r1 = row_count;
  update public.camiones set activa = true where id = aarch;
  get diagnostics v_r2 = row_count;
  update public.camiones set patente = 'HACKB' where id = a2;
  get diagnostics v_r3 = row_count;
  update public.camiones set transportista_id = (public._test_get('tenant_b_id'))::uuid where id = a2;
  get diagnostics v_r4 = row_count;
  delete from public.camiones where id = aarch;
  get diagnostics v_r5 = row_count;
  perform public._test_chk(c_caso,
    v_ve = 0 and v_r1 = 0 and v_r2 = 0 and v_r3 = 0 and v_r4 = 0 and v_r5 = 0,
    format('ve=%s | archivar=%s reactivar=%s patente=%s mudar=%s borrar=%s', v_ve, v_r1, v_r2, v_r3, v_r4, v_r5));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Sin oráculo de existencia: usar el camión de A (activo o archivado) da exactamente el mismo error que
-- uno inexistente (23503 de la FK compuesta, nunca el 55000 de "archivado"). Se comparan código,
-- constraint, mensaje, DETAIL y HINT con los uuids normalizados, como en 17.26.
do $$
declare
  c_caso constant text := '19.26 El error de B al usar un camión de A (activo o archivado) en un gasto (INSERT y UPDATE) o en un viaje (INSERT directo y crear_viaje_con_entregas) es idéntico al de un camión inexistente (23503 de gastos_camion_fk o viajes_camion_fk; nunca 55000) y ninguna parte del error nombra a A: no sirve de oráculo de existencia ni de estado';
  c_uuid constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  v_peajes text := public._test_get('categoria_global_peajes_id');
  v_gb uuid; v_a text[]; v_b text[]; v_ok boolean; v_nombra_a boolean; v_fks boolean;
begin
  insert into public.gastos (categoria_id, monto) values (v_peajes::uuid, 450) returning id into v_gb;
  v_a := array[
    public._test_error_completo(format('insert into public.gastos (categoria_id, monto, camion_id) values (%L::uuid, 1, %L::uuid)', v_peajes, public._test_get('s19_a2'))),
    public._test_error_completo(format('insert into public.gastos (categoria_id, monto, camion_id) values (%L::uuid, 1, %L::uuid)', v_peajes, public._test_get('s19_a_arch'))),
    public._test_error_completo(format('update public.gastos set camion_id = %L::uuid where id = %L::uuid', public._test_get('s19_a2'), v_gb)),
    public._test_error_completo(format('update public.gastos set camion_id = %L::uuid where id = %L::uuid', public._test_get('s19_a_arch'), v_gb)),
    public._test_error_completo(format($q$insert into public.viajes (origen, destino, camion_id) values ('O', 'D', %L::uuid)$q$, public._test_get('s19_a_arch'))),
    public._test_error_completo(format($q$select * from public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => current_date, p_origen => 'O', p_destino => 'D', p_camion_id => %L::uuid)$q$, public._test_get('s19_a_arch')))
  ];
  v_b := array[
    public._test_error_completo(format('insert into public.gastos (categoria_id, monto, camion_id) values (%L::uuid, 1, gen_random_uuid())', v_peajes)),
    public._test_error_completo(format('insert into public.gastos (categoria_id, monto, camion_id) values (%L::uuid, 1, gen_random_uuid())', v_peajes)),
    public._test_error_completo(format('update public.gastos set camion_id = gen_random_uuid() where id = %L::uuid', v_gb)),
    public._test_error_completo(format('update public.gastos set camion_id = gen_random_uuid() where id = %L::uuid', v_gb)),
    public._test_error_completo($q$insert into public.viajes (origen, destino, camion_id) values ('O', 'D', gen_random_uuid())$q$),
    public._test_error_completo($q$select * from public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => current_date, p_origen => 'O', p_destino => 'D', p_camion_id => gen_random_uuid())$q$)
  ];
  select bool_and(a like E'sqlstate=23503\n%' and regexp_replace(a, c_uuid, '<uuid>', 'gi') = regexp_replace(b, c_uuid, '<uuid>', 'gi'))
    into v_ok
    from unnest(v_a, v_b) as t(a, b);
  select bool_and(x like E'%\nconstraint=gastos_camion_fk\n%') into v_fks from unnest(v_a[1:4]) as t(x);
  v_fks := v_fks and (select bool_and(x like E'%\nconstraint=viajes_camion_fk\n%') from unnest(v_a[5:6]) as t(x));
  select coalesce(bool_or(strpos(x, (public._test_get('tenant_a_id'))) > 0
                          or strpos(x, (public._test_get('s19_a2'))) > 0
                          or strpos(x, (public._test_get('s19_a_arch'))) > 0), false)
    into v_nombra_a
    from unnest(v_a || v_b) as t(x);
  perform public._test_chk(c_caso, v_ok and v_fks and not v_nombra_a,
    format('iguales=%s fks=%s nombra a A=%s | de A: %s || inexistentes: %s', v_ok, v_fks, v_nombra_a,
      replace(array_to_string(v_a, ' // '), E'\n', ' ; '), replace(array_to_string(v_b, ' // '), E'\n', ' ; ')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Un usuario autenticado sin tenant.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_sin_tenant'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '19.27 Un usuario sin tenant no ve camiones ni puede crearlos (42501), ni por crear_camion ni por INSERT directo (ni mandando el transportista_id de A)';
  v_n int; v_a text; v_b text; v_c text;
begin
  select count(*) into v_n from public.camiones;
  v_a := public._test_sqlstate($q$select * from public.crear_camion('SINT1')$q$);
  v_b := public._test_sqlstate($q$insert into public.camiones (patente) values ('SINT1')$q$);
  v_c := public._test_sqlstate(format(
    $q$insert into public.camiones (transportista_id, patente) values (%L::uuid, 'SINT1')$q$, public._test_get('tenant_a_id')));
  perform public._test_chk(c_caso,
    v_n = 0 and v_a like '42501|%' and v_b like '42501|%' and v_c like '42501|%',
    format('vio %s | crear_camion: %s | insert: %s | con el tenant de A: %s', v_n, v_a, v_b, v_c));
end
$$;

reset role;

-- C (admin): el caso real de hoy, una cuenta con viajes y cargas sin camión que crea su primer camión.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_c_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '19.28 Primer camión de C con crear_camion("cc 123-dd"): creado = true y asigna los 3 viajes sin camión y los 2 gastos CON litros sin camión (también el que está en un viaje); el peaje sigue sin camión';
  r record; v_viajes_sin int; v_viajes_cc int; v_l1 uuid; v_l2 uuid; v_p uuid;
begin
  select * into r from public.crear_camion('cc 123-dd', 'Mercedes');
  perform public._test_set('s19_cc', r.camion_id::text);
  select count(*) filter (where camion_id is null), count(*) filter (where camion_id = r.camion_id)
    into v_viajes_sin, v_viajes_cc from public.viajes;
  select camion_id into v_l1 from public.gastos where id = (public._test_get('s19_gc_l1'))::uuid;
  select camion_id into v_l2 from public.gastos where id = (public._test_get('s19_gc_l2'))::uuid;
  select camion_id into v_p from public.gastos where id = (public._test_get('s19_gc_p'))::uuid;
  perform public._test_chk(c_caso,
    r.creado and r.viajes_asignados = 3 and r.gastos_asignados = 2 and r.activa
      and v_viajes_sin = 0 and v_viajes_cc = 3 and v_l1 = r.camion_id and v_l2 = r.camion_id and v_p is null,
    format('crear_camion=%s | viajes sin camión=%s con CC=%s | GC_L1=%s GC_L2=%s GC_P=%s', r, v_viajes_sin, v_viajes_cc, v_l1, v_l2, v_p));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Un viaje sin camión por la función de la 007, ya con un solo camión activo en C (se mira en 19.29).
do $$
begin
  perform public.crear_viaje_con_entregas(p_client_ref => gen_random_uuid(), p_fecha => current_date,
                                          p_origen => 'Origen C5 (función)', p_destino => 'Destino C5');
exception when others then
  perform public._test_set('s19_error_datos_c', sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.29 Camión por defecto con EXACTAMENTE un camión activo (C): un viaje nuevo sin camión (INSERT directo o crear_viaje_con_entregas) y un gasto con litros sin camión reciben el de C; un peaje no; un camion_id = NULL explícito en un gasto con litros se vuelve a completar; y actualizar_viaje_con_entregas con NULL deja el viaje sin camión (al editar no hay default) sin tocar sus gastos';
  v_cc uuid := (public._test_get('s19_cc'))::uuid;
  v_vd uuid; v_vf uuid; v_gl uuid; v_gp uuid; v_rows int; v_l1 uuid; v_vc1 uuid; v_l2 uuid;
begin
  insert into public.viajes (origen, destino) values ('Origen C4', 'Destino C4') returning camion_id into v_vd;
  select camion_id into v_vf from public.viajes where origen = 'Origen C5 (función)';
  insert into public.gastos (categoria_id, monto, litros)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 8000, 80) returning camion_id into v_gl;
  insert into public.gastos (categoria_id, monto)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 800) returning camion_id into v_gp;
  update public.gastos set camion_id = null where id = (public._test_get('s19_gc_l1'))::uuid;
  get diagnostics v_rows = row_count;
  select camion_id into v_l1 from public.gastos where id = (public._test_get('s19_gc_l1'))::uuid;
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => (public._test_get('s19_vc1'))::uuid, p_fecha => current_date,
    p_origen => 'Origen C1', p_destino => 'Destino C1', p_camion_id => null,
    p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
    p_entregas => '[]'::jsonb);
  select camion_id into v_vc1 from public.viajes where id = (public._test_get('s19_vc1'))::uuid;
  select camion_id into v_l2 from public.gastos where id = (public._test_get('s19_gc_l2'))::uuid;
  perform public._test_chk(c_caso,
    public._test_get('s19_error_datos_c') is null
      and v_vd = v_cc and v_vf = v_cc and v_gl = v_cc and v_gp is null and v_rows = 1 and v_l1 = v_cc
      and v_vc1 is null and v_l2 = v_cc,
    format('error_datos=%s | viaje INSERT=%s viaje de la función=%s | gasto con litros=%s | peaje=%s | NULL explícito: filas=%s queda=%s | VC1 editado con NULL=%s y su gasto=%s',
      public._test_get('s19_error_datos_c'), v_vd, v_vf, v_gl, v_gp, v_rows, v_l1, v_vc1, v_l2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.30 En C, el reintento de crear_camion("CC-123-DD") devuelve el mismo con creado = false, 0 y 0; un segundo camión no es el primero (0 y 0) y no asigna el viaje que quedó sin camión';
  r1 record; r2 record; v_vc1 uuid; v_n int;
begin
  select * into r1 from public.crear_camion('CC-123-DD');
  select * into r2 from public.crear_camion('CE1');
  select camion_id into v_vc1 from public.viajes where id = (public._test_get('s19_vc1'))::uuid;
  select count(*) into v_n from public.camiones;
  perform public._test_chk(c_caso,
    r1.camion_id = (public._test_get('s19_cc'))::uuid and r1.creado is false and r1.viajes_asignados = 0 and r1.gastos_asignados = 0
      and r2.creado and r2.viajes_asignados = 0 and r2.gastos_asignados = 0 and v_vc1 is null and v_n = 2,
    format('reintento=%s | segundo=%s | VC1=%s | camiones de C=%s', r1, r2, v_vc1, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- D (admin): el "primer camión" cuenta también los archivados.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_d_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '19.31 "Primer camión" cuenta los archivados: D crea su primer camión (sin nada que asignar) y lo archiva; un viaje y un gasto con litros cargados después quedan sin camión (no hay activo; la 010 todavía no exige camión para los litros); el segundo camión NO es el primero y no los asigna';
  r1 record; r2 record; v_rows int; v_viaje uuid; v_gasto uuid; v_vcam uuid; v_gcam uuid;
begin
  select * into r1 from public.crear_camion('DD1');
  update public.camiones set activa = false where id = r1.camion_id;
  get diagnostics v_rows = row_count;
  insert into public.viajes (origen, destino) values ('Origen D1', 'Destino D1') returning id into v_viaje;
  insert into public.gastos (categoria_id, monto, litros)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 9000, 90) returning id into v_gasto;
  perform public._test_set('s19_vd', v_viaje::text);
  perform public._test_set('s19_gd', v_gasto::text);
  select * into r2 from public.crear_camion('DD2');
  select camion_id into v_vcam from public.viajes where id = v_viaje;
  select camion_id into v_gcam from public.gastos where id = v_gasto;
  perform public._test_chk(c_caso,
    r1.creado and r1.viajes_asignados = 0 and r1.gastos_asignados = 0 and v_rows = 1
      and r2.creado and r2.viajes_asignados = 0 and r2.gastos_asignados = 0 and v_vcam is null and v_gcam is null,
    format('primero=%s archivado=%s | segundo=%s | viaje=%s gasto=%s', r1, v_rows, r2, v_vcam, v_gcam));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Como postgres: integridad general tras todo lo anterior.
do $$
declare
  c_caso constant text := '19.32 Como postgres: ni crear_camion ni el default ni la propagación tocaron otros tenants: el viaje VNN de A (cargado sin camión con 3 activos) sigue sin camión, el viaje y el gasto de D siguen sin camión, y ningún viaje ni gasto de A, B o D apunta a un camión de C';
  v_vnn uuid; v_vd uuid; v_gd uuid; v_cruce int;
begin
  select camion_id into v_vnn from public.viajes where id = (public._test_get('s19_vnn'))::uuid;
  select camion_id into v_vd from public.viajes where id = (public._test_get('s19_vd'))::uuid;
  select camion_id into v_gd from public.gastos where id = (public._test_get('s19_gd'))::uuid;
  select (select count(*) from public.viajes v join public.camiones c on c.id = v.camion_id
           where c.transportista_id = (public._test_get('s19_tenant_c'))::uuid and v.transportista_id <> c.transportista_id)
       + (select count(*) from public.gastos g join public.camiones c on c.id = g.camion_id
           where c.transportista_id = (public._test_get('s19_tenant_c'))::uuid and g.transportista_id <> c.transportista_id)
    into v_cruce;
  perform public._test_chk(c_caso,
    v_vnn is null and v_vd is null and v_gd is null and v_cruce = 0,
    format('VNN=%s viaje D=%s gasto D=%s cruces con C=%s', v_vnn, v_vd, v_gd, v_cruce));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '19.33 Como postgres: ningún viaje ni gasto de toda la base apunta a un camión de otro tenant ni a uno inexistente; todo gasto con viaje y camión cuyo viaje tiene camión coincide con él; todas las patentes están normalizadas y no se repiten por tenant (y hay camiones en 4 tenants y gastos con camión, para que el chequeo no sea vacío)';
  v_v_cruz int; v_v_huerf int; v_g_cruz int; v_g_huerf int; v_incoh int; v_mal_pat int; v_dup int; v_tenants int; v_gcam int;
begin
  -- Se une solo por id (sin el tenant) a propósito: así un cruce entre tenants no se esconde detrás de la FK compuesta.
  select count(*) into v_v_cruz from public.viajes v join public.camiones c on c.id = v.camion_id where c.transportista_id <> v.transportista_id;
  select count(*) into v_v_huerf from public.viajes v where v.camion_id is not null and not exists (select 1 from public.camiones c where c.id = v.camion_id);
  select count(*) into v_g_cruz from public.gastos g join public.camiones c on c.id = g.camion_id where c.transportista_id <> g.transportista_id;
  select count(*) into v_g_huerf from public.gastos g where g.camion_id is not null and not exists (select 1 from public.camiones c where c.id = g.camion_id);
  select count(*) into v_incoh from public.gastos g join public.viajes v on v.id = g.viaje_id
   where g.camion_id is not null and v.camion_id is not null and g.camion_id <> v.camion_id;
  select count(*) into v_mal_pat from public.camiones where patente !~ '^[A-Z0-9]{1,20}$';
  select count(*) into v_dup from (select transportista_id, patente from public.camiones group by 1, 2 having count(*) > 1) d;
  select count(distinct transportista_id) into v_tenants from public.camiones;
  select count(*) into v_gcam from public.gastos where camion_id is not null;
  perform public._test_chk(c_caso,
    v_v_cruz = 0 and v_v_huerf = 0 and v_g_cruz = 0 and v_g_huerf = 0 and v_incoh = 0 and v_mal_pat = 0 and v_dup = 0
      and v_tenants >= 4 and v_gcam > 0,
    format('viajes: cruzados=%s huérfanos=%s | gastos: cruzados=%s huérfanos=%s incoherentes=%s | patentes mal=%s repetidas=%s | tenants con camiones=%s gastos con camión=%s',
      v_v_cruz, v_v_huerf, v_g_cruz, v_g_huerf, v_incoh, v_mal_pat, v_dup, v_tenants, v_gcam));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- ---------------------------------------------------------------------
-- 20) Un gasto con litros exige camión: gastos_litros_camion_chk (migración 011)
-- ---------------------------------------------------------------------
-- Requiere 011_litros_exigen_camion.sql aplicada (y la 010, cuyo trigger
-- trg_21_camion_por_defecto completa el camión cuando puede). Prueba la
-- regla con 0, 1 y 2 o más camiones activos, en INSERT y en UPDATE, por rol y
-- entre tenants; que el borrado de un viaje en dos pasos del front sigue
-- andando con gastos de combustible (pendiente I4 de la auditoría); que el
-- error es distinto del de coherencia gasto <-> viaje; y la lógica de la
-- propia migración (relleno + VALIDATE que falla entero si queda algo sin
-- resolver).
--
-- Dos maneras de correr esta sección:
-- * En el archivo completo: la sección 19 describe la 010 SOLA y suelta el
--   constraint al empezar. Por eso esta sección lo vuelve a crear con las
--   sentencias de la 011 (relleno + ADD NOT VALID + VALIDATE) si falta, la
--   011 está aplicada y la 19 corrió en esta misma transacción. Para saber
--   que la 011 está aplicada aunque el constraint ya no esté, mira el
--   comentario que la 011 deja en gastos.litros (sobrevive al DROP). Antes de
--   validar borra los gastos con litros y sin camión que la 19 cargó a
--   propósito cuando la regla no existía y que el relleno no resuelve
--   (cuentas con varios camiones activos).
-- * Sola (s20.sql), contra una base con la 011 aplicada: el constraint existe
--   y los casos de estructura miran el real. Sola NUNCA recrea la regla: si
--   falta en la base (aunque esté el comentario), los casos fallan.
-- * Sin la 011 (ni constraint ni comentario): no se crea nada y los casos
--   fallan solos, sin cortar el script.
--
-- Datos propios (se crean acá; de las secciones anteriores solo se usan los
-- tenants, usuarios y categorías del setup y el helper _test_sqlstate de la
-- sección 13):
--   A: dos camiones nuevos (A tiene así 2 o más activos, con o sin la 19),
--      un viaje VA1 con camión y un viaje VA0 sin camión.
--   E: un tenant nuevo sin ningún camión.
--   F: un tenant nuevo con exactamente un camión activo.
--   M1, M2, M3: tenants creados como postgres solo para el caso 20.14.
-- Los casos no dependen de cuántos camiones dejó la sección 19 en A o en B.
-- No hay casos de ON DELETE RESTRICT en esta sección (si los hubiera, tendrían
-- que aceptar 23503 de PostgreSQL 17 y 23001 de PostgreSQL 18).

-- La regla, si hace falta (ver arriba). Como postgres.
do $$
declare v_existe boolean; v_marca boolean; v_tocadas int; v_borradas int;
begin
  select exists (select 1 from pg_constraint
                  where conrelid = 'public.gastos'::regclass and conname = 'gastos_litros_camion_chk')
    into v_existe;
  select coalesce(col_description('public.gastos'::regclass,
                    (select attnum from pg_attribute where attrelid = 'public.gastos'::regclass and attname = 'litros'))
                  like '%gastos_litros_camion_chk%', false)
    into v_marca;
  if v_existe then
    perform public._test_set('s20_modo', 'la 011 está aplicada y su constraint existe');
  elsif v_marca and public._test_get('s19_tenant_c') is not null then
    -- Solo si la sección 19 corrió en esta misma transacción (archivo
    -- completo): sola, esta sección nunca recrea la regla, así un constraint
    -- que falte de verdad en la base no queda tapado.
    -- Las mismas sentencias de la 011.
    update public.gastos set litros = litros where litros is not null and camion_id is null;
    get diagnostics v_tocadas = row_count;
    delete from public.gastos where litros is not null and camion_id is null;
    get diagnostics v_borradas = row_count;
    alter table public.gastos
      add constraint gastos_litros_camion_chk check (litros is null or camion_id is not null) not valid;
    comment on constraint gastos_litros_camion_chk on public.gastos is
      'Un gasto con litros (combustible) exige camión: sin camión no entra en el rendimiento por camión. Si llega sin camión, el trigger trg_21_camion_por_defecto (010) lo completa cuando puede (camión del viaje si está activo, o el único camión activo de la cuenta); si no puede, 23514. Un gasto sin litros no exige camión.';
    alter table public.gastos validate constraint gastos_litros_camion_chk;
    perform public._test_set('s20_modo', format(
      'archivo completo: la 19 soltó el constraint y se volvió a crear (relleno sobre %s gastos; %s de la 19 sin resolver, borrados)',
      v_tocadas, v_borradas));
  else
    perform public._test_set('s20_modo', 'sin la 011');
  end if;
exception when others then
  perform public._test_set('s20_error_regla', sqlerrm);
end
$$;

select public._test_set('uid_e_admin', 'e0e0e0e0-0000-0000-0000-000000000020');
select public._test_set('uid_f_admin', 'f0f0f0f0-0000-0000-0000-000000000020');

insert into auth.users (instance_id, id, aud, role, email)
values
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_e_admin'))::uuid, 'authenticated','authenticated','admin-e-s20@test.elan'),
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_f_admin'))::uuid, 'authenticated','authenticated','admin-f-s20@test.elan');

-- E: un tenant sin camiones.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_e_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_tid uuid; v_v uuid;
begin
  v_tid := public.create_transportista('Transportes E (sección 20)');
  perform public._test_set('s20_tenant_e', v_tid::text);
  insert into public.viajes (origen, destino) values ('Origen E1', 'Destino E1') returning id into v_v;
  perform public._test_set('s20_ve', v_v::text);
exception when others then
  perform public._test_set('s20_error_setup_e', sqlerrm);
end
$$;

reset role;

-- F: un tenant con exactamente un camión activo.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_f_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_tid uuid; v_c uuid;
begin
  v_tid := public.create_transportista('Transportes F (sección 20)');
  perform public._test_set('s20_tenant_f', v_tid::text);
  select r.camion_id into v_c from public.crear_camion('F20') r;
  perform public._test_set('s20_f1', v_c::text);
exception when others then
  perform public._test_set('s20_error_setup_f', sqlerrm);
end
$$;

reset role;

-- A: dos camiones nuevos (2 o más activos) y dos viajes.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v_c1 uuid; v_c2 uuid; v_v uuid;
begin
  select r.camion_id into v_c1 from public.crear_camion('S20A1') r;
  select r.camion_id into v_c2 from public.crear_camion('S20A2') r;
  perform public._test_set('s20_a1', v_c1::text);
  perform public._test_set('s20_a2', v_c2::text);
  insert into public.viajes (origen, destino, camion_id) values ('Origen S20-1', 'Destino S20-1', v_c1) returning id into v_v;
  perform public._test_set('s20_va1', v_v::text);
  insert into public.viajes (origen, destino) values ('Origen S20-0', 'Destino S20-0') returning id into v_v;
  perform public._test_set('s20_va0', v_v::text);
exception when others then
  perform public._test_set('s20_error_setup_a', sqlerrm);
end
$$;

reset role;

-- Como postgres: los datos de la sección quedaron como se describe arriba.
do $$
declare
  c_caso constant text := '20.0 setup: la regla está (aplicada por la 011, o recreada con sus sentencias en el archivo completo); E no tiene camiones, F tiene exactamente uno activo, A tiene 2 o más activos y VA0 quedó sin camión';
  v_e int; v_f int; v_a int; v_va0 uuid; v_va1 uuid;
begin
  select count(*) into v_e from public.camiones where transportista_id = (public._test_get('s20_tenant_e'))::uuid;
  select count(*) into v_f from public.camiones where transportista_id = (public._test_get('s20_tenant_f'))::uuid and activa;
  select count(*) into v_a from public.camiones where transportista_id = (public._test_get('tenant_a_id'))::uuid and activa;
  select camion_id into v_va0 from public.viajes where id = (public._test_get('s20_va0'))::uuid;
  select camion_id into v_va1 from public.viajes where id = (public._test_get('s20_va1'))::uuid;
  perform public._test_chk(c_caso,
    public._test_get('s20_modo') <> 'sin la 011' and public._test_get('s20_error_regla') is null
      and public._test_get('s20_error_setup_e') is null and public._test_get('s20_error_setup_f') is null
      and public._test_get('s20_error_setup_a') is null
      and v_e = 0 and v_f = 1 and v_a >= 2 and v_va0 is null and v_va1 = (public._test_get('s20_a1'))::uuid,
    format('modo=%s error_regla=%s | errores setup E/F/A=%s/%s/%s | camiones E=%s activos F=%s activos A=%s | VA0=%s VA1=%s',
      public._test_get('s20_modo'), public._test_get('s20_error_regla'),
      public._test_get('s20_error_setup_e'), public._test_get('s20_error_setup_f'), public._test_get('s20_error_setup_a'),
      v_e, v_f, v_a, v_va0, v_va1));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '20.1 Migración 011: gastos_litros_camion_chk es un CHECK de gastos, VALIDADO, con definición (litros IS NULL) OR (camion_id IS NOT NULL) y comentario; gastos.litros tiene el comentario que lo nombra';
  v_tipo "char"; v_valido boolean; v_def text; v_com text; v_col text;
begin
  select c.contype, c.convalidated, pg_get_constraintdef(c.oid), obj_description(c.oid, 'pg_constraint')
    into v_tipo, v_valido, v_def, v_com
    from pg_constraint c
   where c.conrelid = 'public.gastos'::regclass and c.conname = 'gastos_litros_camion_chk';
  select col_description('public.gastos'::regclass, a.attnum) into v_col
    from pg_attribute a where a.attrelid = 'public.gastos'::regclass and a.attname = 'litros';
  perform public._test_chk(c_caso,
    v_tipo = 'c' and v_valido and v_def = 'CHECK (((litros IS NULL) OR (camion_id IS NOT NULL)))'
      and v_com is not null and v_col like '%gastos_litros_camion_chk%',
    format('tipo=%s validado=%s def=%s comentario=%s | comentario de litros=%s', v_tipo, v_valido, v_def, v_com is not null, v_col));
end
$$;

-- E (sin camiones).
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_e_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '20.2 Orden de los CHECK (por nombre): con litros, odómetro negativo y sin camión sale gastos_km_odometro_chk (como en 11.2); tanque lleno sin litros sale gastos_tanque_lleno_litros_chk (como en 11.4); y con litros = 0 y sin camión sale gastos_litros_camion_chk antes que gastos_litros_chk';
  v_a text; v_b text; v_c text;
begin
  v_a := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros, km_odometro) values (%L::uuid, 1000, 10, -1)',
    public._test_get('categoria_global_combustible_id')));
  v_b := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, km_odometro, tanque_lleno) values (%L::uuid, 1000, 123500, true)',
    public._test_get('categoria_global_combustible_id')));
  v_c := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros) values (%L::uuid, 1000, 0)',
    public._test_get('categoria_global_combustible_id')));
  perform public._test_chk(c_caso,
    v_a like '23514|gastos_km_odometro_chk|%' and v_b like '23514|gastos_tanque_lleno_litros_chk|%'
      and v_c like '23514|gastos_litros_camion_chk|%',
    format('odómetro negativo: %s | tanque lleno sin litros: %s | litros 0: %s', v_a, v_b, v_c));
end
$$;

do $$
declare
  c_caso constant text := '20.3 Cuenta SIN camiones: un gasto con litros y sin camión falla con 23514 en gastos_litros_camion_chk (sin viaje y en un viaje sin camión) y no se crea nada; un peaje sin camión se carga normal';
  v_a text; v_b text; v_n int; v_tid uuid; v_cam uuid; v_id uuid;
begin
  v_a := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros) values (%L::uuid, 2000, 20)',
    public._test_get('categoria_global_combustible_id')));
  v_b := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros, viaje_id) values (%L::uuid, 2000, 20, %L::uuid)',
    public._test_get('categoria_global_combustible_id'), public._test_get('s20_ve')));
  select count(*) into v_n from public.gastos where litros is not null;
  insert into public.gastos (categoria_id, monto) values ((public._test_get('categoria_global_peajes_id'))::uuid, 300)
    returning id, transportista_id, camion_id into v_id, v_tid, v_cam;
  perform public._test_chk(c_caso,
    v_a like '23514|gastos_litros_camion_chk|%' and v_b like '23514|gastos_litros_camion_chk|%' and v_n = 0
      and v_id is not null and v_tid = (public._test_get('s20_tenant_e'))::uuid and v_cam is null,
    format('sin viaje: %s | viaje sin camión: %s | gastos con litros de E=%s | peaje: tenant=%s camión=%s', v_a, v_b, v_n, v_tid, v_cam));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- A (admin, 2 o más camiones activos).
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '20.4 Con 2 o más camiones activos (el default no elige): litros sin camión ni viaje, o en un viaje sin camión, falla con 23514 en gastos_litros_camion_chk; con camión explícito se carga; en un viaje con camión activo toma el del viaje; un peaje sin camión se carga';
  v_a text; v_b text; v_g2 uuid; v_c2 uuid; v_gv uuid; v_cv uuid; v_p uuid; v_cp uuid;
begin
  v_a := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros) values (%L::uuid, 3000, 30)',
    public._test_get('categoria_global_combustible_id')));
  v_b := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros, viaje_id) values (%L::uuid, 3000, 30, %L::uuid)',
    public._test_get('categoria_global_combustible_id'), public._test_get('s20_va0')));
  insert into public.gastos (categoria_id, monto, litros, km_odometro, tanque_lleno, camion_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 3100, 31, 200000, true, (public._test_get('s20_a2'))::uuid)
    returning id, camion_id into v_g2, v_c2;
  perform public._test_set('s20_g_a2', v_g2::text);
  insert into public.gastos (categoria_id, monto, litros, viaje_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 3200, 32, (public._test_get('s20_va1'))::uuid)
    returning id, camion_id into v_gv, v_cv;
  insert into public.gastos (categoria_id, monto) values ((public._test_get('categoria_global_peajes_id'))::uuid, 350)
    returning id, camion_id into v_p, v_cp;
  perform public._test_set('s20_p_a', v_p::text);
  perform public._test_chk(c_caso,
    v_a like '23514|gastos_litros_camion_chk|%' and v_b like '23514|gastos_litros_camion_chk|%'
      and v_c2 = (public._test_get('s20_a2'))::uuid and v_cv = (public._test_get('s20_a1'))::uuid
      and v_p is not null and v_cp is null,
    format('sin camión ni viaje: %s | viaje sin camión: %s | explícito=%s | en VA1=%s | peaje camión=%s', v_a, v_b, v_c2, v_cv, v_cp));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '20.5 UPDATE con 2 o más activos: quitarle el camión a un gasto con litros falla con 23514 (gastos_litros_camion_chk) y la fila queda igual; cambiar otras columnas anda; quitar litros y camión a la vez (cambio a una categoría que no es combustible) anda; ponerle litros a un peaje sin camión falla con 23514 y la fila queda igual';
  g uuid := (public._test_get('s20_g_a2'))::uuid;
  p uuid := (public._test_get('s20_p_a'))::uuid;
  v_g_antes jsonb; v_g_despues jsonb; v_p_antes jsonb; v_p_despues jsonb;
  v_a text; v_d text; v_r1 int; v_r2 int; v_monto numeric; v_cam uuid; v_litros numeric; v_cam2 uuid;
begin
  select to_jsonb(x) into v_g_antes from public.gastos x where x.id = g;
  select to_jsonb(x) into v_p_antes from public.gastos x where x.id = p;
  v_a := public._test_sqlstate(format('update public.gastos set camion_id = null where id = %L::uuid', g));
  select to_jsonb(x) into v_g_despues from public.gastos x where x.id = g;
  update public.gastos set monto = 3150, descripcion = 'editado en 20.5' where id = g;
  get diagnostics v_r1 = row_count;
  select monto, camion_id into v_monto, v_cam from public.gastos where id = g;
  update public.gastos
     set categoria_id = (public._test_get('categoria_global_peajes_id'))::uuid,
         litros = null, precio_por_litro = null, km_odometro = null, tanque_lleno = null, camion_id = null
   where id = g;
  get diagnostics v_r2 = row_count;
  select litros, camion_id into v_litros, v_cam2 from public.gastos where id = g;
  v_d := public._test_sqlstate(format('update public.gastos set litros = 10 where id = %L::uuid', p));
  select to_jsonb(x) into v_p_despues from public.gastos x where x.id = p;
  perform public._test_chk(c_caso,
    v_a like '23514|gastos_litros_camion_chk|%' and v_g_antes = v_g_despues
      and v_r1 = 1 and v_monto = 3150 and v_cam = (public._test_get('s20_a2'))::uuid
      and v_r2 = 1 and v_litros is null and v_cam2 is null
      and v_d like '23514|gastos_litros_camion_chk|%' and v_p_antes = v_p_despues,
    format('quitar camión: %s (fila igual=%s) | otras columnas: filas=%s monto=%s camión=%s | a no combustible: filas=%s litros=%s camión=%s | litros a un peaje: %s (fila igual=%s)',
      v_a, v_g_antes = v_g_despues, v_r1, v_monto, v_cam, v_r2, v_litros, v_cam2, v_d, v_p_antes = v_p_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '20.6 Borrar un viaje en dos pasos, como el front (desvincular sus gastos y después DELETE del viaje), sigue andando con gastos de combustible: viaje con camión, dos cargas con su camión y un peaje sin camión; los gastos quedan sin viaje, con sus litros y su camión (pendiente I4 de la auditoría)';
  v_a1 uuid := (public._test_get('s20_a1'))::uuid;
  v_v uuid; g1 uuid; g2 uuid; gp uuid; v_r1 int; v_r2 int; v_existe boolean; v_ok int; v_peaje uuid;
begin
  insert into public.viajes (origen, destino, camion_id) values ('Origen S20-I4a', 'Destino S20-I4a', v_a1) returning id into v_v;
  insert into public.gastos (categoria_id, monto, litros, viaje_id, camion_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 4000, 40, v_v, v_a1) returning id into g1;
  insert into public.gastos (categoria_id, monto, litros, viaje_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 4100, 41, v_v) returning id into g2;
  insert into public.gastos (categoria_id, monto, viaje_id)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 410, v_v) returning id into gp;
  update public.gastos set viaje_id = null where viaje_id = v_v;
  get diagnostics v_r1 = row_count;
  delete from public.viajes where id = v_v;
  get diagnostics v_r2 = row_count;
  select exists(select 1 from public.viajes where id = v_v) into v_existe;
  select count(*) into v_ok from public.gastos
   where id in (g1, g2) and viaje_id is null and litros is not null and camion_id = v_a1;
  select camion_id into v_peaje from public.gastos where id = gp and viaje_id is null;
  perform public._test_chk(c_caso,
    v_r1 = 3 and v_r2 = 1 and not v_existe and v_ok = 2 and v_peaje is null
      and exists(select 1 from public.gastos where id = gp),
    format('desvincular=%s borrar=%s viaje existe=%s | cargas sin viaje con litros y camión=%s | peaje camión=%s', v_r1, v_r2, v_existe, v_ok, v_peaje));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '20.7 Borrar en dos pasos también anda con un viaje SIN camión cuyas cargas son de camiones distintos, y con un viaje con un camión distinto del de un gasto sin viaje que no se toca: todo queda con sus litros y su camión';
  v_a1 uuid := (public._test_get('s20_a1'))::uuid;
  v_a2 uuid := (public._test_get('s20_a2'))::uuid;
  v5 uuid; v6 uuid; g3 uuid; g4 uuid; g6 uuid; g7 uuid; v_g7_antes jsonb; v_g7_despues jsonb;
  v_r1 int; v_r2 int; v_r3 int; v_r4 int; v_ok int;
begin
  insert into public.viajes (origen, destino) values ('Origen S20-I4b', 'Destino S20-I4b') returning id into v5;
  insert into public.viajes (origen, destino, camion_id) values ('Origen S20-I4c', 'Destino S20-I4c', v_a2) returning id into v6;
  insert into public.gastos (categoria_id, monto, litros, viaje_id, camion_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 5000, 50, v5, v_a1) returning id into g3;
  insert into public.gastos (categoria_id, monto, litros, viaje_id, camion_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 5100, 51, v5, v_a2) returning id into g4;
  insert into public.gastos (categoria_id, monto, litros, viaje_id, camion_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 5200, 52, v6, v_a2) returning id into g6;
  insert into public.gastos (categoria_id, monto, litros, camion_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 5300, 53, v_a1) returning id into g7;
  select to_jsonb(x) into v_g7_antes from public.gastos x where x.id = g7;
  update public.gastos set viaje_id = null where viaje_id = v5;
  get diagnostics v_r1 = row_count;
  delete from public.viajes where id = v5;
  get diagnostics v_r2 = row_count;
  update public.gastos set viaje_id = null where viaje_id = v6;
  get diagnostics v_r3 = row_count;
  delete from public.viajes where id = v6;
  get diagnostics v_r4 = row_count;
  select count(*) into v_ok from public.gastos
   where (id = g3 and camion_id = v_a1 or id in (g4, g6) and camion_id = v_a2)
     and viaje_id is null and litros is not null;
  select to_jsonb(x) into v_g7_despues from public.gastos x where x.id = g7;
  perform public._test_chk(c_caso,
    v_r1 = 2 and v_r2 = 1 and v_r3 = 1 and v_r4 = 1 and v_ok = 3 and v_g7_antes = v_g7_despues,
    format('viaje sin camión: desvincular=%s borrar=%s | viaje con camión: desvincular=%s borrar=%s | cargas intactas=%s | gasto sin viaje igual=%s',
      v_r1, v_r2, v_r3, v_r4, v_ok, v_g7_antes = v_g7_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '20.8 La coherencia gasto <-> viaje de la 010 sigue igual y con su propio error: una carga con un camión distinto del de su viaje falla con 23514 de gastos_camion_viaje_chk, que no es el de gastos_litros_camion_chk';
  v_a text;
begin
  v_a := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros, viaje_id, camion_id) values (%L::uuid, 6000, 60, %L::uuid, %L::uuid)',
    public._test_get('categoria_global_combustible_id'), public._test_get('s20_va1'), public._test_get('s20_a2')));
  perform public._test_chk(c_caso,
    v_a like '23514|%gastos_camion_viaje_chk%' and v_a not like '%gastos_litros_camion_chk%',
    v_a);
end
$$;

reset role;

-- F (exactamente un camión activo).
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_f_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '20.9 Con EXACTAMENTE un camión activo, un gasto con litros y sin camión no falla: el default de la 010 le pone ese camión; y un camion_id = NULL explícito en un UPDATE se vuelve a completar (sin error)';
  v_f1 uuid := (public._test_get('s20_f1'))::uuid;
  v_id uuid; v_cam uuid; v_rows int; v_cam2 uuid;
begin
  insert into public.gastos (categoria_id, monto, litros)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 7000, 70) returning id, camion_id into v_id, v_cam;
  update public.gastos set camion_id = null where id = v_id;
  get diagnostics v_rows = row_count;
  select camion_id into v_cam2 from public.gastos where id = v_id;
  perform public._test_chk(c_caso,
    v_cam = v_f1 and v_rows = 1 and v_cam2 = v_f1,
    format('al cargar=%s | NULL explícito: filas=%s queda=%s', v_cam, v_rows, v_cam2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- El chofer de A.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_chofer'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '20.10 El chofer de A carga combustible con camión (anda) y sin camión con 2 o más activos (23514 en gastos_litros_camion_chk)';
  v_rol public.rol_miembro; v_cam uuid; v_a text;
begin
  select rol into v_rol from public.miembros where user_id = (public._test_get('uid_a_chofer'))::uuid;
  insert into public.gastos (categoria_id, monto, litros, camion_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 8000, 80, (public._test_get('s20_a1'))::uuid)
    returning camion_id into v_cam;
  v_a := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros) values (%L::uuid, 8100, 81)',
    public._test_get('categoria_global_combustible_id')));
  perform public._test_chk(c_caso,
    v_rol = 'chofer' and v_cam = (public._test_get('s20_a1'))::uuid and v_a like '23514|gastos_litros_camion_chk|%',
    format('rol=%s con camión=%s | sin camión: %s', v_rol, v_cam, v_a));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- B: la regla es por fila; B no se ve afectada por lo que hace A.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '20.11 B carga combustible con su camión y edita su gasto sin problema; con el camión de A falla la FK (23503 gastos_camion_fk), no la regla de litros; y B no tiene ningún gasto con litros sin camión';
  v_id uuid; v_cam uuid; v_rows int; v_a text; v_n int;
begin
  insert into public.gastos (categoria_id, monto, litros, camion_id)
    values ((public._test_get('categoria_global_combustible_id'))::uuid, 9000, 90, (public._test_get('camion_b_id'))::uuid)
    returning id, camion_id into v_id, v_cam;
  update public.gastos set monto = 9100 where id = v_id;
  get diagnostics v_rows = row_count;
  v_a := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros, camion_id) values (%L::uuid, 9200, 92, %L::uuid)',
    public._test_get('categoria_global_combustible_id'), public._test_get('s20_a1')));
  select count(*) into v_n from public.gastos where litros is not null and camion_id is null;
  perform public._test_chk(c_caso,
    v_cam = (public._test_get('camion_b_id'))::uuid and v_rows = 1 and v_a like '23503|gastos_camion_fk|%' and v_n = 0,
    format('con su camión=%s editar=%s | con el de A: %s | con litros sin camión=%s', v_cam, v_rows, v_a, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Un usuario autenticado sin tenant.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_sin_tenant'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '20.12 Un usuario sin tenant sigue sin poder cargar gastos (42501), con o sin camión: la regla nueva no cambia ese error';
  v_a text; v_b text;
begin
  v_a := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros) values (%L::uuid, 1, 1)', public._test_get('categoria_global_combustible_id')));
  v_b := public._test_sqlstate(format(
    'insert into public.gastos (categoria_id, monto, litros, camion_id) values (%L::uuid, 1, 1, %L::uuid)',
    public._test_get('categoria_global_combustible_id'), public._test_get('s20_a1')));
  perform public._test_chk(c_caso, v_a like '42501|%' and v_b like '42501|%', format('sin camión: %s | con camión: %s', v_a, v_b));
end
$$;

reset role;

-- La lógica de la propia migración, como postgres, dentro de la transacción de
-- prueba. Se reproduce el estado previo a la 011 (sin la regla y con gastos con
-- litros sin camión cargados salteando el default, como los de antes de la
-- 010), se corre el mismo relleno y el mismo ADD NOT VALID + VALIDATE.
-- Si algo inesperado falla, el bloque entero se deshace (savepoint del
-- EXCEPTION) y la regla queda como estaba.
-- Sin JWT: postgres sin usuario es el contexto de confianza de la 002, que
-- inserta con el transportista_id que manda (reset role no limpia el JWT).
select set_config('request.jwt.claims', '', true);

do $$
declare
  c_caso constant text := '20.13 Lógica de la 011: el relleno asigna el camión en la cuenta con UN activo (sin viaje) y el del viaje cuando está activo (cuenta con 2 activos); deja sin resolver la cuenta sin camiones, la de 2 activos sin viaje y el viaje con camión archivado; el VALIDATE falla con 23514 y no deja la regla a medias; resueltos a mano, la regla vuelve VALIDADA y con comentario';
  v_comb uuid := (public._test_get('categoria_global_combustible_id'))::uuid;
  m1 uuid := gen_random_uuid(); m2 uuid := gen_random_uuid(); m3 uuid := gen_random_uuid();
  c_m1a uuid; c_m1b uuid; c_m2a uuid; c_m2b uuid; v_vm1 uuid; v_vm2 uuid;
  g_m1 uuid; g_m1arch uuid; g_m2v uuid; g_m2 uuid; g_m3 uuid;
  v_tocadas int; v_r_m1 uuid; v_r_m1arch uuid; v_r_m2v uuid; v_r_m2 uuid; v_r_m3 uuid;
  v_state text; v_msg text; v_queda boolean; v_valida boolean; v_com text; v_trg "char";
begin
  insert into public.transportistas (id, nombre)
    values (m1, 'M1 (sección 20)'), (m2, 'M2 (sección 20)'), (m3, 'M3 (sección 20)');
  insert into public.camiones (transportista_id, patente) values (m1, 'M1A') returning id into c_m1a;
  insert into public.camiones (transportista_id, patente) values (m1, 'M1B') returning id into c_m1b;
  insert into public.camiones (transportista_id, patente) values (m2, 'M2A') returning id into c_m2a;
  insert into public.camiones (transportista_id, patente) values (m2, 'M2B') returning id into c_m2b;
  insert into public.viajes (transportista_id, origen, destino, camion_id) values (m1, 'O', 'D', c_m1b) returning id into v_vm1;
  insert into public.viajes (transportista_id, origen, destino, camion_id) values (m2, 'O', 'D', c_m2b) returning id into v_vm2;
  update public.camiones set activa = false where id = c_m1b;   -- M1 queda con UN activo (M1A); su viaje, con el archivado

  -- Estado previo a la 011.
  alter table public.gastos drop constraint gastos_litros_camion_chk;
  alter table public.gastos disable trigger trg_21_camion_por_defecto;
  insert into public.gastos (transportista_id, categoria_id, monto, litros) values (m1, v_comb, 1, 10) returning id into g_m1;
  insert into public.gastos (transportista_id, categoria_id, monto, litros, viaje_id) values (m1, v_comb, 1, 10, v_vm1) returning id into g_m1arch;
  insert into public.gastos (transportista_id, categoria_id, monto, litros, viaje_id) values (m2, v_comb, 1, 10, v_vm2) returning id into g_m2v;
  insert into public.gastos (transportista_id, categoria_id, monto, litros) values (m2, v_comb, 1, 10) returning id into g_m2;
  insert into public.gastos (transportista_id, categoria_id, monto, litros) values (m3, v_comb, 1, 10) returning id into g_m3;
  alter table public.gastos enable trigger trg_21_camion_por_defecto;

  -- El relleno de la 011 (la misma sentencia).
  update public.gastos set litros = litros where litros is not null and camion_id is null;
  get diagnostics v_tocadas = row_count;
  select camion_id into v_r_m1 from public.gastos where id = g_m1;
  select camion_id into v_r_m1arch from public.gastos where id = g_m1arch;
  select camion_id into v_r_m2v from public.gastos where id = g_m2v;
  select camion_id into v_r_m2 from public.gastos where id = g_m2;
  select camion_id into v_r_m3 from public.gastos where id = g_m3;

  -- ADD NOT VALID + VALIDATE: con filas sin resolver, falla entero.
  begin
    alter table public.gastos
      add constraint gastos_litros_camion_chk check (litros is null or camion_id is not null) not valid;
    alter table public.gastos validate constraint gastos_litros_camion_chk;
    v_state := 'no falló';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  end;
  select exists(select 1 from pg_constraint where conrelid = 'public.gastos'::regclass and conname = 'gastos_litros_camion_chk')
    into v_queda;

  -- Resolución a mano (las tres maneras del encabezado de la 011).
  update public.gastos set viaje_id = null, camion_id = c_m1a where id = g_m1arch;  -- (a) un camión activo, sin el viaje del archivado
  update public.gastos set camion_id = c_m2a where id = g_m2;                       -- (a)
  delete from public.gastos where id = g_m3;                                        -- (c)

  -- La regla otra vez, igual que en la migración.
  alter table public.gastos
    add constraint gastos_litros_camion_chk check (litros is null or camion_id is not null) not valid;
  comment on constraint gastos_litros_camion_chk on public.gastos is
    'Un gasto con litros (combustible) exige camión: sin camión no entra en el rendimiento por camión. Si llega sin camión, el trigger trg_21_camion_por_defecto (010) lo completa cuando puede (camión del viaje si está activo, o el único camión activo de la cuenta); si no puede, 23514. Un gasto sin litros no exige camión.';
  alter table public.gastos validate constraint gastos_litros_camion_chk;
  select c.convalidated, obj_description(c.oid, 'pg_constraint') into v_valida, v_com
    from pg_constraint c where c.conrelid = 'public.gastos'::regclass and c.conname = 'gastos_litros_camion_chk';
  select t.tgenabled into v_trg from pg_trigger t
   where t.tgrelid = 'public.gastos'::regclass and t.tgname = 'trg_21_camion_por_defecto';

  perform public._test_chk(c_caso,
    v_tocadas = 5 and v_r_m1 = c_m1a and v_r_m2v = c_m2b
      and v_r_m1arch is null and v_r_m2 is null and v_r_m3 is null
      and v_state = '23514' and v_msg like '%gastos_litros_camion_chk%' and not v_queda
      and v_valida and v_com is not null and v_trg = 'O',
    format('relleno sobre %s | M1 sin viaje=%s M1 viaje con archivado=%s M2 en viaje=%s M2 sin viaje=%s M3=%s | VALIDATE: %s %s (regla tras el fallo=%s) | después: validada=%s comentario=%s trigger=%s',
      v_tocadas, v_r_m1 = c_m1a, v_r_m1arch, v_r_m2v = c_m2b, v_r_m2, v_r_m3, v_state, v_msg, v_queda, v_valida, v_com is not null, v_trg));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Como postgres: integridad final.
do $$
declare
  c_caso constant text := '20.14 Como postgres: ningún gasto de toda la base tiene litros sin camión, la regla está validada y el trigger de default sigue habilitado (y hay gastos con litros, para que el chequeo no sea vacío)';
  v_mal int; v_con_litros int; v_valida boolean; v_trg "char";
begin
  select count(*) into v_mal from public.gastos where litros is not null and camion_id is null;
  select count(*) into v_con_litros from public.gastos where litros is not null;
  select c.convalidated into v_valida from pg_constraint c
   where c.conrelid = 'public.gastos'::regclass and c.conname = 'gastos_litros_camion_chk';
  select t.tgenabled into v_trg from pg_trigger t
   where t.tgrelid = 'public.gastos'::regclass and t.tgname = 'trg_21_camion_por_defecto';
  perform public._test_chk(c_caso,
    v_mal = 0 and v_con_litros > 0 and v_valida and v_trg = 'O',
    format('con litros sin camión=%s (de %s con litros) | regla validada=%s | trigger=%s', v_mal, v_con_litros, v_valida, v_trg));
end
$$;

-- ---------------------------------------------------------------------
-- 21) Camión activo por usuario: miembros.camion_activo_id (migración 012)
-- ---------------------------------------------------------------------
-- Requiere 012_camion_activo.sql aplicada. Cada usuario elige su camión
-- activo con un UPDATE de su propia fila de miembros (como tema y
-- color_acento). Esta sección prueba la estructura (columna, FK compuesta con
-- ON DELETE SET NULL de esa columna sola, índice, GRANT por columna y
-- trigger), que cada uno escribe solo su fila y solo esa columna, que no se
-- puede apuntar a un camión de otra cuenta (con el mismo error que uno
-- inexistente), las reglas del camión archivado (rechazo solo cuando el valor
-- cambia), el SET NULL al borrar un camión y que create_transportista y
-- cambiar_rol_miembro siguen igual.
--
-- Corre igual en el archivo completo y sola (s21.sql): no depende de cuántos
-- camiones dejaron las secciones 19 y 20, porque crea los suyos. Sin la 012,
-- los casos fallan solos sin cortar el script.
--
-- Datos propios (se crean acá; de las secciones anteriores solo se usan los
-- tenants y usuarios del setup -el admin y el chofer de A, que la sección 5
-- deja como chofer, y el admin de B- y los helpers _test_sqlstate de la
-- sección 13 y _test_error_completo de la 17):
--   A: camiones A1, A2, AX (se archiva y se reactiva) y AD (se borra).
--   B: camiones B1 y BX (archivado).
--   G: un usuario nuevo que da de alta su cuenta con create_transportista.
-- updated_at: dentro de la transacción del test now() no avanza, así que no
-- se puede ver cambiar; 21.4 comprueba que trg_20_set_updated_at de miembros
-- dispara en cualquier UPDATE (sin lista de columnas), incluido el del camión
-- activo.
-- No hay casos de ON DELETE RESTRICT en esta sección (si los hubiera, tendrían
-- que aceptar 23503 de PostgreSQL 17 y 23001 de PostgreSQL 18).

-- Datos propios de A (admin).
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v uuid;
begin
  select r.camion_id into v from public.crear_camion('S21A1') r;
  perform public._test_set('s21_a1', v::text);
  select r.camion_id into v from public.crear_camion('S21A2') r;
  perform public._test_set('s21_a2', v::text);
  select r.camion_id into v from public.crear_camion('S21AX') r;
  perform public._test_set('s21_ax', v::text);
  select r.camion_id into v from public.crear_camion('S21AD') r;
  perform public._test_set('s21_ad', v::text);
exception when others then
  perform public._test_set('s21_error_setup_a', sqlerrm);
end
$$;

reset role;

-- Datos propios de B (admin).
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v uuid;
begin
  select r.camion_id into v from public.crear_camion('S21B1') r;
  perform public._test_set('s21_b1', v::text);
  select r.camion_id into v from public.crear_camion('S21BX') r;
  perform public._test_set('s21_bx', v::text);
  update public.camiones set activa = false where id = v;
exception when others then
  perform public._test_set('s21_error_setup_b', sqlerrm);
end
$$;

reset role;

-- Como postgres: los datos de la sección quedaron como se describe arriba.
do $$
declare
  c_caso constant text := '21.0 setup: A tiene sus 4 camiones nuevos activos y un admin y un chofer; B tiene B1 activo y BX archivado y un solo miembro; los tres usuarios de prueba arrancan sin camión activo';
  v_ta uuid := (public._test_get('tenant_a_id'))::uuid;
  v_tb uuid := (public._test_get('tenant_b_id'))::uuid;
  v_adm int; v_cho int; v_mb int; v_ca int; v_cb int; v_bx boolean; v_sin int;
begin
  select count(*) filter (where rol = 'admin' and user_id = (public._test_get('uid_a_admin'))::uuid),
         count(*) filter (where rol = 'chofer' and user_id = (public._test_get('uid_a_chofer'))::uuid)
    into v_adm, v_cho from public.miembros where transportista_id = v_ta;
  select count(*) into v_mb from public.miembros where transportista_id = v_tb;
  select count(*) into v_ca from public.camiones
   where transportista_id = v_ta and activa
     and id in ((public._test_get('s21_a1'))::uuid, (public._test_get('s21_a2'))::uuid,
                (public._test_get('s21_ax'))::uuid, (public._test_get('s21_ad'))::uuid);
  select count(*) into v_cb from public.camiones
   where transportista_id = v_tb and id in ((public._test_get('s21_b1'))::uuid, (public._test_get('s21_bx'))::uuid);
  select not activa into v_bx from public.camiones where id = (public._test_get('s21_bx'))::uuid;
  -- to_jsonb: sin la 012 la columna no existe y esto da NULL en vez de cortar el script.
  select count(*) into v_sin from public.miembros m
   where m.user_id in ((public._test_get('uid_a_admin'))::uuid, (public._test_get('uid_a_chofer'))::uuid,
                       (public._test_get('uid_b_admin'))::uuid)
     and to_jsonb(m) ->> 'camion_activo_id' is null;
  perform public._test_chk(c_caso,
    public._test_get('s21_error_setup_a') is null and public._test_get('s21_error_setup_b') is null
      and v_adm = 1 and v_cho = 1 and v_mb = 1 and v_ca = 4 and v_cb = 2 and v_bx and v_sin = 3,
    format('errores A/B=%s/%s | A: admin=%s chofer=%s camiones=%s | B: miembros=%s camiones=%s BX archivado=%s | sin camión activo=%s',
      public._test_get('s21_error_setup_a'), public._test_get('s21_error_setup_b'), v_adm, v_cho, v_ca, v_mb, v_cb, v_bx, v_sin));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Como postgres: las piezas de la migración 012.
do $$
declare
  c_caso constant text := '21.1 Migración 012: miembros.camion_activo_id existe, es uuid, admite NULL, no tiene default y tiene comentario';
  v_tipo text; v_notnull boolean; v_default boolean; v_comentario text;
begin
  select a.atttypid::regtype::text, a.attnotnull, a.atthasdef, col_description(a.attrelid, a.attnum)
    into v_tipo, v_notnull, v_default, v_comentario
    from pg_attribute a
   where a.attrelid = 'public.miembros'::regclass and a.attname = 'camion_activo_id' and not a.attisdropped;
  perform public._test_chk(c_caso,
    v_tipo = 'uuid' and v_notnull is false and v_default is false and v_comentario is not null,
    format('tipo=%s not_null=%s default=%s comentario=%s', v_tipo, v_notnull, v_default, v_comentario is not null));
end
$$;

do $$
declare
  c_caso constant text := '21.2 Migración 012: miembros_camion_activo_fk es MATCH SIMPLE (transportista_id, camion_activo_id) -> camiones (transportista_id, id), validada, con ON DELETE SET NULL de camion_activo_id SOLAMENTE (nunca transportista_id); miembros_camion_activo_idx indexa (transportista_id, camion_activo_id) where camion_activo_id is not null';
  v_cols text[]; v_ref text; v_refcols text[]; v_del "char"; v_setcols text[]; v_match "char"; v_upd "char"; v_valida boolean;
  v_idx text[]; v_pred text; v_unico boolean; v_idx_valido boolean;
begin
  select (select array_agg(a.attname::text order by k.ord)
            from unnest(c.conkey) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum),
         c.confrelid::regclass::text,
         (select array_agg(a.attname::text order by k.ord)
            from unnest(c.confkey) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum),
         c.confdeltype,
         (select array_agg(a.attname::text order by k.ord)
            from unnest(c.confdelsetcols) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum),
         c.confmatchtype, c.confupdtype, c.convalidated
    into v_cols, v_ref, v_refcols, v_del, v_setcols, v_match, v_upd, v_valida
    from pg_constraint c
   where c.conrelid = 'public.miembros'::regclass and c.conname = 'miembros_camion_activo_fk' and c.contype = 'f';
  select (select array_agg(a.attname::text order by k.ord)
            from unnest(i.indkey::int2[]) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum),
         pg_get_expr(i.indpred, i.indrelid), i.indisunique, i.indisvalid
    into v_idx, v_pred, v_unico, v_idx_valido
    from pg_index i join pg_class c on c.oid = i.indexrelid
   where i.indrelid = 'public.miembros'::regclass and c.relname = 'miembros_camion_activo_idx';
  perform public._test_chk(c_caso,
    v_cols = array['transportista_id', 'camion_activo_id']::text[] and v_ref = 'camiones'
      and v_refcols = array['transportista_id', 'id']::text[] and v_del = 'n'
      and v_setcols = array['camion_activo_id']::text[] and v_match = 's' and v_upd = 'a' and v_valida
      and v_idx = array['transportista_id', 'camion_activo_id']::text[] and v_pred = '(camion_activo_id IS NOT NULL)'
      and v_unico is false and v_idx_valido,
    format('FK %s -> %s %s on delete=%s set null de=%s match=%s on update=%s validada=%s | índice=%s predicado=%s único=%s válido=%s',
      v_cols, v_ref, v_refcols, v_del, v_setcols, v_match, v_upd, v_valida, v_idx, v_pred, v_unico, v_idx_valido));
end
$$;

do $$
declare
  c_caso constant text := '21.3 Migraciones 012 y 017: authenticated tiene UPDATE en miembros SOLO sobre (tema, color_acento, camion_activo_id y, desde la 017, tour_version_vista) -ni rol, ni user_id, ni transportista_id, ni updated_at, ni la tabla entera-, ningún INSERT; anon no tiene UPDATE en ninguna columna; el SELECT de authenticated sigue';
  v_upd text[]; v_ins int; v_anon int; v_tabla boolean; v_select boolean;
begin
  select array_agg(a.attname::text order by a.attname) into v_upd
    from pg_attribute a
   where a.attrelid = 'public.miembros'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', 'public.miembros', a.attname, 'UPDATE');
  select count(*) into v_ins from pg_attribute a
   where a.attrelid = 'public.miembros'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', 'public.miembros', a.attname, 'INSERT');
  select count(*) into v_anon from pg_attribute a
   where a.attrelid = 'public.miembros'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('anon', 'public.miembros', a.attname, 'UPDATE');
  select has_table_privilege('authenticated', 'public.miembros', 'UPDATE'),
         has_table_privilege('authenticated', 'public.miembros', 'SELECT')
    into v_tabla, v_select;
  perform public._test_chk(c_caso,
    v_upd = array['camion_activo_id', 'color_acento', 'tema', 'tour_version_vista']::text[] and v_ins = 0 and v_anon = 0
      and v_tabla is false and v_select,
    format('UPDATE de authenticated en=%s | INSERT en %s columnas | UPDATE de anon en %s columnas | UPDATE de tabla=%s SELECT=%s',
      v_upd, v_ins, v_anon, v_tabla, v_select));
end
$$;

do $$
declare
  c_caso constant text := '21.4 Migración 012: fn_validar_camion_activo es SECURITY INVOKER con search_path fijo y sin EXECUTE para anon, authenticated ni public; trg_15_validar_camion_activo es BEFORE INSERT OR UPDATE OF camion_activo_id (solo esa columna), FOR EACH ROW y habilitado; los BEFORE UPDATE de miembros disparan 05 (bloqueo de solo lectura, 022) -> 10 -> 15 -> 20 y trg_20_set_updated_at no tiene lista de columnas (también avanza updated_at al cambiar el camión activo)';
  v_fn oid; v_invoker boolean; v_path boolean; v_anon boolean; v_auth boolean; v_public boolean;
  v_trg int; v_cols text[]; v_orden text[]; v_upd_cols int;
begin
  select p.oid, not p.prosecdef, coalesce(p.proconfig::text like '%search_path=public%', false),
         has_function_privilege('anon', p.oid, 'execute'),
         has_function_privilege('authenticated', p.oid, 'execute'),
         has_function_privilege('public', p.oid, 'execute')
    into v_fn, v_invoker, v_path, v_anon, v_auth, v_public
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_validar_camion_activo';
  -- tgtype: 1 = FOR EACH ROW, 2 = BEFORE, 4 = INSERT, 8 = DELETE, 16 = UPDATE, 32 = TRUNCATE.
  select (select array_agg(a.attname::text order by k.ord)
            from unnest(t.tgattr::int2[]) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = k.attnum)
    into v_cols
    from pg_trigger t
   where t.tgrelid = 'public.miembros'::regclass and t.tgname = 'trg_15_validar_camion_activo'
     and t.tgfoid = v_fn and not t.tgisinternal and t.tgenabled = 'O'
     and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4 and (t.tgtype & 16) = 16
     and (t.tgtype & (8 | 32)) = 0;
  v_trg := case when found then 1 else 0 end;
  select array_agg(t.tgname::text order by t.tgname) into v_orden
    from pg_trigger t
   where t.tgrelid = 'public.miembros'::regclass and not t.tgisinternal and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16;
  select cardinality(t.tgattr::int2[]) into v_upd_cols
    from pg_trigger t where t.tgrelid = 'public.miembros'::regclass and t.tgname = 'trg_20_set_updated_at';
  perform public._test_chk(c_caso,
    v_fn is not null and v_invoker and v_path and v_anon is false and v_auth is false and v_public is false
      and v_trg = 1 and v_cols = array['camion_activo_id']::text[]
      and v_orden = array['trg_05_bloquear_solo_lectura', 'trg_10_bloquear_cambio_rol', 'trg_15_validar_camion_activo', 'trg_20_set_updated_at']::text[]
      and v_upd_cols = 0,
    format('función=%s invoker=%s search_path=%s EXECUTE anon=%s authenticated=%s public=%s | trigger ok=%s columnas=%s | BEFORE UPDATE en orden: %s | columnas de trg_20=%s',
      v_fn is not null, v_invoker, v_path, v_anon, v_auth, v_public, v_trg, v_cols, v_orden, v_upd_cols));
end
$$;

-- A (admin): elige, repite, quita; no toca filas ajenas, ni camiones de otra cuenta, ni otras columnas.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '21.5 El admin de A elige su camión activo con un UPDATE de su fila (1 fila), lo lee de vuelta y no cambia ninguna otra columna (rol, tema, color_acento, transportista_id, user_id)';
  v_admin uuid := (public._test_get('uid_a_admin'))::uuid;
  v_antes jsonb; v_despues jsonb; v_rows int; v_cam uuid;
begin
  select to_jsonb(m) - 'camion_activo_id' - 'updated_at' into v_antes from public.miembros m where m.user_id = v_admin;
  update public.miembros set camion_activo_id = (public._test_get('s21_a1'))::uuid where user_id = v_admin;
  get diagnostics v_rows = row_count;
  select camion_activo_id into v_cam from public.miembros where user_id = v_admin;
  select to_jsonb(m) - 'camion_activo_id' - 'updated_at' into v_despues from public.miembros m where m.user_id = v_admin;
  perform public._test_chk(c_caso,
    v_rows = 1 and v_cam = (public._test_get('s21_a1'))::uuid and v_antes is not null and v_antes = v_despues,
    format('filas=%s camión activo=%s resto igual=%s', v_rows, v_cam, v_antes = v_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '21.6 Volver a mandar el mismo camión anda (1 fila, sin cambio), quitarlo (NULL) anda, y volver a elegirlo también';
  v_admin uuid := (public._test_get('uid_a_admin'))::uuid;
  v_a1 uuid := (public._test_get('s21_a1'))::uuid;
  v_r1 int; v_r2 int; v_r3 int; v_c1 uuid; v_c2 uuid; v_c3 uuid;
begin
  update public.miembros set camion_activo_id = v_a1 where user_id = v_admin;
  get diagnostics v_r1 = row_count;
  select camion_activo_id into v_c1 from public.miembros where user_id = v_admin;
  update public.miembros set camion_activo_id = null where user_id = v_admin;
  get diagnostics v_r2 = row_count;
  select camion_activo_id into v_c2 from public.miembros where user_id = v_admin;
  update public.miembros set camion_activo_id = v_a1 where user_id = v_admin;
  get diagnostics v_r3 = row_count;
  select camion_activo_id into v_c3 from public.miembros where user_id = v_admin;
  perform public._test_chk(c_caso,
    v_r1 = 1 and v_c1 = v_a1 and v_r2 = 1 and v_c2 is null and v_r3 = 1 and v_c3 = v_a1,
    format('mismo: filas=%s queda=%s | NULL: filas=%s queda=%s | otra vez: filas=%s queda=%s', v_r1, v_c1, v_r2, v_c2, v_r3, v_c3));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Sin oráculo de existencia: un camión de otra cuenta (activo o archivado) da exactamente el mismo error que
-- uno inexistente (23503 de la FK compuesta, nunca el 55000 de "archivado"). Se comparan código, constraint,
-- mensaje, DETAIL y HINT con los uuids normalizados, como en 17.26 y 19.26.
do $$
declare
  c_caso constant text := '21.7 El admin no puede escribir la fila del chofer de su cuenta (0 filas, sin error) y no puede elegir un camión de otra cuenta (activo o archivado): el error es idéntico al de un camión inexistente (23503 de miembros_camion_activo_fk; nunca 55000), no nombra a B, y su fila queda igual';
  c_uuid constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  v_admin text := public._test_get('uid_a_admin');
  v_cho_antes jsonb; v_cho_despues jsonb; v_rows int; v_antes jsonb; v_despues jsonb;
  v_a text[]; v_b text[]; v_ok boolean; v_nombra boolean;
begin
  select to_jsonb(m) into v_cho_antes from public.miembros m where m.user_id = (public._test_get('uid_a_chofer'))::uuid;
  update public.miembros set camion_activo_id = (public._test_get('s21_a2'))::uuid
   where user_id = (public._test_get('uid_a_chofer'))::uuid;
  get diagnostics v_rows = row_count;
  select to_jsonb(m) into v_cho_despues from public.miembros m where m.user_id = (public._test_get('uid_a_chofer'))::uuid;
  select to_jsonb(m) into v_antes from public.miembros m where m.user_id = v_admin::uuid;
  v_a := array[
    public._test_error_completo(format('update public.miembros set camion_activo_id = %L::uuid where user_id = %L::uuid', public._test_get('s21_b1'), v_admin)),
    public._test_error_completo(format('update public.miembros set camion_activo_id = %L::uuid where user_id = %L::uuid', public._test_get('s21_bx'), v_admin))
  ];
  v_b := array[
    public._test_error_completo(format('update public.miembros set camion_activo_id = gen_random_uuid() where user_id = %L::uuid', v_admin)),
    public._test_error_completo(format('update public.miembros set camion_activo_id = gen_random_uuid() where user_id = %L::uuid', v_admin))
  ];
  select to_jsonb(m) into v_despues from public.miembros m where m.user_id = v_admin::uuid;
  select bool_and(a like E'sqlstate=23503\nconstraint=miembros_camion_activo_fk\n%'
                  and regexp_replace(a, c_uuid, '<uuid>', 'gi') = regexp_replace(b, c_uuid, '<uuid>', 'gi'))
    into v_ok
    from unnest(v_a, v_b) as t(a, b);
  select coalesce(bool_or(strpos(x, (public._test_get('tenant_b_id'))) > 0
                          or strpos(x, (public._test_get('s21_b1'))) > 0
                          or strpos(x, (public._test_get('s21_bx'))) > 0), false)
    into v_nombra
    from unnest(v_a || v_b) as t(x);
  perform public._test_chk(c_caso,
    v_rows = 0 and v_cho_antes is not null and v_cho_antes = v_cho_despues
      and v_ok and not v_nombra and v_antes is not null and v_antes = v_despues,
    format('fila del chofer: filas=%s igual=%s | iguales=%s nombra a B=%s fila propia igual=%s | de B: %s || inexistentes: %s',
      v_rows, v_cho_antes = v_cho_despues, v_ok, v_nombra, v_antes = v_despues,
      replace(array_to_string(v_a, ' // '), E'\n', ' ; '), replace(array_to_string(v_b, ' // '), E'\n', ' ; ')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '21.8 En su fila, el usuario no puede cambiar rol, transportista_id, user_id ni updated_at (42501) y la fila queda igual: es el efecto completo (GRANT por columna más los triggers de 002); que el GRANT sea el correcto lo comprueba 21.3';
  v_admin text := public._test_get('uid_a_admin');
  v_antes jsonb; v_despues jsonb; v_a text; v_b text; v_c text; v_d text;
begin
  select to_jsonb(m) into v_antes from public.miembros m where m.user_id = v_admin::uuid;
  v_a := public._test_sqlstate(format($q$update public.miembros set rol = 'chofer' where user_id = %L::uuid$q$, v_admin));
  v_b := public._test_sqlstate(format('update public.miembros set transportista_id = %L::uuid where user_id = %L::uuid', public._test_get('tenant_b_id'), v_admin));
  v_c := public._test_sqlstate(format('update public.miembros set user_id = gen_random_uuid() where user_id = %L::uuid', v_admin));
  v_d := public._test_sqlstate(format('update public.miembros set updated_at = now() where user_id = %L::uuid', v_admin));
  select to_jsonb(m) into v_despues from public.miembros m where m.user_id = v_admin::uuid;
  perform public._test_chk(c_caso,
    v_a like '42501|%' and v_b like '42501|%' and v_c like '42501|%' and v_d like '42501|%'
      and v_antes is not null and v_antes = v_despues,
    format('rol: %s | transportista_id: %s | user_id: %s | updated_at: %s | fila igual=%s', v_a, v_b, v_c, v_d, v_antes = v_despues));
end
$$;

reset role;

-- El chofer de A: elige su propio camión activo.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_chofer'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '21.9 El chofer de A elige su propio camión activo (AX, 1 fila) y lo lee; no puede escribir la fila del admin (0 filas), que sigue con A1';
  v_cho uuid := (public._test_get('uid_a_chofer'))::uuid;
  v_r1 int; v_r2 int; v_cam uuid; v_cam_admin uuid; v_rol public.rol_miembro;
begin
  select rol into v_rol from public.miembros where user_id = v_cho;
  update public.miembros set camion_activo_id = (public._test_get('s21_ax'))::uuid where user_id = v_cho;
  get diagnostics v_r1 = row_count;
  update public.miembros set camion_activo_id = (public._test_get('s21_a2'))::uuid
   where user_id = (public._test_get('uid_a_admin'))::uuid;
  get diagnostics v_r2 = row_count;
  select camion_activo_id into v_cam from public.miembros where user_id = v_cho;
  select camion_activo_id into v_cam_admin from public.miembros where user_id = (public._test_get('uid_a_admin'))::uuid;
  perform public._test_chk(c_caso,
    v_rol = 'chofer' and v_r1 = 1 and v_cam = (public._test_get('s21_ax'))::uuid
      and v_r2 = 0 and v_cam_admin = (public._test_get('s21_a1'))::uuid,
    format('rol=%s | propia: filas=%s camión=%s | la del admin: filas=%s camión del admin=%s', v_rol, v_r1, v_cam, v_r2, v_cam_admin));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- A (admin): archiva AX y no lo puede elegir.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '21.10 Un camión archivado no se puede elegir como camión activo: 55000 con el texto camion_archivado y el hint "Reactivalo o elegí otro camión." (los de la 010), y la fila queda igual';
  v_admin text := public._test_get('uid_a_admin');
  v_rows int; v_antes jsonb; v_despues jsonb; v_e text;
begin
  update public.camiones set activa = false where id = (public._test_get('s21_ax'))::uuid;
  get diagnostics v_rows = row_count;
  select to_jsonb(m) into v_antes from public.miembros m where m.user_id = v_admin::uuid;
  v_e := public._test_error_completo(format('update public.miembros set camion_activo_id = %L::uuid where user_id = %L::uuid',
    public._test_get('s21_ax'), v_admin));
  select to_jsonb(m) into v_despues from public.miembros m where m.user_id = v_admin::uuid;
  perform public._test_chk(c_caso,
    v_rows = 1 and v_e like E'sqlstate=55000\n%' and v_e like '%camion_archivado%'
      and v_e like E'%\nhint=Reactivalo o elegí otro camión.' and v_antes is not null and v_antes = v_despues,
    format('archivar: filas=%s | %s | fila igual=%s', v_rows, replace(v_e, E'\n', ' ; '), v_antes = v_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- El chofer de A: su camión activo (AX) se archivó DESPUÉS de elegirlo.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_chofer'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '21.11 Si el camión activo se archiva DESPUÉS de elegirlo, nada se rompe: reenviar el mismo camión y cambiar el tema andan (el puntero se conserva), cambiar a otro camión activo anda, y volver al archivado da 55000 con la fila igual';
  v_cho text := public._test_get('uid_a_chofer');
  v_r1 int; v_r2 int; v_r3 int; v_c1 uuid; v_c2 uuid; v_c3 uuid; v_e text; v_antes jsonb; v_despues jsonb;
begin
  update public.miembros set camion_activo_id = (public._test_get('s21_ax'))::uuid where user_id = v_cho::uuid;
  get diagnostics v_r1 = row_count;
  select camion_activo_id into v_c1 from public.miembros where user_id = v_cho::uuid;
  update public.miembros set tema = case when tema = 'dark' then 'light' else 'dark' end where user_id = v_cho::uuid;
  get diagnostics v_r2 = row_count;
  select camion_activo_id into v_c2 from public.miembros where user_id = v_cho::uuid;
  update public.miembros set camion_activo_id = (public._test_get('s21_a2'))::uuid where user_id = v_cho::uuid;
  get diagnostics v_r3 = row_count;
  select camion_activo_id into v_c3 from public.miembros where user_id = v_cho::uuid;
  select to_jsonb(m) into v_antes from public.miembros m where m.user_id = v_cho::uuid;
  v_e := public._test_sqlstate(format('update public.miembros set camion_activo_id = %L::uuid where user_id = %L::uuid',
    public._test_get('s21_ax'), v_cho));
  select to_jsonb(m) into v_despues from public.miembros m where m.user_id = v_cho::uuid;
  perform public._test_chk(c_caso,
    v_r1 = 1 and v_c1 = (public._test_get('s21_ax'))::uuid and v_r2 = 1 and v_c2 = (public._test_get('s21_ax'))::uuid
      and v_r3 = 1 and v_c3 = (public._test_get('s21_a2'))::uuid
      and v_e like '55000|%camion_archivado%' and v_antes is not null and v_antes = v_despues,
    format('mismo archivado: filas=%s queda=%s | tema: filas=%s camión=%s | a A2: filas=%s queda=%s | volver al archivado: %s (fila igual=%s)',
      v_r1, v_c1, v_r2, v_c2, v_r3, v_c3, v_e, v_antes = v_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- A (admin): reactiva AX.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '21.12 Reactivar un camión (UPDATE de activa) no toca ninguna fila de miembros y lo vuelve elegible: después el admin lo elige sin error';
  v_admin uuid := (public._test_get('uid_a_admin'))::uuid;
  v_cho_antes jsonb; v_cho_despues jsonb; v_r1 int; v_r2 int; v_cam uuid;
begin
  select to_jsonb(m) into v_cho_antes from public.miembros m where m.user_id = (public._test_get('uid_a_chofer'))::uuid;
  update public.camiones set activa = true where id = (public._test_get('s21_ax'))::uuid;
  get diagnostics v_r1 = row_count;
  select to_jsonb(m) into v_cho_despues from public.miembros m where m.user_id = (public._test_get('uid_a_chofer'))::uuid;
  update public.miembros set camion_activo_id = (public._test_get('s21_ax'))::uuid where user_id = v_admin;
  get diagnostics v_r2 = row_count;
  select camion_activo_id into v_cam from public.miembros where user_id = v_admin;
  perform public._test_chk(c_caso,
    v_r1 = 1 and v_cho_antes is not null and v_cho_antes = v_cho_despues and v_r2 = 1 and v_cam = (public._test_get('s21_ax'))::uuid,
    format('reactivar: filas=%s fila del chofer igual=%s | elegirlo: filas=%s queda=%s', v_r1, v_cho_antes = v_cho_despues, v_r2, v_cam));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- El chofer de A elige AD (el admin lo borra en 21.15).
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_chofer'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
begin
  update public.miembros set camion_activo_id = (public._test_get('s21_ad'))::uuid
   where user_id = (public._test_get('uid_a_chofer'))::uuid;
exception when others then
  perform public._test_set('s21_error_chofer_ad', sqlerrm);
end
$$;

reset role;

-- B: elige el suyo y no ve ni toca las filas de A.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '21.13 B elige su propio camión (B1); ve una sola fila de miembros (la suya) y ninguna de A, ni por cuenta ni por usuario; su UPDATE sobre la fila del admin de A afecta 0 filas';
  v_r1 int; v_cam uuid; v_ve int; v_ajenas int; v_de_a int; v_r2 int;
begin
  update public.miembros set camion_activo_id = (public._test_get('s21_b1'))::uuid
   where user_id = (public._test_get('uid_b_admin'))::uuid;
  get diagnostics v_r1 = row_count;
  select camion_activo_id into v_cam from public.miembros where user_id = (public._test_get('uid_b_admin'))::uuid;
  select count(*), count(*) filter (where transportista_id <> (public._test_get('tenant_b_id'))::uuid) into v_ve, v_ajenas
    from public.miembros;
  select count(*) into v_de_a from public.miembros
   where transportista_id = (public._test_get('tenant_a_id'))::uuid
      or user_id in ((public._test_get('uid_a_admin'))::uuid, (public._test_get('uid_a_chofer'))::uuid);
  update public.miembros set camion_activo_id = null where user_id = (public._test_get('uid_a_admin'))::uuid;
  get diagnostics v_r2 = row_count;
  perform public._test_chk(c_caso,
    v_r1 = 1 and v_cam = (public._test_get('s21_b1'))::uuid and v_ve = 1 and v_ajenas = 0 and v_de_a = 0 and v_r2 = 0,
    format('propia: filas=%s camión=%s | ve=%s ajenas=%s de A=%s | UPDATE sobre A=%s', v_r1, v_cam, v_ve, v_ajenas, v_de_a, v_r2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Un usuario autenticado sin tenant.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_sin_tenant'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '21.14 Un usuario sin tenant no ve ninguna fila de miembros y su UPDATE del camión activo (sin filtro o sobre el admin de A) afecta 0 filas, sin error';
  v_n int; v_r1 int; v_r2 int;
begin
  select count(*) into v_n from public.miembros;
  update public.miembros set camion_activo_id = (public._test_get('s21_a1'))::uuid;
  get diagnostics v_r1 = row_count;
  update public.miembros set camion_activo_id = null where user_id = (public._test_get('uid_a_admin'))::uuid;
  get diagnostics v_r2 = row_count;
  perform public._test_chk(c_caso, v_n = 0 and v_r1 = 0 and v_r2 = 0, format('ve=%s | UPDATE sin filtro=%s sobre A=%s', v_n, v_r1, v_r2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- A (admin): borra AD, que es el camión activo del chofer.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '21.15 Borrar un camión (AD, sin viajes ni gastos) deja en NULL el camión activo de quien lo tenía (el chofer), aunque el admin que borra no pueda escribir esa fila, sin tocar su rol, tema, color ni cuenta; la fila del admin (AX) no cambia';
  v_cho uuid := (public._test_get('uid_a_chofer'))::uuid;
  v_admin uuid := (public._test_get('uid_a_admin'))::uuid;
  v_cam_antes uuid; v_resto_antes jsonb; v_resto_despues jsonb; v_cam_despues uuid; v_admin_antes jsonb; v_admin_despues jsonb; v_rows int;
begin
  select camion_activo_id, to_jsonb(m) - 'camion_activo_id' - 'updated_at' into v_cam_antes, v_resto_antes
    from public.miembros m where m.user_id = v_cho;
  select to_jsonb(m) into v_admin_antes from public.miembros m where m.user_id = v_admin;
  delete from public.camiones where id = (public._test_get('s21_ad'))::uuid;
  get diagnostics v_rows = row_count;
  select camion_activo_id, to_jsonb(m) - 'camion_activo_id' - 'updated_at' into v_cam_despues, v_resto_despues
    from public.miembros m where m.user_id = v_cho;
  select to_jsonb(m) into v_admin_despues from public.miembros m where m.user_id = v_admin;
  perform public._test_chk(c_caso,
    public._test_get('s21_error_chofer_ad') is null
      and v_cam_antes = (public._test_get('s21_ad'))::uuid and v_rows = 1 and v_cam_despues is null
      and v_resto_antes is not null and v_resto_antes = v_resto_despues
      and v_admin_antes is not null and v_admin_antes = v_admin_despues
      and (v_admin_despues ->> 'camion_activo_id')::uuid = (public._test_get('s21_ax'))::uuid,
    format('error al elegir AD=%s | chofer: antes=%s borrar=%s después=%s resto igual=%s | admin igual=%s (camión %s)',
      public._test_get('s21_error_chofer_ad'), v_cam_antes, v_rows, v_cam_despues, v_resto_antes = v_resto_despues,
      v_admin_antes = v_admin_despues, v_admin_despues ->> 'camion_activo_id'));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Como postgres: el chofer vuelve a tener un camión activo (A2) para 21.16.
do $$
begin
  update public.miembros set camion_activo_id = (public._test_get('s21_a2'))::uuid
   where user_id = (public._test_get('uid_a_chofer'))::uuid;
exception when others then
  perform public._test_set('s21_error_chofer_a2', sqlerrm);
end
$$;

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '21.16 cambiar_rol_miembro sigue andando y no toca el camión activo: el chofer pasa a admin y vuelve a chofer, y conserva A2';
  v_cho uuid := (public._test_get('uid_a_chofer'))::uuid;
  v_rol1 public.rol_miembro; v_cam1 uuid; v_rol2 public.rol_miembro; v_cam2 uuid;
begin
  perform public.cambiar_rol_miembro(v_cho, 'admin');
  select rol, camion_activo_id into v_rol1, v_cam1 from public.miembros where user_id = v_cho;
  perform public.cambiar_rol_miembro(v_cho, 'chofer');
  select rol, camion_activo_id into v_rol2, v_cam2 from public.miembros where user_id = v_cho;
  perform public._test_chk(c_caso,
    public._test_get('s21_error_chofer_a2') is null
      and v_rol1 = 'admin' and v_cam1 = (public._test_get('s21_a2'))::uuid
      and v_rol2 = 'chofer' and v_cam2 = (public._test_get('s21_a2'))::uuid,
    format('error al preparar=%s | a admin: rol=%s camión=%s | a chofer: rol=%s camión=%s',
      public._test_get('s21_error_chofer_a2'), v_rol1, v_cam1, v_rol2, v_cam2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- G: un usuario nuevo da de alta su cuenta.
select public._test_set('uid_g_admin', '90909090-0000-0000-0000-000000000021');

insert into auth.users (instance_id, id, aud, role, email)
values ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_g_admin'))::uuid, 'authenticated','authenticated','admin-g-s21@test.elan');

select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_g_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '21.17 create_transportista sigue creando el miembro admin, ahora con camion_activo_id NULL';
  v_tid uuid; v_fila jsonb;
begin
  v_tid := public.create_transportista('Transportes G (sección 21)');
  select to_jsonb(m) into v_fila from public.miembros m where m.user_id = (public._test_get('uid_g_admin'))::uuid;
  perform public._test_chk(c_caso,
    v_tid is not null and v_fila ->> 'rol' = 'admin' and (v_fila ->> 'transportista_id')::uuid = v_tid
      and v_fila ? 'camion_activo_id' and v_fila ->> 'camion_activo_id' is null,
    format('tenant=%s fila=%s', v_tid, v_fila));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Como postgres (sin RLS): el trigger busca el camión dentro de la cuenta de la fila, no solo por RLS.
do $$
declare
  c_caso constant text := '21.18 Como postgres (sin RLS), apuntar la fila del admin de A al camión ARCHIVADO de B (o al activo) da 23503 de miembros_camion_activo_fk, no el 55000: el trigger nunca mira camiones de otra cuenta; la fila queda igual';
  v_admin text := public._test_get('uid_a_admin');
  v_antes jsonb; v_despues jsonb; v_a text; v_b text;
begin
  select to_jsonb(m) into v_antes from public.miembros m where m.user_id = v_admin::uuid;
  v_a := public._test_sqlstate(format('update public.miembros set camion_activo_id = %L::uuid where user_id = %L::uuid', public._test_get('s21_bx'), v_admin));
  v_b := public._test_sqlstate(format('update public.miembros set camion_activo_id = %L::uuid where user_id = %L::uuid', public._test_get('s21_b1'), v_admin));
  select to_jsonb(m) into v_despues from public.miembros m where m.user_id = v_admin::uuid;
  perform public._test_chk(c_caso,
    v_a like '23503|miembros_camion_activo_fk|%' and v_b like '23503|miembros_camion_activo_fk|%'
      and v_antes is not null and v_antes = v_despues,
    format('archivado de B: %s | activo de B: %s | fila igual=%s', v_a, v_b, v_antes = v_despues));
end
$$;

do $$
declare
  c_caso constant text := '21.19 Como postgres: ningún miembro de toda la base apunta a un camión de otra cuenta ni a uno inexistente, y cada usuario de prueba quedó con lo suyo (admin de A: AX; chofer de A: A2; admin de B: B1; G: ninguno)';
  v_cruz int; v_huerf int; v_admin uuid; v_cho uuid; v_b uuid; v_g text;
begin
  -- Se une solo por id (sin el tenant) a propósito: así un cruce entre cuentas no se esconde detrás de la FK compuesta.
  select count(*) into v_cruz from public.miembros m join public.camiones c on c.id = m.camion_activo_id
   where c.transportista_id <> m.transportista_id;
  select count(*) into v_huerf from public.miembros m
   where m.camion_activo_id is not null and not exists (select 1 from public.camiones c where c.id = m.camion_activo_id);
  select camion_activo_id into v_admin from public.miembros where user_id = (public._test_get('uid_a_admin'))::uuid;
  select camion_activo_id into v_cho from public.miembros where user_id = (public._test_get('uid_a_chofer'))::uuid;
  select camion_activo_id into v_b from public.miembros where user_id = (public._test_get('uid_b_admin'))::uuid;
  select coalesce(camion_activo_id::text, 'ninguno') into v_g from public.miembros where user_id = (public._test_get('uid_g_admin'))::uuid;
  perform public._test_chk(c_caso,
    v_cruz = 0 and v_huerf = 0 and v_admin = (public._test_get('s21_ax'))::uuid and v_cho = (public._test_get('s21_a2'))::uuid
      and v_b = (public._test_get('s21_b1'))::uuid and v_g = 'ninguno',
    format('cruzados=%s huérfanos=%s | admin A=%s chofer A=%s admin B=%s G=%s', v_cruz, v_huerf, v_admin, v_cho, v_b, v_g));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- ---------------------------------------------------------------------
-- 22) El id de una fila existente no cambia (migración 013, hallazgo H1)
-- ---------------------------------------------------------------------
-- Requiere 013_bloquear_cambio_de_id.sql aplicada. Antes de la 013, un
-- usuario podía cambiar el id de sus propias filas por UPDATE: si el uuid
-- nuevo ya existía en esa tabla en cualquier cuenta, la base respondía 23505
-- (la PK) y si no, el cambio andaba. Era un oráculo de existencia entre
-- cuentas. Esta sección prueba, en las 7 tablas que usan
-- trg_20_bloquear_cambio_transportista_id, que cualquier cambio de id da el
-- MISMO error 42501 sin datos (uuid inexistente, de otra cuenta, de otra fila
-- propia o NULL), que la fila queda igual, que el rechazo llega antes que la
-- unicidad, los CHECK y las FK, que vale para todos los roles (también
-- postgres), que los UPDATE normales y "set id = id" siguen andando, y que
-- miembros y transportistas siguen cerrados por su GRANT por columna.
--
-- Corre igual en el archivo completo y sola (s22.sql): crea sus propios datos
-- en las 7 tablas para A (dos filas por tabla) y para B (una). Sin la 013, los
-- casos que dependen de ella fallan solos sin cortar el script.
--
-- Datos propios (se crean acá; de las secciones anteriores solo se usan los
-- tenants, usuarios y categorías del setup y los helpers _test_sqlstate de la
-- sección 13 y _test_error_completo de la 17). Las claves siguen el patrón
-- s22_a_<tabla>_1, s22_a_<tabla>_2 y s22_b_<tabla>, para recorrer las tablas
-- con SQL dinámico.
-- No hay casos de ON DELETE RESTRICT en esta sección (si los hubiera, tendrían
-- que aceptar 23503 de PostgreSQL 17 y 23001 de PostgreSQL 18).

-- Helper de esta sección (SECURITY INVOKER: corre con el rol activo). Para una
-- tabla, intenta cambiar el id de la fila s22_a_<tabla>_1 por el de la fila de
-- B, por el de la otra fila propia, por NULL y por un uuid nuevo (este último
-- al final: sin la 013 es el único que puede andar, y así no ensucia a los
-- otros intentos); compara cada error con el esperado, completo y textual, y
-- controla que ninguno contenga un uuid. Después comprueba que la fila quedó
-- igual y que un UPDATE normal (p_cambio) y "set id = id" afectan 1 fila.
create or replace function public._test_s22_cambio_id(p_tabla text, p_cambio text)
returns jsonb language plpgsql as $$
declare
  c_esperado constant text := E'sqlstate=42501\nconstraint=\nmessage=No se puede cambiar el id de un registro existente\ndetail=\nhint=';
  c_uuid constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  v_id uuid := (public._test_get('s22_a_' || p_tabla || '_1'))::uuid;
  v_antes jsonb; v_despues jsonb; v_e text[]; v_ok boolean; v_uuid boolean; v_r1 int; v_r2 int;
begin
  execute format('select to_jsonb(t) from public.%I t where t.id = $1', p_tabla) into v_antes using v_id;
  v_e := array[
    public._test_error_completo(format('update public.%I set id = %L::uuid where id = %L::uuid', p_tabla, public._test_get('s22_b_' || p_tabla), v_id)),
    public._test_error_completo(format('update public.%I set id = %L::uuid where id = %L::uuid', p_tabla, public._test_get('s22_a_' || p_tabla || '_2'), v_id)),
    public._test_error_completo(format('update public.%I set id = null where id = %L::uuid', p_tabla, v_id)),
    public._test_error_completo(format('update public.%I set id = gen_random_uuid() where id = %L::uuid', p_tabla, v_id))
  ];
  execute format('select to_jsonb(t) from public.%I t where t.id = $1', p_tabla) into v_despues using v_id;
  select bool_and(x = c_esperado), coalesce(bool_or(x ~* c_uuid), false) into v_ok, v_uuid from unnest(v_e) as t(x);
  execute format('update public.%I set %s where id = $1', p_tabla, p_cambio) using v_id;
  get diagnostics v_r1 = row_count;
  execute format('update public.%I set id = id where id = $1', p_tabla) using v_id;
  get diagnostics v_r2 = row_count;
  return jsonb_build_object(
    'ok', coalesce(v_ok and not v_uuid and v_antes is not null and v_antes = v_despues and v_r1 = 1 and v_r2 = 1, false),
    'detalle', format('los 4 errores = el esperado: %s | alguno con un uuid: %s | fila igual: %s | UPDATE normal: %s fila(s) | set id = id: %s fila(s) || de B: %s // otra propia: %s // NULL: %s // nuevo: %s',
      v_ok, v_uuid, v_antes = v_despues, v_r1, v_r2,
      replace(v_e[1], E'\n', ' ; '), replace(v_e[2], E'\n', ' ; '), replace(v_e[3], E'\n', ' ; '), replace(v_e[4], E'\n', ' ; ')));
end;
$$;

-- Datos propios de A (admin): dos filas en cada una de las 7 tablas.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v uuid; c1 uuid; c2 uuid; v1 uuid; v2 uuid;
  v_peajes uuid := (public._test_get('categoria_global_peajes_id'))::uuid;
begin
  select r.camion_id into v from public.crear_camion('S22A1') r;
  perform public._test_set('s22_a_camiones_1', v::text);
  select r.camion_id into v from public.crear_camion('S22A2') r;
  perform public._test_set('s22_a_camiones_2', v::text);
  insert into public.clientes (nombre) values ('Cliente S22 A1') returning id into c1;
  insert into public.clientes (nombre) values ('Cliente S22 A2') returning id into c2;
  perform public._test_set('s22_a_clientes_1', c1::text);
  perform public._test_set('s22_a_clientes_2', c2::text);
  insert into public.viajes (origen, destino) values ('Origen S22-A1', 'Destino S22-A1') returning id into v1;
  insert into public.viajes (origen, destino) values ('Origen S22-A2', 'Destino S22-A2') returning id into v2;
  perform public._test_set('s22_a_viajes_1', v1::text);
  perform public._test_set('s22_a_viajes_2', v2::text);
  insert into public.entregas (viaje_id, cliente_id) values (v1, c1) returning id into v;
  perform public._test_set('s22_a_entregas_1', v::text);
  insert into public.entregas (viaje_id, cliente_id) values (v2, c2) returning id into v;
  perform public._test_set('s22_a_entregas_2', v::text);
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion) values (v1, c1, 'otro', 'Devolución S22 A1') returning id into v;
  perform public._test_set('s22_a_devoluciones_1', v::text);
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion) values (v2, c2, 'otro', 'Devolución S22 A2') returning id into v;
  perform public._test_set('s22_a_devoluciones_2', v::text);
  insert into public.categorias_gasto (nombre) values ('Categoría S22 A1') returning id into v;
  perform public._test_set('s22_a_categorias_gasto_1', v::text);
  insert into public.categorias_gasto (nombre) values ('Categoría S22 A2') returning id into v;
  perform public._test_set('s22_a_categorias_gasto_2', v::text);
  insert into public.gastos (categoria_id, monto, descripcion) values (v_peajes, 220, 'Gasto S22 A1') returning id into v;
  perform public._test_set('s22_a_gastos_1', v::text);
  insert into public.gastos (categoria_id, monto, descripcion) values (v_peajes, 221, 'Gasto S22 A2') returning id into v;
  perform public._test_set('s22_a_gastos_2', v::text);
exception when others then
  perform public._test_set('s22_error_setup_a', sqlerrm);
end
$$;

reset role;

-- Datos propios de B (admin): una fila en cada una de las 7 tablas.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare v uuid; cb uuid; vb uuid;
begin
  select r.camion_id into v from public.crear_camion('S22B1') r;
  perform public._test_set('s22_b_camiones', v::text);
  insert into public.clientes (nombre) values ('Cliente S22 B') returning id into cb;
  perform public._test_set('s22_b_clientes', cb::text);
  insert into public.viajes (origen, destino) values ('Origen S22-B', 'Destino S22-B') returning id into vb;
  perform public._test_set('s22_b_viajes', vb::text);
  insert into public.entregas (viaje_id, cliente_id) values (vb, cb) returning id into v;
  perform public._test_set('s22_b_entregas', v::text);
  insert into public.devoluciones (viaje_id, cliente_id, motivo, descripcion) values (vb, cb, 'otro', 'Devolución S22 B') returning id into v;
  perform public._test_set('s22_b_devoluciones', v::text);
  insert into public.categorias_gasto (nombre) values ('Categoría S22 B') returning id into v;
  perform public._test_set('s22_b_categorias_gasto', v::text);
  insert into public.gastos (categoria_id, monto, descripcion)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 230, 'Gasto S22 B') returning id into v;
  perform public._test_set('s22_b_gastos', v::text);
exception when others then
  perform public._test_set('s22_error_setup_b', sqlerrm);
end
$$;

reset role;

-- Como postgres: el id de la fila de miembros del admin de B (para 22.15).
select public._test_set('s22_b_miembro',
  (select id::text from public.miembros where user_id = (public._test_get('uid_b_admin'))::uuid));

-- Como postgres: los datos de la sección quedaron como se describe arriba.
do $$
declare
  c_caso constant text := '22.0 setup: A tiene sus dos filas y B la suya en cada una de las 7 tablas (camiones, categorias_gasto, clientes, devoluciones, entregas, gastos y viajes), cada una en su cuenta';
  v_ta uuid := (public._test_get('tenant_a_id'))::uuid;
  v_tb uuid := (public._test_get('tenant_b_id'))::uuid;
  v_t text; v_n int; v_mal text[] := '{}';
begin
  foreach v_t in array array['camiones', 'categorias_gasto', 'clientes', 'devoluciones', 'entregas', 'gastos', 'viajes'] loop
    execute format('select count(*) from public.%I where transportista_id = $1 and id in ($2, $3)', v_t) into v_n
      using v_ta, (public._test_get('s22_a_' || v_t || '_1'))::uuid, (public._test_get('s22_a_' || v_t || '_2'))::uuid;
    if v_n <> 2 then v_mal := v_mal || ('A ' || v_t); end if;
    execute format('select count(*) from public.%I where transportista_id = $1 and id = $2', v_t) into v_n
      using v_tb, (public._test_get('s22_b_' || v_t))::uuid;
    if v_n <> 1 then v_mal := v_mal || ('B ' || v_t); end if;
  end loop;
  perform public._test_chk(c_caso,
    public._test_get('s22_error_setup_a') is null and public._test_get('s22_error_setup_b') is null
      and public._test_get('s22_b_miembro') is not null and cardinality(v_mal) = 0,
    format('errores A/B=%s/%s | miembro de B=%s | faltan=%s',
      public._test_get('s22_error_setup_a'), public._test_get('s22_error_setup_b'), public._test_get('s22_b_miembro'), v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Como postgres: las piezas de la migración 013.
do $$
declare
  c_caso constant text := '22.1 Migración 013: fn_bloquear_cambio_transportista_id sigue SECURITY INVOKER, con search_path fijo, sin EXECUTE para anon, authenticated ni public y con comentario, y chequea transportista_id e id con "is distinct from"; la usan exactamente las 7 tablas, con trg_20_bloquear_cambio_transportista_id BEFORE UPDATE FOR EACH ROW, sin lista de columnas y habilitado';
  v_fn oid; v_invoker boolean; v_path boolean; v_anon boolean; v_auth boolean; v_public boolean; v_com boolean;
  v_chk_tid boolean; v_chk_id boolean; v_tablas text[]; v_bien int;
begin
  select p.oid, not p.prosecdef, coalesce(p.proconfig::text like '%search_path=public%', false),
         has_function_privilege('anon', p.oid, 'execute'),
         has_function_privilege('authenticated', p.oid, 'execute'),
         has_function_privilege('public', p.oid, 'execute'),
         obj_description(p.oid, 'pg_proc') is not null,
         p.prosrc ~* 'new\.transportista_id\s+is\s+distinct\s+from\s+old\.transportista_id',
         p.prosrc ~* 'new\.id\s+is\s+distinct\s+from\s+old\.id'
    into v_fn, v_invoker, v_path, v_anon, v_auth, v_public, v_com, v_chk_tid, v_chk_id
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'fn_bloquear_cambio_transportista_id';
  select array_agg(t.tgrelid::regclass::text order by t.tgrelid::regclass::text) into v_tablas
    from pg_trigger t where t.tgfoid = v_fn and not t.tgisinternal;
  -- tgtype 19 = FOR EACH ROW (1) + BEFORE (2) + UPDATE (16), nada más.
  select count(*) into v_bien
    from pg_trigger t
   where t.tgfoid = v_fn and not t.tgisinternal and t.tgname = 'trg_20_bloquear_cambio_transportista_id'
     and t.tgtype = 19 and t.tgenabled = 'O' and cardinality(t.tgattr::int2[]) = 0;
  perform public._test_chk(c_caso,
    v_fn is not null and v_invoker and v_path and v_anon is false and v_auth is false and v_public is false and v_com
      and v_chk_tid and v_chk_id
      and v_tablas = array['camiones', 'categorias_gasto', 'clientes', 'devoluciones', 'entregas', 'gastos', 'viajes']::text[]
      and v_bien = 7,
    format('función=%s invoker=%s search_path=%s EXECUTE anon=%s authenticated=%s public=%s comentario=%s | chequea transportista_id=%s id=%s | tablas=%s | trg_20 bien=%s/7',
      v_fn is not null, v_invoker, v_path, v_anon, v_auth, v_public, v_com, v_chk_tid, v_chk_id, v_tablas, v_bien));
end
$$;

do $$
declare
  c_caso constant text := '22.2 Orden: en las 7 tablas, ningún BEFORE UPDATE de fila corre antes que trg_20 salvo trg_15_validar_categoria_gasto en gastos (el trigger de sentencia trg_05_bloquear_solo_lectura de la 020 no es de fila y no mira filas), y ninguno de los que corren antes mira new.id (su respuesta no puede depender del uuid nuevo)';
  v_antes text[]; v_usa_id int;
begin
  select array_agg(t.tgrelid::regclass::text || ':' || t.tgname::text order by 1) into v_antes
    from pg_trigger t
   where not t.tgisinternal and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16
     and t.tgrelid::regclass::text in ('camiones', 'categorias_gasto', 'clientes', 'devoluciones', 'entregas', 'gastos', 'viajes')
     and t.tgname < 'trg_20_bloquear_cambio_transportista_id';
  select count(*) into v_usa_id
    from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16
     and t.tgrelid::regclass::text in ('camiones', 'categorias_gasto', 'clientes', 'devoluciones', 'entregas', 'gastos', 'viajes')
     and t.tgname < 'trg_20_bloquear_cambio_transportista_id'
     and p.prosrc ~* 'new\.id\M';
  perform public._test_chk(c_caso,
    v_antes = array['gastos:trg_15_validar_categoria_gasto']::text[] and v_usa_id = 0,
    format('BEFORE UPDATE antes de trg_20=%s | de esos, los que miran new.id=%s', v_antes, v_usa_id));
end
$$;

-- A (admin): en cada tabla, ningún cambio de id; los UPDATE normales y "set id = id" siguen andando.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare c_caso constant text := '22.3 camiones: cambiar el id (por uno inexistente, por el de un camión de B, por el de otro camión propio o por NULL) da siempre el mismo 42501 sin datos, nunca 23505, y la fila queda igual; editar otra columna y "set id = id" andan (1 fila)'; r jsonb;
begin
  r := public._test_s22_cambio_id('camiones', $c$marca = 'Marca S22'$c$);
  perform public._test_chk(c_caso, (r ->> 'ok')::boolean, r ->> 'detalle');
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '22.4 categorias_gasto: cambiar el id de una categoría propia (por uno inexistente, por el de una categoría de B, por el de otra propia o por NULL) da siempre el mismo 42501 sin datos, nunca 23505, y la fila queda igual; editar otra columna y "set id = id" andan (1 fila)'; r jsonb;
begin
  r := public._test_s22_cambio_id('categorias_gasto', $c$nombre = 'Categoría S22 A1 editada'$c$);
  perform public._test_chk(c_caso, (r ->> 'ok')::boolean, r ->> 'detalle');
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '22.5 clientes: cambiar el id (por uno inexistente, por el de un cliente de B, por el de otro cliente propio o por NULL) da siempre el mismo 42501 sin datos, nunca 23505, y la fila queda igual; editar otra columna y "set id = id" andan (1 fila)'; r jsonb;
begin
  r := public._test_s22_cambio_id('clientes', $c$direccion = 'Dirección S22'$c$);
  perform public._test_chk(c_caso, (r ->> 'ok')::boolean, r ->> 'detalle');
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '22.6 devoluciones: cambiar el id (por uno inexistente, por el de una devolución de B, por el de otra propia o por NULL) da siempre el mismo 42501 sin datos, nunca 23505, y la fila queda igual; editar otra columna y "set id = id" andan (1 fila)'; r jsonb;
begin
  r := public._test_s22_cambio_id('devoluciones', $c$descripcion = 'Devolución S22 A1 editada'$c$);
  perform public._test_chk(c_caso, (r ->> 'ok')::boolean, r ->> 'detalle');
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '22.7 entregas: cambiar el id (por uno inexistente, por el de una entrega de B, por el de otra propia o por NULL) da siempre el mismo 42501 sin datos, nunca 23505, y la fila queda igual; editar otra columna y "set id = id" andan (1 fila)'; r jsonb;
begin
  r := public._test_s22_cambio_id('entregas', $c$incidencias = 'Incidencia S22'$c$);
  perform public._test_chk(c_caso, (r ->> 'ok')::boolean, r ->> 'detalle');
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '22.8 gastos: cambiar el id (por uno inexistente, por el de un gasto de B, por el de otro propio o por NULL) da siempre el mismo 42501 sin datos, nunca 23505, y la fila queda igual; editar otra columna y "set id = id" andan (1 fila)'; r jsonb;
begin
  r := public._test_s22_cambio_id('gastos', $c$descripcion = 'Gasto S22 A1 editado'$c$);
  perform public._test_chk(c_caso, (r ->> 'ok')::boolean, r ->> 'detalle');
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '22.9 viajes: cambiar el id (por uno inexistente, por el de un viaje de B, por el de otro viaje propio o por NULL) da siempre el mismo 42501 sin datos, nunca 23505, y la fila queda igual; editar otra columna y "set id = id" andan (1 fila)'; r jsonb;
begin
  r := public._test_s22_cambio_id('viajes', $c$observaciones = 'Observación S22'$c$);
  perform public._test_chk(c_caso, (r ->> 'ok')::boolean, r ->> 'detalle');
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- El rechazo llega ANTES que la unicidad (PK), los CHECK y las FK: con el id de otra cuenta como destino, el
-- error es 42501 aunque el mismo UPDATE también rompa un CHECK o una FK. En gastos, trg_15 (categoría) corre
-- antes que trg_20, pero su respuesta no depende del id: es la misma con el id de B que con uno nuevo.
do $$
declare
  c_caso constant text := '22.10 Orden de evaluación: cambiar el id por el de una fila de B junto con un nombre vacío (CHECK) en clientes, o con un camión de B (FK) en viajes, da 42501 (no 23514, 23503 ni el 23505 de la PK); en gastos, con una categoría inválida, trg_15 responde el mismo 23503 con el id de B que con uno nuevo (no depende del id)';
  c_esperado constant text := E'sqlstate=42501\nconstraint=\nmessage=No se puede cambiar el id de un registro existente\ndetail=\nhint=';
  v_cli text; v_via text; v_g1 text; v_g2 text; v_c_antes jsonb; v_c_despues jsonb; v_v_antes jsonb; v_v_despues jsonb;
begin
  select to_jsonb(t) into v_c_antes from public.clientes t where t.id = (public._test_get('s22_a_clientes_2'))::uuid;
  select to_jsonb(t) into v_v_antes from public.viajes t where t.id = (public._test_get('s22_a_viajes_2'))::uuid;
  v_cli := public._test_error_completo(format($q$update public.clientes set id = %L::uuid, nombre = '' where id = %L::uuid$q$,
    public._test_get('s22_b_clientes'), public._test_get('s22_a_clientes_2')));
  v_via := public._test_error_completo(format('update public.viajes set id = %L::uuid, camion_id = %L::uuid where id = %L::uuid',
    public._test_get('s22_b_viajes'), public._test_get('s22_b_camiones'), public._test_get('s22_a_viajes_2')));
  v_g1 := public._test_error_completo(format('update public.gastos set id = %L::uuid, categoria_id = %L::uuid where id = %L::uuid',
    public._test_get('s22_b_gastos'), public._test_get('s22_b_categorias_gasto'), public._test_get('s22_a_gastos_2')));
  v_g2 := public._test_error_completo(format('update public.gastos set id = gen_random_uuid(), categoria_id = %L::uuid where id = %L::uuid',
    public._test_get('s22_b_categorias_gasto'), public._test_get('s22_a_gastos_2')));
  select to_jsonb(t) into v_c_despues from public.clientes t where t.id = (public._test_get('s22_a_clientes_2'))::uuid;
  select to_jsonb(t) into v_v_despues from public.viajes t where t.id = (public._test_get('s22_a_viajes_2'))::uuid;
  perform public._test_chk(c_caso,
    v_cli = c_esperado and v_via = c_esperado and v_g1 like E'sqlstate=23503\n%' and v_g1 = v_g2
      and v_c_antes is not null and v_c_antes = v_c_despues and v_v_antes is not null and v_v_antes = v_v_despues,
    format('clientes: %s || viajes: %s || gastos con el id de B: %s || gastos con uno nuevo: %s || filas iguales=%s/%s',
      replace(v_cli, E'\n', ' ; '), replace(v_via, E'\n', ' ; '), replace(v_g1, E'\n', ' ; '), replace(v_g2, E'\n', ' ; '),
      v_c_antes = v_c_despues, v_v_antes = v_v_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- El chofer de A.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_chofer'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '22.11 El chofer de A tampoco puede cambiar el id de un cliente de A (el mismo 42501, con el id de B o con uno nuevo) y su UPDATE del id de un camión afecta 0 filas (la policy de camiones es solo para el admin); las filas quedan iguales';
  c_esperado constant text := E'sqlstate=42501\nconstraint=\nmessage=No se puede cambiar el id de un registro existente\ndetail=\nhint=';
  v_rol public.rol_miembro; v_a text; v_b text; v_r int; v_c_antes jsonb; v_c_despues jsonb; v_cam_antes jsonb; v_cam_despues jsonb;
begin
  select rol into v_rol from public.miembros where user_id = (public._test_get('uid_a_chofer'))::uuid;
  select to_jsonb(t) into v_c_antes from public.clientes t where t.id = (public._test_get('s22_a_clientes_1'))::uuid;
  select to_jsonb(t) into v_cam_antes from public.camiones t where t.id = (public._test_get('s22_a_camiones_1'))::uuid;
  v_a := public._test_error_completo(format('update public.clientes set id = %L::uuid where id = %L::uuid',
    public._test_get('s22_b_clientes'), public._test_get('s22_a_clientes_1')));
  v_b := public._test_error_completo(format('update public.clientes set id = gen_random_uuid() where id = %L::uuid',
    public._test_get('s22_a_clientes_1')));
  update public.camiones set id = gen_random_uuid() where id = (public._test_get('s22_a_camiones_1'))::uuid;
  get diagnostics v_r = row_count;
  select to_jsonb(t) into v_c_despues from public.clientes t where t.id = (public._test_get('s22_a_clientes_1'))::uuid;
  select to_jsonb(t) into v_cam_despues from public.camiones t where t.id = (public._test_get('s22_a_camiones_1'))::uuid;
  perform public._test_chk(c_caso,
    v_rol = 'chofer' and v_a = c_esperado and v_b = c_esperado and v_r = 0
      and v_c_antes is not null and v_c_antes = v_c_despues and v_cam_antes is not null and v_cam_antes = v_cam_despues,
    format('rol=%s | cliente con el id de B: %s || con uno nuevo: %s || camión: %s fila(s) | filas iguales=%s/%s',
      v_rol, replace(v_a, E'\n', ' ; '), replace(v_b, E'\n', ' ; '), v_r, v_c_antes = v_c_despues, v_cam_antes = v_cam_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- B (otra cuenta).
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_b_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '22.12 B no puede tocar el id de un cliente de A (0 filas, sin error), no puede darle a su propio cliente el id de un cliente de A (el mismo 42501, no 23505) y tampoco mudarlo a la cuenta de A (42501 de transportista_id; si el UPDATE cambia la cuenta y el id a la vez, sale ese mismo, que se chequea primero); su fila queda igual';
  c_esperado constant text := E'sqlstate=42501\nconstraint=\nmessage=No se puede cambiar el id de un registro existente\ndetail=\nhint=';
  v_r int; v_a text; v_t text; v_ti text; v_antes jsonb; v_despues jsonb;
begin
  select to_jsonb(t) into v_antes from public.clientes t where t.id = (public._test_get('s22_b_clientes'))::uuid;
  update public.clientes set id = gen_random_uuid() where id = (public._test_get('s22_a_clientes_1'))::uuid;
  get diagnostics v_r = row_count;
  v_a := public._test_error_completo(format('update public.clientes set id = %L::uuid where id = %L::uuid',
    public._test_get('s22_a_clientes_1'), public._test_get('s22_b_clientes')));
  v_t := public._test_sqlstate(format('update public.clientes set transportista_id = %L::uuid where id = %L::uuid',
    public._test_get('tenant_a_id'), public._test_get('s22_b_clientes')));
  v_ti := public._test_sqlstate(format('update public.clientes set transportista_id = %L::uuid, id = gen_random_uuid() where id = %L::uuid',
    public._test_get('tenant_a_id'), public._test_get('s22_b_clientes')));
  select to_jsonb(t) into v_despues from public.clientes t where t.id = (public._test_get('s22_b_clientes'))::uuid;
  perform public._test_chk(c_caso,
    v_r = 0 and v_a = c_esperado and v_t like '42501|%No se puede cambiar el transportista_id%'
      and v_ti like '42501|%No se puede cambiar el transportista_id%'
      and v_antes is not null and v_antes = v_despues,
    format('sobre el de A: %s fila(s) | id de A en el propio: %s || mudarlo: %s || mudarlo y cambiar el id: %s | fila igual=%s',
      v_r, replace(v_a, E'\n', ' ; '), v_t, v_ti, v_antes = v_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Un usuario autenticado sin tenant.
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_sin_tenant'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '22.13 Un usuario sin tenant no ve filas y su UPDATE del id (sobre un cliente de A o sin filtro, en clientes y en gastos) afecta 0 filas, sin error, igual que antes de la 013';
  v_r1 int; v_r2 int; v_r3 int; v_n int;
begin
  select count(*) into v_n from public.clientes;
  update public.clientes set id = gen_random_uuid() where id = (public._test_get('s22_a_clientes_1'))::uuid;
  get diagnostics v_r1 = row_count;
  update public.clientes set id = gen_random_uuid();
  get diagnostics v_r2 = row_count;
  update public.gastos set id = gen_random_uuid();
  get diagnostics v_r3 = row_count;
  perform public._test_chk(c_caso, v_n = 0 and v_r1 = 0 and v_r2 = 0 and v_r3 = 0,
    format('ve=%s | UPDATE sobre el de A=%s sin filtro=%s gastos=%s', v_n, v_r1, v_r2, v_r3));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Como postgres, sin JWT: la regla vale para todos (no hay excepción de "contexto de confianza").
select set_config('request.jwt.claims', '', true);

do $$
declare
  c_caso constant text := '22.14 Como postgres (sin RLS ni JWT), cambiar el id de una fila de A en cualquiera de las 7 tablas (por uno nuevo o por el de la fila de B) también da el mismo 42501 y la fila queda igual: no hay excepción para postgres';
  c_esperado constant text := E'sqlstate=42501\nconstraint=\nmessage=No se puede cambiar el id de un registro existente\ndetail=\nhint=';
  v_t text; v_id uuid; v_antes jsonb; v_despues jsonb; v_e1 text; v_e2 text; v_mal text[] := '{}';
begin
  foreach v_t in array array['camiones', 'categorias_gasto', 'clientes', 'devoluciones', 'entregas', 'gastos', 'viajes'] loop
    v_id := (public._test_get('s22_a_' || v_t || '_1'))::uuid;
    execute format('select to_jsonb(t) from public.%I t where t.id = $1', v_t) into v_antes using v_id;
    v_e1 := public._test_error_completo(format('update public.%I set id = %L::uuid where id = %L::uuid', v_t, public._test_get('s22_b_' || v_t), v_id));
    v_e2 := public._test_error_completo(format('update public.%I set id = gen_random_uuid() where id = %L::uuid', v_t, v_id));
    execute format('select to_jsonb(t) from public.%I t where t.id = $1', v_t) into v_despues using v_id;
    if not (v_e1 = c_esperado and v_e2 = c_esperado and v_antes is not null and v_antes = v_despues) then
      v_mal := v_mal || format('%s: %s // %s (fila igual=%s)', v_t, replace(v_e1, E'\n', ' ; '), replace(v_e2, E'\n', ' ; '), v_antes = v_despues);
    end if;
  end loop;
  perform public._test_chk(c_caso, cardinality(v_mal) = 0, format('tablas mal=%s', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- A (admin): miembros y transportistas se cierran por otro lado (GRANT por columna).
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_a_admin'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare
  c_caso constant text := '22.15 miembros y transportistas no usan este trigger: ahí el id ya estaba cerrado por el GRANT por columna (42501 de permiso, antes de ejecutar), el mismo error con un uuid nuevo que con el de B, y las filas quedan iguales';
  v_m1 text; v_m2 text; v_t1 text; v_t2 text; v_m_antes jsonb; v_m_despues jsonb; v_t_antes jsonb; v_t_despues jsonb;
begin
  select to_jsonb(m) into v_m_antes from public.miembros m where m.user_id = (public._test_get('uid_a_admin'))::uuid;
  select to_jsonb(t) into v_t_antes from public.transportistas t where t.id = (public._test_get('tenant_a_id'))::uuid;
  v_m1 := public._test_error_completo(format('update public.miembros set id = gen_random_uuid() where user_id = %L::uuid', public._test_get('uid_a_admin')));
  v_m2 := public._test_error_completo(format('update public.miembros set id = %L::uuid where user_id = %L::uuid', public._test_get('s22_b_miembro'), public._test_get('uid_a_admin')));
  v_t1 := public._test_error_completo(format('update public.transportistas set id = gen_random_uuid() where id = %L::uuid', public._test_get('tenant_a_id')));
  v_t2 := public._test_error_completo(format('update public.transportistas set id = %L::uuid where id = %L::uuid', public._test_get('tenant_b_id'), public._test_get('tenant_a_id')));
  select to_jsonb(m) into v_m_despues from public.miembros m where m.user_id = (public._test_get('uid_a_admin'))::uuid;
  select to_jsonb(t) into v_t_despues from public.transportistas t where t.id = (public._test_get('tenant_a_id'))::uuid;
  perform public._test_chk(c_caso,
    v_m1 like E'sqlstate=42501\n%' and v_m1 = v_m2 and v_t1 like E'sqlstate=42501\n%' and v_t1 = v_t2
      and v_m_antes is not null and v_m_antes = v_m_despues and v_t_antes is not null and v_t_antes = v_t_despues,
    format('miembros: %s || %s || transportistas: %s || %s || filas iguales=%s/%s',
      replace(v_m1, E'\n', ' ; '), replace(v_m2, E'\n', ' ; '), replace(v_t1, E'\n', ' ; '), replace(v_t2, E'\n', ' ; '),
      v_m_antes = v_m_despues, v_t_antes = v_t_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '22.16 Los flujos que reescriben filas siguen andando con la 013: crear_viaje_con_entregas, actualizar_viaje_con_entregas (conserva el id de la entrega que se edita y agrega otra), crear_camion, y el borrado de un viaje en dos pasos (desvincular sus gastos y borrarlo)';
  v_ref uuid := gen_random_uuid();
  v_v uuid; v_creado boolean; v_e1 uuid; v_n int; v_n1 int; v_cam uuid; v_cc boolean; v_g uuid; v_r1 int; v_r2 int; v_g_ok boolean;
begin
  select r.viaje_id, r.creado into v_v, v_creado
    from public.crear_viaje_con_entregas(p_client_ref => v_ref, p_fecha => current_date,
           p_origen => 'Origen S22-F', p_destino => 'Destino S22-F',
           p_entregas => jsonb_build_array(jsonb_build_object('cliente_id', public._test_get('s22_a_clientes_1')))) r;
  select e.id into v_e1 from public.entregas e where e.viaje_id = v_v;
  perform public.actualizar_viaje_con_entregas(
    p_viaje_id => v_v, p_fecha => current_date, p_origen => 'Origen S22-F2', p_destino => 'Destino S22-F2', p_camion_id => null,
    p_km_inicial => null, p_km_final => null, p_km_recorridos => null, p_observaciones => null, p_ingreso => null,
    p_entregas => jsonb_build_array(
      jsonb_build_object('id', v_e1, 'cliente_id', public._test_get('s22_a_clientes_1'), 'incidencias', 'editada'),
      jsonb_build_object('cliente_id', public._test_get('s22_a_clientes_2'))));
  select count(*), count(*) filter (where e.id = v_e1 and e.incidencias = 'editada') into v_n, v_n1
    from public.entregas e where e.viaje_id = v_v;
  select r.camion_id, r.creado into v_cam, v_cc from public.crear_camion('S22F1') r;
  insert into public.gastos (categoria_id, monto, viaje_id)
    values ((public._test_get('categoria_global_peajes_id'))::uuid, 240, v_v) returning id into v_g;
  update public.gastos set viaje_id = null where viaje_id = v_v;
  get diagnostics v_r1 = row_count;
  delete from public.viajes where id = v_v;
  get diagnostics v_r2 = row_count;
  select exists(select 1 from public.gastos where id = v_g and viaje_id is null) into v_g_ok;
  perform public._test_chk(c_caso,
    v_creado and v_e1 is not null and v_n = 2 and v_n1 = 1 and v_cam is not null and v_cc and v_r1 = 1 and v_r2 = 1 and v_g_ok,
    format('crear viaje: creado=%s | actualizar: entregas=%s (la editada conserva su id=%s) | crear_camion: creado=%s | desvincular=%s borrar=%s gasto conservado=%s',
      v_creado, v_n, v_n1, v_cc, v_r1, v_r2, v_g_ok));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Como postgres: integridad final.
do $$
declare
  c_caso constant text := '22.17 Como postgres: todas las filas de la sección siguen con su id y en su cuenta (A: dos por tabla; B: una), después de todos los intentos de cambiarles el id';
  v_ta uuid := (public._test_get('tenant_a_id'))::uuid;
  v_tb uuid := (public._test_get('tenant_b_id'))::uuid;
  v_t text; v_n int; v_mal text[] := '{}';
begin
  foreach v_t in array array['camiones', 'categorias_gasto', 'clientes', 'devoluciones', 'entregas', 'gastos', 'viajes'] loop
    execute format('select count(*) from public.%I where transportista_id = $1 and id in ($2, $3)', v_t) into v_n
      using v_ta, (public._test_get('s22_a_' || v_t || '_1'))::uuid, (public._test_get('s22_a_' || v_t || '_2'))::uuid;
    if v_n <> 2 then v_mal := v_mal || ('A ' || v_t); end if;
    execute format('select count(*) from public.%I where transportista_id = $1 and id = $2', v_t) into v_n
      using v_tb, (public._test_get('s22_b_' || v_t))::uuid;
    if v_n <> 1 then v_mal := v_mal || ('B ' || v_t); end if;
  end loop;
  perform public._test_chk(c_caso, cardinality(v_mal) = 0, format('faltan o cambiaron=%s', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- ---------------------------------------------------------------------
-- 23) Resumen: resumen_gastos, resumen_mensual, resumen_combustible y resumen_viajes (migraciones 014 y 015)
-- ---------------------------------------------------------------------
-- Requiere 014_resumen.sql y 015_resumen_mensual_fechas_finitas.sql aplicadas.
-- Prueba las cuatro funciones de la pantalla
-- Resumen con números calculados a mano: el gasto desglosado (con el camión
-- imputado por el viaje), la serie mensual y el resultado del mes, la ganancia
-- por viaje, y el rendimiento lleno a lleno con todos sus bordes (arrastre
-- desde el mes anterior, parciales, llenas sin odómetro, tanque_lleno NULL,
-- retroceso, sin avance, fuera de rango con 0,5 y 15 km/L como bordes válidos,
-- error de tipeo alto, mismo día, primera carga, tramo que cruza el mes y el
-- año, camión archivado). Además: parámetros (22023 con texto fijo, bordes de
-- los rangos y fechas infinitas), cuentas aisladas aun con RLS salteada, camión
-- ajeno igual a inexistente, sin cuenta 42501, anon sin EXECUTE, más de 1.000
-- gastos en un mes, topes de filas de cada función y que no escriben nada.
--
-- Datos propios, con uuid fijos y fechas de 2019 (lejos de current_date): cinco
-- cuentas nuevas con su usuario admin. No usa nada de las secciones anteriores
-- salvo las categorías globales y el usuario sin tenant del setup, y el helper
-- _test_sqlstate (13), así que da lo mismo en el archivo completo y sola
-- (s23.sql). Sin la 014, los casos fallan solos sin cortar el script.
-- statement_timeout: la sección fija un tope local de 20 s por sentencia (de
-- sobra para los casos pesados de M) y al final restaura el valor anterior.
-- Las dos llamadas con fecha infinita a resumen_mensual van cada una en su
-- propia sentencia con un tope de 5 s: sin la 015 no terminan, el tope las
-- corta (57014, que se atrapa aparte porque "when others" no lo incluye) y
-- 23.28 falla sin cortar el script. PGlite no respeta statement_timeout: ahí,
-- sin la 015, el script se cuelga.
--   A (23...a0, usuario 23...a1): camiones X, W, Y (se archiva con historia) y
--     J; viajes V0 (ago), V1, V2, V3 (sept), V4 (oct, ingreso 0) y V5 (nov, sin
--     ingreso); cargas con monto = litros * 1000 y cuatro peajes.
--   B (23...b0): camión Z con un tramo de 5 km/L y nada más.
--   H (23...c0): camión H con un error de tipeo alto y camión K con los bordes
--     del rango (0,5 y 15 válidos; 0,499 y 15,001 fuera).
--   M (23...d0): 1.200 gastos y 600 viajes en septiembre.
--   V (23...e0): una cuenta sin ningún dato.
-- Camiones: X ca01, W ca02, Y ca03, J ca04, Z cb01, H cc01, K cc02; viajes
-- V0..V5 = da00..da05 (todos 23000000-0000-4000-8000-00000000xxxx).
-- No hay casos de ON DELETE RESTRICT en esta sección.

select set_config('request.jwt.claims', '', true);

-- Tope por sentencia para toda la sección (se restaura después de 23.39).
select public._test_set('s23_statement_timeout', current_setting('statement_timeout'));
set local statement_timeout = '20s';

-- Como postgres, sin JWT (contexto de confianza de la 002: inserta con los transportista_id, id y created_at que
-- manda). Un solo bloque: si algo falla, no queda nada y 23.0 lo informa.
do $$
declare
  v_comb uuid := (public._test_get('categoria_global_combustible_id'))::uuid;
  v_peaj uuid := (public._test_get('categoria_global_peajes_id'))::uuid;
begin
  insert into auth.users (instance_id, id, aud, role, email) values
    ('00000000-0000-0000-0000-000000000000', '23000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 's23-a@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '23000000-0000-4000-8000-0000000000b1', 'authenticated', 'authenticated', 's23-b@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '23000000-0000-4000-8000-0000000000c1', 'authenticated', 'authenticated', 's23-h@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '23000000-0000-4000-8000-0000000000d1', 'authenticated', 'authenticated', 's23-m@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '23000000-0000-4000-8000-0000000000e1', 'authenticated', 'authenticated', 's23-v@test.elan');
  insert into public.transportistas (id, nombre) values
    ('23000000-0000-4000-8000-0000000000a0', 'S23 A'), ('23000000-0000-4000-8000-0000000000b0', 'S23 B'),
    ('23000000-0000-4000-8000-0000000000c0', 'S23 H'), ('23000000-0000-4000-8000-0000000000d0', 'S23 M'),
    ('23000000-0000-4000-8000-0000000000e0', 'S23 V');
  insert into public.miembros (user_id, transportista_id, rol) values
    ('23000000-0000-4000-8000-0000000000a1', '23000000-0000-4000-8000-0000000000a0', 'admin'),
    ('23000000-0000-4000-8000-0000000000b1', '23000000-0000-4000-8000-0000000000b0', 'admin'),
    ('23000000-0000-4000-8000-0000000000c1', '23000000-0000-4000-8000-0000000000c0', 'admin'),
    ('23000000-0000-4000-8000-0000000000d1', '23000000-0000-4000-8000-0000000000d0', 'admin'),
    ('23000000-0000-4000-8000-0000000000e1', '23000000-0000-4000-8000-0000000000e0', 'admin');
  insert into public.camiones (id, transportista_id, patente) values
    ('23000000-0000-4000-8000-00000000ca01', '23000000-0000-4000-8000-0000000000a0', 'S23X'),
    ('23000000-0000-4000-8000-00000000ca02', '23000000-0000-4000-8000-0000000000a0', 'S23W'),
    ('23000000-0000-4000-8000-00000000ca03', '23000000-0000-4000-8000-0000000000a0', 'S23Y'),
    ('23000000-0000-4000-8000-00000000ca04', '23000000-0000-4000-8000-0000000000a0', 'S23J'),
    ('23000000-0000-4000-8000-00000000cb01', '23000000-0000-4000-8000-0000000000b0', 'S23Z'),
    ('23000000-0000-4000-8000-00000000cc01', '23000000-0000-4000-8000-0000000000c0', 'S23H'),
    ('23000000-0000-4000-8000-00000000cc02', '23000000-0000-4000-8000-0000000000c0', 'S23K');
  insert into public.viajes (id, transportista_id, fecha, origen, destino, camion_id, ingreso, km_recorridos, km_inicial, km_final) values
    ('23000000-0000-4000-8000-00000000da00', '23000000-0000-4000-8000-0000000000a0', '2019-08-30', 'O0', 'D0', '23000000-0000-4000-8000-00000000ca01', 100000, 200, null, null),
    ('23000000-0000-4000-8000-00000000da01', '23000000-0000-4000-8000-0000000000a0', '2019-09-03', 'O1', 'D1', '23000000-0000-4000-8000-00000000ca02', 500000, null, 1000, 1500),
    ('23000000-0000-4000-8000-00000000da02', '23000000-0000-4000-8000-0000000000a0', '2019-09-20', 'O2', 'D2', '23000000-0000-4000-8000-00000000ca01', null, 300, null, null),
    ('23000000-0000-4000-8000-00000000da03', '23000000-0000-4000-8000-0000000000a0', '2019-09-30', 'O3', 'D3', null, 200000, null, 2000, null),
    ('23000000-0000-4000-8000-00000000da04', '23000000-0000-4000-8000-0000000000a0', '2019-10-15', 'O4', 'D4', null, 0, 100, null, null),
    ('23000000-0000-4000-8000-00000000da05', '23000000-0000-4000-8000-0000000000a0', '2019-11-10', 'O5', 'D5', null, null, 50, null, null);
  -- Cargas: (cuenta, camión, fecha, odómetro, litros, tanque_lleno, hora de carga); monto = litros * 1000.
  insert into public.gastos (transportista_id, categoria_id, monto, fecha, metodo_pago, litros, km_odometro, tanque_lleno, camion_id, created_at)
  select x.t::uuid, v_comb, x.l * 1000, x.f::date, 'tarjeta_debito', x.l, x.o, x.ll, x.c::uuid, (x.f || ' ' || x.h)::timestamptz
    from (values
      -- A / X: arrastre desde agosto, odómetro de un dígito menos (1050), mismo odómetro, llena sin odómetro,
      -- tanque_lleno NULL con odómetro (no corta), parcial con odómetro y tramo que cierra en octubre.
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca01', '2019-08-25', 10000.0, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca01', '2019-08-28', null, 50, false, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca01', '2019-09-02', 11000.0, 200, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca01', '2019-09-05', 1050.0, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca01', '2019-09-08', 11500.0, 120, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca01', '2019-09-10', 11500.0, 10, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca01', '2019-09-12', null, 80, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca01', '2019-09-14', 11900.0, 40, null, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca01', '2019-09-15', 12100.0, 30, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca01', '2019-09-20', 12300.0, 20, false, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca01', '2019-10-01', 12500.0, 100, true, '12:00'),
      -- A / W: en el mismo día, la parcial de odómetro menor se cargó después que la llena.
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca02', '2019-09-03', 5000.0, 50, true, '10:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca02', '2019-09-09', 5800.0, 60, true, '08:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca02', '2019-09-09', 5600.0, 20, false, '09:00'),
      -- A / Y: un tramo de 3 km/L (después se archiva).
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca03', '2019-09-04', 8000.0, 70, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca03', '2019-09-18', 8210.0, 70, true, '12:00'),
      -- A / J: un tramo que abre en diciembre de 2018 y cierra en enero de 2019 (5 km/L).
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca04', '2018-12-20', 50000.0, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000a0', '23000000-0000-4000-8000-00000000ca04', '2019-01-10', 50500.0, 100, true, '12:00'),
      -- B / Z: un tramo de 5 km/L.
      ('23000000-0000-4000-8000-0000000000b0', '23000000-0000-4000-8000-00000000cb01', '2019-09-01', 1000.0, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000b0', '23000000-0000-4000-8000-00000000cb01', '2019-09-10', 1500.0, 100, true, '12:00'),
      -- H / H: error de tipeo alto (1001000 en vez de 101000).
      ('23000000-0000-4000-8000-0000000000c0', '23000000-0000-4000-8000-00000000cc01', '2019-09-01', 100000.0, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000c0', '23000000-0000-4000-8000-00000000cc01', '2019-09-05', 1001000.0, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000c0', '23000000-0000-4000-8000-00000000cc01', '2019-09-10', 102000.0, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000c0', '23000000-0000-4000-8000-00000000cc01', '2019-09-15', 103000.0, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000c0', '23000000-0000-4000-8000-00000000cc01', '2019-09-20', 104000.0, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000c0', '23000000-0000-4000-8000-00000000cc01', '2019-10-05', 105000.0, 100, true, '12:00'),
      -- H / K: bordes del rango: 50/100 = 0,5 y 3000/200 = 15 (válidos); 49,9/100 = 0,499 y 1500,1/100 = 15,001 (fuera).
      ('23000000-0000-4000-8000-0000000000c0', '23000000-0000-4000-8000-00000000cc02', '2019-09-01', 10000.0, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000c0', '23000000-0000-4000-8000-00000000cc02', '2019-09-03', 10050.0, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000c0', '23000000-0000-4000-8000-00000000cc02', '2019-09-05', 13050.0, 200, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000c0', '23000000-0000-4000-8000-00000000cc02', '2019-09-07', 13099.9, 100, true, '12:00'),
      ('23000000-0000-4000-8000-0000000000c0', '23000000-0000-4000-8000-00000000cc02', '2019-09-09', 14600.0, 100, true, '12:00')
    ) as x(t, c, f, o, l, ll, h);
  -- A: peajes (sin camión: se imputan por el viaje). G2 es de octubre y va al viaje V1 de septiembre; G3 es de
  -- septiembre y va al viaje V0 de agosto; G4 no tiene viaje ni método y es del último día del mes.
  insert into public.gastos (transportista_id, categoria_id, monto, fecha, metodo_pago, viaje_id) values
    ('23000000-0000-4000-8000-0000000000a0', v_peaj, 10000, '2019-09-05', 'efectivo', '23000000-0000-4000-8000-00000000da01'),
    ('23000000-0000-4000-8000-0000000000a0', v_peaj, 5000, '2019-10-02', 'efectivo', '23000000-0000-4000-8000-00000000da01'),
    ('23000000-0000-4000-8000-0000000000a0', v_peaj, 7000, '2019-09-10', 'transferencia', '23000000-0000-4000-8000-00000000da00'),
    ('23000000-0000-4000-8000-0000000000a0', v_peaj, 3000, '2019-09-30', null, null);
  update public.camiones set activa = false where id = '23000000-0000-4000-8000-00000000ca03';
  -- M: 1.200 gastos y 600 viajes en septiembre.
  insert into public.gastos (transportista_id, categoria_id, monto, fecha, metodo_pago)
  select '23000000-0000-4000-8000-0000000000d0', v_peaj, 100 + (g % 50), date '2019-09-01' + (g % 30),
         (array['efectivo', 'transferencia', null]::public.metodo_pago[])[1 + g % 3]
    from generate_series(1, 1200) g;
  insert into public.viajes (transportista_id, fecha, origen, destino, ingreso, km_recorridos)
  select '23000000-0000-4000-8000-0000000000d0', date '2019-09-01' + (g % 30), 'OM', 'DM', 1000, 10
    from generate_series(1, 600) g;
exception when others then
  perform public._test_set('s23_error_setup', sqlerrm);
end
$$;

-- Huella de todos los datos de la base, para comprobar al final (23.39) que las funciones no escribieron nada.
select public._test_set('s23_huella', (
  select md5(string_agg(x, '|' order by x)) from (
    select to_jsonb(t)::text as x from public.gastos t
    union all select to_jsonb(t)::text from public.viajes t
    union all select to_jsonb(t)::text from public.camiones t
    union all select to_jsonb(t)::text from public.miembros t
    union all select to_jsonb(t)::text from public.transportistas t
    union all select to_jsonb(t)::text from public.clientes t
    union all select to_jsonb(t)::text from public.entregas t
    union all select to_jsonb(t)::text from public.devoluciones t
    union all select to_jsonb(t)::text from public.categorias_gasto t) s));

do $$
declare
  c_caso constant text := '23.0 setup: las cinco cuentas de la sección con sus datos (A: 4 camiones, Y archivado, 6 viajes, 22 gastos; B: 2 cargas; H: 11 cargas; M: 1.200 gastos y 600 viajes; V: nada)';
  v_a_cam int; v_a_arch int; v_a_via int; v_a_gas int; v_b int; v_h int; v_m_g int; v_m_v int; v_v int;
begin
  select count(*), count(*) filter (where not activa) into v_a_cam, v_a_arch from public.camiones where transportista_id = '23000000-0000-4000-8000-0000000000a0';
  select count(*) into v_a_via from public.viajes where transportista_id = '23000000-0000-4000-8000-0000000000a0';
  select count(*) into v_a_gas from public.gastos where transportista_id = '23000000-0000-4000-8000-0000000000a0';
  select count(*) into v_b from public.gastos where transportista_id = '23000000-0000-4000-8000-0000000000b0';
  select count(*) into v_h from public.gastos where transportista_id = '23000000-0000-4000-8000-0000000000c0';
  select count(*) into v_m_g from public.gastos where transportista_id = '23000000-0000-4000-8000-0000000000d0';
  select count(*) into v_m_v from public.viajes where transportista_id = '23000000-0000-4000-8000-0000000000d0';
  select (select count(*) from public.gastos where transportista_id = '23000000-0000-4000-8000-0000000000e0')
       + (select count(*) from public.viajes where transportista_id = '23000000-0000-4000-8000-0000000000e0') into v_v;
  perform public._test_chk(c_caso,
    public._test_get('s23_error_setup') is null and v_a_cam = 4 and v_a_arch = 1 and v_a_via = 6 and v_a_gas = 22
      and v_b = 2 and v_h = 11 and v_m_g = 1200 and v_m_v = 600 and v_v = 0,
    format('error=%s | A: camiones=%s archivados=%s viajes=%s gastos=%s | B=%s H=%s M=%s/%s V=%s',
      public._test_get('s23_error_setup'), v_a_cam, v_a_arch, v_a_via, v_a_gas, v_b, v_h, v_m_g, v_m_v, v_v));
end
$$;

do $$
declare
  c_caso constant text := '23.1 Migraciones 014 y 015: las 4 funciones existen sin sobrecargas, con sus parámetros y columnas exactas, STABLE, SECURITY INVOKER, search_path fijo, con comentario, y EXECUTE para authenticated, no para anon ni public (service_role conserva el EXECUTE por defecto de la plataforma, que no importa: sin sub en el JWT recibe 42501)';
  v_esp record; v_p record; v_mal text[] := '{}'; v_n int;
begin
  for v_esp in
    select * from (values
      ('resumen_gastos', array['p_desde', 'p_hasta'], array['grupo', 'clave', 'nombre', 'activa', 'cantidad', 'monto']),
      ('resumen_mensual', array['p_mes_desde', 'p_meses'], array['mes', 'gastos_cantidad', 'gastos_monto', 'combustible_cargas', 'combustible_litros', 'combustible_monto', 'viajes_cantidad', 'viajes_km', 'viajes_con_ingreso', 'viajes_sin_ingreso', 'viajes_ingreso', 'resultado']),
      ('resumen_combustible', array['p_desde', 'p_hasta', 'p_camion_id'], array['camion_id', 'patente', 'activa', 'cargas', 'litros', 'monto', 'precio_promedio', 'llenas_con_odometro', 'tramos', 'tramos_km', 'tramos_litros', 'tramos_monto', 'km_por_litro', 'litros_100km', 'costo_por_km', 'descartados_retroceso', 'descartados_sin_avance', 'descartados_fuera_de_rango']),
      ('resumen_viajes', array['p_desde', 'p_hasta'], array['viaje_id', 'fecha', 'origen', 'destino', 'camion_id', 'patente', 'km', 'ingreso', 'gastos_cantidad', 'gastos_monto', 'ganancia', 'total_viajes'])
    ) as e(nombre, entrada, salida)
  loop
    select count(*) into v_n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = v_esp.nombre;
    select p.prosecdef, p.provolatile::text as vol, coalesce(p.proconfig::text like '%search_path=public%', false) as path,
           obj_description(p.oid, 'pg_proc') is not null as com,
           has_function_privilege('authenticated', p.oid, 'execute') as auth,
           has_function_privilege('anon', p.oid, 'execute') as anon,
           has_function_privilege('public', p.oid, 'execute') as pub,
           (select array_agg(a.n order by a.o) from unnest(p.proargnames, p.proargmodes::text[]) with ordinality as a(n, m, o) where a.m = 'i') as ent,
           (select array_agg(a.n order by a.o) from unnest(p.proargnames, p.proargmodes::text[]) with ordinality as a(n, m, o) where a.m = 't') as sal
      into v_p
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = v_esp.nombre;
    if not (v_n = 1 and v_p.prosecdef is false and v_p.vol = 's' and v_p.path and v_p.com
            and v_p.auth and v_p.anon is false and v_p.pub is false
            and v_p.ent = v_esp.entrada and v_p.sal = v_esp.salida) then
      v_mal := v_mal || format('%s: n=%s definer=%s vol=%s path=%s com=%s EXECUTE auth/anon/public=%s/%s/%s ent=%s sal=%s',
        v_esp.nombre, v_n, v_p.prosecdef, v_p.vol, v_p.path, v_p.com, v_p.auth, v_p.anon, v_p.pub, v_p.ent, v_p.sal);
    end if;
  end loop;
  perform public._test_chk(c_caso, cardinality(v_mal) = 0, format('mal=%s', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- A (admin): combustible y rendimiento.
select set_config('request.jwt.claims', '{"sub":"23000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

do $$
declare c_caso constant text := '23.2 Combustible de septiembre, camión X: 8 cargas, 600 L, $600000, precio promedio 1000, 5 llenas con odómetro (la de tanque_lleno NULL con odómetro no cuenta); con el redondeo del contrato (600.000, 600000.00 y 1000.00)'; r record;
begin
  select * into r from public.resumen_combustible('2019-09-01', '2019-09-30') f where f.camion_id = '23000000-0000-4000-8000-00000000ca01';
  perform public._test_chk(c_caso,
    r.cargas = 8 and r.litros::text = '600.000' and r.monto::text = '600000.00' and r.precio_promedio::text = '1000.00'
      and r.llenas_con_odometro = 5 and r.activa,
    to_jsonb(r)::text);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.3 Rendimiento de septiembre, X: 2 tramos válidos (uno abre en agosto; el otro suma la llena sin odómetro y la de tanque_lleno NULL, que tiene odómetro pero no corta): 1600 km / 400 L = 4,000 km/L, 25,00 L/100 km, $250,00/km, con el redondeo del contrato'; r record;
begin
  select * into r from public.resumen_combustible('2019-09-01', '2019-09-30') f where f.camion_id = '23000000-0000-4000-8000-00000000ca01';
  perform public._test_chk(c_caso,
    r.tramos = 2 and r.tramos_km = 1600 and r.tramos_litros::text = '400.000' and r.tramos_monto::text = '400000.00'
      and r.km_por_litro::text = '4.000' and r.litros_100km::text = '25.00' and r.costo_por_km::text = '250.00',
    to_jsonb(r)::text);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.4 Descartes de septiembre, X, cada motivo por separado: 1 retroceso (11000 -> 1050), 1 fuera de rango (1050 -> 11500: 87 km/L) y 1 sin avance (11500 -> 11500)'; r record;
begin
  select * into r from public.resumen_combustible('2019-09-01', '2019-09-30') f where f.camion_id = '23000000-0000-4000-8000-00000000ca01';
  perform public._test_chk(c_caso,
    r.descartados_retroceso = 1 and r.descartados_fuera_de_rango = 1 and r.descartados_sin_avance = 1,
    to_jsonb(r)::text);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.5 Mismo día, camión W: manda el odómetro (la parcial de 5600 va antes que la llena de 5800 aunque se cargó después): 800 km / 80 L = 10,000 km/L, 10,00 L/100 km, $100,00/km'; r record;
begin
  select * into r from public.resumen_combustible('2019-09-01', '2019-09-30') f where f.camion_id = '23000000-0000-4000-8000-00000000ca02';
  perform public._test_chk(c_caso,
    r.cargas = 3 and r.tramos = 1 and r.tramos_km = 800 and r.tramos_litros = 80 and r.km_por_litro = 10
      and r.litros_100km = 10 and r.costo_por_km = 100,
    to_jsonb(r)::text);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.6 Camión archivado con historia (Y): sale con activa = false, 2 cargas, 140 L y su tramo (210 km / 70 L = 3,000 km/L, 33,33 L/100 km, $333,33/km)'; r record;
begin
  select * into r from public.resumen_combustible('2019-09-01', '2019-09-30') f where f.camion_id = '23000000-0000-4000-8000-00000000ca03';
  perform public._test_chk(c_caso,
    r.activa is false and r.patente = 'S23Y' and r.cargas = 2 and r.litros = 140 and r.tramos = 1
      and r.km_por_litro = 3 and r.litros_100km = 33.33 and r.costo_por_km = 333.33,
    to_jsonb(r)::text);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.7 Septiembre devuelve exactamente los camiones de A con actividad, activos primero y por patente (S23W, S23X, S23Y): ni J (sin actividad en el mes) ni camiones de otra cuenta'; v_p text[];
begin
  select array_agg(f.patente order by f.ord) into v_p
    from (select r.patente, row_number() over () as ord from public.resumen_combustible('2019-09-01', '2019-09-30') r) f;
  perform public._test_chk(c_caso, v_p = array['S23W', 'S23X', 'S23Y']::text[], format('%s', v_p));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.8 Octubre, X: el tramo abierto en septiembre (con la parcial con odómetro de 12300) cierra el 1/10 y cuenta en octubre: 400 km / 120 L = 3,333 km/L; 1 carga en el mes'; r record;
begin
  select * into r from public.resumen_combustible('2019-10-01', '2019-10-31') f where f.camion_id = '23000000-0000-4000-8000-00000000ca01';
  perform public._test_chk(c_caso,
    r.cargas = 1 and r.litros = 100 and r.tramos = 1 and r.tramos_km = 400 and r.tramos_litros = 120 and r.km_por_litro = 3.333,
    to_jsonb(r)::text);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.9 Agosto, X: la primera carga del camión no tiene tramo y ninguno cierra en el mes: 2 cargas, 150 L, tramos 0 y rendimiento NULL'; r record;
begin
  select * into r from public.resumen_combustible('2019-08-01', '2019-08-31') f where f.camion_id = '23000000-0000-4000-8000-00000000ca01';
  perform public._test_chk(c_caso,
    r.cargas = 2 and r.litros = 150 and r.tramos = 0 and r.tramos_km is null and r.km_por_litro is null
      and r.litros_100km is null and r.costo_por_km is null,
    to_jsonb(r)::text);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.10 Año 2019 filtrado por X (p_camion_id): 3 tramos válidos, 2000 km / 520 L = 3,846 km/L; 1 retroceso, 1 sin avance y 1 fuera de rango; una sola fila'; v_n int; r record;
begin
  select count(*) into v_n from public.resumen_combustible('2019-01-01', '2019-12-31', '23000000-0000-4000-8000-00000000ca01');
  select * into r from public.resumen_combustible('2019-01-01', '2019-12-31', '23000000-0000-4000-8000-00000000ca01');
  perform public._test_chk(c_caso,
    v_n = 1 and r.tramos = 3 and r.tramos_km = 2000 and r.tramos_litros = 520 and r.km_por_litro = 3.846
      and r.descartados_retroceso = 1 and r.descartados_sin_avance = 1 and r.descartados_fuera_de_rango = 1,
    format('filas=%s %s', v_n, to_jsonb(r)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '23.11 Tramo que cruza el año (J: abre el 20/12/2018 y cierra el 10/01/2019): cuenta en enero de 2019 y en el año 2019 (500 km / 100 L = 5,000); en diciembre de 2018 y en el año 2018 J tiene su carga pero ningún tramo';
  r19 record; r18 record; rene record; rdic record;
begin
  select * into r19 from public.resumen_combustible('2019-01-01', '2019-12-31', '23000000-0000-4000-8000-00000000ca04');
  select * into r18 from public.resumen_combustible('2018-01-01', '2018-12-31', '23000000-0000-4000-8000-00000000ca04');
  select * into rene from public.resumen_combustible('2019-01-01', '2019-01-31', '23000000-0000-4000-8000-00000000ca04');
  select * into rdic from public.resumen_combustible('2018-12-01', '2018-12-31', '23000000-0000-4000-8000-00000000ca04');
  perform public._test_chk(c_caso,
    r19.tramos = 1 and r19.km_por_litro = 5 and r19.cargas = 1
      and rene.tramos = 1 and rene.km_por_litro = 5
      and r18.cargas = 1 and r18.tramos = 0 and r18.km_por_litro is null
      and rdic.cargas = 1 and rdic.tramos = 0,
    format('2019=%s | 2018=%s | ene=%s | dic=%s', to_jsonb(r19), to_jsonb(r18), to_jsonb(rene), to_jsonb(rdic)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.12 Un camión de otra cuenta (Z, de B) y uno inexistente dan lo mismo: 0 filas (sin oráculo de existencia)'; v_a int; v_b int;
begin
  select count(*) into v_a from public.resumen_combustible('2019-09-01', '2019-09-30', '23000000-0000-4000-8000-00000000cb01');
  select count(*) into v_b from public.resumen_combustible('2019-09-01', '2019-09-30', gen_random_uuid());
  perform public._test_chk(c_caso, v_a = 0 and v_b = 0, format('ajeno=%s inexistente=%s', v_a, v_b));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.13 Combustible de un mes sin cargas ni tramos (diciembre de 2019): 0 filas, sin error'; v_n int;
begin
  select count(*) into v_n from public.resumen_combustible('2019-12-01', '2019-12-31');
  perform public._test_chk(c_caso, v_n = 0, format('filas=%s', v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- A: gastos.
do $$
declare c_caso constant text := '23.14 Gasto de septiembre: una sola fila total con 16 gastos y $890000,00; 11 filas en total (1 total, 2 categorías, 4 métodos, 4 camiones)'; v_n int; r record;
begin
  select count(*) into v_n from public.resumen_gastos('2019-09-01', '2019-09-30');
  select * into r from public.resumen_gastos('2019-09-01', '2019-09-30') f where f.grupo = 'total';
  perform public._test_chk(c_caso,
    v_n = 11 and r.cantidad = 16 and r.monto = 890000 and r.clave is null and r.nombre is null,
    format('filas=%s total=%s', v_n, to_jsonb(r)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.15 Gasto de septiembre por categoría: Combustible 13 / $870000; Peajes 3 / $20000 (clave = id, nombre)'; v_c record; v_p record;
begin
  select * into v_c from public.resumen_gastos('2019-09-01', '2019-09-30') f
   where f.grupo = 'categoria' and f.clave = public._test_get('categoria_global_combustible_id');
  select * into v_p from public.resumen_gastos('2019-09-01', '2019-09-30') f
   where f.grupo = 'categoria' and f.clave = public._test_get('categoria_global_peajes_id');
  perform public._test_chk(c_caso,
    v_c.nombre = 'Combustible' and v_c.cantidad = 13 and v_c.monto = 870000 and v_p.nombre = 'Peajes' and v_p.cantidad = 3 and v_p.monto = 20000,
    format('%s | %s', to_jsonb(v_c), to_jsonb(v_p)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.16 Gasto de septiembre por método de pago: débito 13 / $870000, efectivo 1 / $10000, transferencia 1 / $7000 y "sin especificar" (clave NULL) 1 / $3000'; v_x text;
begin
  select string_agg(coalesce(f.clave, 'NULL') || '=' || f.cantidad || '/' || f.monto, ' ' order by coalesce(f.clave, 'NULL') collate "C") into v_x
    from public.resumen_gastos('2019-09-01', '2019-09-30') f where f.grupo = 'metodo_pago';
  perform public._test_chk(c_caso,
    v_x = 'NULL=1/3000.00 efectivo=1/10000.00 tarjeta_debito=13/870000.00 transferencia=1/7000.00', v_x);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.17 Gasto de septiembre por camión, imputando el del viaje a los gastos sin camión: X 9 / $607000 (incluye el peaje del viaje V0), W 4 / $140000 (incluye el peaje del viaje V1), Y 2 / $140000 con activa = false, y "sin camión" (clave NULL) 1 / $3000'; v_x text;
begin
  select string_agg(coalesce(f.nombre, 'SIN') || ':' || f.cantidad || '/' || f.monto || ':' || coalesce(f.activa::text, '-'), ' ' order by coalesce(f.nombre, 'SIN') collate "C") into v_x
    from public.resumen_gastos('2019-09-01', '2019-09-30') f where f.grupo = 'camion';
  perform public._test_chk(c_caso,
    v_x = 'S23W:4/140000.00:true S23X:9/607000.00:true S23Y:2/140000.00:false SIN:1/3000.00:-', v_x);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.18 Gasto de un mes sin gastos (diciembre de 2019): solo la fila total, en 0'; v_x text;
begin
  select string_agg(f.grupo || ':' || f.cantidad || '/' || f.monto, ' ') into v_x from public.resumen_gastos('2019-12-01', '2019-12-31') f;
  perform public._test_chk(c_caso, v_x = 'total:0/0.00', v_x);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.19 p_desde y p_hasta son inclusivos: el período de un solo día 30/09 incluye el peaje de ese día (1 / $3000) y el viaje V3 de ese día; el del 15/09 incluye, para X, la carga de ese día (30 L) y el tramo que cierra ese día (600 km / 150 L)'; r record; v_v uuid; v_x record;
begin
  select * into r from public.resumen_gastos('2019-09-30', '2019-09-30') f where f.grupo = 'total';
  select f.viaje_id into v_v from public.resumen_viajes('2019-09-30', '2019-09-30') f;
  select * into v_x from public.resumen_combustible('2019-09-15', '2019-09-15', '23000000-0000-4000-8000-00000000ca01') f;
  perform public._test_chk(c_caso, r.cantidad = 1 and r.monto = 3000 and v_v = '23000000-0000-4000-8000-00000000da03'
      and v_x.cargas = 1 and v_x.litros = 30 and v_x.tramos = 1 and v_x.tramos_km = 600 and v_x.tramos_litros = 150,
    format('%s viaje=%s X=%s', to_jsonb(r), v_v, to_jsonb(v_x)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- A: serie mensual (agosto a diciembre de 2019).
do $$
declare c_caso constant text := '23.20 resumen_mensual desde mediados de agosto por 5 meses: exactamente 5 filas, del 1/08 al 1/12; agosto: 2 gastos $150000 (2 cargas, 150 L), 1 viaje de 200 km con $100000 de ingreso, resultado -50000'; v_n int; v_meses text; r record;
begin
  select count(*), string_agg(f.mes::text, ',' order by f.mes) into v_n, v_meses from public.resumen_mensual('2019-08-15', 5) f;
  select * into r from public.resumen_mensual('2019-08-15', 5) f where f.mes = '2019-08-01';
  perform public._test_chk(c_caso,
    v_n = 5 and v_meses = '2019-08-01,2019-09-01,2019-10-01,2019-11-01,2019-12-01'
      and r.gastos_cantidad = 2 and r.gastos_monto = 150000 and r.combustible_cargas = 2 and r.combustible_litros = 150
      and r.viajes_cantidad = 1 and r.viajes_km = 200 and r.viajes_ingreso = 100000 and r.resultado = -50000,
    format('filas=%s meses=%s agosto=%s', v_n, v_meses, to_jsonb(r)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.21 Septiembre: 16 gastos $890000; combustible 13 cargas, 870 L, $870000; 3 viajes (800 km: V3 sin km final no suma), 2 con ingreso y 1 sin, ingreso $700000; resultado = 700000 - 890000 = -190000'; r record;
begin
  select * into r from public.resumen_mensual('2019-09-01', 1);
  perform public._test_chk(c_caso,
    r.mes = '2019-09-01' and r.gastos_cantidad = 16 and r.gastos_monto = 890000 and r.combustible_cargas = 13
      and r.combustible_litros = 870 and r.combustible_monto = 870000 and r.viajes_cantidad = 3 and r.viajes_km = 800
      and r.viajes_con_ingreso = 2 and r.viajes_sin_ingreso = 1 and r.viajes_ingreso = 700000 and r.resultado = -190000,
    to_jsonb(r)::text);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.22 Octubre: el peaje de octubre vinculado al viaje V1 de septiembre cuenta en octubre (2 gastos, $105000); el viaje V4 con ingreso 0 cuenta como cargado: resultado = 0 - 105000 = -105000 (no NULL)'; r record;
begin
  select * into r from public.resumen_mensual('2019-10-20', 1);
  perform public._test_chk(c_caso,
    r.mes = '2019-10-01' and r.gastos_cantidad = 2 and r.gastos_monto = 105000 and r.viajes_cantidad = 1
      and r.viajes_con_ingreso = 1 and r.viajes_sin_ingreso = 0 and r.viajes_ingreso = 0 and r.resultado = -105000,
    to_jsonb(r)::text);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.23 Noviembre: un viaje sin ingreso y ningún gasto: resultado NULL (no 0), 1 viaje sin ingreso; diciembre vacío: todo en 0 y resultado NULL'; rn record; rd record;
begin
  select * into rn from public.resumen_mensual('2019-11-01', 1);
  select * into rd from public.resumen_mensual('2019-12-01', 1);
  perform public._test_chk(c_caso,
    rn.viajes_cantidad = 1 and rn.viajes_con_ingreso = 0 and rn.viajes_sin_ingreso = 1 and rn.viajes_km = 50
      and rn.gastos_cantidad = 0 and rn.resultado is null
      and rd.gastos_cantidad = 0 and rd.gastos_monto = 0 and rd.combustible_cargas = 0 and rd.viajes_cantidad = 0
      and rd.viajes_ingreso = 0 and rd.resultado is null,
    format('nov=%s dic=%s', to_jsonb(rn), to_jsonb(rd)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.24 resumen_mensual con 24 meses (el máximo) devuelve exactamente 24 filas y con 1 mes, 1 fila'; v_24 int; v_1 int;
begin
  select count(*) into v_24 from public.resumen_mensual('2018-01-01', 24);
  select count(*) into v_1 from public.resumen_mensual('2019-09-01', 1);
  perform public._test_chk(c_caso, v_24 = 24 and v_1 = 1, format('24 meses=%s 1 mes=%s', v_24, v_1));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- A: viajes con ganancia.
do $$
declare c_caso constant text := '23.25 Viajes de septiembre: 3 filas, del más nuevo al más viejo (V3, V2, V1), con total_viajes = 3'; v_x text; v_t int;
begin
  select string_agg(f.origen, ',' order by f.ord), min(f.total_viajes) into v_x, v_t
    from (select r.origen, r.total_viajes, row_number() over () as ord from public.resumen_viajes('2019-09-01', '2019-09-30') r) f;
  perform public._test_chk(c_caso, v_x = 'O3,O2,O1' and v_t = 3, format('%s total=%s', v_x, v_t));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.26 Ganancia de V1 = 500000 - todos sus gastos vinculados, también el de octubre (10000 + 5000) = 485000; 500 km (inicial y final), camión W'; r record;
begin
  select * into r from public.resumen_viajes('2019-09-01', '2019-09-30') f where f.viaje_id = '23000000-0000-4000-8000-00000000da01';
  perform public._test_chk(c_caso,
    r.ingreso = 500000 and r.gastos_cantidad = 2 and r.gastos_monto = 15000 and r.ganancia = 485000 and r.km = 500 and r.patente = 'S23W',
    to_jsonb(r)::text);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.27 Ganancia: V2 sin ingreso -> NULL (300 km); V3 sin km final -> km NULL y ganancia 200000; V0 (agosto) con un peaje de septiembre -> 100000 - 7000 = 93000; V4 con ingreso 0 -> ganancia 0 (no NULL)'; r2 record; r3 record; r0 record; r4 record;
begin
  select * into r2 from public.resumen_viajes('2019-09-01', '2019-09-30') f where f.viaje_id = '23000000-0000-4000-8000-00000000da02';
  select * into r3 from public.resumen_viajes('2019-09-01', '2019-09-30') f where f.viaje_id = '23000000-0000-4000-8000-00000000da03';
  select * into r0 from public.resumen_viajes('2019-08-01', '2019-08-31') f where f.viaje_id = '23000000-0000-4000-8000-00000000da00';
  select * into r4 from public.resumen_viajes('2019-10-01', '2019-10-31') f where f.viaje_id = '23000000-0000-4000-8000-00000000da04';
  perform public._test_chk(c_caso,
    r2.ingreso is null and r2.ganancia is null and r2.km = 300
      and r3.km is null and r3.ganancia = 200000
      and r0.gastos_cantidad = 1 and r0.ganancia = 93000
      and r4.ingreso = 0 and r4.ganancia = 0,
    format('V2=%s V3=%s V0=%s V4=%s', to_jsonb(r2), to_jsonb(r3), to_jsonb(r0), to_jsonb(r4)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Fechas infinitas en resumen_mensual (015). Sin el arreglo la llamada no termina: cada una va en su propia
-- sentencia con un tope de 5 s (un statement_timeout corta una sola vez por sentencia) y el 57014 se atrapa
-- aparte, porque "when others" no incluye query_canceled. 23.28 compara lo que quede guardado.
set local statement_timeout = '5s';

do $$
declare v_s text; v_m text;
begin
  perform * from public.resumen_mensual('infinity', 1);
  perform public._test_set('s23_mensual_infinito', 'OK');
exception
  when query_canceled then
    perform public._test_set('s23_mensual_infinito', '57014|cortada por statement_timeout: no termina');
  when others then
    get stacked diagnostics v_s = returned_sqlstate, v_m = message_text;
    perform public._test_set('s23_mensual_infinito', v_s || '||' || v_m);
end
$$;

do $$
declare v_s text; v_m text;
begin
  perform * from public.resumen_mensual('-infinity', 1);
  perform public._test_set('s23_mensual_menos_infinito', 'OK');
exception
  when query_canceled then
    perform public._test_set('s23_mensual_menos_infinito', '57014|cortada por statement_timeout: no termina');
  when others then
    get stacked diagnostics v_s = returned_sqlstate, v_m = message_text;
    perform public._test_set('s23_mensual_menos_infinito', v_s || '||' || v_m);
end
$$;

set local statement_timeout = '20s';

do $$
declare
  c_caso constant text := '23.28 Parámetros: 22023 con el texto fijo de cada caso (NULL, desde > hasta, 367 días, 63 días en viajes, p_meses 0, 25 o NULL, mes NULL, mes infinito o -infinito); los bordes se aceptan (366 días en gastos y combustible, 62 en viajes); con fechas infinitas las otras tres funciones fallan enseguida con el SQLSTATE actual (22008 al restar, 22023 si desde > hasta)';
  c_rango constant text := '22023||Período inválido: hacen falta desde y hasta, con desde <= hasta';
  c_366 constant text := '22023||Período inválido: no puede superar 366 días';
  c_62 constant text := '22023||Período inválido: la lista de viajes admite hasta 62 días';
  c_mes constant text := '22023||Período inválido: hace falta un mes de inicio y entre 1 y 24 meses';
  v_r text[]; v_e text[]; v_inf text[]; v_inf_e text[]; v_f text;
begin
  v_r := array[
    public._test_sqlstate($q$select * from public.resumen_gastos(null, '2019-09-30')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos('2019-09-30', '2019-09-01')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos('2019-01-01', '2020-01-03')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos('2019-01-01', '2020-01-02')$q$),
    public._test_sqlstate($q$select * from public.resumen_combustible('2019-09-01', null)$q$),
    public._test_sqlstate($q$select * from public.resumen_combustible('2019-09-30', '2019-09-01')$q$),
    public._test_sqlstate($q$select * from public.resumen_combustible('2019-01-01', '2020-01-03')$q$),
    public._test_sqlstate($q$select * from public.resumen_combustible('2019-01-01', '2020-01-02')$q$),
    public._test_sqlstate($q$select * from public.resumen_viajes(null, null)$q$),
    public._test_sqlstate($q$select * from public.resumen_viajes('2019-09-30', '2019-09-01')$q$),
    public._test_sqlstate($q$select * from public.resumen_viajes('2019-09-01', '2019-11-03')$q$),
    public._test_sqlstate($q$select * from public.resumen_viajes('2019-09-01', '2019-11-02')$q$),
    public._test_sqlstate($q$select * from public.resumen_mensual('2019-09-01', 0)$q$),
    public._test_sqlstate($q$select * from public.resumen_mensual('2019-09-01', 25)$q$),
    public._test_sqlstate($q$select * from public.resumen_mensual('2019-09-01', null)$q$),
    public._test_sqlstate($q$select * from public.resumen_mensual(null, 1)$q$),
    public._test_get('s23_mensual_infinito'),
    public._test_get('s23_mensual_menos_infinito')];
  -- 367 días (2019-01-01 a 2020-01-03) y 63 (2019-09-01 a 2019-11-03): 22023; 366 y 62: aceptados.
  v_e := array[c_rango, c_rango, c_366, 'OK', c_rango, c_rango, c_366, 'OK', c_rango, c_rango, c_62, 'OK',
               c_mes, c_mes, c_mes, c_mes, c_mes, c_mes];
  -- Las otras tres con fechas infinitas: solo el SQLSTATE (el texto de 22008 es de Postgres).
  v_inf := '{}';
  foreach v_f in array array['resumen_gastos', 'resumen_combustible', 'resumen_viajes'] loop
    v_inf := v_inf
      || split_part(public._test_sqlstate(format('select * from public.%I(%L, %L)', v_f, '-infinity', '2019-09-30')), '|', 1)
      || split_part(public._test_sqlstate(format('select * from public.%I(%L, %L)', v_f, '2019-09-01', 'infinity')), '|', 1)
      || split_part(public._test_sqlstate(format('select * from public.%I(%L, %L)', v_f, '-infinity', 'infinity')), '|', 1)
      || split_part(public._test_sqlstate(format('select * from public.%I(%L, %L)', v_f, 'infinity', 'infinity')), '|', 1)
      || split_part(public._test_sqlstate(format('select * from public.%I(%L, %L)', v_f, 'infinity', '2019-09-30')), '|', 1);
  end loop;
  v_inf_e := array['22008', '22008', '22008', '22008', '22023', '22008', '22008', '22008', '22008', '22023',
                   '22008', '22008', '22008', '22008', '22023'];
  perform public._test_chk(c_caso, v_r = v_e and v_inf = v_inf_e, format('%s | infinitas en gastos, combustible y viajes: %s', v_r, v_inf));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Como postgres CON el JWT de A: RLS salteada (postgres es el dueño de las tablas). El filtro explícito por
-- get_mi_transportista_id() tiene que dar exactamente lo mismo que con RLS.
select set_config('request.jwt.claims', '{"sub":"23000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);

do $$
declare c_caso constant text := '23.29 Con RLS salteada (postgres con el JWT de A), las cuatro funciones siguen devolviendo solo lo de A: total de septiembre 16 / $890000, 3 camiones, en la serie mensual 16 gastos y 3 viajes con $700000 de ingreso, y 3 viajes en la lista'; r record; v_c int; v_m record; v_v int;
begin
  select * into r from public.resumen_gastos('2019-09-01', '2019-09-30') f where f.grupo = 'total';
  select count(*) into v_c from public.resumen_combustible('2019-09-01', '2019-09-30');
  select * into v_m from public.resumen_mensual('2019-09-01', 1) f;
  select count(*) into v_v from public.resumen_viajes('2019-09-01', '2019-09-30');
  perform public._test_chk(c_caso, r.cantidad = 16 and r.monto = 890000 and v_c = 3
      and v_m.gastos_cantidad = 16 and v_m.viajes_cantidad = 3 and v_m.viajes_ingreso = 700000 and v_v = 3,
    format('total=%s camiones=%s mensual=%s viajes=%s', to_jsonb(r), v_c, to_jsonb(v_m), v_v));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- B: solo lo suyo.
select set_config('request.jwt.claims', '{"sub":"23000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);
set local role authenticated;

do $$
declare c_caso constant text := '23.30 B ve solo lo suyo: su camión Z (500 km / 100 L = 5,000), 2 gastos / $200000 en septiembre, ningún viaje; y pidiendo el camión X de A, 0 filas'; v_n int; r record; v_g record; v_v int; v_x int;
begin
  select count(*) into v_n from public.resumen_combustible('2019-09-01', '2019-09-30');
  select * into r from public.resumen_combustible('2019-09-01', '2019-09-30');
  select * into v_g from public.resumen_gastos('2019-09-01', '2019-09-30') f where f.grupo = 'total';
  select count(*) into v_v from public.resumen_viajes('2019-09-01', '2019-09-30');
  select count(*) into v_x from public.resumen_combustible('2019-09-01', '2019-09-30', '23000000-0000-4000-8000-00000000ca01');
  perform public._test_chk(c_caso,
    v_n = 1 and r.camion_id = '23000000-0000-4000-8000-00000000cb01' and r.km_por_litro = 5
      and v_g.cantidad = 2 and v_g.monto = 200000 and v_v = 0 and v_x = 0,
    format('filas=%s Z=%s total=%s viajes=%s X=%s', v_n, to_jsonb(r), to_jsonb(v_g), v_v, v_x));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- H: error de tipeo alto y bordes del rango.
select set_config('request.jwt.claims', '{"sub":"23000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
set local role authenticated;

do $$
declare c_caso constant text := '23.31 Error de tipeo alto (H: 1001000 en vez de 101000): cuesta solo 2 tramos (1 fuera de rango, 1 retroceso); los otros 2 de septiembre dan 10,000 km/L y octubre sigue normal (1 tramo, 10,000)'; rs record; ro record;
begin
  select * into rs from public.resumen_combustible('2019-09-01', '2019-09-30') f where f.camion_id = '23000000-0000-4000-8000-00000000cc01';
  select * into ro from public.resumen_combustible('2019-10-01', '2019-10-31') f where f.camion_id = '23000000-0000-4000-8000-00000000cc01';
  perform public._test_chk(c_caso,
    rs.tramos = 2 and rs.tramos_km = 2000 and rs.km_por_litro = 10 and rs.descartados_fuera_de_rango = 1
      and rs.descartados_retroceso = 1 and rs.descartados_sin_avance = 0 and ro.tramos = 1 and ro.km_por_litro = 10,
    format('sept=%s oct=%s', to_jsonb(rs), to_jsonb(ro)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.32 Bordes del rango (K): 0,5 km/L (50 / 100) y 15 km/L (3000 / 200) son válidos; 0,499 (49,9 / 100) y 15,001 (1500,1 / 100) quedan fuera. Resultado ponderado, no promedio de cocientes: 3050 km / 300 L = 10,167 km/L, 9,84 L/100 km, $98,36/km'; r record;
begin
  select * into r from public.resumen_combustible('2019-09-01', '2019-09-30') f where f.camion_id = '23000000-0000-4000-8000-00000000cc02';
  perform public._test_chk(c_caso,
    r.cargas = 5 and r.tramos = 2 and r.tramos_km = 3050 and r.tramos_litros = 300 and r.km_por_litro = 10.167
      and r.litros_100km = 9.84 and r.costo_por_km = 98.36 and r.descartados_fuera_de_rango = 2
      and r.descartados_retroceso = 0 and r.descartados_sin_avance = 0,
    to_jsonb(r)::text);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- M: más de 1.000 gastos y 600 viajes en un mes.
select set_config('request.jwt.claims', '{"sub":"23000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
set local role authenticated;

do $$
declare c_caso constant text := '23.33 Más de 1.000 gastos en un mes (M: 1.200): el total es exacto (1200 / $149400,00) en solo 6 filas, y la serie mensual también los cuenta todos (resultado 600000 - 149400 = 450600)'; v_n int; r record; m record;
begin
  select count(*) into v_n from public.resumen_gastos('2019-09-01', '2019-09-30');
  select * into r from public.resumen_gastos('2019-09-01', '2019-09-30') f where f.grupo = 'total';
  select * into m from public.resumen_mensual('2019-09-01', 1);
  perform public._test_chk(c_caso,
    v_n = 6 and r.cantidad = 1200 and r.monto = 149400 and m.gastos_cantidad = 1200 and m.viajes_cantidad = 600 and m.resultado = 450600,
    format('filas=%s total=%s mensual=%s', v_n, to_jsonb(r), to_jsonb(m)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare c_caso constant text := '23.34 La lista de viajes se corta en 500: con 600 viajes en septiembre devuelve 500 filas y total_viajes = 600 en todas'; v_n int; v_min int; v_max int;
begin
  select count(*), min(f.total_viajes), max(f.total_viajes) into v_n, v_min, v_max from public.resumen_viajes('2019-09-01', '2019-09-30') f;
  perform public._test_chk(c_caso, v_n = 500 and v_min = 600 and v_max = 600, format('filas=%s total=%s..%s', v_n, v_min, v_max));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- V: una cuenta sin datos.
select set_config('request.jwt.claims', '{"sub":"23000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
set local role authenticated;

do $$
declare c_caso constant text := '23.35 Una cuenta sin ningún dato: gastos solo con la fila total en 0, serie mensual en 0 con resultado NULL, combustible y viajes sin filas; sin errores'; v_g text; v_m int; v_m_mal int; v_c int; v_v int;
begin
  select string_agg(f.grupo || ':' || f.cantidad || '/' || f.monto, ' ') into v_g from public.resumen_gastos('2019-01-01', '2019-12-31') f;
  select count(*), count(*) filter (where f.gastos_cantidad <> 0 or f.gastos_monto <> 0 or f.viajes_cantidad <> 0 or f.resultado is not null)
    into v_m, v_m_mal from public.resumen_mensual('2019-01-01', 12) f;
  select count(*) into v_c from public.resumen_combustible('2019-01-01', '2019-12-31');
  select count(*) into v_v from public.resumen_viajes('2019-09-01', '2019-10-31');
  perform public._test_chk(c_caso, v_g = 'total:0/0.00' and v_m = 12 and v_m_mal = 0 and v_c = 0 and v_v = 0,
    format('gastos=%s mensual=%s (con datos %s) combustible=%s viajes=%s', v_g, v_m, v_m_mal, v_c, v_v));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Usuario autenticado sin cuenta (del setup).
select set_config('request.jwt.claims',
  json_build_object('sub', public._test_get('uid_sin_tenant'), 'role','authenticated')::text, true);
set local role authenticated;

do $$
declare c_caso constant text := '23.36 Un usuario sin cuenta recibe 42501 ("No perteneces a ningún transportista") en las cuatro funciones'; v_r text[];
begin
  v_r := array[
    public._test_sqlstate($q$select * from public.resumen_gastos('2019-09-01', '2019-09-30')$q$),
    public._test_sqlstate($q$select * from public.resumen_mensual('2019-09-01', 1)$q$),
    public._test_sqlstate($q$select * from public.resumen_combustible('2019-09-01', '2019-09-30')$q$),
    public._test_sqlstate($q$select * from public.resumen_viajes('2019-09-01', '2019-09-30')$q$)];
  perform public._test_chk(c_caso,
    (select bool_and(x = '42501||No perteneces a ningún transportista') from unnest(v_r) as t(x)), format('%s', v_r));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- anon: sin EXECUTE. El 42501 tiene que ser el de permiso sobre la función misma (su mensaje nombra la función:
-- "permission denied for function resumen_..."), no el de adentro ("No perteneces a ningún transportista", o un
-- permiso sobre get_mi_transportista_id), que es lo que saldría si anon tuviera EXECUTE. Se busca el nombre de la
-- función dentro del mensaje en vez de comparar el texto entero, que es de Postgres.
set local role anon;

do $$
declare c_caso constant text := '23.37 anon no puede ejecutar ninguna de las cuatro funciones: 42501 por permiso sobre la función misma (el mensaje la nombra), no el 42501 de adentro'; v_r text[] := '{}'; v_s text; v_m text; v_f text;
begin
  foreach v_f in array array['resumen_gastos', 'resumen_mensual', 'resumen_combustible', 'resumen_viajes'] loop
    begin
      if v_f = 'resumen_mensual' then
        perform * from public.resumen_mensual('2019-09-01', 1);
      else
        execute format('select * from public.%I(%L, %L)', v_f, '2019-09-01', '2019-09-30');
      end if;
      v_r := v_r || (v_f || ': OK');
    exception when others then
      get stacked diagnostics v_s = returned_sqlstate, v_m = message_text;
      v_r := v_r || (v_f || ': ' || v_s || case when position(v_f in v_m) > 0 then ' por permiso' else ' adentro: ' || v_m end);
    end;
  end loop;
  perform public._test_chk(c_caso,
    v_r = array['resumen_gastos: 42501 por permiso', 'resumen_mensual: 42501 por permiso',
                'resumen_combustible: 42501 por permiso', 'resumen_viajes: 42501 por permiso']::text[], format('%s', v_r));
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- Como postgres: topes de filas de cada función, para cada cuenta de la sección, con los rangos máximos.
do $$
declare
  c_caso constant text := '23.38 Ninguna función devuelve más filas que su tope documentado, en ninguna cuenta y con los rangos máximos (366 días en gastos y combustible, 24 meses, 62 días en viajes): resumen_gastos <= 1 + categorías + 5 + camiones + 1, resumen_mensual = p_meses (24), resumen_combustible <= camiones de la cuenta, resumen_viajes <= 500 (y M lo alcanza)';
  v_c record; v_cat int; v_cam int; v_g int; v_m int; v_co int; v_v int; v_mal text[] := '{}'; v_vm int;
begin
  for v_c in
    select * from (values
      ('A', '23000000-0000-4000-8000-0000000000a1', '23000000-0000-4000-8000-0000000000a0'),
      ('B', '23000000-0000-4000-8000-0000000000b1', '23000000-0000-4000-8000-0000000000b0'),
      ('H', '23000000-0000-4000-8000-0000000000c1', '23000000-0000-4000-8000-0000000000c0'),
      ('M', '23000000-0000-4000-8000-0000000000d1', '23000000-0000-4000-8000-0000000000d0'),
      ('V', '23000000-0000-4000-8000-0000000000e1', '23000000-0000-4000-8000-0000000000e0')) as t(nombre, uid, tid)
  loop
    perform set_config('request.jwt.claims', json_build_object('sub', v_c.uid, 'role', 'authenticated')::text, true);
    select count(*) into v_cat from public.categorias_gasto where transportista_id is null or transportista_id = v_c.tid::uuid;
    select count(*) into v_cam from public.camiones where transportista_id = v_c.tid::uuid;
    select count(*) into v_g from public.resumen_gastos('2019-01-01', '2020-01-02');
    select count(*) into v_m from public.resumen_mensual('2018-10-01', 24);
    select count(*) into v_co from public.resumen_combustible('2019-01-01', '2020-01-02');
    select count(*) into v_v from public.resumen_viajes('2019-09-01', '2019-11-02');
    if v_c.nombre = 'M' then v_vm := v_v; end if;
    if v_g > 1 + v_cat + 5 + v_cam + 1 or v_m <> 24 or v_co > v_cam or v_v > 500 then
      v_mal := v_mal || format('%s: gastos=%s (tope %s) mensual=%s combustible=%s (tope %s) viajes=%s', v_c.nombre, v_g, 1 + v_cat + 5 + v_cam + 1, v_m, v_co, v_cam, v_v);
    end if;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, cardinality(v_mal) = 0 and v_vm = 500, format('mal=%s | viajes de M=%s', v_mal, v_vm));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '23.39 Las funciones no escribieron nada: la huella de todos los datos de la base es la misma que antes de llamarlas';
  v_ahora text;
begin
  select md5(string_agg(x, '|' order by x)) into v_ahora from (
    select to_jsonb(t)::text as x from public.gastos t
    union all select to_jsonb(t)::text from public.viajes t
    union all select to_jsonb(t)::text from public.camiones t
    union all select to_jsonb(t)::text from public.miembros t
    union all select to_jsonb(t)::text from public.transportistas t
    union all select to_jsonb(t)::text from public.clientes t
    union all select to_jsonb(t)::text from public.entregas t
    union all select to_jsonb(t)::text from public.devoluciones t
    union all select to_jsonb(t)::text from public.categorias_gasto t) s;
  perform public._test_chk(c_caso, v_ahora = public._test_get('s23_huella'), format('antes=%s ahora=%s', public._test_get('s23_huella'), v_ahora));
end
$$;

-- Vuelve el statement_timeout al valor que tenía antes de la sección.
select set_config('statement_timeout', public._test_get('s23_statement_timeout'), true);

-- ---------------------------------------------------------------------
-- 24) Reportes de problemas: public.reportes (migración 016)
-- ---------------------------------------------------------------------
-- Requiere 016_reportes.sql aplicada (y 014/015 para el caso 24.16, que llama
-- a las funciones del Resumen). Prueba que las cuentas SOLO insertan reportes
-- (también con ON CONFLICT, en varias filas, con RETURNING o TRUNCATE, y con
-- identidades raras o service_role): permiso de INSERT por columna y una sola
-- policy (de INSERT); los triggers
-- fuerzan cuenta, usuario, fecha, estado y nota; los checks; el reintento por
-- client_ref (23505); el tope de 30 reportes por usuario en 24 horas (PT429);
-- el ON DELETE SET NULL; que la tabla no está en Realtime y que no toca nada
-- más. Los casos verifican la CAUSA de cada error (permiso, trigger, policy o
-- check) y no solo el SQLSTATE. Dos casos otorgan permisos de más dentro de
-- una subtransacción que se deshace, para probar la segunda barrera (los
-- triggers y la RLS) aun si un GRANT quedara mal.
--
-- Cada caso es un bloque DO que corre como postgres y, para actuar como un
-- usuario, hace "set local role" + request.jwt.claims adentro del bloque y
-- vuelve a postgres para verificar. Los mensajes de permiso que se comparan
-- son los de Postgres en inglés ("permission denied for table reportes"), como
-- en Supabase.
--
-- Casos 24.0 a 24.23. Datos propios con uuid fijos (24000000-0000-4000-8000-...):
-- cuentas A (a0, usuario a1), B (b0/b1), C (c0/c1: tope, con 5 reportes viejos
-- fuera de la ventana, 4 de hace 25 horas y 1 de hace exactamente 24), D
-- (d0/d1: INSERT de 30 filas), E (e0, usuarios e1 y e2: tope, con 1 reporte de
-- e1 de hace 23 horas, dentro de la ventana), F (f0/f1: se borran) y N (90/91:
-- INSERT de 31 filas). Usa además el usuario sin cuenta del setup y el helper
-- _test_sqlstate (13), así que da lo mismo en el archivo completo y sola
-- (s24.sql). Sin la 016, los casos fallan solos sin cortar el script.
-- El candado por usuario del tope (pg_advisory_xact_lock) solo se nota con dos
-- transacciones simultáneas, que un script de una sola transacción no puede
-- armar: 24.23 comprueba que se toma, con qué clave y en qué orden, no la espera.
-- Repetible con reportes reales en la tabla: todo se filtra por las cuentas, los
-- usuarios o los client_ref de la sección, y lo que mira la tabla entera (24.7,
-- 24.21) compara contra lo que había antes (24.0 lo anota).

select set_config('request.jwt.claims', '', true);
reset role;

-- Como postgres, sin JWT (contexto de confianza de la 002: inserta con el id, la cuenta, el usuario y la fecha que
-- manda). Un solo bloque: si algo falla, no queda nada y 24.0 lo informa.
do $$
begin
  -- Cuántos reportes había antes de la sección (en la base real puede haber reportes de verdad): los casos que
  -- miran la tabla entera comparan contra esto, no contra una tabla vacía.
  perform public._test_set('s24_base', (select count(*) from public.reportes)::text);
  insert into auth.users (instance_id, id, aud, role, email) values
    ('00000000-0000-0000-0000-000000000000', '24000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 's24-a@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '24000000-0000-4000-8000-0000000000b1', 'authenticated', 'authenticated', 's24-b@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '24000000-0000-4000-8000-0000000000c1', 'authenticated', 'authenticated', 's24-c@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '24000000-0000-4000-8000-0000000000e1', 'authenticated', 'authenticated', 's24-e1@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '24000000-0000-4000-8000-0000000000e2', 'authenticated', 'authenticated', 's24-e2@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '24000000-0000-4000-8000-0000000000f1', 'authenticated', 'authenticated', 's24-f@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '24000000-0000-4000-8000-0000000000d1', 'authenticated', 'authenticated', 's24-d@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '24000000-0000-4000-8000-000000000091', 'authenticated', 'authenticated', 's24-n@test.elan');
  insert into public.transportistas (id, nombre) values
    ('24000000-0000-4000-8000-0000000000a0', 'S24 A'), ('24000000-0000-4000-8000-0000000000b0', 'S24 B'),
    ('24000000-0000-4000-8000-0000000000c0', 'S24 C'), ('24000000-0000-4000-8000-0000000000e0', 'S24 E'),
    ('24000000-0000-4000-8000-0000000000f0', 'S24 F'), ('24000000-0000-4000-8000-0000000000d0', 'S24 D'),
    ('24000000-0000-4000-8000-000000000090', 'S24 N');
  insert into public.miembros (user_id, transportista_id, rol) values
    ('24000000-0000-4000-8000-0000000000a1', '24000000-0000-4000-8000-0000000000a0', 'admin'),
    ('24000000-0000-4000-8000-0000000000b1', '24000000-0000-4000-8000-0000000000b0', 'admin'),
    ('24000000-0000-4000-8000-0000000000c1', '24000000-0000-4000-8000-0000000000c0', 'admin'),
    ('24000000-0000-4000-8000-0000000000e1', '24000000-0000-4000-8000-0000000000e0', 'admin'),
    ('24000000-0000-4000-8000-0000000000e2', '24000000-0000-4000-8000-0000000000e0', 'chofer'),
    ('24000000-0000-4000-8000-0000000000f1', '24000000-0000-4000-8000-0000000000f0', 'admin'),
    ('24000000-0000-4000-8000-0000000000d1', '24000000-0000-4000-8000-0000000000d0', 'admin'),
    ('24000000-0000-4000-8000-000000000091', '24000000-0000-4000-8000-000000000090', 'admin');
  -- C: 4 reportes de hace 25 horas y 1 de hace exactamente 24 (fuera de la ventana: cuenta "> now() - 24 horas").
  insert into public.reportes (id, created_at, transportista_id, user_id, mensaje, client_ref)
  select ('24000000-0000-4000-8000-0000000c9' || lpad(g::text, 3, '0'))::uuid,
         now() - case when g <= 4 then interval '25 hours' else interval '24 hours' end,
         '24000000-0000-4000-8000-0000000000c0', '24000000-0000-4000-8000-0000000000c1',
         'Reporte viejo ' || g, ('24000000-0000-4000-8000-0000000c8' || lpad(g::text, 3, '0'))::uuid
    from generate_series(1, 5) g;
  -- E: 1 reporte de e1 de hace 23 horas (dentro de la ventana).
  insert into public.reportes (id, created_at, transportista_id, user_id, mensaje, client_ref) values
    ('24000000-0000-4000-8000-0000000e9001', now() - interval '23 hours', '24000000-0000-4000-8000-0000000000e0',
     '24000000-0000-4000-8000-0000000000e1', 'Reporte de hace 23 horas', '24000000-0000-4000-8000-0000000e8001');
exception when others then
  perform public._test_set('s24_error_setup', sqlerrm);
end
$$;

-- Huella de los datos de negocio (sin reportes), para 24.16.
select public._test_set('s24_huella', (
  select md5(string_agg(x, '|' order by x)) from (
    select to_jsonb(t)::text as x from public.gastos t
    union all select to_jsonb(t)::text from public.viajes t
    union all select to_jsonb(t)::text from public.camiones t
    union all select to_jsonb(t)::text from public.miembros t
    union all select to_jsonb(t)::text from public.transportistas t
    union all select to_jsonb(t)::text from public.clientes t
    union all select to_jsonb(t)::text from public.entregas t
    union all select to_jsonb(t)::text from public.devoluciones t
    union all select to_jsonb(t)::text from public.categorias_gasto t) s));

do $$
declare
  c_caso constant text := '24.0 setup: siete cuentas de la sección (A, B, C, D, E con dos usuarios, F y N: 8 miembros) y 6 reportes viejos cargados como postgres con su fecha (C: 4 de hace 25 horas y 1 de hace 24; E: 1 de e1 de hace 23); queda anotado cuántos reportes había antes de la sección';
  v_cu int; v_mi int; v_c int; v_e int;
begin
  select count(*) into v_cu from public.transportistas where id::text like '24000000-0000-4000-8000-0000000000_0';
  select count(*) into v_mi from public.miembros where transportista_id::text like '24000000-0000-4000-8000-0000000000_0';
  select count(*) into v_c from public.reportes
   where user_id = '24000000-0000-4000-8000-0000000000c1' and transportista_id = '24000000-0000-4000-8000-0000000000c0'
     and created_at <= now() - interval '24 hours';
  select count(*) into v_e from public.reportes
   where user_id = '24000000-0000-4000-8000-0000000000e1' and created_at = now() - interval '23 hours';
  perform public._test_chk(c_caso,
    public._test_get('s24_error_setup') is null and v_cu = 7 and v_mi = 8 and v_c = 5 and v_e = 1
      and public._test_get('s24_base') is not null,
    format('error=%s cuentas=%s miembros=%s viejos C=%s E=%s | reportes previos a la sección=%s',
      public._test_get('s24_error_setup'), v_cu, v_mi, v_c, v_e, public._test_get('s24_base')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.1 Migración 016: public.reportes con sus 10 columnas (tipo, NOT NULL y default exactos), los 5 checks, las 2 FK con ON DELETE SET NULL (transportistas y auth.users), la PK, el índice único (transportista_id, client_ref) y el de (user_id, created_at), RLS activa, solo 2 triggers, los dos BEFORE INSERT por fila (trg_10 con la función de 002 y trg_11 con fn_completar_reporte: SECURITY DEFINER, VOLATILE, search_path fijo, sin EXECUTE para public, anon ni authenticated) y comentario en la tabla y en las 9 columnas que no son id';
  v_x text; v_mal text[] := '{}'; v_f record; v_n int;
begin
  select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || case when a.attnotnull then 'nn' else 'null' end
                    || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-'), ' ' order by a.attnum)
    into v_x
    from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attrelid = 'public.reportes'::regclass and a.attnum > 0 and not a.attisdropped;
  if v_x is distinct from 'id:uuid:nn:gen_random_uuid() created_at:timestamp with time zone:nn:now() transportista_id:uuid:null:- user_id:uuid:null:auth.uid() mensaje:text:nn:- pantalla:text:null:- contexto:jsonb:nn:''{}''::jsonb client_ref:uuid:nn:- estado:text:nn:''nuevo''::text nota:text:null:-' then
    v_mal := v_mal || ('columnas: ' || coalesce(v_x, 'NULL'));
  end if;
  select string_agg(conname, ' ' order by conname) into v_x from pg_constraint where conrelid = 'public.reportes'::regclass and contype = 'c';
  if v_x is distinct from 'reportes_contexto_chk reportes_estado_chk reportes_mensaje_chk reportes_nota_chk reportes_pantalla_chk' then
    v_mal := v_mal || ('checks: ' || coalesce(v_x, 'NULL'));
  end if;
  select string_agg(a.attname || '->' || c.confrelid::regclass::text || ':' || c.confdeltype::text, ' ' order by a.attname) into v_x
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
   where c.conrelid = 'public.reportes'::regclass and c.contype = 'f';
  if v_x is distinct from 'transportista_id->transportistas:n user_id->auth.users:n' then
    v_mal := v_mal || ('fk: ' || coalesce(v_x, 'NULL'));
  end if;
  select string_agg(indexdef, ' | ' order by indexname) into v_x from pg_indexes where schemaname = 'public' and tablename = 'reportes';
  if v_x is distinct from 'CREATE UNIQUE INDEX reportes_pkey ON public.reportes USING btree (id) | CREATE UNIQUE INDEX reportes_transportista_client_ref_uidx ON public.reportes USING btree (transportista_id, client_ref) | CREATE INDEX reportes_user_created_idx ON public.reportes USING btree (user_id, created_at)' then
    v_mal := v_mal || ('índices: ' || coalesce(v_x, 'NULL'));
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.reportes'::regclass) then
    v_mal := v_mal || 'RLS desactivada'::text;
  end if;
  -- tgtype 7 = ROW (1) + BEFORE (2) + INSERT (4).
  select string_agg(t.tgname || ':' || t.tgtype || ':' || p.proname, ' ' order by t.tgname) into v_x
    from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where t.tgrelid = 'public.reportes'::regclass and not t.tgisinternal;
  if v_x is distinct from 'trg_10_forzar_transportista_id:7:fn_forzar_transportista_id trg_11_completar_reporte:7:fn_completar_reporte' then
    v_mal := v_mal || ('triggers: ' || coalesce(v_x, 'NULL'));
  end if;
  select p.prosecdef, p.provolatile::text as vol, coalesce(p.proconfig::text like '%search_path=public%', false) as path,
         has_function_privilege('public', p.oid, 'execute') as pub, has_function_privilege('anon', p.oid, 'execute') as anon,
         has_function_privilege('authenticated', p.oid, 'execute') as auth, obj_description(p.oid, 'pg_proc') is not null as com
    into v_f
    from pg_proc p where p.oid = 'public.fn_completar_reporte()'::regprocedure;
  if not (v_f.prosecdef and v_f.vol = 'v' and v_f.path and not v_f.pub and not v_f.anon and not v_f.auth and v_f.com) then
    v_mal := v_mal || format('fn_completar_reporte: %s', to_jsonb(v_f));
  end if;
  select count(*) into v_n from pg_attribute a
   where a.attrelid = 'public.reportes'::regclass and a.attnum > 0 and not a.attisdropped and a.attname <> 'id'
     and col_description(a.attrelid, a.attnum) is not null;
  if obj_description('public.reportes'::regclass, 'pg_class') is null or v_n <> 9 then
    v_mal := v_mal || format('comentarios: tabla=%s columnas=%s', obj_description('public.reportes'::regclass, 'pg_class') is not null, v_n);
  end if;
  perform public._test_chk(c_caso, cardinality(v_mal) = 0, format('mal=%s', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.2 Permisos en el catálogo: una sola policy en reportes (reportes_insert_propio: INSERT, para authenticated, sin USING, con WITH CHECK sobre get_mi_transportista_id() y auth.uid()); authenticated tiene INSERT solo sobre las columnas mensaje, pantalla, contexto y client_ref, y ningún otro privilegio (ni de tabla ni de columna); anon y public, ninguno';
  v_pol text; v_n int; v_chk text; v_ins text; v_otros text;
begin
  select count(*), string_agg(policyname || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '-'), ' '), min(with_check)
    into v_n, v_pol, v_chk
    from pg_policies where schemaname = 'public' and tablename = 'reportes';
  select string_agg(a.attname, ' ' order by a.attnum) into v_ins
    from pg_attribute a
   where a.attrelid = 'public.reportes'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT');
  -- Cualquier otro privilegio, de tabla o de columna, de authenticated, anon o public.
  select string_agg(x, ' ') into v_otros from (
    select r || ' tabla ' || p as x
      from unnest(array['authenticated', 'anon', 'public']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
     where has_table_privilege(r, 'public.reportes', p)
    union all
    select r || ' ' || a.attname || ' ' || p
      from unnest(array['authenticated', 'anon', 'public']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) p,
           pg_attribute a
     where a.attrelid = 'public.reportes'::regclass and a.attnum > 0 and not a.attisdropped
       and has_column_privilege(r, a.attrelid, a.attnum, p)
       and not (r = 'authenticated' and p = 'INSERT' and a.attname in ('mensaje', 'pantalla', 'contexto', 'client_ref'))) s;
  perform public._test_chk(c_caso,
    v_n = 1 and v_pol = 'reportes_insert_propio:INSERT:{authenticated}:-'
      and v_chk like '%get_mi_transportista_id()%' and v_chk like '%auth.uid()%'
      and v_ins = 'mensaje pantalla contexto client_ref' and v_otros is null,
    format('policies=%s (%s) with_check=%s | INSERT de columna=%s | otros privilegios=%s', v_n, v_pol, v_chk, v_ins, v_otros));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.3 A inserta un reporte válido mandando solo mensaje, pantalla, contexto y client_ref: queda con la cuenta y el usuario de A, estado nuevo, nota NULL, created_at = now() del servidor, un id nuevo y el mensaje, la pantalla y el contexto tal cual';
  v_r text; r record;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := public._test_sqlstate($q$insert into public.reportes (mensaje, pantalla, contexto, client_ref) values ('No carga el resumen del mes', '/resumen', '{"version": "1.4.0", "en_linea": true, "errores": []}', '24000000-0000-4000-8000-0000000a0001')$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select * into r from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0001';
  perform public._test_chk(c_caso,
    v_r = 'OK' and r.transportista_id = '24000000-0000-4000-8000-0000000000a0' and r.user_id = '24000000-0000-4000-8000-0000000000a1'
      and r.estado = 'nuevo' and r.nota is null and r.created_at = now() and r.id is not null
      and r.mensaje = 'No carga el resumen del mes' and r.pantalla = '/resumen'
      and r.contexto = '{"version": "1.4.0", "en_linea": true, "errores": []}'::jsonb,
    format('insert=%s fila=%s', v_r, to_jsonb(r)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.4 Mandar id, created_at, transportista_id, user_id, estado o nota en el INSERT falla por permiso de columna (42501 "permission denied for table reportes", aunque el valor sea el propio o válido) y no se guarda nada';
  v_col text; v_val text; v_r text[] := '{}'; v_k int := 0; v_n int;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  for v_col, v_val in
    select * from (values ('id', 'gen_random_uuid()'), ('created_at', 'now()'),
                          ('transportista_id', '''24000000-0000-4000-8000-0000000000a0'''),
                          ('user_id', '''24000000-0000-4000-8000-0000000000a1'''),
                          ('estado', '''resuelto'''), ('nota', '''nota del cliente''')) as t(c, v)
  loop
    v_k := v_k + 1;
    v_r := v_r || (v_col || ': ' || public._test_sqlstate(format(
      'insert into public.reportes (mensaje, client_ref, %I) values (%L, %L, %s)',
      v_col, 'Intento con ' || v_col, '24000000-0000-4000-8000-0000000a010' || v_k, v_val)));
  end loop;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_n from public.reportes where client_ref::text like '24000000-0000-4000-8000-0000000a010_';
  perform public._test_chk(c_caso,
    v_r = array['id: 42501||permission denied for table reportes', 'created_at: 42501||permission denied for table reportes',
                'transportista_id: 42501||permission denied for table reportes', 'user_id: 42501||permission denied for table reportes',
                'estado: 42501||permission denied for table reportes', 'nota: 42501||permission denied for table reportes']
      and v_n = 0,
    format('%s | guardados=%s', v_r, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.5 Segunda barrera del forzado: aun con permiso de INSERT de más sobre id, created_at, transportista_id, user_id, estado y nota (otorgado en una subtransacción que se deshace), si A manda la cuenta y el usuario de B, otra fecha, estado resuelto, una nota y un id, la fila queda con la cuenta y el usuario de A, created_at = now(), estado nuevo, nota NULL y otro id';
  v_r text; r record; v_err text; v_queda boolean; v_grant boolean;
begin
  begin
    grant insert (id, created_at, transportista_id, user_id, estado, nota) on public.reportes to authenticated;
    perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
    set local role authenticated;
    v_r := public._test_sqlstate($q$insert into public.reportes (id, created_at, transportista_id, user_id, estado, nota, mensaje, client_ref)
      values ('24000000-0000-4000-8000-0000000a0f00', '2000-01-01', '24000000-0000-4000-8000-0000000000b0', '24000000-0000-4000-8000-0000000000b1',
              'resuelto', 'nota del cliente', 'Forzado', '24000000-0000-4000-8000-0000000a0f01')$q$);
    reset role;
    select * into r from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0f01';
    raise exception 's24_deshacer';
  exception when others then
    if sqlerrm <> 's24_deshacer' then v_err := sqlerrm; end if;
  end;
  select exists (select 1 from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0f01') into v_queda;
  v_grant := has_column_privilege('authenticated', 'public.reportes', 'estado', 'INSERT');
  perform public._test_chk(c_caso,
    v_err is null and v_r = 'OK' and r.transportista_id = '24000000-0000-4000-8000-0000000000a0'
      and r.user_id = '24000000-0000-4000-8000-0000000000a1' and r.created_at = now() and r.estado = 'nuevo'
      and r.nota is null and r.id <> '24000000-0000-4000-8000-0000000a0f00' and not v_queda and not v_grant,
    format('error=%s insert=%s fila=%s | quedó la fila=%s | quedó el grant=%s', v_err, v_r, to_jsonb(r), v_queda, v_grant));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.6 Ni A ni B pueden leer, editar ni borrar reportes, tampoco el propio: SELECT (todo o filtrado por el client_ref propio), UPDATE (de estado o de mensaje) y DELETE dan 42501 "permission denied for table reportes", y el reporte de A queda igual';
  v_r text[] := '{}'; v_e text := '42501||permission denied for table reportes'; r record; v_n int;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := v_r || public._test_sqlstate($q$select count(*) from public.reportes$q$)
             || public._test_sqlstate($q$select mensaje from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0001'$q$)
             || public._test_sqlstate($q$update public.reportes set estado = 'visto' where client_ref = '24000000-0000-4000-8000-0000000a0001'$q$)
             || public._test_sqlstate($q$update public.reportes set mensaje = 'Editado'$q$)
             || public._test_sqlstate($q$delete from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0001'$q$);
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);
  v_r := v_r || public._test_sqlstate($q$select count(*) from public.reportes$q$)
             || public._test_sqlstate($q$update public.reportes set estado = 'visto'$q$)
             || public._test_sqlstate($q$delete from public.reportes$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select * into r from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0001';
  select count(*) into v_n from public.reportes where transportista_id = '24000000-0000-4000-8000-0000000000a0';
  perform public._test_chk(c_caso,
    v_r = array[v_e, v_e, v_e, v_e, v_e, v_e, v_e, v_e] and r.estado = 'nuevo' and r.mensaje = 'No carga el resumen del mes' and v_n = 1,
    format('%s | reporte de A: estado=%s mensaje=%s | reportes de A=%s', v_r, r.estado, r.mensaje, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.7 Segunda barrera de la RLS: aun con SELECT, UPDATE y DELETE de tabla otorgados de más (en una subtransacción que se deshace), A no ve ninguna fila de la tabla (ni las 7 que cargó la sección hasta acá, ni la suya, ni las que hubiera antes), y su UPDATE y su DELETE afectan 0 filas: no hay policy de SELECT, UPDATE ni DELETE';
  v_base int; v_tot int; v_sel int; v_upd int; v_del int; v_err text; v_tot2 int; v_grant boolean;
begin
  -- Las filas que había antes de la sección (24.0) más las 7 de la sección: 6 del setup y la de A de 24.3.
  v_base := public._test_get('s24_base')::int;
  select count(*) into v_tot from public.reportes;
  begin
    grant select, update, delete on public.reportes to authenticated;
    perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
    set local role authenticated;
    select count(*) into v_sel from public.reportes;
    update public.reportes set estado = 'visto';
    get diagnostics v_upd = row_count;
    delete from public.reportes;
    get diagnostics v_del = row_count;
    reset role;
    raise exception 's24_deshacer';
  exception when others then
    if sqlerrm <> 's24_deshacer' then v_err := sqlerrm; end if;
  end;
  select count(*) into v_tot2 from public.reportes;
  v_grant := has_table_privilege('authenticated', 'public.reportes', 'SELECT');
  perform public._test_chk(c_caso,
    v_err is null and v_tot = v_base + 7 and v_sel = 0 and v_upd = 0 and v_del = 0 and v_tot2 = v_tot and not v_grant,
    format('error=%s | filas en la tabla=%s (previas=%s + 7 de la sección) | A ve=%s, actualiza=%s, borra=%s | después=%s | quedó el grant=%s',
      v_err, v_tot, v_base, v_sel, v_upd, v_del, v_tot2, v_grant));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.8 anon no puede insertar (42501 por permiso de tabla) y un usuario sin cuenta tampoco (42501 de trg_10: "No pertenecés a ningún transportista"); no se guarda nada';
  v_anon text; v_sin text; v_n int;
begin
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  v_anon := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Desde anon', '24000000-0000-4000-8000-0000000a0201')$q$);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', public._test_get('uid_sin_tenant'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_sin := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Sin cuenta', '24000000-0000-4000-8000-0000000a0202')$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_n from public.reportes where client_ref in ('24000000-0000-4000-8000-0000000a0201', '24000000-0000-4000-8000-0000000a0202');
  perform public._test_chk(c_caso,
    v_anon = '42501||permission denied for table reportes'
      and v_sin = '42501||No pertenecés a ningún transportista: no se puede crear este registro' and v_n = 0,
    format('anon=%s | sin cuenta=%s | guardados=%s', v_anon, v_sin, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.9 mensaje: vacío, solo espacios, solo saltos de línea y tabs, y de 2001 caracteres fallan con 23514 reportes_mensaje_chk; 2000 caracteres y uno con espacios alrededor pasan (y se guardan tal cual)';
  v_r text[] := '{}'; v_c text := '23514|reportes_mensaje_chk'; v_largo int; v_esp text;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := array[
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('', '24000000-0000-4000-8000-0000000a0301')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('    ', '24000000-0000-4000-8000-0000000a0302')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values (E'\n\t \r\n', '24000000-0000-4000-8000-0000000a0303')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values (repeat('x', 2001), '24000000-0000-4000-8000-0000000a0304')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values (repeat('x', 2000), '24000000-0000-4000-8000-0000000a0305')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('  Se cerró sola  ', '24000000-0000-4000-8000-0000000a0306')$q$)];
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select char_length(mensaje) into v_largo from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0305';
  select mensaje into v_esp from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0306';
  perform public._test_chk(c_caso,
    (select array_agg(split_part(x, '|', 1) || '|' || split_part(x, '|', 2) order by o) from unnest(v_r) with ordinality as t(x, o))
      = array[v_c, v_c, v_c, v_c, 'OK|', 'OK|'] and v_largo = 2000 and v_esp = '  Se cerró sola  ',
    format('%s | largo guardado=%s | con espacios=%s', v_r, v_largo, v_esp));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.10 pantalla: 301 caracteres falla con 23514 reportes_pantalla_chk; 300 caracteres y sin pantalla (NULL) pasan';
  v_r text[]; v_c text := '23514|reportes_pantalla_chk'; v_n int;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := array[
    public._test_sqlstate($q$insert into public.reportes (mensaje, pantalla, client_ref) values ('P', repeat('p', 301), '24000000-0000-4000-8000-0000000a0401')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, pantalla, client_ref) values ('P', repeat('p', 300), '24000000-0000-4000-8000-0000000a0402')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('P', '24000000-0000-4000-8000-0000000a0403')$q$)];
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_n from public.reportes
   where (client_ref = '24000000-0000-4000-8000-0000000a0402' and char_length(pantalla) = 300)
      or (client_ref = '24000000-0000-4000-8000-0000000a0403' and pantalla is null);
  perform public._test_chk(c_caso,
    (select array_agg(split_part(x, '|', 1) || '|' || split_part(x, '|', 2) order by o) from unnest(v_r) with ordinality as t(x, o))
      = array[v_c, 'OK|', 'OK|'] and v_n = 2,
    format('%s | guardados como se esperaba=%s', v_r, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.11 contexto: un array, un string, el JSON null y un objeto de 4001 bytes fallan con 23514 reportes_contexto_chk; SQL NULL falla con 23502 (NOT NULL); un objeto de exactamente 4000 bytes pasa, y sin contexto queda {}';
  v_r text[]; v_c text := '23514|reportes_contexto_chk'; v_4000 int; v_4001 int; v_n int;
begin
  v_4000 := octet_length(jsonb_build_object('x', repeat('y', 3991))::text);
  v_4001 := octet_length(jsonb_build_object('x', repeat('y', 3992))::text);
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := array[
    public._test_sqlstate($q$insert into public.reportes (mensaje, contexto, client_ref) values ('C', '[]', '24000000-0000-4000-8000-0000000a0501')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, contexto, client_ref) values ('C', '"texto"', '24000000-0000-4000-8000-0000000a0502')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, contexto, client_ref) values ('C', 'null', '24000000-0000-4000-8000-0000000a0503')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, contexto, client_ref) values ('C', jsonb_build_object('x', repeat('y', 3992)), '24000000-0000-4000-8000-0000000a0504')$q$),
    split_part(public._test_sqlstate($q$insert into public.reportes (mensaje, contexto, client_ref) values ('C', null, '24000000-0000-4000-8000-0000000a0505')$q$), '|', 1),
    public._test_sqlstate($q$insert into public.reportes (mensaje, contexto, client_ref) values ('C', jsonb_build_object('x', repeat('y', 3991)), '24000000-0000-4000-8000-0000000a0506')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('C', '24000000-0000-4000-8000-0000000a0507')$q$)];
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_n from public.reportes
   where (client_ref = '24000000-0000-4000-8000-0000000a0506' and octet_length(contexto::text) = 4000)
      or (client_ref = '24000000-0000-4000-8000-0000000a0507' and contexto = '{}'::jsonb);
  perform public._test_chk(c_caso,
    v_4000 = 4000 and v_4001 = 4001
      and (select array_agg(split_part(x, '|', 1) || '|' || split_part(x, '|', 2) order by o) from unnest(v_r) with ordinality as t(x, o))
          = array[v_c, v_c, v_c, v_c, '23502|', 'OK|', 'OK|'] and v_n = 2,
    format('bytes=%s/%s | %s | guardados como se esperaba=%s', v_4000, v_4001, v_r, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.12 client_ref: repetirlo en la misma cuenta da 23505 reportes_transportista_client_ref_uidx (el reintento no duplica); el mismo client_ref en otra cuenta (B) pasa';
  v_r text[]; v_a int; v_b int;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := array[
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Primer envío', '24000000-0000-4000-8000-0000000a0d01')$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Reintento', '24000000-0000-4000-8000-0000000a0d01')$q$)];
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);
  v_r := v_r || public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Otra cuenta', '24000000-0000-4000-8000-0000000a0d01')$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) filter (where transportista_id = '24000000-0000-4000-8000-0000000000a0' and mensaje = 'Primer envío'),
         count(*) filter (where transportista_id = '24000000-0000-4000-8000-0000000000b0')
    into v_a, v_b
    from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0d01';
  perform public._test_chk(c_caso,
    (select array_agg(split_part(x, '|', 1) || '|' || split_part(x, '|', 2) order by o) from unnest(v_r) with ordinality as t(x, o))
      = array['OK|', '23505|reportes_transportista_client_ref_uidx', 'OK|'] and v_a = 1 and v_b = 1,
    format('%s | A=%s B=%s', v_r, v_a, v_b));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.13 Tope (C, con 5 reportes de hace 24 horas o más, que no cuentan): 30 reportes nuevos pasan, el 31 falla con PT429 y el texto fijo y no se guarda; reintentar uno ya guardado da 23505 y no el error del tope';
  v_ok int := 0; v_r text; v_31 text; v_rei text; v_ven int; v_tot int; v_existe boolean;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
  set local role authenticated;
  for g in 1..30 loop
    v_r := public._test_sqlstate(format('insert into public.reportes (mensaje, client_ref) values (%L, %L)',
      'Reporte ' || g, '24000000-0000-4000-8000-0000000c' || lpad(g::text, 4, '0')));
    if v_r = 'OK' then v_ok := v_ok + 1; end if;
  end loop;
  v_31 := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Reporte 31', '24000000-0000-4000-8000-0000000c0031')$q$);
  v_rei := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Reintento del 5', '24000000-0000-4000-8000-0000000c0005')$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) filter (where created_at > now() - interval '24 hours'), count(*) into v_ven, v_tot
    from public.reportes where user_id = '24000000-0000-4000-8000-0000000000c1';
  select exists (select 1 from public.reportes where client_ref = '24000000-0000-4000-8000-0000000c0031') into v_existe;
  perform public._test_chk(c_caso,
    v_ok = 30 and v_31 = 'PT429||Llegaste al límite de 30 reportes en 24 horas. Probá de nuevo más tarde.'
      and split_part(v_rei, '|', 1) || '|' || split_part(v_rei, '|', 2) = '23505|reportes_transportista_client_ref_uidx'
      and v_ven = 30 and v_tot = 35 and not v_existe,
    format('pasaron=%s | 31=%s | reintento=%s | en la ventana=%s total=%s | quedó el 31=%s', v_ok, v_31, v_rei, v_ven, v_tot, v_existe));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.14 El tope es por usuario y la ventana cuenta lo de las últimas 24 horas: e1 (con 1 reporte de hace 23 horas) llega al tope con 29 nuevos y el siguiente da PT429; e2, de la misma cuenta, y B siguen pudiendo';
  v_ok int := 0; v_r text; v_30 text; v_e2 text; v_b text; v_e1 int; v_e2n int;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
  set local role authenticated;
  for g in 1..29 loop
    v_r := public._test_sqlstate(format('insert into public.reportes (mensaje, client_ref) values (%L, %L)',
      'Reporte ' || g, '24000000-0000-4000-8000-0000000e' || lpad(g::text, 4, '0')));
    if v_r = 'OK' then v_ok := v_ok + 1; end if;
  end loop;
  v_30 := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Reporte 30', '24000000-0000-4000-8000-0000000e0030')$q$);
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000e2","role":"authenticated"}', true);
  v_e2 := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Del otro usuario', '24000000-0000-4000-8000-0000000e0e21')$q$);
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);
  v_b := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('De B', '24000000-0000-4000-8000-0000000b0e01')$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_e1 from public.reportes where user_id = '24000000-0000-4000-8000-0000000000e1' and created_at > now() - interval '24 hours';
  select count(*) into v_e2n from public.reportes where user_id = '24000000-0000-4000-8000-0000000000e2' and transportista_id = '24000000-0000-4000-8000-0000000000e0';
  perform public._test_chk(c_caso,
    v_ok = 29 and v_30 = 'PT429||Llegaste al límite de 30 reportes en 24 horas. Probá de nuevo más tarde.'
      and v_e2 = 'OK' and v_b = 'OK' and v_e1 = 30 and v_e2n = 1,
    format('e1 pasaron=%s | 30=%s | e2=%s | B=%s | e1 en la ventana=%s | e2=%s', v_ok, v_30, v_e2, v_b, v_e1, v_e2n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.15 Como lo manda PostgREST: el INSERT con RETURNING 1 (return=minimal) funciona; pedir la fila de vuelta (RETURNING id, return=representation) da 42501 "permission denied for table reportes" y no guarda nada';
  v_min text; v_rep text; v_a int; v_b int;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_min := public._test_sqlstate($q$with s as (insert into public.reportes (mensaje, client_ref) values ('Por PostgREST', '24000000-0000-4000-8000-0000000a0601') returning 1) select count(*) from s$q$);
  v_rep := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Con representation', '24000000-0000-4000-8000-0000000a0602') returning id$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_a from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0601';
  select count(*) into v_b from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0602';
  perform public._test_chk(c_caso,
    v_min = 'OK' and v_rep = '42501||permission denied for table reportes' and v_a = 1 and v_b = 0,
    format('minimal=%s representation=%s | guardados=%s/%s', v_min, v_rep, v_a, v_b));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.16 Los reportes no tocan nada más: la huella de los datos de negocio (9 tablas) es la misma que antes de insertarlos, y para A (con 9 reportes) las funciones del Resumen siguen en cero (gasto total 0, ni gastos ni viajes en el mes, combustible y viajes sin filas)';
  v_ahora text; v_g text; v_m record; v_c int; v_v int; v_n int;
begin
  select md5(string_agg(x, '|' order by x)) into v_ahora from (
    select to_jsonb(t)::text as x from public.gastos t
    union all select to_jsonb(t)::text from public.viajes t
    union all select to_jsonb(t)::text from public.camiones t
    union all select to_jsonb(t)::text from public.miembros t
    union all select to_jsonb(t)::text from public.transportistas t
    union all select to_jsonb(t)::text from public.clientes t
    union all select to_jsonb(t)::text from public.entregas t
    union all select to_jsonb(t)::text from public.devoluciones t
    union all select to_jsonb(t)::text from public.categorias_gasto t) s;
  select count(*) into v_n from public.reportes where transportista_id = '24000000-0000-4000-8000-0000000000a0';
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  select f.cantidad || '/' || f.monto into v_g from public.resumen_gastos(current_date - 1, current_date + 1) f where f.grupo = 'total';
  select * into v_m from public.resumen_mensual(current_date, 1);
  select count(*) into v_c from public.resumen_combustible(current_date - 1, current_date + 1);
  select count(*) into v_v from public.resumen_viajes(current_date - 1, current_date + 1);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso,
    v_ahora = public._test_get('s24_huella') and v_n = 9 and v_g = '0/0.00' and v_m.gastos_cantidad = 0
      and v_m.viajes_cantidad = 0 and v_c = 0 and v_v = 0,
    format('huella igual=%s | reportes de A=%s | gastos=%s mensual=%s combustible=%s viajes=%s', v_ahora = public._test_get('s24_huella'), v_n, v_g, to_jsonb(v_m), v_c, v_v));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.17 ON DELETE SET NULL: borrar el usuario de F deja su reporte con user_id NULL (y la cuenta); borrar después la cuenta F deja transportista_id NULL; el reporte sigue con su mensaje, estado y fecha';
  v_r text; r1 record; r2 record;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000f1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Reporte de F', '24000000-0000-4000-8000-0000000f0001')$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  delete from auth.users where id = '24000000-0000-4000-8000-0000000000f1';
  select * into r1 from public.reportes where client_ref = '24000000-0000-4000-8000-0000000f0001';
  delete from public.transportistas where id = '24000000-0000-4000-8000-0000000000f0';
  select * into r2 from public.reportes where client_ref = '24000000-0000-4000-8000-0000000f0001';
  perform public._test_chk(c_caso,
    v_r = 'OK' and r1.user_id is null and r1.transportista_id = '24000000-0000-4000-8000-0000000000f0'
      and r2.user_id is null and r2.transportista_id is null and r2.mensaje = 'Reporte de F' and r2.estado = 'nuevo' and r2.created_at = now(),
    format('insert=%s | sin usuario=%s | sin cuenta=%s', v_r, to_jsonb(r1), to_jsonb(r2)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.18 reportes no está en ninguna publicación (Realtime no la transmite): pg_publication_tables no la lista, tampoco por una publicación FOR ALL TABLES';
  v_n int; v_pubs text;
begin
  select count(*) into v_n from pg_publication_tables where schemaname = 'public' and tablename = 'reportes';
  select string_agg(pubname || case when puballtables then ' (todas las tablas)' else '' end, ', ') into v_pubs from pg_publication;
  perform public._test_chk(c_caso, v_n = 0 and to_regclass('public.reportes') is not null,
    format('publicaciones que la incluyen=%s | publicaciones de la base=%s', v_n, coalesce(v_pubs, 'ninguna')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.19 INSERT ... ON CONFLICT: DO NOTHING sin columnas no da error; con un client_ref ya guardado no inserta nada (0 filas, el mensaje nuevo no queda) y con uno nuevo inserta con la cuenta y el usuario forzados; no saltea el tope (C, que está en 30, recibe PT429 con uno nuevo y 0 filas sin error con uno propio ya guardado); con columnas, ON CONSTRAINT o DO UPDATE da 42501 por permiso, y con RETURNING mensaje también';
  v_e constant text := '42501||permission denied for table reportes';
  v_n1 int; v_n2 int; v_c0 int; v_r text[]; v_cap text; r record; v_quedan int; v_msj int;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  execute $q$insert into public.reportes (mensaje, client_ref) values ('Reintento sin error', '24000000-0000-4000-8000-0000000a0001') on conflict do nothing$q$;
  get diagnostics v_n1 = row_count;
  execute $q$insert into public.reportes (mensaje, client_ref) values ('Nuevo con on conflict', '24000000-0000-4000-8000-0000000a0701') on conflict do nothing$q$;
  get diagnostics v_n2 = row_count;
  v_r := array[
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Con columnas', '24000000-0000-4000-8000-0000000a0702') on conflict (transportista_id, client_ref) do nothing$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('On constraint', '24000000-0000-4000-8000-0000000a0703') on conflict on constraint reportes_pkey do nothing$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Do update', '24000000-0000-4000-8000-0000000a0001') on conflict (transportista_id, client_ref) do update set mensaje = excluded.mensaje$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Con returning', '24000000-0000-4000-8000-0000000a0704') on conflict do nothing returning mensaje$q$)];
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
  v_cap := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Saltear el tope', '24000000-0000-4000-8000-0000000c0701') on conflict do nothing$q$);
  execute $q$insert into public.reportes (mensaje, client_ref) values ('Reintento en el tope', '24000000-0000-4000-8000-0000000c0001') on conflict do nothing$q$;
  get diagnostics v_c0 = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select * into r from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a0701';
  select count(*) into v_quedan from public.reportes
   where client_ref in ('24000000-0000-4000-8000-0000000a0702', '24000000-0000-4000-8000-0000000a0703',
                        '24000000-0000-4000-8000-0000000a0704', '24000000-0000-4000-8000-0000000c0701');
  select count(*) into v_msj from public.reportes
   where transportista_id in ('24000000-0000-4000-8000-0000000000a0', '24000000-0000-4000-8000-0000000000c0')
     and mensaje in ('Reintento sin error', 'Do update', 'Reintento en el tope');
  perform public._test_chk(c_caso,
    v_n1 = 0 and v_n2 = 1 and r.transportista_id = '24000000-0000-4000-8000-0000000000a0'
      and r.user_id = '24000000-0000-4000-8000-0000000000a1' and r.estado = 'nuevo'
      and v_r = array[v_e, v_e, v_e, v_e]
      and v_cap = 'PT429||Llegaste al límite de 30 reportes en 24 horas. Probá de nuevo más tarde.'
      and v_c0 = 0 and v_quedan = 0 and v_msj = 0,
    format('existente=%s nuevo=%s (%s) | %s | C en el tope: nuevo=%s propio=%s | guardados de más=%s mensajes que no debían quedar=%s',
      v_n1, v_n2, to_jsonb(r), v_r, v_cap, v_c0, v_quedan, v_msj));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.20 INSERT de varias filas en una sola sentencia (como manda PostgREST con un array): D manda 30 y se guardan las 30 con su cuenta y su usuario; N manda 31 y la sentencia entera falla con PT429 sin guardar ninguna (el tope cuenta fila por fila dentro de la misma sentencia)';
  v_d text; v_n text; v_cd int; v_cn int;
begin
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
  set local role authenticated;
  v_d := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) select 'Fila ' || g, ('24000000-0000-4000-8000-0000000d' || lpad(g::text, 4, '0'))::uuid from generate_series(1, 30) g$q$);
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-000000000091","role":"authenticated"}', true);
  v_n := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) select 'Fila ' || g, ('24000000-0000-4000-8000-00000009' || lpad(g::text, 4, '0'))::uuid from generate_series(1, 31) g$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_cd from public.reportes
   where user_id = '24000000-0000-4000-8000-0000000000d1' and transportista_id = '24000000-0000-4000-8000-0000000000d0';
  select count(*) into v_cn from public.reportes
   where user_id = '24000000-0000-4000-8000-000000000091' or transportista_id = '24000000-0000-4000-8000-000000000090';
  perform public._test_chk(c_caso,
    v_d = 'OK' and v_cd = 30 and v_n = 'PT429||Llegaste al límite de 30 reportes en 24 horas. Probá de nuevo más tarde.' and v_cn = 0,
    format('D (30 filas)=%s guardadas=%s | N (31 filas)=%s guardadas=%s', v_d, v_cd, v_n, v_cn));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.21 Lo que la cuenta no puede aunque tenga INSERT: TRUNCATE da 42501 por permiso, y pedir de vuelta columnas sobre las que sí tiene INSERT (RETURNING client_ref, RETURNING mensaje) también da 42501 sin guardar nada; la tabla queda con las mismas filas';
  v_e constant text := '42501||permission denied for table reportes';
  v_antes int; v_despues int; v_r text[]; v_n int;
begin
  select count(*) into v_antes from public.reportes;
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := array[
    public._test_sqlstate($q$truncate public.reportes$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Returning client_ref', '24000000-0000-4000-8000-0000000a0801') returning client_ref$q$),
    public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Returning mensaje', '24000000-0000-4000-8000-0000000a0802') returning mensaje$q$)];
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_despues from public.reportes;
  select count(*) into v_n from public.reportes
   where client_ref in ('24000000-0000-4000-8000-0000000a0801', '24000000-0000-4000-8000-0000000a0802');
  perform public._test_chk(c_caso,
    v_r = array[v_e, v_e, v_e] and v_antes > 0 and v_despues = v_antes and v_n = 0,
    format('%s | filas antes=%s después=%s | guardados=%s', v_r, v_antes, v_despues, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.22 Identidades: authenticated sin claims, sin sub, con un sub que no es uuid (22P02) o de un usuario sin cuenta siempre es rechazado y no guarda nada (sin sub, en esta sesión de postgres lo frena la policy; en un request real de PostgREST lo frena antes trg_10, con el texto de la 002); service_role con el sub de un usuario se trata como ese usuario: cuenta, usuario, estado y nota forzados aunque mande otros, y tope aplicado (con el sub de C, PT429)';
  v_rls constant text := '42501||new row violates row-level security policy for table "reportes"';
  v_trg constant text := '42501||No pertenecés a ningún transportista: no se puede crear este registro';
  v_sin_sub text; v_r text[]; v_sr text; v_sr_c text; r record; v_n int;
begin
  -- session_user es postgres (o supabase_admin) al correr este script: sin sub, trg_10 entra en su contexto de
  -- confianza y el que rechaza es el WITH CHECK. Por PostgREST (session_user authenticator) rechaza trg_10.
  v_sin_sub := case when session_user in ('postgres', 'supabase_admin') then v_rls else v_trg end;
  set local role authenticated;
  perform set_config('request.jwt.claims', '', true);
  v_r := array[public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Sin claims', '24000000-0000-4000-8000-0000000a1001')$q$)];
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  v_r := v_r || public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Sin sub', '24000000-0000-4000-8000-0000000a1002')$q$);
  perform set_config('request.jwt.claims', '{"sub":"no-es-uuid","role":"authenticated"}', true);
  v_r := v_r || public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Sub no uuid', '24000000-0000-4000-8000-0000000a1003')$q$);
  perform set_config('request.jwt.claims', json_build_object('sub', public._test_get('uid_sin_tenant'), 'role', 'authenticated')::text, true);
  v_r := v_r || public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Sin cuenta', '24000000-0000-4000-8000-0000000a1004')$q$);
  reset role;
  set local role service_role;
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000a1","role":"service_role"}', true);
  v_sr := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref, transportista_id, user_id, estado, nota)
    values ('Desde service_role', '24000000-0000-4000-8000-0000000a1101', '24000000-0000-4000-8000-0000000000b0',
            '24000000-0000-4000-8000-0000000000b1', 'resuelto', 'nota')$q$);
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-0000000000c1","role":"service_role"}', true);
  v_sr_c := public._test_sqlstate($q$insert into public.reportes (mensaje, client_ref) values ('Service_role en el tope', '24000000-0000-4000-8000-0000000c1101')$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select * into r from public.reportes where client_ref = '24000000-0000-4000-8000-0000000a1101';
  select count(*) into v_n from public.reportes
   where client_ref in ('24000000-0000-4000-8000-0000000a1001', '24000000-0000-4000-8000-0000000a1002', '24000000-0000-4000-8000-0000000a1003',
                        '24000000-0000-4000-8000-0000000a1004', '24000000-0000-4000-8000-0000000c1101');
  perform public._test_chk(c_caso,
    v_r[1] = v_sin_sub and v_r[2] = v_sin_sub
      and split_part(v_r[3], '|', 1) = '22P02' and position('no-es-uuid' in v_r[3]) > 0
      and v_r[4] = v_trg and v_n = 0
      and v_sr = 'OK' and r.transportista_id = '24000000-0000-4000-8000-0000000000a0'
      and r.user_id = '24000000-0000-4000-8000-0000000000a1' and r.estado = 'nuevo' and r.nota is null
      and v_sr_c = 'PT429||Llegaste al límite de 30 reportes en 24 horas. Probá de nuevo más tarde.',
    format('session_user=%s | %s | service_role=%s fila=%s | service_role con C=%s | guardados de más=%s',
      session_user, v_r, v_sr, to_jsonb(r), v_sr_c, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '24.23 Candado por usuario del tope: fn_completar_reporte toma pg_advisory_xact_lock(hashtextextended(user_id, 0)) después del atajo del reintento y antes de contar; esta transacción tiene tomado (ExclusiveLock) el candado de A, que insertó, y no el del usuario sin cuenta, que nunca llegó a insertar. La espera entre dos INSERT simultáneos no se puede probar en un script de una sola transacción';
  v_src text; v_reint int; v_lock int; v_count int; v_a boolean; v_sin boolean;
begin
  select prosrc into v_src from pg_proc where oid = 'public.fn_completar_reporte()'::regprocedure;
  v_reint := position('r.client_ref = new.client_ref' in v_src);
  v_lock := position('perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));' in v_src);
  v_count := position('select count(*) into v_n' in v_src);
  select exists (
    select 1 from pg_locks l,
           (select hashtextextended('24000000-0000-4000-8000-0000000000a1', 0) as k) c
     where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted and l.mode = 'ExclusiveLock' and l.objsubid = 1
       and l.classid::text::bigint = (c.k >> 32) & 4294967295 and l.objid::text::bigint = c.k & 4294967295) into v_a;
  select exists (
    select 1 from pg_locks l,
           (select hashtextextended(public._test_get('uid_sin_tenant'), 0) as k) c
     where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1
       and l.classid::text::bigint = (c.k >> 32) & 4294967295 and l.objid::text::bigint = c.k & 4294967295) into v_sin;
  perform public._test_chk(c_caso,
    v_reint > 0 and v_lock > v_reint and v_count > v_lock and v_a and not v_sin,
    format('posiciones: reintento=%s candado=%s conteo=%s | candado de A=%s | candado del usuario sin cuenta=%s', v_reint, v_lock, v_count, v_a, v_sin));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------
-- 25) Recorrido de bienvenida: miembros.tour_version_vista (migración 017)
-- ---------------------------------------------------------------------
-- Requiere 017_tour_version_vista.sql aplicada. Prueba la columna nueva de
-- miembros: tipo, NOT NULL, default 0 y CHECK de 0 a 1000; GRANT UPDATE por
-- columna (y nada más); el valor inicial en las filas cargadas antes y en el
-- miembro que crea create_transportista; el UPDATE condicional del front (no
-- baja la versión, y repetirlo no falla); que cada usuario cambia solo la
-- suya; que no habilita cambiar otras columnas; anon; y que el trigger del
-- camión activo no se mete (con el camión activo archivado igual se marca).
-- Casos 25.0 a 25.10.
--
-- Datos propios con uuid fijos (25000000-0000-4000-8000-...): cuenta A (a0,
-- admin a1 con un camión activo archivado ca01, y un miembro chofer a2), cuenta
-- B (b0, admin b1) y un usuario sin cuenta e1 para create_transportista. Usa
-- además el helper _test_sqlstate (13), así que da lo mismo en el archivo
-- completo y sola (s25.sql). Repetible en la base real: todo se filtra por los
-- ids de la sección (ningún caso supone tablas vacías ni totales). Los
-- mensajes de permiso que se comparan son los de Postgres en inglés
-- ("permission denied for table miembros"), como en Supabase. Sin la 017, los
-- casos fallan solos sin cortar el script (25.0 pasa igual: no usa la columna).

select set_config('request.jwt.claims', '', true);
reset role;

-- Como postgres, sin JWT. Un solo bloque: si algo falla, no queda nada y 25.0 lo informa.
do $$
begin
  insert into auth.users (instance_id, id, aud, role, email) values
    ('00000000-0000-0000-0000-000000000000', '25000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 's25-a1@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '25000000-0000-4000-8000-0000000000a2', 'authenticated', 'authenticated', 's25-a2@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '25000000-0000-4000-8000-0000000000b1', 'authenticated', 'authenticated', 's25-b1@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '25000000-0000-4000-8000-0000000000e1', 'authenticated', 'authenticated', 's25-e1@test.elan');
  insert into public.transportistas (id, nombre) values
    ('25000000-0000-4000-8000-0000000000a0', 'S25 A'), ('25000000-0000-4000-8000-0000000000b0', 'S25 B');
  insert into public.miembros (user_id, transportista_id, rol) values
    ('25000000-0000-4000-8000-0000000000a1', '25000000-0000-4000-8000-0000000000a0', 'admin'),
    ('25000000-0000-4000-8000-0000000000a2', '25000000-0000-4000-8000-0000000000a0', 'chofer'),
    ('25000000-0000-4000-8000-0000000000b1', '25000000-0000-4000-8000-0000000000b0', 'admin');
  -- Camión activo del admin de A, archivado después de elegirlo (estado válido: 012).
  insert into public.camiones (id, transportista_id, patente) values
    ('25000000-0000-4000-8000-00000000ca01', '25000000-0000-4000-8000-0000000000a0', 'S25X');
  update public.miembros set camion_activo_id = '25000000-0000-4000-8000-00000000ca01'
   where user_id = '25000000-0000-4000-8000-0000000000a1';
  update public.camiones set activa = false where id = '25000000-0000-4000-8000-00000000ca01';
exception when others then
  perform public._test_set('s25_error_setup', sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '25.0 setup: dos cuentas de la sección (A con su admin, que tiene su camión activo archivado, y un miembro chofer; B con su admin) y un usuario sin cuenta para create_transportista';
  v_cu int; v_mi int; v_sin int; v_cam boolean;
begin
  select count(*) into v_cu from public.transportistas
   where id in ('25000000-0000-4000-8000-0000000000a0', '25000000-0000-4000-8000-0000000000b0');
  select count(*) into v_mi from public.miembros
   where user_id in ('25000000-0000-4000-8000-0000000000a1', '25000000-0000-4000-8000-0000000000a2', '25000000-0000-4000-8000-0000000000b1');
  select count(*) into v_sin from auth.users u
   where u.id = '25000000-0000-4000-8000-0000000000e1'
     and not exists (select 1 from public.miembros m where m.user_id = u.id);
  select exists (select 1 from public.miembros m join public.camiones c on c.id = m.camion_activo_id
                  where m.user_id = '25000000-0000-4000-8000-0000000000a1' and c.activa is false) into v_cam;
  perform public._test_chk(c_caso,
    public._test_get('s25_error_setup') is null and v_cu = 2 and v_mi = 3 and v_sin = 1 and v_cam,
    format('error=%s cuentas=%s miembros=%s usuario sin cuenta=%s camión activo archivado=%s',
      public._test_get('s25_error_setup'), v_cu, v_mi, v_sin, v_cam));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '25.1 Migración 017: miembros.tour_version_vista es smallint NOT NULL con default 0, con el CHECK miembros_tour_version_vista_chk (de 0 a 1000) y comentario; los triggers de miembros son los mismos tres (trg_10_bloquear_cambio_rol, trg_15_validar_camion_activo y trg_20_set_updated_at) más el bloqueo de solo lectura de la 022 (trg_05_bloquear_solo_lectura)';
  v_col text; v_chk text; v_com boolean; v_trg text;
begin
  select format_type(a.atttypid, a.atttypmod) || ':' || case when a.attnotnull then 'nn' else 'null' end
         || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-'),
         col_description(a.attrelid, a.attnum) is not null
    into v_col, v_com
    from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attrelid = 'public.miembros'::regclass and a.attname = 'tour_version_vista' and not a.attisdropped;
  select pg_get_constraintdef(oid) into v_chk from pg_constraint
   where conrelid = 'public.miembros'::regclass and conname = 'miembros_tour_version_vista_chk';
  select string_agg(tgname, ' ' order by tgname) into v_trg from pg_trigger
   where tgrelid = 'public.miembros'::regclass and not tgisinternal;
  perform public._test_chk(c_caso,
    v_col = 'smallint:nn:0' and v_com
      and v_chk = 'CHECK (((tour_version_vista >= 0) AND (tour_version_vista <= 1000)))'
      and v_trg = 'trg_05_bloquear_solo_lectura trg_10_bloquear_cambio_rol trg_15_validar_camion_activo trg_20_set_updated_at',
    format('columna=%s comentario=%s | check=%s | triggers=%s', v_col, v_com, v_chk, v_trg));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '25.2 Permisos: authenticated tiene UPDATE en miembros solo sobre camion_activo_id, color_acento, tema y tour_version_vista (ningún UPDATE de tabla ni INSERT); anon y public no tienen UPDATE en ninguna columna; el SELECT de authenticated sigue';
  v_upd text[]; v_ins int; v_otros int; v_tabla boolean; v_select boolean;
begin
  select array_agg(a.attname::text order by a.attname) into v_upd
    from pg_attribute a
   where a.attrelid = 'public.miembros'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE');
  select count(*) into v_ins from pg_attribute a
   where a.attrelid = 'public.miembros'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT');
  select count(*) into v_otros from pg_attribute a, unnest(array['anon', 'public']) r
   where a.attrelid = 'public.miembros'::regclass and a.attnum > 0 and not a.attisdropped
     and has_column_privilege(r, a.attrelid, a.attnum, 'UPDATE');
  select has_table_privilege('authenticated', 'public.miembros', 'UPDATE'),
         has_table_privilege('authenticated', 'public.miembros', 'SELECT')
    into v_tabla, v_select;
  perform public._test_chk(c_caso,
    v_upd = array['camion_activo_id', 'color_acento', 'tema', 'tour_version_vista']::text[]
      and v_ins = 0 and v_otros = 0 and v_tabla is false and v_select,
    format('UPDATE de authenticated en=%s | INSERT en %s columnas | UPDATE de anon/public en %s columnas | UPDATE de tabla=%s SELECT=%s',
      v_upd, v_ins, v_otros, v_tabla, v_select));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '25.3 Valor inicial 0: los miembros cargados antes (el admin y el chofer de A, el admin de B) quedan en 0, y create_transportista de un usuario nuevo crea su miembro (admin) en 0';
  v_previos text; v_r text; r record;
begin
  select string_agg(tour_version_vista::text, ',' order by user_id) into v_previos from public.miembros
   where user_id in ('25000000-0000-4000-8000-0000000000a1', '25000000-0000-4000-8000-0000000000a2', '25000000-0000-4000-8000-0000000000b1');
  perform set_config('request.jwt.claims', '{"sub":"25000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := public._test_sqlstate($q$select public.create_transportista('S25 Nueva')$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select rol::text as rol, tour_version_vista into r from public.miembros where user_id = '25000000-0000-4000-8000-0000000000e1';
  perform public._test_chk(c_caso,
    v_previos = '0,0,0' and v_r = 'OK' and r.rol = 'admin' and r.tour_version_vista = 0,
    format('previos=%s | create_transportista=%s nuevo=%s', v_previos, v_r, to_jsonb(r)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '25.4 El admin de A marca el recorrido como visto con el UPDATE condicional del front (versión 1): afecta 1 fila y queda en 1; repetirlo afecta 0 filas sin error; el resto de su fila no cambia';
  v_antes jsonb; v_despues jsonb; v_n1 int; v_n2 int; v_val int;
begin
  select to_jsonb(m) - 'tour_version_vista' - 'updated_at' into v_antes from public.miembros m
   where m.user_id = '25000000-0000-4000-8000-0000000000a1';
  perform set_config('request.jwt.claims', '{"sub":"25000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  update public.miembros set tour_version_vista = 1
   where user_id = '25000000-0000-4000-8000-0000000000a1' and tour_version_vista < 1;
  get diagnostics v_n1 = row_count;
  update public.miembros set tour_version_vista = 1
   where user_id = '25000000-0000-4000-8000-0000000000a1' and tour_version_vista < 1;
  get diagnostics v_n2 = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select to_jsonb(m) - 'tour_version_vista' - 'updated_at', m.tour_version_vista into v_despues, v_val from public.miembros m
   where m.user_id = '25000000-0000-4000-8000-0000000000a1';
  perform public._test_chk(c_caso,
    v_n1 = 1 and v_n2 = 0 and v_val = 1 and v_despues = v_antes,
    format('primera=%s filas, repetida=%s filas, valor=%s | resto igual=%s', v_n1, v_n2, v_val, v_despues = v_antes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '25.5 La versión no baja con el UPDATE condicional: con 2 guardado, el de un front viejo (versión 1) afecta 0 filas y queda en 2; desde una conexión directa (como postgres, el panel) sí se puede volver a 0';
  v_n2 int; v_n1 int; v_val int; v_reset int; v_final int;
begin
  perform set_config('request.jwt.claims', '{"sub":"25000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  update public.miembros set tour_version_vista = 2
   where user_id = '25000000-0000-4000-8000-0000000000a1' and tour_version_vista < 2;
  get diagnostics v_n2 = row_count;
  update public.miembros set tour_version_vista = 1
   where user_id = '25000000-0000-4000-8000-0000000000a1' and tour_version_vista < 1;
  get diagnostics v_n1 = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select tour_version_vista into v_val from public.miembros where user_id = '25000000-0000-4000-8000-0000000000a1';
  update public.miembros set tour_version_vista = 0 where user_id = '25000000-0000-4000-8000-0000000000a1';
  get diagnostics v_reset = row_count;
  select tour_version_vista into v_final from public.miembros where user_id = '25000000-0000-4000-8000-0000000000a1';
  perform public._test_chk(c_caso,
    v_n2 = 1 and v_n1 = 0 and v_val = 2 and v_reset = 1 and v_final = 0,
    format('a 2: %s filas | front viejo a 1: %s filas | valor=%s | vuelta a 0 desde el panel: %s filas, valor=%s', v_n2, v_n1, v_val, v_reset, v_final));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '25.6 Solo la fila propia: el admin de A no puede cambiar la versión del admin de B ni la del chofer de su misma cuenta (0 filas), y un UPDATE sin filtro le cambia solo la suya (1 fila); B y el chofer quedan en 0';
  v_b int; v_cho int; v_todo int; v_vals text;
begin
  perform set_config('request.jwt.claims', '{"sub":"25000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  update public.miembros set tour_version_vista = 7 where user_id = '25000000-0000-4000-8000-0000000000b1';
  get diagnostics v_b = row_count;
  update public.miembros set tour_version_vista = 7 where user_id = '25000000-0000-4000-8000-0000000000a2';
  get diagnostics v_cho = row_count;
  update public.miembros set tour_version_vista = 5;
  get diagnostics v_todo = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select string_agg(right(user_id::text, 2) || '=' || tour_version_vista, ' ' order by user_id) into v_vals from public.miembros
   where user_id in ('25000000-0000-4000-8000-0000000000a1', '25000000-0000-4000-8000-0000000000a2', '25000000-0000-4000-8000-0000000000b1');
  perform public._test_chk(c_caso,
    v_b = 0 and v_cho = 0 and v_todo = 1 and v_vals = 'a1=5 a2=0 b1=0',
    format('sobre B=%s filas, sobre el chofer=%s filas, sin filtro=%s filas | valores %s', v_b, v_cho, v_todo, v_vals));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '25.7 CHECK y NOT NULL: -1 y 1001 fallan con 23514 miembros_tour_version_vista_chk y NULL con 23502, sin guardar nada; los bordes 1000 y 0 pasan';
  v_r text[]; v_medio int; v_r0 text; v_final int;
begin
  perform set_config('request.jwt.claims', '{"sub":"25000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := array[
    public._test_sqlstate($q$update public.miembros set tour_version_vista = 1000 where user_id = '25000000-0000-4000-8000-0000000000a1'$q$),
    public._test_sqlstate($q$update public.miembros set tour_version_vista = -1 where user_id = '25000000-0000-4000-8000-0000000000a1'$q$),
    public._test_sqlstate($q$update public.miembros set tour_version_vista = 1001 where user_id = '25000000-0000-4000-8000-0000000000a1'$q$),
    split_part(public._test_sqlstate($q$update public.miembros set tour_version_vista = null where user_id = '25000000-0000-4000-8000-0000000000a1'$q$), '|', 1)];
  reset role;
  select tour_version_vista into v_medio from public.miembros where user_id = '25000000-0000-4000-8000-0000000000a1';
  set local role authenticated;
  v_r0 := public._test_sqlstate($q$update public.miembros set tour_version_vista = 0 where user_id = '25000000-0000-4000-8000-0000000000a1'$q$);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select tour_version_vista into v_final from public.miembros where user_id = '25000000-0000-4000-8000-0000000000a1';
  perform public._test_chk(c_caso,
    (select array_agg(split_part(x, '|', 1) || '|' || split_part(x, '|', 2) order by o) from unnest(v_r) with ordinality as t(x, o))
      = array['OK|', '23514|miembros_tour_version_vista_chk', '23514|miembros_tour_version_vista_chk', '23502|']
      and v_medio = 1000 and v_r0 = 'OK' and v_final = 0,
    format('%s | valor después de los rechazos=%s | a 0=%s, valor final=%s', v_r, v_medio, v_r0, v_final));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '25.8 Nombrar en el mismo UPDATE otra columna sin GRANT (rol, transportista_id o updated_at) da 42501 "permission denied for table miembros" y la fila no cambia en nada';
  v_e constant text := '42501||permission denied for table miembros';
  v_antes jsonb; v_despues jsonb; v_r text[];
begin
  select to_jsonb(m) into v_antes from public.miembros m where m.user_id = '25000000-0000-4000-8000-0000000000a1';
  perform set_config('request.jwt.claims', '{"sub":"25000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := array[
    public._test_sqlstate($q$update public.miembros set tour_version_vista = 3, rol = 'chofer' where user_id = '25000000-0000-4000-8000-0000000000a1'$q$),
    public._test_sqlstate($q$update public.miembros set tour_version_vista = 3, transportista_id = '25000000-0000-4000-8000-0000000000b0' where user_id = '25000000-0000-4000-8000-0000000000a1'$q$),
    public._test_sqlstate($q$update public.miembros set tour_version_vista = 3, updated_at = now() where user_id = '25000000-0000-4000-8000-0000000000a1'$q$)];
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select to_jsonb(m) into v_despues from public.miembros m where m.user_id = '25000000-0000-4000-8000-0000000000a1';
  perform public._test_chk(c_caso, v_r = array[v_e, v_e, v_e] and v_despues = v_antes,
    format('%s | fila igual=%s', v_r, v_despues = v_antes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '25.9 anon no puede cambiar la versión de nadie: 42501 "permission denied for table miembros", y las filas de la sección quedan igual';
  v_antes text; v_despues text; v_r text;
begin
  select string_agg(to_jsonb(m)::text, '|' order by m.user_id) into v_antes from public.miembros m
   where m.user_id::text like '25000000-0000-4000-8000-0000000000__';
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  v_r := public._test_sqlstate($q$update public.miembros set tour_version_vista = 9$q$);
  reset role;
  select string_agg(to_jsonb(m)::text, '|' order by m.user_id) into v_despues from public.miembros m
   where m.user_id::text like '25000000-0000-4000-8000-0000000000__';
  perform public._test_chk(c_caso, v_r = '42501||permission denied for table miembros' and v_despues = v_antes,
    format('%s | filas de la sección iguales=%s', v_r, v_despues = v_antes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '25.10 Con su camión activo archivado, el admin de A igual marca el recorrido (trg_15_validar_camion_activo solo corre cuando cambia camion_activo_id): 1 fila, queda en 3 y el camión activo sigue siendo el mismo';
  v_n int; r record;
begin
  perform set_config('request.jwt.claims', '{"sub":"25000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  update public.miembros set tour_version_vista = 3
   where user_id = '25000000-0000-4000-8000-0000000000a1' and tour_version_vista < 3;
  get diagnostics v_n = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select m.tour_version_vista, m.camion_activo_id, c.activa into r
    from public.miembros m left join public.camiones c on c.id = m.camion_activo_id
   where m.user_id = '25000000-0000-4000-8000-0000000000a1';
  perform public._test_chk(c_caso,
    v_n = 1 and r.tour_version_vista = 3 and r.camion_activo_id = '25000000-0000-4000-8000-00000000ca01' and r.activa is false,
    format('filas=%s | %s', v_n, to_jsonb(r)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------
-- 26) Resumen: detalle de "Gastos varios" (migración 018)
-- ---------------------------------------------------------------------
-- Requiere 018_resumen_gastos_varios.sql aplicada. Prueba la función
-- resumen_gastos_varios(p_desde, p_hasta): solo gastos de la cuenta (aislada de
-- otras cuentas, también con RLS salteada) de la categoría GLOBAL "Gastos
-- varios" (no la de otras categorías ni una categoría propia con el mismo
-- nombre; el nombre se compara sin distinguir mayúsculas); orden fecha desc,
-- monto desc, id; tope de 30 filas con total_cantidad = todos los del período;
-- descripción limpia y recortada a 80 caracteres con su bandera (y NULL si está
-- vacía, solo con espacios o NULL); bordes de fechas inclusivos; parámetros
-- inválidos, infinitos y de más de 366 días (22023); sin cuenta (42501); anon
-- sin EXECUTE; y que no escribe nada. Casos 26.0 a 26.14.
--
-- Datos propios con uuid fijos (26000000-0000-4000-8000-...) y fechas de 2018:
-- cuenta A (a0, usuario a1), cuenta B (b0, usuario b1) y un usuario sin cuenta
-- e1. A tiene en febrero 14 gastos varios para el orden, los bordes, el recorte
-- y las descripciones vacías (más 2 pegados al mes, uno el 31/1 y otro el 1/3, un
-- peaje y un gasto de una categoría propia llamada "GASTOS VARIOS", que NO
-- cuentan) y en octubre 35 (de g1 a g35) para el tope de 30. B tiene 3 en
-- febrero y un peaje. Usa además el helper _test_sqlstate (13), así que da lo
-- mismo en el archivo completo y sola (s26.sql). Repetible en la base real: todo
-- se filtra por los ids de la sección. Sin la 018, los casos fallan solos sin
-- cortar el script.

select set_config('request.jwt.claims', '', true);
reset role;

-- Como postgres, sin JWT (contexto de confianza de la 002). Un solo bloque: si algo falla, no queda nada y 26.0 lo informa.
do $$
declare
  v_gv uuid; v_pe uuid;
begin
  select id into strict v_gv from public.categorias_gasto where transportista_id is null and lower(nombre) = 'gastos varios';
  select id into strict v_pe from public.categorias_gasto where transportista_id is null and lower(nombre) = 'peajes';
  insert into auth.users (instance_id, id, aud, role, email) values
    ('00000000-0000-0000-0000-000000000000', '26000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 's26-a1@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '26000000-0000-4000-8000-0000000000b1', 'authenticated', 'authenticated', 's26-b1@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '26000000-0000-4000-8000-0000000000e1', 'authenticated', 'authenticated', 's26-e1@test.elan');
  insert into public.transportistas (id, nombre) values
    ('26000000-0000-4000-8000-0000000000a0', 'S26 A'), ('26000000-0000-4000-8000-0000000000b0', 'S26 B');
  insert into public.miembros (user_id, transportista_id, rol) values
    ('26000000-0000-4000-8000-0000000000a1', '26000000-0000-4000-8000-0000000000a0', 'admin'),
    ('26000000-0000-4000-8000-0000000000b1', '26000000-0000-4000-8000-0000000000b0', 'admin');
  -- Categoría PROPIA de A con el nombre en mayúsculas: no es la global, no tiene que contar.
  insert into public.categorias_gasto (id, transportista_id, nombre) values
    ('26000000-0000-4000-8000-00000000c001', '26000000-0000-4000-8000-0000000000a0', 'GASTOS VARIOS');
  insert into public.gastos (id, transportista_id, categoria_id, monto, fecha, descripcion) values
    ('26000000-0000-4000-8000-00000000f001', '26000000-0000-4000-8000-0000000000a0', v_gv, 111, '2018-01-31', 'fuera antes'),
    ('26000000-0000-4000-8000-00000000f002', '26000000-0000-4000-8000-0000000000a0', v_gv, 100, '2018-02-01', 'borde desde'),
    ('26000000-0000-4000-8000-00000000f003', '26000000-0000-4000-8000-0000000000a0', v_gv, 70, '2018-02-10', 'empate 1'),
    ('26000000-0000-4000-8000-00000000f004', '26000000-0000-4000-8000-0000000000a0', v_gv, 70, '2018-02-10', 'empate 2'),
    ('26000000-0000-4000-8000-00000000f005', '26000000-0000-4000-8000-0000000000a0', v_gv, 50, '2018-02-10', 'menor monto'),
    ('26000000-0000-4000-8000-00000000f006', '26000000-0000-4000-8000-0000000000a0', v_gv, 200.50, '2018-02-28', 'borde hasta'),
    ('26000000-0000-4000-8000-00000000f007', '26000000-0000-4000-8000-0000000000a0', v_gv, 999, '2018-03-01', 'fuera despues'),
    ('26000000-0000-4000-8000-00000000f008', '26000000-0000-4000-8000-0000000000a0', v_pe, 5000, '2018-02-15', 'peaje no cuenta'),
    ('26000000-0000-4000-8000-00000000f009', '26000000-0000-4000-8000-0000000000a0', '26000000-0000-4000-8000-00000000c001', 300, '2018-02-16', 'propia no cuenta'),
    ('26000000-0000-4000-8000-00000000f010', '26000000-0000-4000-8000-0000000000a0', v_gv, 25, '2018-02-20', null),
    ('26000000-0000-4000-8000-00000000f011', '26000000-0000-4000-8000-0000000000a0', v_gv, 26, '2018-02-21', ''),
    ('26000000-0000-4000-8000-00000000f012', '26000000-0000-4000-8000-0000000000a0', v_gv, 27, '2018-02-22', '   '),
    ('26000000-0000-4000-8000-00000000f013', '26000000-0000-4000-8000-0000000000a0', v_gv, 28, '2018-02-23', E' \t\r\n '),
    ('26000000-0000-4000-8000-00000000f014', '26000000-0000-4000-8000-0000000000a0', v_gv, 29, '2018-02-24', '  hola  '),
    ('26000000-0000-4000-8000-00000000f015', '26000000-0000-4000-8000-0000000000a0', v_gv, 30, '2018-02-25', repeat('x', 80)),
    ('26000000-0000-4000-8000-00000000f016', '26000000-0000-4000-8000-0000000000a0', v_gv, 31, '2018-02-26', repeat('z', 81)),
    ('26000000-0000-4000-8000-00000000f017', '26000000-0000-4000-8000-0000000000a0', v_gv, 32, '2018-02-27', '  ' || repeat('w', 80) || '  '),
    ('26000000-0000-4000-8000-00000000f018', '26000000-0000-4000-8000-0000000000a0', v_gv, 33, '2018-02-12', ' ' || repeat('y', 1999)),
    ('26000000-0000-4000-8000-00000000f101', '26000000-0000-4000-8000-0000000000b0', v_gv, 10, '2018-02-05', 'B uno'),
    ('26000000-0000-4000-8000-00000000f102', '26000000-0000-4000-8000-0000000000b0', v_gv, 20, '2018-02-06', 'B dos'),
    ('26000000-0000-4000-8000-00000000f103', '26000000-0000-4000-8000-0000000000b0', v_gv, 30, '2018-02-07', 'B tres'),
    ('26000000-0000-4000-8000-00000000f104', '26000000-0000-4000-8000-0000000000b0', v_pe, 40, '2018-02-15', 'B peaje');
  -- A, octubre: 35 gastos varios g1 a g35, monto i * 10, en 28 fechas (los g29 a g35 repiten las de g1 a g7).
  insert into public.gastos (transportista_id, categoria_id, monto, fecha, descripcion)
  select '26000000-0000-4000-8000-0000000000a0', v_gv, i * 10, '2018-10-01'::date + ((i - 1) % 28), 'g' || i
    from generate_series(1, 35) as i;
  perform public._test_set('s26_huella', (select md5(coalesce(string_agg(to_jsonb(g)::text, '|' order by g.id), ''))
    from public.gastos g where g.transportista_id in ('26000000-0000-4000-8000-0000000000a0', '26000000-0000-4000-8000-0000000000b0')));
exception when others then
  perform public._test_set('s26_error_setup', sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '26.0 setup: dos cuentas de la sección (A con 51 gastos varios globales, un peaje y uno de una categoría propia llamada GASTOS VARIOS; B con 3 gastos varios y un peaje) y un usuario sin cuenta';
  v_cu int; v_mi int; v_sin int; v_a_gv int; v_a_tot int; v_b_gv int; v_b_tot int;
begin
  select count(*) into v_cu from public.transportistas
   where id in ('26000000-0000-4000-8000-0000000000a0', '26000000-0000-4000-8000-0000000000b0');
  select count(*) into v_mi from public.miembros
   where user_id in ('26000000-0000-4000-8000-0000000000a1', '26000000-0000-4000-8000-0000000000b1');
  select count(*) into v_sin from auth.users u
   where u.id = '26000000-0000-4000-8000-0000000000e1'
     and not exists (select 1 from public.miembros m where m.user_id = u.id);
  select count(*) filter (where c.transportista_id is null and lower(c.nombre) = 'gastos varios'), count(*) into v_a_gv, v_a_tot
    from public.gastos g join public.categorias_gasto c on c.id = g.categoria_id
   where g.transportista_id = '26000000-0000-4000-8000-0000000000a0';
  select count(*) filter (where c.transportista_id is null and lower(c.nombre) = 'gastos varios'), count(*) into v_b_gv, v_b_tot
    from public.gastos g join public.categorias_gasto c on c.id = g.categoria_id
   where g.transportista_id = '26000000-0000-4000-8000-0000000000b0';
  perform public._test_chk(c_caso,
    public._test_get('s26_error_setup') is null and v_cu = 2 and v_mi = 2 and v_sin = 1
      and v_a_gv = 51 and v_a_tot = 53 and v_b_gv = 3 and v_b_tot = 4,
    format('error=%s cuentas=%s miembros=%s usuario sin cuenta=%s | A varios=%s total=%s | B varios=%s total=%s',
      public._test_get('s26_error_setup'), v_cu, v_mi, v_sin, v_a_gv, v_a_tot, v_b_gv, v_b_tot));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '26.1 Migración 018: resumen_gastos_varios existe sin sobrecargas, con sus parámetros y columnas exactas, STABLE, SECURITY INVOKER, search_path fijo, con comentario, y EXECUTE para authenticated, no para anon ni public (service_role conserva el EXECUTE por defecto de la plataforma, que no importa: sin sub en el JWT recibe 42501)';
  v_n int; v_p record;
begin
  select count(*) into v_n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'resumen_gastos_varios';
  select p.prosecdef, p.provolatile::text as vol, coalesce(p.proconfig::text like '%search_path=public%', false) as path,
         obj_description(p.oid, 'pg_proc') is not null as com,
         has_function_privilege('authenticated', p.oid, 'execute') as auth,
         has_function_privilege('anon', p.oid, 'execute') as anon,
         has_function_privilege('public', p.oid, 'execute') as pub,
         (select array_agg(a.n order by a.o) from unnest(p.proargnames, p.proargmodes::text[]) with ordinality as a(n, m, o) where a.m = 'i') as ent,
         (select array_agg(a.n order by a.o) from unnest(p.proargnames, p.proargmodes::text[]) with ordinality as a(n, m, o) where a.m = 't') as sal,
         pg_get_function_result(p.oid) as res
    into v_p
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'resumen_gastos_varios';
  perform public._test_chk(c_caso,
    v_n = 1 and v_p.prosecdef is false and v_p.vol = 's' and v_p.path and v_p.com
      and v_p.auth and v_p.anon is false and v_p.pub is false
      and v_p.ent = array['p_desde', 'p_hasta']
      and v_p.sal = array['gasto_id', 'fecha', 'descripcion', 'descripcion_truncada', 'monto', 'total_cantidad']
      and v_p.res = 'TABLE(gasto_id uuid, fecha date, descripcion text, descripcion_truncada boolean, monto numeric, total_cantidad integer)',
    format('n=%s definer=%s vol=%s path=%s com=%s EXECUTE auth/anon/public=%s/%s/%s ent=%s sal=%s res=%s',
      v_n, v_p.prosecdef, v_p.vol, v_p.path, v_p.com, v_p.auth, v_p.anon, v_p.pub, v_p.ent, v_p.sal, v_p.res));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- A (admin).
select set_config('request.jwt.claims', '{"sub":"26000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  c_caso constant text := '26.2 Orden de febrero (14 gastos varios de A): fecha desc, después monto desc y, con la misma fecha y el mismo monto, id (los dos de $70 del 10/2 salen f003 y f004, después el de $50); total_cantidad = 14 en todas las filas; monto con 2 decimales (200.50 y 100.00)';
  v_ids text; v_n int; v_min int; v_max int; v_m1 text; v_m2 text;
begin
  select string_agg(right(f.gasto_id::text, 4), ',' order by f.ord), count(*), min(f.total_cantidad), max(f.total_cantidad)
    into v_ids, v_n, v_min, v_max
    from public.resumen_gastos_varios('2018-02-01', '2018-02-28') with ordinality as f(gasto_id, fecha, descripcion, descripcion_truncada, monto, total_cantidad, ord);
  select f.monto::text into v_m1 from public.resumen_gastos_varios('2018-02-01', '2018-02-28') f where right(f.gasto_id::text, 4) = 'f006';
  select f.monto::text into v_m2 from public.resumen_gastos_varios('2018-02-01', '2018-02-28') f where right(f.gasto_id::text, 4) = 'f002';
  perform public._test_chk(c_caso,
    v_ids = 'f006,f017,f016,f015,f014,f013,f012,f011,f010,f018,f003,f004,f005,f002'
      and v_n = 14 and v_min = 14 and v_max = 14 and v_m1 = '200.50' and v_m2 = '100.00',
    format('ids=%s filas=%s total_cantidad=%s..%s | montos %s y %s', v_ids, v_n, v_min, v_max, v_m1, v_m2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '26.3 Solo la categoría global "Gastos varios": en febrero no aparecen el peaje ($5000) ni el gasto de la categoría propia GASTOS VARIOS de A ($300), y total_cantidad no los cuenta (14); en todo el año (366 días) hay 51, no 53';
  v_ajenos int; v_tot_anio int; v_f record;
begin
  select count(*) into v_ajenos from public.resumen_gastos_varios('2018-02-01', '2018-02-28') f
   where right(f.gasto_id::text, 4) in ('f008', 'f009') or f.descripcion in ('peaje no cuenta', 'propia no cuenta') or f.monto in (5000, 300);
  select max(f.total_cantidad) into v_tot_anio from public.resumen_gastos_varios('2018-01-01', '2019-01-02') f;
  perform public._test_chk(c_caso, v_ajenos = 0 and v_tot_anio = 51,
    format('filas de otra categoría=%s | total del año=%s', v_ajenos, v_tot_anio));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '26.4 Descripción limpia y recortada: "  hola  " sale "hola"; 80 caracteres exactos no se marcan; 81 se cortan a 80 y se marcan; 80 con espacios alrededor salen sin ellos y sin marca; una de 2000 caracteres con un espacio adelante sale con 80 y marca; una corta no se marca';
  v_r text[];
begin
  select array_agg(x order by o) into v_r from (
    select 1 as o, f.descripcion || '|' || f.descripcion_truncada from public.resumen_gastos_varios('2018-02-24', '2018-02-24') f
    union all select 2, (f.descripcion = repeat('x', 80))::text || '|' || char_length(f.descripcion) || '|' || f.descripcion_truncada from public.resumen_gastos_varios('2018-02-25', '2018-02-25') f
    union all select 3, (f.descripcion = repeat('z', 80))::text || '|' || char_length(f.descripcion) || '|' || f.descripcion_truncada from public.resumen_gastos_varios('2018-02-26', '2018-02-26') f
    union all select 4, (f.descripcion = repeat('w', 80))::text || '|' || char_length(f.descripcion) || '|' || f.descripcion_truncada from public.resumen_gastos_varios('2018-02-27', '2018-02-27') f
    union all select 5, (f.descripcion = repeat('y', 80))::text || '|' || char_length(f.descripcion) || '|' || f.descripcion_truncada from public.resumen_gastos_varios('2018-02-12', '2018-02-12') f
    union all select 6, f.descripcion || '|' || f.descripcion_truncada from public.resumen_gastos_varios('2018-02-28', '2018-02-28') f
  ) t(o, x);
  perform public._test_chk(c_caso,
    v_r = array['hola|false', 'true|80|false', 'true|80|true', 'true|80|false', 'true|80|true', 'borde hasta|false'],
    format('%s', v_r));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '26.5 Descripción NULL, vacía, solo espacios y solo espacios/tabulación/saltos de línea: las 4 salen como filas (con su monto y su fecha) con descripcion NULL y sin marca de recorte, y cuentan en total_cantidad';
  v_r text[]; v_tot int;
begin
  select array_agg(right(f.gasto_id::text, 4) || ':' || coalesce(f.descripcion, 'NULL') || ':' || f.descripcion_truncada || ':' || f.monto order by f.ord), max(f.total_cantidad)
    into v_r, v_tot
    from public.resumen_gastos_varios('2018-02-20', '2018-02-23') with ordinality as f(gasto_id, fecha, descripcion, descripcion_truncada, monto, total_cantidad, ord);
  perform public._test_chk(c_caso,
    v_r = array['f013:NULL:false:28.00', 'f012:NULL:false:27.00', 'f011:NULL:false:26.00', 'f010:NULL:false:25.00'] and v_tot = 4,
    format('%s | total_cantidad=%s', v_r, v_tot));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '26.6 Tope de 30 filas con 35 gastos varios en octubre: 30 filas distintas, total_cantidad = 35 en todas, la primera es g28 (la de fecha más nueva) y la última g31; con todo el año (51 gastos, 366 días) también 30 filas y total 51';
  v_n int; v_dist int; v_min int; v_max int; v_primera text; v_ultima text; v_n2 int; v_t2 int;
begin
  select count(*), count(distinct f.gasto_id), min(f.total_cantidad), max(f.total_cantidad),
         (array_agg(f.descripcion order by f.ord))[1], (array_agg(f.descripcion order by f.ord))[30]
    into v_n, v_dist, v_min, v_max, v_primera, v_ultima
    from public.resumen_gastos_varios('2018-10-01', '2018-10-31') with ordinality as f(gasto_id, fecha, descripcion, descripcion_truncada, monto, total_cantidad, ord);
  select count(*), max(f.total_cantidad) into v_n2, v_t2 from public.resumen_gastos_varios('2018-01-01', '2019-01-02') f;
  perform public._test_chk(c_caso,
    v_n = 30 and v_dist = 30 and v_min = 35 and v_max = 35 and v_primera = 'g28' and v_ultima = 'g31' and v_n2 = 30 and v_t2 = 51,
    format('octubre: filas=%s distintas=%s total=%s..%s primera=%s última=%s | año: filas=%s total=%s', v_n, v_dist, v_min, v_max, v_primera, v_ultima, v_n2, v_t2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '26.7 Bordes de fechas inclusivos: un solo día trae los de ese día (31/1: f001; 1/3: f007; 28/2: f006; 1/2: f002; 10/2: f003, f004 y f005); el mes de febrero no trae f001 ni f007; un período sin gastos varios devuelve 0 filas';
  v_r text[]; v_feb int; v_fuera int; v_vacio int;
begin
  select array_agg(x order by o) into v_r from (
    select 1 as o, coalesce(string_agg(right(f.gasto_id::text, 4), ',' order by f.ord), '-') || '/' || coalesce(max(f.total_cantidad), 0)
      from public.resumen_gastos_varios('2018-01-31', '2018-01-31') with ordinality as f(gasto_id, fecha, descripcion, descripcion_truncada, monto, total_cantidad, ord)
    union all select 2, coalesce(string_agg(right(f.gasto_id::text, 4), ',' order by f.ord), '-') || '/' || coalesce(max(f.total_cantidad), 0)
      from public.resumen_gastos_varios('2018-03-01', '2018-03-01') with ordinality as f(gasto_id, fecha, descripcion, descripcion_truncada, monto, total_cantidad, ord)
    union all select 3, coalesce(string_agg(right(f.gasto_id::text, 4), ',' order by f.ord), '-') || '/' || coalesce(max(f.total_cantidad), 0)
      from public.resumen_gastos_varios('2018-02-28', '2018-02-28') with ordinality as f(gasto_id, fecha, descripcion, descripcion_truncada, monto, total_cantidad, ord)
    union all select 4, coalesce(string_agg(right(f.gasto_id::text, 4), ',' order by f.ord), '-') || '/' || coalesce(max(f.total_cantidad), 0)
      from public.resumen_gastos_varios('2018-02-01', '2018-02-01') with ordinality as f(gasto_id, fecha, descripcion, descripcion_truncada, monto, total_cantidad, ord)
    union all select 5, coalesce(string_agg(right(f.gasto_id::text, 4), ',' order by f.ord), '-') || '/' || coalesce(max(f.total_cantidad), 0)
      from public.resumen_gastos_varios('2018-02-10', '2018-02-10') with ordinality as f(gasto_id, fecha, descripcion, descripcion_truncada, monto, total_cantidad, ord)
  ) t(o, x);
  select count(*) into v_feb from public.resumen_gastos_varios('2018-02-01', '2018-02-28');
  select count(*) into v_fuera from public.resumen_gastos_varios('2018-02-01', '2018-02-28') f where right(f.gasto_id::text, 4) in ('f001', 'f007');
  select count(*) into v_vacio from public.resumen_gastos_varios('2018-04-01', '2018-04-30');
  perform public._test_chk(c_caso,
    v_r = array['f001/1', 'f007/1', 'f006/1', 'f002/1', 'f003,f004,f005/3'] and v_feb = 14 and v_fuera = 0 and v_vacio = 0,
    format('%s | febrero=%s fuera del mes=%s | abril=%s', v_r, v_feb, v_fuera, v_vacio));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '26.8 A no ve nada de B: en febrero y en todo el año ninguna descripción de B (B uno, B dos, B tres, B peaje) ni sus ids (f101 a f104)';
  v_b int;
begin
  select count(*) into v_b from public.resumen_gastos_varios('2018-01-01', '2019-01-02') f
   where f.descripcion like 'B %' or right(f.gasto_id::text, 4) in ('f101', 'f102', 'f103', 'f104');
  perform public._test_chk(c_caso, v_b = 0, format('filas de B vistas por A=%s', v_b));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '26.9 Período inválido: NULL, desde > hasta e infinitos (en las 5 combinaciones, también -infinity con infinity) dan 22023 con el texto fijo de hacen falta desde y hasta; 367 días da 22023 con el texto de los 366 días; 366 días y desde = hasta se aceptan';
  v_a constant text := '22023||Período inválido: hacen falta desde y hasta, con desde <= hasta';
  v_b constant text := '22023||Período inválido: no puede superar 366 días';
  v_r text[];
begin
  v_r := array[
    public._test_sqlstate($q$select * from public.resumen_gastos_varios(null, null)$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios(null, '2018-02-28')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios('2018-02-01', null)$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios('2018-02-10', '2018-02-01')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios('-infinity', '2018-02-28')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios('2018-02-01', 'infinity')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios('-infinity', 'infinity')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios('infinity', 'infinity')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios('infinity', '2018-02-28')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios('2018-01-01', '2019-01-03')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios('2018-01-01', '2019-01-02')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios('2018-02-10', '2018-02-10')$q$)];
  perform public._test_chk(c_caso,
    v_r = array[v_a, v_a, v_a, v_a, v_a, v_a, v_a, v_a, v_a, v_b, 'OK', 'OK'], format('%s', v_r));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- B (admin): ve solo lo suyo.
select set_config('request.jwt.claims', '{"sub":"26000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  c_caso constant text := '26.10 Aislamiento: B ve exactamente sus 3 gastos varios de febrero (B tres, B dos, B uno; el peaje no) con total_cantidad 3 y ninguna fila de A; en octubre, cuando A tiene 35 y B ninguno, 0 filas';
  v_r text; v_n int; v_tot int; v_oct int; v_a int;
begin
  select string_agg(f.descripcion, ',' order by f.ord), count(*), max(f.total_cantidad)
    into v_r, v_n, v_tot
    from public.resumen_gastos_varios('2018-02-01', '2018-02-28') with ordinality as f(gasto_id, fecha, descripcion, descripcion_truncada, monto, total_cantidad, ord);
  select count(*) into v_oct from public.resumen_gastos_varios('2018-10-01', '2018-10-31');
  select count(*) into v_a from public.resumen_gastos_varios('2018-01-01', '2019-01-02') f
   where right(f.gasto_id::text, 4) not in ('f101', 'f102', 'f103');
  perform public._test_chk(c_caso,
    v_r = 'B tres,B dos,B uno' and v_n = 3 and v_tot = 3 and v_oct = 0 and v_a = 0,
    format('febrero=%s filas=%s total=%s | octubre=%s filas | filas que no son de B=%s', v_r, v_n, v_tot, v_oct, v_a));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- Sin cuenta: el usuario e1 no pertenece a ninguna, y una sesión authenticated sin sub tampoco.
select set_config('request.jwt.claims', '{"sub":"26000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
set local role authenticated;

do $$
declare
  c_caso constant text := '26.11 Sin cuenta: un usuario sin miembro y una sesión authenticated sin sub reciben 42501 "No perteneces a ningún transportista", antes de validar las fechas (incluso con fechas inválidas)';
  v_e constant text := '42501||No perteneces a ningún transportista';
  v_r text[];
begin
  v_r := array[
    public._test_sqlstate($q$select * from public.resumen_gastos_varios('2018-02-01', '2018-02-28')$q$),
    public._test_sqlstate($q$select * from public.resumen_gastos_varios(null, null)$q$)];
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  v_r := v_r || public._test_sqlstate($q$select * from public.resumen_gastos_varios('2018-02-01', '2018-02-28')$q$);
  perform public._test_chk(c_caso, v_r = array[v_e, v_e, v_e], format('%s', v_r));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;

-- anon: 42501 por permiso sobre la función misma (el mensaje la nombra), no el 42501 de adentro.
select set_config('request.jwt.claims', '', true);
set local role anon;

do $$
declare c_caso constant text := '26.12 anon no puede ejecutar resumen_gastos_varios: 42501 por permiso sobre la función misma (el mensaje la nombra), no el 42501 de adentro'; v_s text; v_m text;
begin
  begin
    perform * from public.resumen_gastos_varios('2018-02-01', '2018-02-28');
    v_s := 'OK'; v_m := '';
  exception when others then
    get stacked diagnostics v_s = returned_sqlstate, v_m = message_text;
  end;
  perform public._test_chk(c_caso, v_s = '42501' and position('resumen_gastos_varios' in v_m) > 0, format('%s | %s', v_s, v_m));
end
$$;

reset role;

-- Como postgres CON el JWT de cada cuenta: RLS salteada (postgres es el dueño de las tablas). El filtro explícito por
-- get_mi_transportista_id() tiene que dar exactamente lo mismo que con RLS. Además, el nombre de la categoría global se
-- compara sin distinguir mayúsculas: se renombra a propósito y se restaura.
select set_config('request.jwt.claims', '{"sub":"26000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);

do $$
declare
  c_caso constant text := '26.13 Con RLS salteada (postgres con el JWT de A) la función devuelve solo lo de A (14 en febrero, ninguno de B); y la categoría global se reconoce sin distinguir mayúsculas: con su nombre cambiado a GASTOS VARIOS y a gastos varios sigue dando los mismos 14, y la categoría propia de A sigue sin contar';
  v_orig text; v_n int; v_b int; v_may int; v_min int; v_propia int; v_nom text;
begin
  select count(*), count(*) filter (where f.descripcion like 'B %' or right(f.gasto_id::text, 4) like 'f1__') into v_n, v_b
    from public.resumen_gastos_varios('2018-02-01', '2018-02-28') f;
  select nombre into strict v_orig from public.categorias_gasto where transportista_id is null and lower(nombre) = 'gastos varios';
  update public.categorias_gasto set nombre = 'GASTOS VARIOS' where transportista_id is null and lower(nombre) = 'gastos varios';
  select count(*) into v_may from public.resumen_gastos_varios('2018-02-01', '2018-02-28');
  update public.categorias_gasto set nombre = 'gastos varios' where transportista_id is null and lower(nombre) = 'gastos varios';
  select count(*) into v_min from public.resumen_gastos_varios('2018-02-01', '2018-02-28');
  update public.categorias_gasto set nombre = v_orig where transportista_id is null and lower(nombre) = 'gastos varios';
  select count(*) into v_propia from public.resumen_gastos_varios('2018-02-01', '2018-02-28') f where right(f.gasto_id::text, 4) = 'f009';
  select nombre into v_nom from public.categorias_gasto where transportista_id is null and lower(nombre) = 'gastos varios';
  perform public._test_chk(c_caso,
    v_n = 14 and v_b = 0 and v_may = 14 and v_min = 14 and v_propia = 0 and v_nom = v_orig,
    format('sin RLS: filas=%s de B=%s | nombre en mayúsculas=%s en minúsculas=%s | de la categoría propia=%s | nombre restaurado=%s', v_n, v_b, v_may, v_min, v_propia, v_nom = v_orig));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

select set_config('request.jwt.claims', '', true);

do $$
declare
  c_caso constant text := '26.14 La función no escribe nada: después de todos los casos anteriores, los gastos de A y de B son idénticos a los cargados en el setup (huella igual) y la categoría global "Gastos varios" sigue con su nombre';
  v_huella text; v_cats int;
begin
  select md5(coalesce(string_agg(to_jsonb(g)::text, '|' order by g.id), '')) into v_huella
    from public.gastos g where g.transportista_id in ('26000000-0000-4000-8000-0000000000a0', '26000000-0000-4000-8000-0000000000b0');
  select count(*) into v_cats from public.categorias_gasto where transportista_id is null and nombre = 'Gastos varios';
  perform public._test_chk(c_caso, v_huella = public._test_get('s26_huella') and v_cats = 1,
    format('huella igual=%s | categoría global con su nombre=%s', v_huella = public._test_get('s26_huella'), v_cats));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------
-- 27) Gastos: sumar varios gastos a un viaje, vincular_gastos_a_viaje (migración 019)
-- ---------------------------------------------------------------------
-- Requiere 019_vincular_gastos_a_viaje.sql aplicada. Prueba la función
-- vincular_gastos_a_viaje(p_viaje_id, p_gasto_ids): los cinco resultados
-- (vinculado, ya_estaba, en_otro_viaje, camion_distinto y no_encontrado), un lote
-- mixto, la normalización de la lista (ids repetidos y NULL, en el orden
-- recibido), el tope de 100, los rechazos (sin cuenta 42501; viaje nulo, lista
-- nula, vacía o de más de 100 en 22023; viaje inexistente o ajeno en P0002, con
-- la misma respuesta), que un gasto de otra cuenta responde igual que uno
-- inexistente, que NO mueve un gasto de otro viaje, la regla de camión de la 010
-- en todos sus bordes (gasto o viaje sin camión, camión archivado), la
-- idempotencia, que escribe solo viaje_id, anon sin EXECUTE, la atomicidad (un
-- trigger de prueba que levanta PT402 en el UPDATE de un gasto aborta TODA la
-- llamada sin cambios parciales: es lo que haría un futuro trigger de cobro), las
-- cuentas aisladas aun con RLS salteada, los locks tomados, el efecto en las
-- funciones del Resumen (cambian la ganancia del viaje y el grupo por camión;
-- ningún total por fecha) y las dos consultas comunes de la pantalla (candidatos y
-- «quitar del viaje») con los permisos y la RLS que ya hay. Casos 27.0 a 27.24.
--
-- Datos propios con uuid fijos (27000000-0000-4000-8000-...) y fechas de 2020
-- (lejos de current_date): cuatro cuentas con su usuario admin y un usuario sin
-- cuenta (e1). La parte final de cada id es la etiqueta que muestran los casos
-- (p. ej. f301). Todo el resto de la base se ignora: ningún caso supone tablas
-- vacías ni totales, así que se puede repetir en la base real.
--   A (a0, usuario a1): camiones X ca01, W ca02 e Y ca03 (se archiva al final del
--     setup); viajes V1 da01 (camión X, ingreso 10000), V2 da02 (W), V3 da03
--     (sin camión), V4 da04 (X), V5 da05 (Y, archivado), V6 da06 (sin camión),
--     V7 da07 (X), V8 da08 (X) y V10 da0a (X); 230 gastos: 224 sueltos y 6 en
--     viaje (f401 en V1; f501, f502, f905 y ab01 en V2; f904 en V8). Entre
--     ellos, los de cada caso (f301 a f303, f601, f602, f701 a f704, f901 a f906,
--     a101 a a103, 1901 a 1903, 2001 a 2003, ab01 y ab02), 100 sueltos para el
--     tope (ids 03e9 a 044c) y 101 sueltos para el rechazo (04b1 a 0515).
--   B (b0, usuario b1): camión cb01, viaje db01 y dos gastos: fb01 (suelto) y
--     fb02 (en db01).
--   R (c0, usuario c1): para el efecto en el Resumen. Camión cc01 y el viaje
--     dc01 (10/5, camión cc01, ingreso 10000), con los gastos e001 a e004.
--   D (d0, usuario d1): para los candidatos y «quitar del viaje». Camión cd01,
--     viajes dd01 (15/7) y dd02 (16/7), y los gastos d001 a d008.
-- Todos los gastos del setup tienen created_at y updated_at del 1/2/2020: así se
-- ve qué filas tocó la función (los triggers ponen updated_at = now()). Los
-- helpers _test_s27_* de abajo se caen con el ROLLBACK final. El caso 27.18 crea
-- un trigger de prueba en gastos (trg_90_s27_cobro) y lo borra él mismo; el 27.24
-- comprueba que no quede. Sin la 019, 22 casos fallan solos sin cortar el script
-- (27.0, 27.22 y 27.24 pasan igual: no usan la función).
-- La carrera real entre dos transacciones (esperas de FOR SHARE y FOR UPDATE) no
-- se puede reproducir en un script de una sola conexión: 27.2 comprueba el código
-- y 27.20 que los locks estén tomados.

select set_config('request.jwt.claims', '', true);
reset role;

-- Helpers de la sección. Id de un gasto, viaje, etc. a partir de su etiqueta.
create or replace function public._test_s27_id(p_sufijo text)
returns uuid language sql immutable as $$
  select ('27000000-0000-4000-8000-' || lpad(p_sufijo, 12, '0'))::uuid
$$;

-- Lista de ids a partir de etiquetas (un NULL queda NULL).
create or replace function public._test_s27_ids(variadic p_sufijos text[])
returns uuid[] language sql immutable as $$
  select array_agg(case when t.s is null then null else public._test_s27_id(t.s) end order by t.o)
    from unnest(p_sufijos) with ordinality as t(s, o)
$$;

-- Llama a la función y devuelve 'etiqueta=resultado,...' en el orden devuelto, o
-- 'SQLSTATE|mensaje' si falla. SECURITY INVOKER: corre con el rol de la sesión. El
-- savepoint del EXCEPTION deshace lo que haya escrito una llamada que falla.
create or replace function public._test_s27_vincular(p_viaje uuid, p_ids uuid[])
returns text language plpgsql as $$
declare v_r text; v_state text; v_msg text;
begin
  select string_agg(coalesce(right(f.gasto_id::text, 4), 'NULL') || '=' || coalesce(f.resultado, 'NULL'), ',' order by f.ord)
    into v_r
    from public.vincular_gastos_a_viaje(p_viaje, p_ids) with ordinality as f(gasto_id, resultado, ord);
  return v_r;
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  return v_state || '|' || v_msg;
end;
$$;

-- A qué viaje (etiqueta de 4 caracteres; '-' = ninguno; 'x' = el gasto no existe) y a qué camión
-- pertenece un gasto, y la fila entera como texto. Se llaman como postgres, sin RLS.
create or replace function public._test_s27_viaje_de(p_sufijo text)
returns text language sql stable as $$
  select coalesce((select coalesce(right(g.viaje_id::text, 4), '-') from public.gastos g where g.id = public._test_s27_id(p_sufijo)), 'x')
$$;

create or replace function public._test_s27_camion_de(p_sufijo text)
returns text language sql stable as $$
  select coalesce((select coalesce(right(g.camion_id::text, 4), '-') from public.gastos g where g.id = public._test_s27_id(p_sufijo)), 'x')
$$;

create or replace function public._test_s27_fila(p_sufijo text)
returns text language sql stable as $$
  select (select to_jsonb(g)::text from public.gastos g where g.id = public._test_s27_id(p_sufijo))
$$;

-- Los números del Resumen de la cuenta R (mayo de 2020) en cuatro textos, para compararlos antes y después.
create or replace function public._test_s27_resumen_r()
returns jsonb language plpgsql as $$
declare v_g text; v_v text; v_m text; v_c text;
begin
  select string_agg(s.k, ' ' order by s.k collate "C") into v_g from (
    select f.grupo || '/' || coalesce(f.nombre, f.clave, '-') || '/' || f.cantidad || '/' || f.monto as k
      from public.resumen_gastos('2020-05-01', '2020-05-31') f) s;
  select string_agg(right(f.viaje_id::text, 4) || '/' || f.gastos_cantidad || '/' || f.gastos_monto || '/' || coalesce(f.ganancia::text, '-'), ' ' order by f.viaje_id)
    into v_v from public.resumen_viajes('2020-05-01', '2020-05-31') f;
  select string_agg(f.mes || '/' || f.gastos_cantidad || '/' || f.gastos_monto || '/' || f.combustible_cargas || '/' || f.combustible_litros
                    || '/' || f.viajes_ingreso || '/' || coalesce(f.resultado::text, '-'), ' ')
    into v_m from public.resumen_mensual('2020-05-01', 1) f;
  select string_agg(f.patente || '/' || f.cargas || '/' || f.litros || '/' || f.monto, ' ' order by f.patente)
    into v_c from public.resumen_combustible('2020-05-01', '2020-05-31') f;
  return jsonb_build_object('gastos', v_g, 'viajes', v_v, 'mensual', v_m, 'combustible', v_c);
end;
$$;

-- Como postgres, sin JWT (contexto de confianza de la 002: inserta con los transportista_id, id, created_at y
-- updated_at que manda). Un solo bloque: si algo falla, no queda nada y 27.0 lo informa.
do $$
declare
  v_pe uuid; v_co uuid;
  c_ts constant timestamptz := '2020-02-01 10:00:00+00';
  a0 constant uuid := '27000000-0000-4000-8000-0000000000a0';
  b0 constant uuid := '27000000-0000-4000-8000-0000000000b0';
  c0 constant uuid := '27000000-0000-4000-8000-0000000000c0';
  d0 constant uuid := '27000000-0000-4000-8000-0000000000d0';
begin
  select id into strict v_pe from public.categorias_gasto where transportista_id is null and lower(nombre) = 'peajes';
  select id into strict v_co from public.categorias_gasto where transportista_id is null and lower(nombre) = 'combustible';

  insert into auth.users (instance_id, id, aud, role, email) values
    ('00000000-0000-0000-0000-000000000000', '27000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 's27-a1@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '27000000-0000-4000-8000-0000000000b1', 'authenticated', 'authenticated', 's27-b1@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '27000000-0000-4000-8000-0000000000c1', 'authenticated', 'authenticated', 's27-c1@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '27000000-0000-4000-8000-0000000000d1', 'authenticated', 'authenticated', 's27-d1@test.elan'),
    ('00000000-0000-0000-0000-000000000000', '27000000-0000-4000-8000-0000000000e1', 'authenticated', 'authenticated', 's27-e1@test.elan');
  insert into public.transportistas (id, nombre) values (a0, 'S27 A'), (b0, 'S27 B'), (c0, 'S27 R'), (d0, 'S27 D');
  insert into public.miembros (user_id, transportista_id, rol) values
    ('27000000-0000-4000-8000-0000000000a1', a0, 'admin'), ('27000000-0000-4000-8000-0000000000b1', b0, 'admin'),
    ('27000000-0000-4000-8000-0000000000c1', c0, 'admin'), ('27000000-0000-4000-8000-0000000000d1', d0, 'admin');

  insert into public.camiones (id, transportista_id, patente) values
    (public._test_s27_id('ca01'), a0, 'S27X'), (public._test_s27_id('ca02'), a0, 'S27W'), (public._test_s27_id('ca03'), a0, 'S27Y'),
    (public._test_s27_id('cb01'), b0, 'S27B'), (public._test_s27_id('cc01'), c0, 'S27R'), (public._test_s27_id('cd01'), d0, 'S27D');

  -- Con 3 camiones activos en A, un viaje sin camión no recibe uno por defecto (la 010 lo hace solo con exactamente uno).
  insert into public.viajes (id, transportista_id, fecha, origen, destino, camion_id, ingreso, created_at, updated_at)
  select public._test_s27_id(x.k), x.t, x.fecha::date, 'O ' || x.k, 'D ' || x.k,
         case when x.camion is null then null else public._test_s27_id(x.camion) end, x.ingreso, c_ts, c_ts
    from (values
      ('da01', a0, '2020-03-10', 'ca01', 10000.00), ('da02', a0, '2020-03-12', 'ca02', null), ('da03', a0, '2020-03-15', null, null),
      ('da04', a0, '2020-03-16', 'ca01', null), ('da05', a0, '2020-03-17', 'ca03', null), ('da06', a0, '2020-03-18', null, null),
      ('da07', a0, '2020-03-19', 'ca01', null), ('da08', a0, '2020-03-20', 'ca01', null), ('da0a', a0, '2020-03-21', 'ca01', null),
      ('db01', b0, '2020-03-11', 'cb01', null), ('dc01', c0, '2020-05-10', 'cc01', 10000.00),
      ('dd01', d0, '2020-07-15', 'cd01', null), ('dd02', d0, '2020-07-16', 'cd01', null)
    ) as x(k, t, fecha, camion, ingreso);

  -- A: gastos de peajes (etiqueta, monto, fecha, descripción, método, viaje, camión).
  insert into public.gastos (id, transportista_id, categoria_id, monto, fecha, descripcion, metodo_pago, viaje_id, camion_id, created_at, updated_at)
  select public._test_s27_id(x.k), a0, v_pe, x.monto, x.fecha::date, x.descr, x.metodo::public.metodo_pago,
         case when x.viaje is null then null else public._test_s27_id(x.viaje) end,
         case when x.camion is null then null else public._test_s27_id(x.camion) end, c_ts, c_ts
    from (values
      ('f302', 2000.00, '2020-03-02', 'Peaje f302', 'transferencia', null, 'ca01'),
      ('f401',  500.00, '2020-03-04', null, 'efectivo', 'da01', null),
      ('f501',  700.00, '2020-03-05', null, null, 'da02', null),
      ('f502',  800.00, '2020-03-06', null, 'efectivo', 'da02', 'ca02'),
      ('f601',  900.00, '2020-03-07', null, null, null, 'ca02'),
      ('f602',  100.00, '2020-03-08', null, null, null, 'ca01'),
      ('f701',  110.00, '2020-03-09', null, null, null, 'ca01'),
      ('f702',  120.00, '2020-03-10', null, null, null, 'ca03'),
      ('f703',  130.00, '2020-03-11', null, null, null, 'ca01'),
      ('f704',  140.00, '2020-03-12', null, null, null, null),
      ('f901',  100.00, '2020-03-13', null, null, null, null),
      ('f902',  200.00, '2020-03-14', null, null, null, 'ca01'),
      ('f903',  300.00, '2020-03-15', null, null, null, 'ca02'),
      ('f904',  400.00, '2020-03-16', null, null, 'da08', null),
      ('f905',  500.00, '2020-03-17', null, null, 'da02', null),
      ('f906',  600.00, '2020-03-18', null, null, null, null),
      ('a101',   11.00, '2020-03-19', null, null, null, null),
      ('a102',   12.00, '2020-03-19', null, null, null, null),
      ('a103',   13.00, '2020-03-19', null, null, null, null),
      ('1901',   21.00, '2020-03-20', null, null, null, 'ca01'),
      ('1902',   22.00, '2020-03-20', null, null, null, null),
      ('1903',   23.00, '2020-03-20', null, null, null, 'ca01'),
      ('2001',   31.00, '2020-03-21', null, null, null, 'ca01'),
      ('2002',   32.00, '2020-03-21', null, null, null, null),
      ('2003',   33.00, '2020-03-21', null, null, null, null),
      ('ab01',   41.00, '2020-03-22', null, null, 'da02', null),
      ('ab02',   42.00, '2020-03-22', null, null, null, 'ca02')
    ) as x(k, monto, fecha, descr, metodo, viaje, camion);
  -- f301: con client_ref (para ver que se conserva). f303: un combustible completo (litros, odómetro y tanque lleno).
  insert into public.gastos (id, transportista_id, categoria_id, monto, fecha, descripcion, metodo_pago, client_ref, created_at, updated_at) values
    (public._test_s27_id('f301'), a0, v_pe, 1000.00, '2020-03-01', 'Peaje autopista f301', 'efectivo',
     '27000000-0000-4000-8000-00000000c301', c_ts, c_ts);
  insert into public.gastos (id, transportista_id, categoria_id, monto, fecha, descripcion, metodo_pago, camion_id,
                             litros, precio_por_litro, km_odometro, tanque_lleno, created_at, updated_at) values
    (public._test_s27_id('f303'), a0, v_co, 3000.00, '2020-03-03', 'Carga f303', 'tarjeta_debito', public._test_s27_id('ca01'),
     30, 100.00, 1000.0, true, c_ts, c_ts);
  -- A: 100 sueltos para el tope (03e9 a 044c) y 101 para el rechazo (04b1 a 0515).
  insert into public.gastos (id, transportista_id, categoria_id, monto, fecha, created_at, updated_at)
  select public._test_s27_id(lpad(to_hex(1000 + i), 4, '0')), a0, v_pe, 1, date '2020-04-01', c_ts, c_ts
    from generate_series(1, 100) as i;
  insert into public.gastos (id, transportista_id, categoria_id, monto, fecha, created_at, updated_at)
  select public._test_s27_id(lpad(to_hex(1200 + i), 4, '0')), a0, v_pe, 1, date '2020-04-02', c_ts, c_ts
    from generate_series(1, 101) as i;

  -- B.
  insert into public.gastos (id, transportista_id, categoria_id, monto, fecha, viaje_id, created_at, updated_at) values
    (public._test_s27_id('fb01'), b0, v_pe, 300.00, '2020-03-09', null, c_ts, c_ts),
    (public._test_s27_id('fb02'), b0, v_pe, 310.00, '2020-03-10', public._test_s27_id('db01'), c_ts, c_ts);

  -- R: mayo de 2020. e001 sin camión, e002 y e003 del camión del viaje, e004 ya en el viaje (sin camión).
  insert into public.gastos (id, transportista_id, categoria_id, monto, fecha, metodo_pago, viaje_id, camion_id, litros, precio_por_litro, created_at, updated_at)
  select public._test_s27_id(x.k), c0, case when x.litros is null then v_pe else v_co end, x.monto, x.fecha::date, x.metodo::public.metodo_pago,
         case when x.viaje is null then null else public._test_s27_id(x.viaje) end,
         case when x.camion is null then null else public._test_s27_id(x.camion) end, x.litros, x.ppl, c_ts, c_ts
    from (values
      ('e001', 1000.00, '2020-05-02', 'efectivo', null, null, null::numeric, null::numeric),
      ('e002', 2000.00, '2020-05-03', 'transferencia', null, 'cc01', null, null),
      ('e003', 3000.00, '2020-05-04', 'tarjeta_debito', null, 'cc01', 30, 100.00),
      ('e004',  500.00, '2020-05-05', 'efectivo', 'dc01', null, null, null)
    ) as x(k, monto, fecha, metodo, viaje, camion, litros, ppl);

  -- D: siete sueltos a distintas distancias del 15/7 y uno ya en otro viaje.
  insert into public.gastos (id, transportista_id, categoria_id, monto, fecha, viaje_id, created_at, updated_at)
  select public._test_s27_id(x.k), d0, v_pe, x.monto, x.fecha::date, case when x.viaje is null then null else public._test_s27_id(x.viaje) end, c_ts, c_ts
    from (values
      ('d001', 10, '2020-07-15', null), ('d002', 20, '2020-07-17', null), ('d003', 30, '2020-07-13', null), ('d004', 40, '2020-07-20', null),
      ('d005', 50, '2020-07-01', null), ('d006', 60, '2020-08-31', null), ('d007', 70, '2019-12-01', null), ('d008', 80, '2020-07-15', 'dd02')
    ) as x(k, monto, fecha, viaje);

  -- El camión Y de A se archiva con sus viajes y gastos ya cargados (estado válido: la 010 solo rechaza ELEGIRLO).
  update public.camiones set activa = false where id = public._test_s27_id('ca03');

  perform public._test_set('s27_huella_b', (select md5(coalesce(string_agg(to_jsonb(g)::text, '|' order by g.id), ''))
    from public.gastos g where g.transportista_id = b0));
  perform public._test_set('s27_huella_vc', (select md5(string_agg(x, '|' order by x)) from (
    select to_jsonb(v)::text as x from public.viajes v where v.transportista_id in (a0, b0, c0, d0)
    union all select to_jsonb(c)::text from public.camiones c where c.transportista_id in (a0, b0, c0, d0)) s));
exception when others then
  perform public._test_set('s27_error_setup', sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.0 setup: cuatro cuentas con sus datos (A: 3 camiones con Y archivado, 9 viajes y 230 gastos, 224 sin viaje; B: 1 camión, 1 viaje y 2 gastos, 1 sin viaje; R: 1 camión, 1 viaje y 4 gastos, 3 sin viaje; D: 1 camión, 2 viajes y 8 gastos, 7 sin viaje) y un usuario sin cuenta';
  a0 constant uuid := '27000000-0000-4000-8000-0000000000a0';
  b0 constant uuid := '27000000-0000-4000-8000-0000000000b0';
  c0 constant uuid := '27000000-0000-4000-8000-0000000000c0';
  d0 constant uuid := '27000000-0000-4000-8000-0000000000d0';
  v_r text; v_sin int; v_mi int;
begin
  select format('A:%s/%s/%s/%s/%s B:%s/%s/%s/%s R:%s/%s/%s/%s D:%s/%s/%s/%s',
           (select count(*) from public.camiones where transportista_id = a0),
           (select count(*) from public.camiones where transportista_id = a0 and not activa),
           (select count(*) from public.viajes where transportista_id = a0),
           (select count(*) from public.gastos where transportista_id = a0),
           (select count(*) from public.gastos where transportista_id = a0 and viaje_id is null),
           (select count(*) from public.camiones where transportista_id = b0),
           (select count(*) from public.viajes where transportista_id = b0),
           (select count(*) from public.gastos where transportista_id = b0),
           (select count(*) from public.gastos where transportista_id = b0 and viaje_id is null),
           (select count(*) from public.camiones where transportista_id = c0),
           (select count(*) from public.viajes where transportista_id = c0),
           (select count(*) from public.gastos where transportista_id = c0),
           (select count(*) from public.gastos where transportista_id = c0 and viaje_id is null),
           (select count(*) from public.camiones where transportista_id = d0),
           (select count(*) from public.viajes where transportista_id = d0),
           (select count(*) from public.gastos where transportista_id = d0),
           (select count(*) from public.gastos where transportista_id = d0 and viaje_id is null)) into v_r;
  select count(*) into v_mi from public.miembros where transportista_id in (a0, b0, c0, d0);
  select count(*) into v_sin from auth.users u
   where u.id = '27000000-0000-4000-8000-0000000000e1' and not exists (select 1 from public.miembros m where m.user_id = u.id);
  perform public._test_chk(c_caso,
    public._test_get('s27_error_setup') is null
      and v_r = 'A:3/1/9/230/224 B:1/1/2/1 R:1/1/4/3 D:1/2/8/7' and v_mi = 4 and v_sin = 1,
    format('error=%s | %s | miembros=%s usuario sin cuenta=%s', public._test_get('s27_error_setup'), v_r, v_mi, v_sin));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.1 Migración 019: vincular_gastos_a_viaje existe sin sobrecargas, con sus parámetros (p_viaje_id uuid, p_gasto_ids uuid[]) y columnas exactas (gasto_id, resultado), VOLATILE, SECURITY INVOKER, no STRICT (los NULL llegan a la función y se rechazan con 22023), search_path fijo, con comentario, y EXECUTE para authenticated, no para anon ni public (service_role conserva el EXECUTE por defecto de la plataforma, que no importa: sin sub en el JWT recibe 42501)';
  v_n int; v_p record;
begin
  select count(*) into v_n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'vincular_gastos_a_viaje';
  select p.prosecdef, p.provolatile::text as vol, p.proisstrict as estricta, p.proretset as conjunto,
         coalesce(p.proconfig::text like '%search_path=public%', false) as path,
         obj_description(p.oid, 'pg_proc') is not null as com,
         has_function_privilege('authenticated', p.oid, 'execute') as auth,
         has_function_privilege('anon', p.oid, 'execute') as anon,
         has_function_privilege('public', p.oid, 'execute') as pub,
         pg_get_function_identity_arguments(p.oid) as args,
         (select array_agg(a.n order by a.o) from unnest(p.proargnames, p.proargmodes::text[]) with ordinality as a(n, m, o) where a.m = 't') as sal,
         pg_get_function_result(p.oid) as res
    into v_p
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'vincular_gastos_a_viaje';
  perform public._test_chk(c_caso,
    v_n = 1 and v_p.prosecdef is false and v_p.vol = 'v' and v_p.estricta is false and v_p.conjunto and v_p.path and v_p.com
      and v_p.auth and v_p.anon is false and v_p.pub is false
      and v_p.args = 'p_viaje_id uuid, p_gasto_ids uuid[]'
      and v_p.sal = array['gasto_id', 'resultado']
      and v_p.res = 'TABLE(gasto_id uuid, resultado text)',
    format('n=%s definer=%s vol=%s estricta=%s conjunto=%s path=%s com=%s EXECUTE auth/anon/public=%s/%s/%s args=%s sal=%s res=%s',
      v_n, v_p.prosecdef, v_p.vol, v_p.estricta, v_p.conjunto, v_p.path, v_p.com, v_p.auth, v_p.anon, v_p.pub, v_p.args, v_p.sal, v_p.res));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.2 Código: la función bloquea primero el viaje (FOR SHARE, en una sentencia propia anterior a la que escribe) y después los gastos pedidos por id (ORDER BY id FOR UPDATE a secas, sin SKIP LOCKED ni NOWAIT: espera, no saltea ni falla) antes de actualizar, y no atrapa excepciones (un error de un trigger o de una restricción se propaga y no deja nada a medias). La espera entre dos transacciones no se puede probar en un script de una sola: se comprueba el código (y en 27.20 que los locks estén tomados)';
  v_src text; v_viaje int; v_ret int; v_gastos int; v_upd int; v_atrapa boolean;
begin
  select regexp_replace(prosrc, '\s+', ' ', 'g') into v_src from pg_proc where oid = 'public.vincular_gastos_a_viaje(uuid, uuid[])'::regprocedure;
  v_viaje := regexp_instr(v_src, 'from public\.viajes vi where [^;]* for share;');
  v_ret := position('return query' in v_src);
  -- El ")" final fija que el FOR UPDATE termine ahí: con SKIP LOCKED (saltearía en silencio los gastos bloqueados y
  -- los informaría como no_encontrado) o NOWAIT (fallaría con 55P03 en vez de esperar) el patrón ya no coincide.
  v_gastos := regexp_instr(v_src, 'order by g\.id for update \)');
  v_upd := regexp_instr(v_src, 'update public\.gastos gu set viaje_id = p_viaje_id');
  v_atrapa := v_src ~* 'exception when';
  perform public._test_chk(c_caso,
    v_viaje > 0 and v_ret > v_viaje and v_gastos > v_ret and v_upd > v_gastos and not v_atrapa,
    format('posiciones: FOR SHARE del viaje=%s, return query=%s, ORDER BY id FOR UPDATE=%s, UPDATE=%s | atrapa excepciones=%s', v_viaje, v_ret, v_gastos, v_upd, v_atrapa));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.3 vinculado: tres gastos sueltos (un peaje sin camión, un peaje del camión X y un combustible del camión X con litros, odómetro y tanque lleno) se suman a V1 (camión X): 3 filas vinculado en el orden recibido, los 3 quedan en V1 con updated_at nuevo, y ninguno cambia de camión (el que no tenía sigue sin camión)';
  v_viaje constant uuid := public._test_s27_id('da01');
  v_r text; v_viajes text[]; v_camiones text[]; v_nuevos int;
begin
  perform public._test_set('s27_pre_g3', (select jsonb_agg(to_jsonb(g) order by g.id)::text from public.gastos g
    where g.id in (public._test_s27_id('f301'), public._test_s27_id('f302'), public._test_s27_id('f303'))));
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := public._test_s27_vincular(v_viaje, public._test_s27_ids('f301', 'f302', 'f303'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  v_viajes := array[public._test_s27_viaje_de('f301'), public._test_s27_viaje_de('f302'), public._test_s27_viaje_de('f303')];
  v_camiones := array[public._test_s27_camion_de('f301'), public._test_s27_camion_de('f302'), public._test_s27_camion_de('f303')];
  select count(*) into v_nuevos from public.gastos g
   where g.id in (public._test_s27_id('f301'), public._test_s27_id('f302'), public._test_s27_id('f303')) and g.updated_at = now();
  perform public._test_chk(c_caso,
    v_r = 'f301=vinculado,f302=vinculado,f303=vinculado' and v_viajes = array['da01', 'da01', 'da01']
      and v_camiones = array['-', 'ca01', 'ca01'] and v_nuevos = 3,
    format('%s | viaje=%s camión=%s | con updated_at nuevo=%s', v_r, v_viajes, v_camiones, v_nuevos));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.4 ya_estaba: f401, que ya estaba en V1, devuelve ya_estaba y no se toca (la fila queda idéntica, también updated_at) y sigue en V1';
  v_antes text; v_despues text; v_r text;
begin
  v_antes := public._test_s27_fila('f401');
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := public._test_s27_vincular(public._test_s27_id('da01'), public._test_s27_ids('f401'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  v_despues := public._test_s27_fila('f401');
  perform public._test_chk(c_caso,
    v_r = 'f401=ya_estaba' and v_despues = v_antes and public._test_s27_viaje_de('f401') = 'da01',
    format('%s | fila igual=%s viaje=%s', v_r, v_despues = v_antes, public._test_s27_viaje_de('f401')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.5 en_otro_viaje, no se mueve: f501 y f502 están en V2 (f502 además es de otro camión que V1); pedirlos para V1 devuelve en_otro_viaje para los dos (gana sobre camion_distinto), quedan en V2 con la fila idéntica, y V1 y V2 conservan sus gastos (4 y 4)';
  v_antes text[]; v_despues text[]; v_r text; v_v1 int; v_v2 int;
begin
  v_antes := array[public._test_s27_fila('f501'), public._test_s27_fila('f502')];
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := public._test_s27_vincular(public._test_s27_id('da01'), public._test_s27_ids('f501', 'f502'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  v_despues := array[public._test_s27_fila('f501'), public._test_s27_fila('f502')];
  select count(*) into v_v1 from public.gastos where viaje_id = public._test_s27_id('da01');
  select count(*) into v_v2 from public.gastos where viaje_id = public._test_s27_id('da02');
  perform public._test_chk(c_caso,
    v_r = 'f501=en_otro_viaje,f502=en_otro_viaje' and v_despues = v_antes
      and public._test_s27_viaje_de('f501') = 'da02' and public._test_s27_viaje_de('f502') = 'da02' and v_v1 = 4 and v_v2 = 4,
    format('%s | filas iguales=%s | gastos en V1=%s en V2=%s', v_r, v_despues = v_antes, v_v1, v_v2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.6 camion_distinto en los dos sentidos: f601 (camión W) para V1 (camión X) y f602 (camión X) para V2 (camión W) devuelven camion_distinto, no se vinculan (siguen sueltos) y las filas quedan idénticas';
  v_antes text[]; v_despues text[]; v_r1 text; v_r2 text;
begin
  v_antes := array[public._test_s27_fila('f601'), public._test_s27_fila('f602')];
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r1 := public._test_s27_vincular(public._test_s27_id('da01'), public._test_s27_ids('f601'));
  v_r2 := public._test_s27_vincular(public._test_s27_id('da02'), public._test_s27_ids('f602'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  v_despues := array[public._test_s27_fila('f601'), public._test_s27_fila('f602')];
  perform public._test_chk(c_caso,
    v_r1 = 'f601=camion_distinto' and v_r2 = 'f602=camion_distinto' and v_despues = v_antes
      and public._test_s27_viaje_de('f601') = '-' and public._test_s27_viaje_de('f602') = '-',
    format('%s | %s | filas iguales=%s | viajes %s y %s', v_r1, v_r2, v_despues = v_antes, public._test_s27_viaje_de('f601'), public._test_s27_viaje_de('f602')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.7 Bordes de camión (la regla de la 010: solo choca si el gasto Y el viaje tienen camión y son distintos): a V3 (sin camión) f701 (camión X) se vincula y conserva X; a V5 (camión Y, archivado) f702 (Y) se vincula y conserva Y, f703 (X) devuelve camion_distinto y f704 (sin camión) se vincula sin camión; V3 sigue sin camión y Y sigue archivado';
  v_r1 text; v_r2 text; v_arch boolean; v_camion_v3 uuid;
begin
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r1 := public._test_s27_vincular(public._test_s27_id('da03'), public._test_s27_ids('f701'));
  v_r2 := public._test_s27_vincular(public._test_s27_id('da05'), public._test_s27_ids('f702', 'f703', 'f704'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select not activa into v_arch from public.camiones where id = public._test_s27_id('ca03');
  select camion_id into v_camion_v3 from public.viajes where id = public._test_s27_id('da03');
  perform public._test_chk(c_caso,
    v_r1 = 'f701=vinculado' and v_r2 = 'f702=vinculado,f703=camion_distinto,f704=vinculado'
      and public._test_s27_viaje_de('f701') = 'da03' and public._test_s27_camion_de('f701') = 'ca01'
      and public._test_s27_viaje_de('f702') = 'da05' and public._test_s27_camion_de('f702') = 'ca03'
      and public._test_s27_viaje_de('f703') = '-' and public._test_s27_camion_de('f703') = 'ca01'
      and public._test_s27_viaje_de('f704') = 'da05' and public._test_s27_camion_de('f704') = '-'
      and v_arch and v_camion_v3 is null,
    format('%s | %s | f701=%s/%s f702=%s/%s f703=%s/%s f704=%s/%s (viaje/camión) | Y archivado=%s | camión de V3=%s',
      v_r1, v_r2, public._test_s27_viaje_de('f701'), public._test_s27_camion_de('f701'), public._test_s27_viaje_de('f702'), public._test_s27_camion_de('f702'),
      public._test_s27_viaje_de('f703'), public._test_s27_camion_de('f703'), public._test_s27_viaje_de('f704'), public._test_s27_camion_de('f704'), v_arch, v_camion_v3));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.8 no_encontrado: un gasto de otra cuenta (fb01, de B, suelto; fb02, de B, ya en su viaje) y un id inexistente (ffff) dan EXACTAMENTE la misma respuesta (no_encontrado: sin oráculo de existencia ni de viaje entre cuentas, tampoco en_otro_viaje); el de B no cambia (fila idéntica, sigue sin viaje)';
  v_antes text; v_despues text; v_r1 text; v_r2 text; v_r3 text; v_r4 text;
begin
  v_antes := public._test_s27_fila('fb01');
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r1 := public._test_s27_vincular(public._test_s27_id('da01'), public._test_s27_ids('fb01'));
  v_r2 := public._test_s27_vincular(public._test_s27_id('da01'), public._test_s27_ids('ffff'));
  v_r3 := public._test_s27_vincular(public._test_s27_id('da01'), public._test_s27_ids('fb02'));
  v_r4 := public._test_s27_vincular(public._test_s27_id('da01'), public._test_s27_ids('fb01', 'ffff'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  v_despues := public._test_s27_fila('fb01');
  perform public._test_chk(c_caso,
    v_r1 = 'fb01=no_encontrado' and v_r2 = 'ffff=no_encontrado' and v_r3 = 'fb02=no_encontrado'
      and split_part(v_r1, '=', 2) = split_part(v_r2, '=', 2) and split_part(v_r3, '=', 2) = split_part(v_r2, '=', 2)
      and v_r4 = 'fb01=no_encontrado,ffff=no_encontrado'
      and v_despues = v_antes and public._test_s27_viaje_de('fb01') = '-' and public._test_s27_viaje_de('fb02') = 'db01',
    format('%s | %s | %s | %s | fila de B igual=%s', v_r1, v_r2, v_r3, v_r4, v_despues = v_antes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.9 Lote mixto con repetidos y NULL (12 elementos, V8 camión X): [f903, f901, NULL, f904, f901, f905, fb01, ffff, f902, f903, NULL, f906] devuelve 8 filas, una por id distinto y en el orden de la primera aparición: camion_distinto, vinculado, ya_estaba, en_otro_viaje, no_encontrado, no_encontrado, vinculado, vinculado; V8 queda con f901, f902, f904 y f906, f903 sigue suelto y f905 sigue en V2';
  v_r text; v_en_v8 int; v_viajes text[];
begin
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := public._test_s27_vincular(public._test_s27_id('da08'),
    public._test_s27_ids('f903', 'f901', null, 'f904', 'f901', 'f905', 'fb01', 'ffff', 'f902', 'f903', null, 'f906'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_en_v8 from public.gastos where viaje_id = public._test_s27_id('da08');
  v_viajes := array[public._test_s27_viaje_de('f901'), public._test_s27_viaje_de('f902'), public._test_s27_viaje_de('f903'),
                    public._test_s27_viaje_de('f904'), public._test_s27_viaje_de('f905'), public._test_s27_viaje_de('f906')];
  perform public._test_chk(c_caso,
    v_r = 'f903=camion_distinto,f901=vinculado,f904=ya_estaba,f905=en_otro_viaje,fb01=no_encontrado,ffff=no_encontrado,f902=vinculado,f906=vinculado'
      and v_en_v8 = 4 and v_viajes = array['da08', 'da08', '-', 'da08', 'da02', 'da08'],
    format('%s | gastos en V8=%s | viajes de f901..f906=%s', v_r, v_en_v8, v_viajes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.10 Idempotencia: repetir el lote de 27.9 (como al reintentar con mala señal) deja los gastos de A exactamente como estaban (huella igual, también updated_at) y devuelve ya_estaba para lo que la primera vez vinculó (f901, f902, f906) y para f904, y lo mismo que antes para el resto';
  v_antes text; v_despues text; v_r text;
begin
  select md5(string_agg(to_jsonb(g)::text, '|' order by g.id)) into v_antes from public.gastos g where g.transportista_id = '27000000-0000-4000-8000-0000000000a0';
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := public._test_s27_vincular(public._test_s27_id('da08'),
    public._test_s27_ids('f903', 'f901', null, 'f904', 'f901', 'f905', 'fb01', 'ffff', 'f902', 'f903', null, 'f906'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select md5(string_agg(to_jsonb(g)::text, '|' order by g.id)) into v_despues from public.gastos g where g.transportista_id = '27000000-0000-4000-8000-0000000000a0';
  perform public._test_chk(c_caso,
    v_r = 'f903=camion_distinto,f901=ya_estaba,f904=ya_estaba,f905=en_otro_viaje,fb01=no_encontrado,ffff=no_encontrado,f902=ya_estaba,f906=ya_estaba'
      and v_despues = v_antes,
    format('%s | huella igual=%s', v_r, v_despues = v_antes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.11 Normalización de la lista (V6, sin camión): [a101, a101, NULL, a101] devuelve UNA fila; [a102, NULL, a103, a102] devuelve a102 y a103 en ese orden; ningún NULL sale como fila; una lista de solo NULL ([NULL] y [NULL, NULL]) queda vacía y es 22023 con el texto de lista vacía, sin cambios';
  v_e constant text := '22023|Hace falta al menos un gasto para sumar al viaje';
  v_viaje constant uuid := public._test_s27_id('da06');
  v_r text[]; v_viajes text[];
begin
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := array[
    public._test_s27_vincular(v_viaje, public._test_s27_ids('a101', 'a101', null, 'a101')),
    public._test_s27_vincular(v_viaje, public._test_s27_ids('a102', null, 'a103', 'a102')),
    public._test_s27_vincular(v_viaje, public._test_s27_ids(null)),
    public._test_s27_vincular(v_viaje, public._test_s27_ids(null, null))];
  reset role;
  perform set_config('request.jwt.claims', '', true);
  v_viajes := array[public._test_s27_viaje_de('a101'), public._test_s27_viaje_de('a102'), public._test_s27_viaje_de('a103')];
  perform public._test_chk(c_caso,
    v_r = array['a101=vinculado', 'a102=vinculado,a103=vinculado', v_e, v_e] and v_viajes = array['da06', 'da06', 'da06'],
    format('%s | viajes de a101..a103=%s', v_r, v_viajes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.12 Tope de 100 (V6): 100 ids distintos se vinculan los 100 (100 filas vinculado); 101 ids dan 22023 "Se pueden sumar como máximo 100 gastos por vez" y los 101 siguen sueltos; el tope mira el largo recibido: 100 elementos con solo 2 ids distintos pasan (2 filas, ya_estaba) y 101 elementos con 2 distintos son 22023';
  v_e constant text := '22023|Se pueden sumar como máximo 100 gastos por vez';
  v_viaje constant uuid := public._test_s27_id('da06');
  a_p uuid[] := array(select public._test_s27_id(lpad(to_hex(1000 + i), 4, '0')) from generate_series(1, 100) as i order by i);
  a_q uuid[] := array(select public._test_s27_id(lpad(to_hex(1200 + i), 4, '0')) from generate_series(1, 101) as i order by i);
  v_n int; v_vinc int; v_dist int; v_r101 text; v_r100d text; v_r101d text; v_p_en_v6 int; v_q_sueltos int;
begin
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  select count(*), count(*) filter (where f.resultado = 'vinculado'), count(distinct f.gasto_id) into v_n, v_vinc, v_dist
    from public.vincular_gastos_a_viaje(v_viaje, a_p) f;
  v_r101 := public._test_s27_vincular(v_viaje, a_q);
  v_r100d := public._test_s27_vincular(v_viaje,
    array(select public._test_s27_id(case when i % 2 = 0 then '03e9' else '03ea' end) from generate_series(1, 100) as i order by i));
  v_r101d := public._test_s27_vincular(v_viaje,
    array(select public._test_s27_id(case when i % 2 = 0 then '03e9' else '03ea' end) from generate_series(1, 101) as i order by i));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_p_en_v6 from public.gastos where id = any (a_p) and viaje_id = v_viaje;
  select count(*) into v_q_sueltos from public.gastos where id = any (a_q) and viaje_id is null;
  perform public._test_chk(c_caso,
    v_n = 100 and v_vinc = 100 and v_dist = 100 and v_p_en_v6 = 100
      and v_r101 = v_e and v_q_sueltos = 101
      and v_r100d = '03ea=ya_estaba,03e9=ya_estaba' and v_r101d = v_e,
    format('100: filas=%s vinculado=%s distintos=%s en V6=%s | 101: %s, sueltos=%s | 100 con 2 distintos: %s | 101 con 2 distintos: %s',
      v_n, v_vinc, v_dist, v_p_en_v6, v_r101, v_q_sueltos, v_r100d, v_r101d));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.13 Parámetros vacíos o nulos, sin cambiar nada: lista vacía, NULL, [NULL] y [NULL, NULL] dan 22023 "Hace falta al menos un gasto para sumar al viaje"; viaje NULL da 22023 "Falta el id del viaje" también con lista nula o vacía (el viaje se valida primero); los gastos de A quedan con la misma huella';
  v_e1 constant text := '22023|Hace falta al menos un gasto para sumar al viaje';
  v_e2 constant text := '22023|Falta el id del viaje';
  v_v constant uuid := public._test_s27_id('da01');
  v_antes text; v_despues text; v_r text[];
begin
  select md5(string_agg(to_jsonb(g)::text, '|' order by g.id)) into v_antes from public.gastos g where g.transportista_id = '27000000-0000-4000-8000-0000000000a0';
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := array[
    public._test_s27_vincular(v_v, '{}'::uuid[]),
    public._test_s27_vincular(v_v, null::uuid[]),
    public._test_s27_vincular(v_v, array[null]::uuid[]),
    public._test_s27_vincular(v_v, array[null, null]::uuid[]),
    public._test_s27_vincular(null::uuid, public._test_s27_ids('f601')),
    public._test_s27_vincular(null::uuid, null::uuid[]),
    public._test_s27_vincular(null::uuid, '{}'::uuid[])];
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select md5(string_agg(to_jsonb(g)::text, '|' order by g.id)) into v_despues from public.gastos g where g.transportista_id = '27000000-0000-4000-8000-0000000000a0';
  perform public._test_chk(c_caso,
    v_r = array[v_e1, v_e1, v_e1, v_e1, v_e2, v_e2, v_e2] and v_despues = v_antes,
    format('%s | huella igual=%s', v_r, v_despues = v_antes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.14 Viaje ajeno e inexistente: el viaje de B (db01) y un uuid que no existe dan EXACTAMENTE el mismo error (P0002 "No se encontró el viaje"), con gastos de A, con un gasto de B y con ambos; el gasto de A (2003) sigue suelto y el de B no cambia';
  v_e constant text := 'P0002|No se encontró el viaje';
  v_ajeno constant uuid := public._test_s27_id('db01');
  v_inex constant uuid := public._test_s27_id('dfff');
  v_antes text[]; v_despues text[]; v_r text[];
begin
  v_antes := array[public._test_s27_fila('2003'), public._test_s27_fila('fb01'), public._test_s27_fila('fb02')];
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := array[
    public._test_s27_vincular(v_ajeno, public._test_s27_ids('2003')),
    public._test_s27_vincular(v_inex, public._test_s27_ids('2003')),
    public._test_s27_vincular(v_ajeno, public._test_s27_ids('fb01')),
    public._test_s27_vincular(v_inex, public._test_s27_ids('fb01')),
    public._test_s27_vincular(v_ajeno, public._test_s27_ids('2003', 'fb01', 'fb02')),
    public._test_s27_vincular(v_inex, public._test_s27_ids('2003', 'fb01', 'fb02'))];
  reset role;
  perform set_config('request.jwt.claims', '', true);
  v_despues := array[public._test_s27_fila('2003'), public._test_s27_fila('fb01'), public._test_s27_fila('fb02')];
  perform public._test_chk(c_caso,
    v_r = array[v_e, v_e, v_e, v_e, v_e, v_e] and v_despues = v_antes and public._test_s27_viaje_de('2003') = '-',
    format('%s | filas iguales=%s | 2003 en viaje=%s', v_r, v_despues = v_antes, public._test_s27_viaje_de('2003')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.15 Solo cambia viaje_id (y updated_at, que lo pone el trigger): f301, f302 y f303 son idénticos a antes de 27.3 salvo esas dos columnas (monto, fecha, descripción, método, litros, precio por litro, odómetro, tanque lleno, categoría, camión, created_at y client_ref); el client_ref de f301 sigue siendo el que tenía; updated_at pasó del 1/2/2020 a la hora de la transacción';
  v_antes jsonb; v_despues jsonb; v_cref text; v_viejos int;
begin
  select (public._test_get('s27_pre_g3'))::jsonb into v_antes;
  select jsonb_agg(to_jsonb(g) order by g.id) into v_despues from public.gastos g
   where g.id in (public._test_s27_id('f301'), public._test_s27_id('f302'), public._test_s27_id('f303'));
  select client_ref::text into v_cref from public.gastos where id = public._test_s27_id('f301');
  select count(*) into v_viejos from public.gastos g
   where g.id in (public._test_s27_id('f301'), public._test_s27_id('f302'), public._test_s27_id('f303')) and g.updated_at = '2020-02-01 10:00:00+00';
  perform public._test_chk(c_caso,
    (select jsonb_agg(e - 'viaje_id' - 'updated_at' order by e->>'id') from jsonb_array_elements(v_antes) e)
      = (select jsonb_agg(e - 'viaje_id' - 'updated_at' order by e->>'id') from jsonb_array_elements(v_despues) e)
      and jsonb_array_length(v_antes) = 3 and jsonb_array_length(v_despues) = 3
      and v_cref = '27000000-0000-4000-8000-00000000c301' and v_viejos = 0
      and (select count(*) from jsonb_array_elements(v_antes) e where e->>'updated_at' is not null and e->>'viaje_id' is null) = 3,
    format('antes=%s | después=%s | client_ref=%s | con updated_at viejo=%s', v_antes, v_despues, v_cref, v_viejos));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Sin cuenta: el usuario e1 no pertenece a ninguna, y una sesión authenticated sin sub tampoco.
do $$
declare
  c_caso constant text := '27.16 Sin cuenta: un usuario sin miembro y una sesión authenticated sin sub reciben 42501 "No perteneces a ningún transportista: no se pueden sumar gastos al viaje", antes de validar los parámetros (también con viaje y lista NULL), y no cambian nada';
  v_e constant text := '42501|No perteneces a ningún transportista: no se pueden sumar gastos al viaje';
  v_antes text; v_despues text; v_r text[];
begin
  select md5(string_agg(to_jsonb(g)::text, '|' order by g.id)) into v_antes from public.gastos g where g.transportista_id = '27000000-0000-4000-8000-0000000000a0';
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := array[
    public._test_s27_vincular(public._test_s27_id('da01'), public._test_s27_ids('f601', 'f602')),
    public._test_s27_vincular(null::uuid, null::uuid[])];
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  v_r := v_r || public._test_s27_vincular(public._test_s27_id('da01'), public._test_s27_ids('f601', 'f602'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select md5(string_agg(to_jsonb(g)::text, '|' order by g.id)) into v_despues from public.gastos g where g.transportista_id = '27000000-0000-4000-8000-0000000000a0';
  perform public._test_chk(c_caso, v_r = array[v_e, v_e, v_e] and v_despues = v_antes,
    format('%s | huella igual=%s', v_r, v_despues = v_antes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- anon: 42501 por permiso sobre la función misma (el mensaje la nombra), no el 42501 de adentro.
do $$
declare
  c_caso constant text := '27.17 anon no puede ejecutar vincular_gastos_a_viaje: 42501 por permiso sobre la función misma (el mensaje la nombra), no el 42501 de adentro, y los gastos de A no cambian';
  v_viaje constant uuid := public._test_s27_id('da01');
  v_ids constant uuid[] := public._test_s27_ids('f601', 'f602');
  v_antes text; v_despues text; v_s text; v_m text;
begin
  select md5(string_agg(to_jsonb(g)::text, '|' order by g.id)) into v_antes from public.gastos g where g.transportista_id = '27000000-0000-4000-8000-0000000000a0';
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin
    perform * from public.vincular_gastos_a_viaje(v_viaje, v_ids);
    v_s := 'OK'; v_m := '';
  exception when others then
    get stacked diagnostics v_s = returned_sqlstate, v_m = message_text;
  end;
  reset role;
  select md5(string_agg(to_jsonb(g)::text, '|' order by g.id)) into v_despues from public.gastos g where g.transportista_id = '27000000-0000-4000-8000-0000000000a0';
  perform public._test_chk(c_caso, v_s = '42501' and position('vincular_gastos_a_viaje' in v_m) > 0 and v_despues = v_antes,
    format('%s | %s | huella igual=%s', v_s, v_m, v_despues = v_antes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Atomicidad: un trigger de prueba que se comporta como lo haría uno de cobro (excepción PT402 en el UPDATE de un gasto
-- puntual). Se crea aquí (como postgres) y el caso 27.18 lo borra. Cuenta cuántos gastos del mismo viaje ya estaban
-- escritos cuando falla (en el detalle del error), para probar que hubo cambios a medias que se deshicieron.
create function public._test_s27_trigger_cobro()
returns trigger language plpgsql as $$
declare v_previos int;
begin
  if new.id::text = public._test_get('s27_trig_gasto') then
    select count(*) into v_previos from public.gastos g where g.viaje_id = new.viaje_id and g.id <> new.id;
    raise exception 'La cuenta está en modo de solo lectura' using errcode = 'PT402', detail = format('previos=%s', v_previos);
  end if;
  return new;
end;
$$;

create trigger trg_90_s27_cobro
  before update on public.gastos
  for each row execute function public._test_s27_trigger_cobro();

do $$
declare
  c_caso constant text := '27.18 Atomicidad: con un trigger de prueba que levanta PT402 ("La cuenta está en modo de solo lectura") en el UPDATE de un solo gasto, la llamada para V4 con 3 gastos falla con ese mismo SQLSTATE y texto (la excepción se propaga tal cual, nadie la atrapa) y NO queda ningún gasto vinculado, ni con el gasto que falla al final ni con el que falla al principio (en al menos una de las dos pruebas ya se había escrito otro gasto antes de fallar, y se deshizo); sin el trigger, la misma llamada vincula los 3';
  v_viaje constant uuid := public._test_s27_id('da04');
  v_ids constant uuid[] := public._test_s27_ids('1901', '1902', '1903');
  v_msg constant text := 'La cuenta está en modo de solo lectura';
  v_antes text; v_despues text;
  v_s1 text; v_m1 text; v_d1 text; v_s2 text; v_m2 text; v_d2 text;
  v_p1 int; v_p2 int; v_sueltos int; v_ok text; v_vinc int;
begin
  select md5(string_agg(to_jsonb(g)::text, '|' order by g.id)) into v_antes from public.gastos g where g.id = any (v_ids);
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);

  -- Falla el último (por id) de los tres.
  perform public._test_set('s27_trig_gasto', public._test_s27_id('1903')::text);
  set local role authenticated;
  begin
    perform * from public.vincular_gastos_a_viaje(v_viaje, v_ids);
    v_s1 := 'OK';
  exception when others then
    get stacked diagnostics v_s1 = returned_sqlstate, v_m1 = message_text, v_d1 = pg_exception_detail;
  end;
  reset role;

  -- Falla el primero.
  perform public._test_set('s27_trig_gasto', public._test_s27_id('1901')::text);
  set local role authenticated;
  begin
    perform * from public.vincular_gastos_a_viaje(v_viaje, v_ids);
    v_s2 := 'OK';
  exception when others then
    get stacked diagnostics v_s2 = returned_sqlstate, v_m2 = message_text, v_d2 = pg_exception_detail;
  end;
  reset role;

  select md5(string_agg(to_jsonb(g)::text, '|' order by g.id)) into v_despues from public.gastos g where g.id = any (v_ids);
  select count(*) into v_sueltos from public.gastos g where g.id = any (v_ids) and g.viaje_id is null;
  v_p1 := coalesce(substring(v_d1 from 'previos=(\d+)')::int, -1);
  v_p2 := coalesce(substring(v_d2 from 'previos=(\d+)')::int, -1);

  -- Sin el trigger, la misma llamada anda.
  drop trigger trg_90_s27_cobro on public.gastos;
  drop function public._test_s27_trigger_cobro();
  set local role authenticated;
  v_ok := public._test_s27_vincular(v_viaje, v_ids);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_vinc from public.gastos g where g.id = any (v_ids) and g.viaje_id = v_viaje;

  perform public._test_chk(c_caso,
    v_s1 = 'PT402' and v_m1 = v_msg and v_s2 = 'PT402' and v_m2 = v_msg
      and greatest(v_p1, v_p2) >= 1 and v_despues = v_antes and v_sueltos = 3
      and v_ok = '1901=vinculado,1902=vinculado,1903=vinculado' and v_vinc = 3,
    format('falla el último: %s "%s" (%s) | falla el primero: %s "%s" (%s) | sueltos tras los fallos=%s, filas iguales=%s | sin el trigger: %s, vinculados=%s',
      v_s1, v_m1, v_d1, v_s2, v_m2, v_d2, v_sueltos, v_despues = v_antes, v_ok, v_vinc));
exception when others then
  drop trigger if exists trg_90_s27_cobro on public.gastos;
  drop function if exists public._test_s27_trigger_cobro();
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- RLS salteada: como postgres (dueño de las tablas) CON el JWT de A. El filtro explícito por get_mi_transportista_id()
-- tiene que dar lo mismo que con RLS.
do $$
declare
  c_caso constant text := '27.19 Con RLS salteada (postgres con el JWT de A, que ve las 2 filas de B) la función igual aísla las cuentas por su filtro explícito: V10 recibe f2001 y f2002 de A (vinculado), el gasto suelto de B (fb01) y el ya vinculado de B (fb02) dan no_encontrado y no se tocan, e id inexistente igual; el viaje de B da P0002 y el gasto de A (2003) sigue suelto; y no se bloquea ninguna fila de B (el xmax de fb01 y fb02 sigue en 0: la función no pide locks sobre otras cuentas ni siquiera sin RLS)';
  v_a_v10 constant uuid := public._test_s27_id('da0a');
  v_b_viaje constant uuid := public._test_s27_id('db01');
  v_ve_b int; v_r1 text; v_r2 text; v_r3 text; v_b_antes text; v_b_despues text; v_huella_b text;
  v_x_antes text[]; v_x_despues text[];
begin
  v_b_antes := public._test_s27_fila('fb01') || public._test_s27_fila('fb02');
  v_x_antes := array[(select xmax::text from public.gastos where id = public._test_s27_id('fb01')),
                     (select xmax::text from public.gastos where id = public._test_s27_id('fb02'))];
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  select count(*) into v_ve_b from public.gastos where transportista_id = '27000000-0000-4000-8000-0000000000b0';
  v_r1 := public._test_s27_vincular(v_a_v10, public._test_s27_ids('2001', '2002', 'fb01', 'ffff'));
  v_r2 := public._test_s27_vincular(v_b_viaje, public._test_s27_ids('2003'));
  v_r3 := public._test_s27_vincular(v_a_v10, public._test_s27_ids('fb02'));
  perform set_config('request.jwt.claims', '', true);
  v_b_despues := public._test_s27_fila('fb01') || public._test_s27_fila('fb02');
  v_x_despues := array[(select xmax::text from public.gastos where id = public._test_s27_id('fb01')),
                       (select xmax::text from public.gastos where id = public._test_s27_id('fb02'))];
  perform public._test_chk(c_caso,
    v_ve_b = 2 and v_r1 = '2001=vinculado,2002=vinculado,fb01=no_encontrado,ffff=no_encontrado'
      and v_r2 = 'P0002|No se encontró el viaje' and v_r3 = 'fb02=no_encontrado'
      and v_b_despues = v_b_antes
      and v_x_antes = array['0', '0'] and v_x_despues = array['0', '0']
      and public._test_s27_viaje_de('2001') = 'da0a' and public._test_s27_viaje_de('2002') = 'da0a' and public._test_s27_viaje_de('2003') = '-'
      and public._test_s27_viaje_de('fb01') = '-' and public._test_s27_viaje_de('fb02') = 'db01',
    format('filas de B visibles=%s | %s | %s | %s | filas de B iguales=%s | xmax de fb01 y fb02 antes=%s después=%s', v_ve_b, v_r1, v_r2, v_r3, v_b_despues = v_b_antes, v_x_antes, v_x_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.20 Locks tomados: una llamada que no vincula nada (V7: ab01 está en otro viaje, ab02 es de otro camión, fb01 es de B y ffff no existe) igual deja bloqueados el viaje y los gastos pedidos que existen en la cuenta (sus xmax pasan de 0 a distinto de 0; el modo, FOR SHARE y FOR UPDATE, lo fija el código que comprueba 27.2); el gasto de B no se bloquea (sigue en 0), así que no hay espera ni señal entre cuentas';
  v_viaje constant uuid := public._test_s27_id('da07');
  v_antes text[]; v_despues text[]; v_r text;
begin
  v_antes := array[
    (select xmax::text from public.viajes where id = v_viaje),
    (select xmax::text from public.gastos where id = public._test_s27_id('ab01')),
    (select xmax::text from public.gastos where id = public._test_s27_id('ab02')),
    (select xmax::text from public.gastos where id = public._test_s27_id('fb01'))];
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
  set local role authenticated;
  v_r := public._test_s27_vincular(v_viaje, public._test_s27_ids('ab01', 'ab02', 'fb01', 'ffff'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  v_despues := array[
    (select xmax::text from public.viajes where id = v_viaje),
    (select xmax::text from public.gastos where id = public._test_s27_id('ab01')),
    (select xmax::text from public.gastos where id = public._test_s27_id('ab02')),
    (select xmax::text from public.gastos where id = public._test_s27_id('fb01'))];
  perform public._test_chk(c_caso,
    v_antes = array['0', '0', '0', '0']
      and v_r = 'ab01=en_otro_viaje,ab02=camion_distinto,fb01=no_encontrado,ffff=no_encontrado'
      and v_despues[1] <> '0' and v_despues[2] <> '0' and v_despues[3] <> '0' and v_despues[4] = '0',
    format('xmax antes (viaje, ab01, ab02, fb01)=%s | %s | después=%s', v_antes, v_r, v_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.21 Efecto en el Resumen (cuenta R, mayo de 2020, viaje dc01 con ingreso 10000 y 1 gasto de 500): al sumar e001 (1000, sin camión), e002 (2000) y e003 (combustible 3000, 30 litros) al viaje, la ganancia del viaje pasa de 9500,00 a 3500,00 (1 gasto de 500 a 4 de 6500) y en «por camión» el gasto sin camión pasa de «Sin camión» (1 de 1000) al camión del viaje (3 de 5500 a 4 de 6500); NINGÚN total por fecha cambia (total 4 de 6500, categorías, métodos de pago, resultado del mes 3500,00 y combustible); al quitarlos del viaje todo vuelve exactamente a como estaba';
  v_viaje constant uuid := public._test_s27_id('dc01');
  v_antes jsonb; v_despues jsonb; v_quitado jsonb; v_r text; v_n int;
begin
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
  set local role authenticated;
  v_antes := public._test_s27_resumen_r();
  v_r := public._test_s27_vincular(v_viaje, public._test_s27_ids('e001', 'e002', 'e003', 'e004'));
  v_despues := public._test_s27_resumen_r();
  update public.gastos set viaje_id = null
   where id in (public._test_s27_id('e001'), public._test_s27_id('e002'), public._test_s27_id('e003')) and viaje_id = v_viaje;
  get diagnostics v_n = row_count;
  v_quitado := public._test_s27_resumen_r();
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso,
    v_r = 'e001=vinculado,e002=vinculado,e003=vinculado,e004=ya_estaba'
      and v_antes->>'gastos' = 'camion/-/1/1000.00 camion/S27R/3/5500.00 categoria/Combustible/1/3000.00 categoria/Peajes/3/3500.00 metodo_pago/efectivo/2/1500.00 metodo_pago/tarjeta_debito/1/3000.00 metodo_pago/transferencia/1/2000.00 total/-/4/6500.00'
      and v_despues->>'gastos' = 'camion/S27R/4/6500.00 categoria/Combustible/1/3000.00 categoria/Peajes/3/3500.00 metodo_pago/efectivo/2/1500.00 metodo_pago/tarjeta_debito/1/3000.00 metodo_pago/transferencia/1/2000.00 total/-/4/6500.00'
      and v_antes->>'viajes' = 'dc01/1/500.00/9500.00' and v_despues->>'viajes' = 'dc01/4/6500.00/3500.00'
      and v_antes->>'mensual' = '2020-05-01/4/6500.00/1/30.000/10000.00/3500.00' and v_despues->>'mensual' = v_antes->>'mensual'
      and v_antes->>'combustible' = 'S27R/1/30.000/3000.00' and v_despues->>'combustible' = v_antes->>'combustible'
      and v_n = 3 and v_quitado = v_antes
      and public._test_s27_camion_de('e001') = '-' and public._test_s27_viaje_de('e004') = 'dc01',
    format('%s | antes=%s | después=%s | quitados=%s, de vuelta igual=%s', v_r, v_antes, v_despues, v_n, v_quitado = v_antes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.22 Candidatos de la pantalla (consulta común, authenticated, cuenta D, viaje del 15/7): los gastos sin viaje por distancia en días a la fecha del viaje y, a igual distancia, el más reciente primero (d001 a 0 días, d002 a 2 [17/7], d003 a 2 [13/7], d004 a 5, d005 a 14, d006 a 47, d007 a 227: SIN ventana de días), con tope; d008 (ya en otro viaje) no aparece y no aparece ningún gasto de otra cuenta (la RLS filtra: A, B y R todavía tienen gastos sueltos)';
  v_todos text; v_top3 text; v_ajenos int; v_otras_existen int;
begin
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
  set local role authenticated;
  select string_agg(right(q.id::text, 4), ',' order by q.rn) into v_todos from (
    select g.id, row_number() over (order by abs(g.fecha - date '2020-07-15'), g.fecha desc, g.created_at desc, g.id) as rn
      from public.gastos g where g.viaje_id is null) q
   where q.rn <= 100;
  select string_agg(right(q.id::text, 4), ',' order by q.rn) into v_top3 from (
    select g.id, row_number() over (order by abs(g.fecha - date '2020-07-15'), g.fecha desc, g.created_at desc, g.id) as rn
      from public.gastos g where g.viaje_id is null) q
   where q.rn <= 3;
  select count(*) into v_ajenos from public.gastos g where g.viaje_id is null and g.transportista_id <> '27000000-0000-4000-8000-0000000000d0';
  reset role;
  perform set_config('request.jwt.claims', '', true);
  -- Sin RLS (como postgres) las otras cuentas sí tienen gastos sueltos: que no los vea D es obra de la RLS.
  select count(*) into v_otras_existen from public.gastos g where g.viaje_id is null
     and g.transportista_id in ('27000000-0000-4000-8000-0000000000a0', '27000000-0000-4000-8000-0000000000b0', '27000000-0000-4000-8000-0000000000c0');
  perform public._test_chk(c_caso,
    v_todos = 'd001,d002,d003,d004,d005,d006,d007' and v_top3 = 'd001,d002,d003' and v_ajenos = 0 and v_otras_existen > 0,
    format('todos=%s | primeros 3=%s | sueltos de otras cuentas vistos por D=%s (existen %s)', v_todos, v_top3, v_ajenos, v_otras_existen));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.23 «Quitar del viaje» (consulta común, authenticated, cuenta D): se suman d001 a d004 a dd01 (4 vinculado) y el UPDATE "set viaje_id = null where id in (...) and viaje_id = X" con [d002, d004, d008] afecta 2 filas (d008 está en otro viaje y no se toca); d002 y d004 quedan idénticos a antes de sumarlos (salvo updated_at: ida y vuelta sin cambios); el mismo UPDATE sobre gastos de A afecta 0 filas (RLS) y no los cambia; authenticated tiene UPDATE sobre gastos.viaje_id; y volver a sumarlos funciona (quitar + sumar = mover de viaje)';
  v_viaje constant uuid := public._test_s27_id('dd01');
  v_antes jsonb; v_despues jsonb; v_r1 text; v_r2 text; v_n int; v_ajeno1 int; v_ajeno2 int; v_estado text[]; v_a_antes text; v_a_despues text; v_col boolean; v_tabla boolean;
begin
  select jsonb_agg(to_jsonb(g) - 'updated_at' order by g.id) into v_antes from public.gastos g
   where g.id in (public._test_s27_id('d002'), public._test_s27_id('d004'));
  v_a_antes := public._test_s27_fila('f302') || public._test_s27_fila('f301');
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
  set local role authenticated;
  v_r1 := public._test_s27_vincular(v_viaje, public._test_s27_ids('d001', 'd002', 'd003', 'd004'));
  update public.gastos set viaje_id = null
   where id in (public._test_s27_id('d002'), public._test_s27_id('d004'), public._test_s27_id('d008')) and viaje_id = v_viaje;
  get diagnostics v_n = row_count;
  -- Gastos de A (con el viaje de A) y sin el filtro por viaje: la RLS no los deja ver ni tocar.
  update public.gastos set viaje_id = null where id = public._test_s27_id('f301') and viaje_id = public._test_s27_id('da01');
  get diagnostics v_ajeno1 = row_count;
  update public.gastos set viaje_id = null where id = public._test_s27_id('f302');
  get diagnostics v_ajeno2 = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  v_estado := array[public._test_s27_viaje_de('d001'), public._test_s27_viaje_de('d002'), public._test_s27_viaje_de('d003'),
                    public._test_s27_viaje_de('d004'), public._test_s27_viaje_de('d008')];
  select jsonb_agg(to_jsonb(g) - 'updated_at' order by g.id) into v_despues from public.gastos g
   where g.id in (public._test_s27_id('d002'), public._test_s27_id('d004'));
  v_a_despues := public._test_s27_fila('f302') || public._test_s27_fila('f301');
  v_col := has_column_privilege('authenticated', 'public.gastos', 'viaje_id', 'UPDATE');
  v_tabla := has_table_privilege('authenticated', 'public.gastos', 'UPDATE');
  perform set_config('request.jwt.claims', '{"sub":"27000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
  set local role authenticated;
  v_r2 := public._test_s27_vincular(v_viaje, public._test_s27_ids('d002', 'd004'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso,
    v_r1 = 'd001=vinculado,d002=vinculado,d003=vinculado,d004=vinculado' and v_n = 2
      and v_estado = array['dd01', '-', 'dd01', '-', 'dd02'] and v_despues = v_antes
      and v_ajeno1 = 0 and v_ajeno2 = 0 and v_a_despues = v_a_antes
      and v_col and v_r2 = 'd002=vinculado,d004=vinculado',
    format('%s | filas quitadas=%s | viajes de d001, d002, d003, d004 y d008=%s | ida y vuelta igual=%s | filas de A afectadas=%s y %s, sin cambios=%s | UPDATE de authenticated en viaje_id=%s (de tabla entera=%s) | de nuevo: %s',
      v_r1, v_n, v_estado, v_despues = v_antes, v_ajeno1, v_ajeno2, v_a_despues = v_a_antes, v_col, v_tabla, v_r2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '27.24 Nada de más: después de todos los casos, los gastos de B, y los viajes y camiones de las cuatro cuentas (la función no los toca), son idénticos a los del setup (huella igual), y no quedó ni el trigger ni la función de prueba de 27.18';
  v_hb text; v_hvc text; v_trg int; v_fn int;
  a0 constant uuid := '27000000-0000-4000-8000-0000000000a0';
  b0 constant uuid := '27000000-0000-4000-8000-0000000000b0';
  c0 constant uuid := '27000000-0000-4000-8000-0000000000c0';
  d0 constant uuid := '27000000-0000-4000-8000-0000000000d0';
begin
  select md5(coalesce(string_agg(to_jsonb(g)::text, '|' order by g.id), '')) into v_hb from public.gastos g where g.transportista_id = b0;
  select md5(string_agg(x, '|' order by x)) into v_hvc from (
    select to_jsonb(v)::text as x from public.viajes v where v.transportista_id in (a0, b0, c0, d0)
    union all select to_jsonb(c)::text from public.camiones c where c.transportista_id in (a0, b0, c0, d0)) s;
  select count(*) into v_trg from pg_trigger t where t.tgname = 'trg_90_s27_cobro' and not t.tgisinternal;
  select count(*) into v_fn from pg_proc p where p.proname = '_test_s27_trigger_cobro';
  perform public._test_chk(c_caso,
    v_hb = public._test_get('s27_huella_b') and v_hvc = public._test_get('s27_huella_vc') and v_trg = 0 and v_fn = 0,
    format('gastos de B iguales=%s | viajes y camiones iguales=%s | triggers de prueba=%s funciones de prueba=%s',
      v_hb = public._test_get('s27_huella_b'), v_hvc = public._test_get('s27_huella_vc'), v_trg, v_fn));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------
-- 28) Suscripciones: prueba de 30 días, meses sumados a mano y bloqueo en solo lectura (migración 020)
-- ---------------------------------------------------------------------
-- Requiere 020_suscripciones.sql aplicada. Prueba: las tablas suscripciones y
-- suscripciones_historial (RLS, permisos, columnas, inmutabilidad de fin_prueba,
-- bitácora de solo agregado y que sobrevive al borrado de la cuenta); la fila de
-- cada cuenta nueva (trigger en transportistas, dentro de create_transportista) y el
-- relleno de las existentes; la función única que calcula la situación en todos sus
-- bordes (con fechas fabricadas) y en días de calendario de Buenos Aires;
-- mi_suscripcion(); el BLOQUEO en las 7 tablas de negocio (INSERT, UPDATE y DELETE en
-- solo lectura: PT402 con message suscripcion_vencida), también a través de las
-- funciones que escriben esas tablas y de una función SECURITY DEFINER; que en gracia,
-- al día y en prueba se escribe; que en solo lectura siguen andando miembros, el nombre
-- de transportistas y reportes; la falla abierta; las funciones de la dueña de la
-- plataforma (soy_admin_elan, admin_listar_suscripciones, admin_sumar_mes: rechazo
-- 42501, cada caso de suma, idempotencia por client_ref, bitácora) y la prueba de
-- inventario (falla si una tabla de negocio no tiene el trigger). Casos 28.0 a 28.54.
--
-- Cómo fabrica las fechas: now() es fijo dentro de la transacción del script, así que
-- los bordes se arman con now() +/- 1 microsegundo; y como fin_prueba es inmutable por
-- trigger, el helper _test_s28_fijar apaga ese trigger un instante (y lo vuelve a
-- prender) para dejar a una cuenta en el estado que pide cada caso. Datos propios:
-- usuarios 28000000-0000-4000-8000-0000000000d1 a d4 (d1 es la dueña de la plataforma,
-- marcada con raw_app_meta_data) y cuentas temporales de nombre «S28 ...». Las cuentas
-- A y B del setup se dejan al final como estaban (en prueba, con su fin_prueba). Los
-- helpers _test_s28_* se caen al final del caso 28.54, que comprueba que no queden
-- ellos ni triggers apagados. Lo que NO se puede probar en un script de una sola
-- transacción: la espera entre dos admin_sumar_mes simultáneos (solo se prueba que el
-- FOR UPDATE esté antes de leer la bitácora) ni el error de lectura que dejaría pasar
-- tenant_puede_escribir() (falla abierta por excepción).
-- ---------------------------------------------------------------------

reset role;
select set_config('request.jwt.claims', '', true);

-- Helpers (se caen al final)
create function public._test_s28_fijar(p_tid uuid, p_fin_prueba timestamptz, p_pagado timestamptz)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  alter table public.suscripciones disable trigger trg_10_proteger_fin_prueba;
  update public.suscripciones
     set fin_prueba = p_fin_prueba, pagado_hasta = p_pagado,
         estado = case when p_pagado is null then 'prueba' else 'pagada' end
   where transportista_id = p_tid;
  alter table public.suscripciones enable trigger trg_10_proteger_fin_prueba;
end;
$$;

create function public._test_s28_intentar(p_sql text)
returns text language plpgsql as $$
declare v_state text; v_msg text; v_det text; v_hint text;
begin
  execute p_sql;
  return 'OK';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text,
                          v_det = pg_exception_detail, v_hint = pg_exception_hint;
  return v_state || '|' || v_msg || '|' || coalesce(v_det, '') || '|' || coalesce(v_hint, '');
end;
$$;

create function public._test_s28_definer(p_sql text)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_state text; v_msg text; v_det text; v_hint text;
begin
  execute p_sql;
  return 'OK';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text,
                          v_det = pg_exception_detail, v_hint = pg_exception_hint;
  return v_state || '|' || v_msg || '|' || coalesce(v_det, '') || '|' || coalesce(v_hint, '');
end;
$$;

create function public._test_s28_jwt(p_uid text)
returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true)
$$;

-- Una sentencia de cada tipo (INSERT, UPDATE, DELETE) por tabla de negocio, sobre filas de A.
create function public._test_s28_stmts()
returns table (tabla text, op text, sql text) language sql stable as $$
  select * from (values
    ('viajes', 'insert', $q$insert into public.viajes (origen, destino) values ('S28 o', 'S28 d')$q$),
    ('viajes', 'update', format($q$update public.viajes set observaciones = 'S28' where id = %L$q$, public._test_get('viaje_a_id'))),
    ('viajes', 'delete', format($q$delete from public.viajes where id = %L$q$, public._test_get('viaje_a_id'))),
    ('entregas', 'insert', format($q$insert into public.entregas (viaje_id, cliente_id) values (%L, %L)$q$, public._test_get('viaje_a_id'), public._test_get('cliente_a_id'))),
    ('entregas', 'update', format($q$update public.entregas set incidencias = 'S28' where id = %L$q$, public._test_get('entrega_a_id'))),
    ('entregas', 'delete', format($q$delete from public.entregas where id = %L$q$, public._test_get('entrega_a_id'))),
    ('gastos', 'insert', format($q$insert into public.gastos (categoria_id, monto) values (%L, 5)$q$, public._test_get('categoria_global_peajes_id'))),
    ('gastos', 'update', format($q$update public.gastos set monto = 2 where id = %L$q$, public._test_get('gasto_a_id'))),
    ('gastos', 'delete', format($q$delete from public.gastos where id = %L$q$, public._test_get('gasto_a_id'))),
    ('clientes', 'insert', $q$insert into public.clientes (nombre) values ('S28 cliente')$q$),
    ('clientes', 'update', format($q$update public.clientes set contacto_telefono = '000' where id = %L$q$, public._test_get('cliente_a_id'))),
    ('clientes', 'delete', format($q$delete from public.clientes where id = %L$q$, public._test_get('cliente_a_id'))),
    ('devoluciones', 'insert', format($q$insert into public.devoluciones (viaje_id, cliente_id, motivo) values (%L, %L, 'otro')$q$, public._test_get('viaje_a_id'), public._test_get('cliente_a_id'))),
    ('devoluciones', 'update', format($q$update public.devoluciones set descripcion = 'S28' where id = %L$q$, public._test_get('devolucion_a_id'))),
    ('devoluciones', 'delete', format($q$delete from public.devoluciones where id = %L$q$, public._test_get('devolucion_a_id'))),
    ('camiones', 'insert', $q$insert into public.camiones (patente) values ('S28AAA')$q$),
    ('camiones', 'update', format($q$update public.camiones set marca = 'S28' where id = %L$q$, public._test_get('camion_a_id'))),
    ('camiones', 'delete', format($q$delete from public.camiones where id = %L$q$, public._test_get('camion_a_id'))),
    ('categorias_gasto', 'insert', $q$insert into public.categorias_gasto (nombre) values ('S28 categoria')$q$),
    ('categorias_gasto', 'update', format($q$update public.categorias_gasto set nombre = 'S28 renombrada' where id = %L$q$, public._test_get('categoria_a_id'))),
    ('categorias_gasto', 'delete', format($q$delete from public.categorias_gasto where id = %L$q$, public._test_get('categoria_a_id')))
  ) as t(tabla, op, sql)
$$;

-- Huella de todo lo de negocio de una cuenta (para probar que el bloqueo no dejó nada a medias).
create function public._test_s28_huella(p_tid uuid)
returns text language sql security definer set search_path = public, pg_temp as $$
  select md5(coalesce(string_agg(x, '|' order by x), '')) from (
    select 'v' || to_jsonb(v)::text as x from public.viajes v where v.transportista_id = p_tid
    union all select 'e' || to_jsonb(e)::text from public.entregas e where e.transportista_id = p_tid
    union all select 'g' || to_jsonb(g)::text from public.gastos g where g.transportista_id = p_tid
    union all select 'c' || to_jsonb(c)::text from public.clientes c where c.transportista_id = p_tid
    union all select 'd' || to_jsonb(d)::text from public.devoluciones d where d.transportista_id = p_tid
    union all select 'k' || to_jsonb(k)::text from public.camiones k where k.transportista_id = p_tid
    union all select 'u' || to_jsonb(u)::text from public.categorias_gasto u where u.transportista_id = p_tid
  ) s
$$;

-- Un ciclo completo de escritura (alta, cambio y baja en las 7 tablas, más dos funciones
-- que escriben): lo corre quien tenga la sesión de la cuenta. Devuelve OK o 'SQLSTATE|mensaje'.
create function public._test_s28_ciclo()
returns text language plpgsql as $$
declare
  v_cat uuid; v_cli uuid; v_cam uuid; v_via uuid; v_ent uuid; v_dev uuid; v_gas uuid;
  v_cam2 uuid; v_via2 uuid;
begin
  insert into public.categorias_gasto (nombre) values ('S28 cat ciclo') returning id into v_cat;
  insert into public.clientes (nombre) values ('S28 cli ciclo') returning id into v_cli;
  insert into public.camiones (patente) values ('S28CIC') returning id into v_cam;
  insert into public.viajes (origen, destino) values ('S28 o', 'S28 d') returning id into v_via;
  insert into public.entregas (viaje_id, cliente_id) values (v_via, v_cli) returning id into v_ent;
  insert into public.devoluciones (viaje_id, cliente_id, motivo) values (v_via, v_cli, 'otro') returning id into v_dev;
  insert into public.gastos (categoria_id, monto, viaje_id) values (v_cat, 10, v_via) returning id into v_gas;
  update public.categorias_gasto set nombre = 'S28 cat ciclo 2' where id = v_cat;
  update public.clientes set contacto_telefono = '1' where id = v_cli;
  update public.camiones set marca = 'S28' where id = v_cam;
  update public.viajes set observaciones = 'S28' where id = v_via;
  update public.entregas set incidencias = 'S28' where id = v_ent;
  update public.devoluciones set descripcion = 'S28' where id = v_dev;
  update public.gastos set monto = 11 where id = v_gas;
  select c.camion_id into v_cam2 from public.crear_camion('S28CIC2') c;
  select r.viaje_id into v_via2 from public.crear_viaje_con_entregas(gen_random_uuid(), current_date, 'S28 o2', 'S28 d2') r;
  delete from public.gastos where id = v_gas;
  delete from public.devoluciones where id = v_dev;
  delete from public.entregas where id = v_ent;
  delete from public.viajes where id in (v_via, v_via2);
  delete from public.clientes where id = v_cli;
  delete from public.camiones where id in (v_cam, v_cam2);
  delete from public.categorias_gasto where id = v_cat;
  return 'OK';
exception when others then
  return sqlstate || '|' || sqlerrm;
end;
$$;

-- Usuarios: d1 = la dueña de la plataforma (app_metadata); d2 = elan_admin solo en user_metadata
-- (lo puede editar el propio usuario: NO cuenta); d3 = app_metadata con elan_admin en false; d4 = nuevo.
select public._test_set('uid_s28_duena', '28000000-0000-4000-8000-0000000000d1');
select public._test_set('uid_s28_meta_usuario', '28000000-0000-4000-8000-0000000000d2');
select public._test_set('uid_s28_falso', '28000000-0000-4000-8000-0000000000d3');
select public._test_set('uid_s28_nuevo', '28000000-0000-4000-8000-0000000000d4');

insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_s28_duena'))::uuid, 'authenticated', 'authenticated', 'duena-s28@test.elan', '{"elan_admin": true}'::jsonb, '{}'::jsonb),
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_s28_meta_usuario'))::uuid, 'authenticated', 'authenticated', 'meta-s28@test.elan', '{}'::jsonb, '{"elan_admin": true}'::jsonb),
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_s28_falso'))::uuid, 'authenticated', 'authenticated', 'falso-s28@test.elan', '{"elan_admin": false}'::jsonb, '{}'::jsonb),
  ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_s28_nuevo'))::uuid, 'authenticated', 'authenticated', 'nuevo-s28@test.elan', '{}'::jsonb, '{}'::jsonb);

-- Cuentas temporales (creadas como postgres: el trigger del alta les arma su fila).
with c as (insert into public.transportistas (nombre) values ('S28 C') returning id)
select public._test_set('s28_c_id', id::text) from c;
with c as (insert into public.transportistas (nombre) values ('S28 D') returning id)
select public._test_set('s28_d_id', id::text) from c;
with c as (insert into public.transportistas (nombre) values ('S28 G') returning id)
select public._test_set('s28_g_id', id::text) from c;
with c as (insert into public.transportistas (nombre) values ('S28 H') returning id)
select public._test_set('s28_h_id', id::text) from c;

select public._test_set('s28_fin_a', (select fin_prueba::text from public.suscripciones where transportista_id = (public._test_get('tenant_a_id'))::uuid));
select public._test_set('s28_fin_b', (select fin_prueba::text from public.suscripciones where transportista_id = (public._test_get('tenant_b_id'))::uuid));

do $$
begin
  perform public._test_chk(
    '28.0 setup: usuarios y cuentas temporales creados, y cada cuenta nueva (A, B y las temporales) ya tiene su fila de suscripción',
    (select count(*) from auth.users where id::text like '28000000-0000-4000-8000-0000000000d%') = 4
      and (select count(*) from public.suscripciones where transportista_id in (
            (public._test_get('tenant_a_id'))::uuid, (public._test_get('tenant_b_id'))::uuid,
            (public._test_get('s28_c_id'))::uuid, (public._test_get('s28_d_id'))::uuid,
            (public._test_get('s28_g_id'))::uuid, (public._test_get('s28_h_id'))::uuid)) = 6);
end
$$;

-- 28.1 Tablas: RLS, policies, permisos, claves
do $$
declare
  c_caso constant text := '28.1 Tablas: suscripciones y suscripciones_historial con RLS activo y comentario; suscripciones con UNA sola policy (SELECT, authenticated), PK y FK a transportistas con ON DELETE CASCADE; historial sin policies, SIN FK (sobrevive al borrado de la cuenta) y con client_ref único; anon sin ningún permiso; authenticated solo SELECT en suscripciones y nada en la bitácora ni en su secuencia';
  v_rls1 boolean; v_rls2 boolean; v_pol int; v_cmd text; v_roles text; v_pol2 int; v_pk boolean; v_fk text; v_fk2 int; v_uq int;
  v_com boolean; v_anon boolean; v_auth_s boolean; v_auth_w boolean; v_auth_h boolean; v_seq boolean; v_cols boolean;
begin
  select relrowsecurity into v_rls1 from pg_class where oid = 'public.suscripciones'::regclass;
  select relrowsecurity into v_rls2 from pg_class where oid = 'public.suscripciones_historial'::regclass;
  select count(*), min(cmd), min(roles::text) into v_pol, v_cmd, v_roles
    from pg_policies where schemaname = 'public' and tablename = 'suscripciones';
  select count(*) into v_pol2 from pg_policies where schemaname = 'public' and tablename = 'suscripciones_historial';
  select exists (select 1 from pg_index i where i.indrelid = 'public.suscripciones'::regclass and i.indisprimary
                   and (select array_agg(a.attname::text) from pg_attribute a where a.attrelid = i.indrelid and a.attnum = any (i.indkey)) = array['transportista_id']) into v_pk;
  select min(c.confdeltype::text) into v_fk from pg_constraint c
   where c.conrelid = 'public.suscripciones'::regclass and c.contype = 'f' and c.confrelid = 'public.transportistas'::regclass;
  select count(*) into v_fk2 from pg_constraint c where c.conrelid = 'public.suscripciones_historial'::regclass and c.contype = 'f';
  select count(*) into v_uq from pg_constraint c
   where c.conrelid = 'public.suscripciones_historial'::regclass and c.contype = 'u'
     and (select array_agg(a.attname::text) from pg_attribute a where a.attrelid = c.conrelid and a.attnum = any (c.conkey)) = array['client_ref'];
  v_com := obj_description('public.suscripciones'::regclass, 'pg_class') is not null
       and obj_description('public.suscripciones_historial'::regclass, 'pg_class') is not null;
  v_anon := has_table_privilege('anon', 'public.suscripciones', 'select,insert,update,delete,truncate,references,trigger')
         or has_table_privilege('anon', 'public.suscripciones_historial', 'select,insert,update,delete,truncate,references,trigger')
         or has_any_column_privilege('anon', 'public.suscripciones', 'select,insert,update,references')
         or has_any_column_privilege('anon', 'public.suscripciones_historial', 'select,insert,update,references');
  v_auth_s := has_table_privilege('authenticated', 'public.suscripciones', 'select');
  v_auth_w := has_table_privilege('authenticated', 'public.suscripciones', 'insert,update,delete,truncate,references,trigger')
           or has_any_column_privilege('authenticated', 'public.suscripciones', 'insert,update,references');
  v_auth_h := has_table_privilege('authenticated', 'public.suscripciones_historial', 'select,insert,update,delete,truncate,references,trigger')
           or has_any_column_privilege('authenticated', 'public.suscripciones_historial', 'select,insert,update,references');
  v_seq := has_sequence_privilege('authenticated', 'public.suscripciones_historial_id_seq', 'usage,select,update')
        or has_sequence_privilege('anon', 'public.suscripciones_historial_id_seq', 'usage,select,update');
  perform public._test_chk(c_caso,
    v_rls1 and v_rls2 and v_com and v_pol = 1 and v_cmd = 'SELECT' and v_roles = '{authenticated}' and v_pol2 = 0
      and v_pk and v_fk = 'c' and v_fk2 = 0 and v_uq = 1
      and v_anon is false and v_auth_s and v_auth_w is false and v_auth_h is false and v_seq is false,
    format('RLS=%s/%s comentarios=%s | policies suscripciones=%s (%s %s) historial=%s | PK=%s FK cascade=%s FK historial=%s unique client_ref=%s | anon=%s auth select=%s auth escritura=%s auth historial=%s secuencia=%s',
      v_rls1, v_rls2, v_com, v_pol, v_cmd, v_roles, v_pol2, v_pk, v_fk, v_fk2, v_uq, v_anon, v_auth_s, v_auth_w, v_auth_h, v_seq));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.2 Columnas y tipos
do $$
declare
  c_caso constant text := '28.2 Columnas: suscripciones (transportista_id, estado, fin_prueba, pagado_hasta, created_at, updated_at, sin_prueba [021]) y suscripciones_historial (id, transportista_id, admin_user_id, creado_at, pagado_hasta_antes, pagado_hasta_despues, client_ref) con sus tipos y su nulabilidad; los CHECK de estado rechazan un estado inválido y «pagada» sin fecha de pago';
  v_s text[]; v_h text[]; v_chk1 text; v_chk2 text;
begin
  select array_agg(column_name || ':' || data_type || ':' || is_nullable order by ordinal_position) into v_s
    from information_schema.columns where table_schema = 'public' and table_name = 'suscripciones';
  select array_agg(column_name || ':' || data_type || ':' || is_nullable order by ordinal_position) into v_h
    from information_schema.columns where table_schema = 'public' and table_name = 'suscripciones_historial';
  v_chk1 := public._test_s28_intentar(format($q$update public.suscripciones set estado = 'regalada' where transportista_id = %L$q$, public._test_get('s28_c_id')));
  v_chk2 := public._test_s28_intentar(format($q$update public.suscripciones set estado = 'pagada', pagado_hasta = null where transportista_id = %L$q$, public._test_get('s28_c_id')));
  perform public._test_chk(c_caso,
    v_s = array['transportista_id:uuid:NO', 'estado:text:NO', 'fin_prueba:timestamp with time zone:NO',
                'pagado_hasta:timestamp with time zone:YES', 'created_at:timestamp with time zone:NO', 'updated_at:timestamp with time zone:NO',
                'sin_prueba:boolean:NO']
      and v_h = array['id:bigint:NO', 'transportista_id:uuid:NO', 'admin_user_id:uuid:NO', 'creado_at:timestamp with time zone:NO',
                      'pagado_hasta_antes:timestamp with time zone:YES', 'pagado_hasta_despues:timestamp with time zone:NO', 'client_ref:uuid:NO']
      and v_chk1 like '23514|%' and v_chk2 like '23514|%',
    format('suscripciones=%s | historial=%s | estado inválido=%s | pagada sin fecha=%s', v_s, v_h, v_chk1, v_chk2));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.3 Funciones del front: contrato exacto, permisos y search_path
do $$
declare
  c_caso constant text := '28.3 Contrato de las 4 funciones del front: mi_suscripcion() (con sin_prueba al final, desde la 021), soy_admin_elan(), admin_listar_suscripciones() y admin_sumar_mes(uuid, uuid) con exactamente las columnas y tipos acordados, SECURITY DEFINER con search_path fijo, comentario, EXECUTE solo para authenticated (ni anon ni public)';
  v_mal text := '';
  r record;
begin
  for r in
    select * from (values
      ('mi_suscripcion', '', 'TABLE(situacion text, estado text, fin_prueba timestamp with time zone, pagado_hasta timestamp with time zone, vence_el timestamp with time zone, fin_gracia timestamp with time zone, dias_restantes integer, dias_gracia_restantes integer, puede_escribir boolean, ahora timestamp with time zone, sin_prueba boolean)'),
      ('soy_admin_elan', '', 'boolean'),
      ('admin_listar_suscripciones', '', 'TABLE(transportista_id uuid, nombre text, email text, estado text, situacion text, fin_prueba timestamp with time zone, pagado_hasta timestamp with time zone, vence_el timestamp with time zone, dias_restantes integer)'),
      ('admin_sumar_mes', 'p_transportista_id uuid, p_client_ref uuid', 'TABLE(transportista_id uuid, nombre text, email text, estado text, situacion text, fin_prueba timestamp with time zone, pagado_hasta timestamp with time zone, vence_el timestamp with time zone, dias_restantes integer)')
    ) as t(nombre, args, resultado)
  loop
    if not exists (
      select 1 from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = r.nombre
         and pg_get_function_arguments(p.oid) = r.args and pg_get_function_result(p.oid) = r.resultado
         and p.prosecdef and coalesce(p.proconfig::text like '%search_path=public%', false)
         and obj_description(p.oid, 'pg_proc') is not null
         and has_function_privilege('authenticated', p.oid, 'execute')
         and not has_function_privilege('anon', p.oid, 'execute')
         and not has_function_privilege('public', p.oid, 'execute')) then
      v_mal := v_mal || r.nombre || ' ';
    end if;
  end loop;
  perform public._test_chk(c_caso, v_mal = '', format('funciones con algún problema: [%s]', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.4 Helpers y triggers: sin acceso para la API y con search_path fijo
do $$
declare
  c_caso constant text := '28.4 Helpers y funciones de trigger de la 020 (suscripcion_calcular, suscripcion_sumar_ba, suscripcion_fin_del_dia_ba, suscripcion_fin_prueba_nueva, tenant_puede_escribir, fn_bloquear_solo_lectura, fn_crear_suscripcion, fn_suscripciones_proteger, fn_suscripciones_historial_solo_agregar, fn_admin_filas): search_path fijo y sin EXECUTE para anon, authenticated ni public; y llamarlas como authenticated da 42501';
  v_mal text := '';
  r record;
  v_res text;
begin
  for r in
    select p.oid, p.proname from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('suscripcion_calcular', 'suscripcion_sumar_ba', 'suscripcion_fin_del_dia_ba', 'suscripcion_fin_prueba_nueva',
                         'tenant_puede_escribir', 'fn_bloquear_solo_lectura', 'fn_crear_suscripcion', 'fn_suscripciones_proteger',
                         'fn_suscripciones_historial_solo_agregar', 'fn_admin_filas')
  loop
    if not coalesce((select p.proconfig::text like '%search_path=public%' from pg_proc p where p.oid = r.oid), false)
       or has_function_privilege('anon', r.oid, 'execute') or has_function_privilege('authenticated', r.oid, 'execute')
       or has_function_privilege('public', r.oid, 'execute') then
      v_mal := v_mal || r.proname || ' ';
    end if;
  end loop;
  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('suscripcion_calcular', 'suscripcion_sumar_ba', 'suscripcion_fin_del_dia_ba', 'suscripcion_fin_prueba_nueva',
                          'tenant_puede_escribir', 'fn_bloquear_solo_lectura', 'fn_crear_suscripcion', 'fn_suscripciones_proteger',
                          'fn_suscripciones_historial_solo_agregar', 'fn_admin_filas')) <> 10 then
    v_mal := v_mal || '(faltan funciones) ';
  end if;
  perform public._test_chk(c_caso, v_mal = '', format('funciones con algún problema: [%s]', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

select public._test_s28_jwt(public._test_get('uid_a_admin'));
set local role authenticated;

do $$
declare
  c_caso constant text := '28.5 Como authenticated no se pueden ejecutar los helpers: tenant_puede_escribir(), suscripcion_calcular(...), fn_admin_filas(NULL) y fn_crear_suscripcion() dan 42501 (permission denied)';
  v_a text; v_b text; v_c text; v_d text;
begin
  v_a := public._test_s28_intentar('select public.tenant_puede_escribir()');
  v_b := public._test_s28_intentar('select * from public.suscripcion_calcular(now(), null, now())');
  v_c := public._test_s28_intentar('select * from public.fn_admin_filas(null)');
  v_d := public._test_s28_intentar('select public.fn_crear_suscripcion()');
  perform public._test_chk(c_caso,
    v_a like '42501|%' and v_b like '42501|%' and v_c like '42501|%' and v_d like '42501|%',
    format('tenant_puede_escribir=%s | suscripcion_calcular=%s | fn_admin_filas=%s | fn_crear_suscripcion=%s', v_a, v_b, v_c, v_d));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- 28.6 Cuentas nuevas: fila creada por el trigger con ~30 días de prueba
do $$
declare
  c_caso constant text := '28.6 Cuentas nuevas (A y B, creadas por create_transportista en la sección 1): cada una tiene su fila, estado prueba, sin pagado_hasta, y fin_prueba = fin del día de Buenos Aires (23:59:59.999999) de la fecha de hoy + 30 días (entre 30 y 31 días desde ahora); created_at = alta';
  v_mal text := '';
  r record;
begin
  for r in
    select s.*, (public._test_get('tenant_a_id'))::uuid = s.transportista_id as es_a
      from public.suscripciones s
     where s.transportista_id in ((public._test_get('tenant_a_id'))::uuid, (public._test_get('tenant_b_id'))::uuid)
  loop
    if not (r.estado = 'prueba' and r.pagado_hasta is null
            and r.fin_prueba = ((((now() at time zone 'America/Argentina/Buenos_Aires')::date + 30 + 1)::timestamp
                                 at time zone 'America/Argentina/Buenos_Aires') - interval '1 microsecond')
            and r.fin_prueba > now() + interval '30 days' and r.fin_prueba < now() + interval '31 days'
            and (r.fin_prueba at time zone 'America/Argentina/Buenos_Aires')::time = time '23:59:59.999999'
            and r.created_at = now()) then
      v_mal := v_mal || format('[%s: estado=%s pagado=%s fin_prueba=%s] ', r.transportista_id, r.estado, r.pagado_hasta, r.fin_prueba);
    end if;
  end loop;
  perform public._test_chk(c_caso,
    v_mal = '' and (select count(*) from public.suscripciones
                     where transportista_id in ((public._test_get('tenant_a_id'))::uuid, (public._test_get('tenant_b_id'))::uuid)) = 2,
    format('problemas: %s', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.7 El alta pasa por create_transportista sin que nada la trabe
select public._test_s28_jwt(public._test_get('uid_s28_nuevo'));
set local role authenticated;

with ins as (select public.create_transportista('Transportes S28 Nuevo SRL') as id)
select public._test_set('s28_nuevo_tid', id::text) from ins;

reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare
  c_caso constant text := '28.7 Alta real por create_transportista (un usuario nuevo, como authenticated): la cuenta, el miembro admin y la suscripción (prueba, ~30 días) se crean en la misma transacción sin que ningún trigger trabe el alta';
  v_tid uuid := (public._test_get('s28_nuevo_tid'))::uuid;
begin
  perform public._test_chk(c_caso,
    v_tid is not null
      and exists (select 1 from public.miembros m where m.transportista_id = v_tid and m.rol = 'admin'
                    and m.user_id = (public._test_get('uid_s28_nuevo'))::uuid)
      and exists (select 1 from public.suscripciones s where s.transportista_id = v_tid and s.estado = 'prueba'
                    and s.pagado_hasta is null and s.fin_prueba > now() + interval '30 days' and s.fin_prueba < now() + interval '31 days'),
    format('tid=%s', v_tid));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.8 Cuentas existentes: el relleno (30 días de prueba desde que se aplica; sin cortesía)
do $$
declare
  c_caso constant text := '28.8 Cuentas existentes: una cuenta sin fila (se simula apagando el trigger del alta) recibe, con la misma sentencia de relleno de la migración, estado prueba, sin pagado_hasta y fin_prueba = el de una cuenta nueva (~30 días: sin cortesía); repetirla no la cambia; y ninguna cuenta de la base queda sin fila';
  v_id uuid; v_f1 timestamptz; v_f2 timestamptz; v_sin_antes int; v_estado text; v_pagado timestamptz; v_n int; v_huerfanas int;
begin
  alter table public.transportistas disable trigger trg_50_crear_suscripcion;
  insert into public.transportistas (nombre) values ('S28 existente') returning id into v_id;
  alter table public.transportistas enable trigger trg_50_crear_suscripcion;
  select count(*) into v_sin_antes from public.suscripciones where transportista_id = v_id;

  insert into public.suscripciones (transportista_id, estado, fin_prueba)
  select t.id, 'prueba', public.suscripcion_fin_prueba_nueva()
    from public.transportistas t
  on conflict (transportista_id) do nothing;

  select fin_prueba, estado, pagado_hasta into v_f1, v_estado, v_pagado from public.suscripciones where transportista_id = v_id;

  insert into public.suscripciones (transportista_id, estado, fin_prueba)
  select t.id, 'prueba', public.suscripcion_fin_prueba_nueva() + interval '10 days'
    from public.transportistas t
  on conflict (transportista_id) do nothing;
  select fin_prueba into v_f2 from public.suscripciones where transportista_id = v_id;

  select count(*) into v_huerfanas from public.transportistas t where not exists (select 1 from public.suscripciones s where s.transportista_id = t.id);
  select count(*) into v_n from public.suscripciones where transportista_id = v_id;
  perform public._test_set('s28_f_id', v_id::text);
  perform public._test_chk(c_caso,
    v_sin_antes = 0 and v_n = 1 and v_estado = 'prueba' and v_pagado is null
      and v_f1 = public.suscripcion_fin_prueba_nueva() and v_f1 > now() + interval '30 days' and v_f1 < now() + interval '31 days'
      and v_f2 = v_f1 and v_huerfanas = 0
      and (select tgenabled from pg_trigger where tgrelid = 'public.transportistas'::regclass and tgname = 'trg_50_crear_suscripcion') = 'O',
    format('filas antes=%s después=%s estado=%s pagado=%s fin_prueba=%s repetido=%s | cuentas sin fila=%s', v_sin_antes, v_n, v_estado, v_pagado, v_f1, v_f2, v_huerfanas));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.9 RLS de lectura
select public._test_s28_jwt(public._test_get('uid_a_admin'));
set local role authenticated;

do $$
declare
  c_caso constant text := '28.9 RLS de lectura: A (admin) y su chofer ven exactamente la fila de su cuenta (1 fila, la de A) y ninguna de B; B ve solo la suya; un usuario sin cuenta no ve ninguna; anon no puede leer (42501)';
  v_a int; v_a_tid text; v_a_ve_b int; v_todas int;
begin
  select count(*), min(transportista_id::text) into v_a, v_a_tid from public.suscripciones;
  select count(*) into v_a_ve_b from public.suscripciones where transportista_id = (public._test_get('tenant_b_id'))::uuid;
  select count(*) into v_todas from public.suscripciones where transportista_id in (select id from public.transportistas);
  perform public._test_set('s28_9_a', format('%s|%s|%s|%s', v_a, v_a_tid, v_a_ve_b, v_todas));
end
$$;

select public._test_s28_jwt(public._test_get('uid_a_chofer'));
do $$
begin
  perform public._test_set('s28_9_chofer', (select count(*) || '|' || coalesce(min(transportista_id::text), '') from public.suscripciones));
end
$$;

select public._test_s28_jwt(public._test_get('uid_b_admin'));
do $$
begin
  perform public._test_set('s28_9_b', (select count(*) || '|' || coalesce(min(transportista_id::text), '') from public.suscripciones));
end
$$;

select public._test_s28_jwt(public._test_get('uid_sin_tenant'));
do $$
begin
  perform public._test_set('s28_9_sin', (select count(*)::text from public.suscripciones));
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform public._test_set('s28_9_anon', public._test_s28_intentar('select count(*) from public.suscripciones'));
end
$$;

reset role;

do $$
declare
  c_caso constant text := '28.9 RLS de lectura: A (admin) y su chofer ven exactamente la fila de su cuenta (1 fila, la de A) y ninguna de B; B ve solo la suya; un usuario sin cuenta no ve ninguna; anon no puede leer (42501)';
begin
  perform public._test_chk(c_caso,
    public._test_get('s28_9_a') = format('1|%s|0|1', public._test_get('tenant_a_id'))
      and public._test_get('s28_9_chofer') = '1|' || public._test_get('tenant_a_id')
      and public._test_get('s28_9_b') = '1|' || public._test_get('tenant_b_id')
      and public._test_get('s28_9_sin') = '0'
      and public._test_get('s28_9_anon') like '42501|%',
    format('A=%s | chofer=%s | B=%s | sin cuenta=%s | anon=%s', public._test_get('s28_9_a'), public._test_get('s28_9_chofer'),
      public._test_get('s28_9_b'), public._test_get('s28_9_sin'), public._test_get('s28_9_anon')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.10 Nadie de afuera escribe: ni la tabla ni la bitácora
select public._test_s28_jwt(public._test_get('uid_a_admin'));
set local role authenticated;

do $$
begin
  perform public._test_set('s28_10_a', concat_ws(' ## ',
    public._test_s28_intentar(format($q$insert into public.suscripciones (transportista_id, fin_prueba) values (%L, now())$q$, public._test_get('s28_c_id'))),
    public._test_s28_intentar($q$update public.suscripciones set pagado_hasta = now() + interval '5 years', estado = 'pagada'$q$),
    public._test_s28_intentar($q$update public.suscripciones set fin_prueba = now() + interval '5 years'$q$),
    public._test_s28_intentar($q$delete from public.suscripciones$q$),
    public._test_s28_intentar($q$select count(*) from public.suscripciones_historial$q$),
    public._test_s28_intentar(format($q$insert into public.suscripciones_historial (transportista_id, admin_user_id, pagado_hasta_despues, client_ref) values (%L, %L, now(), gen_random_uuid())$q$, public._test_get('tenant_a_id'), public._test_get('uid_a_admin'))),
    public._test_s28_intentar($q$update public.suscripciones_historial set pagado_hasta_despues = now()$q$),
    public._test_s28_intentar($q$delete from public.suscripciones_historial$q$)));
end
$$;

select public._test_s28_jwt(public._test_get('uid_a_chofer'));
do $$
begin
  perform public._test_set('s28_10_chofer', concat_ws(' ## ',
    public._test_s28_intentar($q$update public.suscripciones set pagado_hasta = now() + interval '5 years', estado = 'pagada'$q$),
    public._test_s28_intentar($q$delete from public.suscripciones$q$)));
end
$$;

select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform public._test_set('s28_10_anon', concat_ws(' ## ',
    public._test_s28_intentar(format($q$insert into public.suscripciones (transportista_id, fin_prueba) values (%L, now())$q$, public._test_get('s28_c_id'))),
    public._test_s28_intentar($q$update public.suscripciones set pagado_hasta = now()$q$),
    public._test_s28_intentar($q$select count(*) from public.suscripciones_historial$q$),
    public._test_s28_intentar($q$delete from public.suscripciones_historial$q$)));
end
$$;

reset role;

do $$
declare
  c_caso constant text := '28.10 Nadie de afuera escribe: authenticated (admin y chofer) y anon no pueden insertar, cambiar ni borrar suscripciones (42501), ni leer ni escribir la bitácora (42501); la fila de A queda intacta (sigue en prueba, sin pagado_hasta)';
  v_a text := public._test_get('s28_10_a');
  v_ch text := public._test_get('s28_10_chofer');
  v_an text := public._test_get('s28_10_anon');
  v_ok boolean;
begin
  select bool_and(x like '42501|%') into v_ok
    from unnest(string_to_array(v_a || ' ## ' || v_ch || ' ## ' || v_an, ' ## ')) as x;
  perform public._test_chk(c_caso,
    v_ok and cardinality(string_to_array(v_a || ' ## ' || v_ch || ' ## ' || v_an, ' ## ')) = 14
      and (select estado = 'prueba' and pagado_hasta is null and fin_prueba = (public._test_get('s28_fin_a'))::timestamptz
             from public.suscripciones where transportista_id = (public._test_get('tenant_a_id'))::uuid),
    format('A=%s | chofer=%s | anon=%s', v_a, v_ch, v_an));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.11 fin_prueba (y la cuenta y el alta) inmutables
do $$
declare
  c_caso constant text := '28.11 Inmutabilidad: nadie cambia fin_prueba, transportista_id ni created_at (ni siquiera postgres: 42501 por trigger), pero pagado_hasta/estado sí se pueden actualizar con una fecha de pago válida';
  v_a text; v_b text; v_c text; v_d text; v_fin timestamptz; v_fin_despues timestamptz;
begin
  select fin_prueba into v_fin from public.suscripciones where transportista_id = (public._test_get('s28_c_id'))::uuid;
  v_a := public._test_s28_intentar(format($q$update public.suscripciones set fin_prueba = fin_prueba + interval '1 day' where transportista_id = %L$q$, public._test_get('s28_c_id')));
  v_b := public._test_s28_intentar(format($q$update public.suscripciones set transportista_id = %L where transportista_id = %L$q$, public._test_get('s28_d_id'), public._test_get('s28_c_id')));
  v_c := public._test_s28_intentar(format($q$update public.suscripciones set created_at = created_at - interval '1 day' where transportista_id = %L$q$, public._test_get('s28_c_id')));
  v_d := public._test_s28_intentar(format($q$update public.suscripciones set estado = 'pagada', pagado_hasta = now() + interval '1 day' where transportista_id = %L$q$, public._test_get('s28_c_id')));
  select fin_prueba into v_fin_despues from public.suscripciones where transportista_id = (public._test_get('s28_c_id'))::uuid;
  perform public._test_s28_fijar((public._test_get('s28_c_id'))::uuid, v_fin, null);
  perform public._test_chk(c_caso,
    v_a like '42501|suscripciones.fin_prueba no se puede cambiar|%' and v_b like '42501|suscripciones.transportista_id no se puede cambiar|%'
      and v_c like '42501|suscripciones.created_at no se puede cambiar|%' and v_d = 'OK' and v_fin_despues = v_fin
      and (select tgenabled from pg_trigger where tgrelid = 'public.suscripciones'::regclass and tgname = 'trg_10_proteger_fin_prueba') = 'O',
    format('fin_prueba=%s | transportista_id=%s | created_at=%s | pagado_hasta=%s | fin_prueba intacto=%s', v_a, v_b, v_c, v_d, v_fin_despues = v_fin));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.12 Bitácora: solo agregado y sin FK
do $$
declare
  c_caso constant text := '28.12 Bitácora de solo agregado: se puede insertar (incluso para una cuenta que no existe: sin FK), pero UPDATE, DELETE y TRUNCATE dan 42501 y un client_ref repetido da 23505 (unique); la fila queda igual';
  v_tid constant uuid := '28000000-0000-4000-8000-00000000f001';
  v_ref constant uuid := '28000000-0000-4000-8000-00000000f0f1';
  v_ins text; v_upd text; v_del text; v_tru text; v_dup text; v_n int;
begin
  v_ins := public._test_s28_intentar(format($q$insert into public.suscripciones_historial (transportista_id, admin_user_id, pagado_hasta_antes, pagado_hasta_despues, client_ref) values (%L, %L, null, '2031-01-31 23:59:59.999999-03', %L)$q$, v_tid, public._test_get('uid_s28_duena'), v_ref));
  v_upd := public._test_s28_intentar(format($q$update public.suscripciones_historial set pagado_hasta_despues = now() where client_ref = %L$q$, v_ref));
  v_del := public._test_s28_intentar(format($q$delete from public.suscripciones_historial where client_ref = %L$q$, v_ref));
  v_tru := public._test_s28_intentar($q$truncate public.suscripciones_historial$q$);
  v_dup := public._test_s28_intentar(format($q$insert into public.suscripciones_historial (transportista_id, admin_user_id, pagado_hasta_despues, client_ref) values (%L, %L, now(), %L)$q$, v_tid, public._test_get('uid_s28_duena'), v_ref));
  select count(*) into v_n from public.suscripciones_historial where client_ref = v_ref and pagado_hasta_despues = '2031-01-31 23:59:59.999999-03';
  perform public._test_chk(c_caso,
    v_ins = 'OK' and v_upd like '42501|%' and v_del like '42501|%' and v_tru like '42501|%' and v_dup like '23505|%' and v_n = 1,
    format('insert=%s | update=%s | delete=%s | truncate=%s | duplicado=%s | filas=%s', v_ins, v_upd, v_del, v_tru, v_dup, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.13 La función única de situación, en todos sus bordes (fechas fabricadas)
-- F = fin de la prueba, P = pagado_hasta; ambos son «fin de día» de Buenos Aires.
do $$
declare
  c_caso constant text := '28.13 suscripcion_calcular: la situación en cada borde (estricto): prueba hasta un instante antes de fin_prueba; gracia desde fin_prueba hasta un instante antes de fin_gracia (= vence_el + 7 días); solo_lectura desde fin_gracia inclusive; al_dia solo si pagado_hasta > ahora (en el instante exacto de pagado_hasta ya no); un pago anterior a la prueba no cambia nada; y puede_escribir es false únicamente en solo_lectura';
  v_mal text := '';
  r record;
  v_sit text; v_pue boolean;
begin
  for r in
    select * from (values
      ('1 prueba: un instante antes de fin_prueba', timestamptz '2030-03-10 23:59:59.999999-03', null::timestamptz, timestamptz '2030-03-10 23:59:59.999998-03', 'prueba'),
      ('2 gracia: en el instante de fin_prueba', timestamptz '2030-03-10 23:59:59.999999-03', null, timestamptz '2030-03-10 23:59:59.999999-03', 'gracia'),
      ('3 gracia: un instante antes de fin_gracia', timestamptz '2030-03-10 23:59:59.999999-03', null, timestamptz '2030-03-17 23:59:59.999998-03', 'gracia'),
      ('4 solo_lectura: en el instante de fin_gracia', timestamptz '2030-03-10 23:59:59.999999-03', null, timestamptz '2030-03-17 23:59:59.999999-03', 'solo_lectura'),
      ('5 solo_lectura: un instante después', timestamptz '2030-03-10 23:59:59.999999-03', null, timestamptz '2030-03-18 00:00:00-03', 'solo_lectura'),
      ('6 al_dia: pagó durante la prueba', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-04-10 23:59:59.999999-03', timestamptz '2030-03-01 12:00:00-03', 'al_dia'),
      ('7 al_dia: un instante antes de pagado_hasta', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-04-10 23:59:59.999999-03', timestamptz '2030-04-10 23:59:59.999998-03', 'al_dia'),
      ('8 gracia: en el instante de pagado_hasta', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-04-10 23:59:59.999999-03', timestamptz '2030-04-10 23:59:59.999999-03', 'gracia'),
      ('9 gracia: un instante antes de pagado_hasta + 7 días', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-04-10 23:59:59.999999-03', timestamptz '2030-04-17 23:59:59.999998-03', 'gracia'),
      ('10 solo_lectura: en pagado_hasta + 7 días', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-04-10 23:59:59.999999-03', timestamptz '2030-04-17 23:59:59.999999-03', 'solo_lectura'),
      ('11 prueba: pago anterior a la prueba, durante la prueba', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-02-28 12:00:00-03', timestamptz '2030-03-05 12:00:00-03', 'prueba'),
      ('12 prueba: pagado_hasta = ahora exacto (no es al_dia)', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-03-05 12:00:00-03', timestamptz '2030-03-05 12:00:00-03', 'prueba'),
      ('13 gracia: pago anterior, justo al vencer la prueba', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-02-28 12:00:00-03', timestamptz '2030-03-10 23:59:59.999999-03', 'gracia'),
      ('14 solo_lectura: pago anterior, el vencimiento sigue siendo fin_prueba', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-02-28 12:00:00-03', timestamptz '2030-03-17 23:59:59.999999-03', 'solo_lectura'),
      ('15 prueba: mucho antes', timestamptz '2030-03-10 23:59:59.999999-03', null, timestamptz '2020-01-01 00:00:00-03', 'prueba')
    ) as t(etiqueta, fin_prueba, pagado, ahora, esperada)
  loop
    select c.situacion, c.puede_escribir into v_sit, v_pue
      from public.suscripcion_calcular(r.fin_prueba, r.pagado, r.ahora) c;
    if v_sit is distinct from r.esperada or v_pue is distinct from (r.esperada <> 'solo_lectura') then
      v_mal := v_mal || format('[%s: dio %s/%s] ', r.etiqueta, v_sit, v_pue);
    end if;
  end loop;
  perform public._test_chk(c_caso, v_mal = '', format('casos mal: %s', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.14 suscripcion_calcular: vence_el = greatest(fin_prueba, coalesce(pagado_hasta, fin_prueba)) y fin_gracia = vence_el + 7 días, iguales aunque la zona horaria de la sesión sea otra (Pacific/Auckland)';
  v_mal text := '';
  r record;
  v_tz text := current_setting('timezone');
  v_pasada int;
  v_v timestamptz; v_g timestamptz;
begin
  for v_pasada in 1..2 loop
    if v_pasada = 2 then
      perform set_config('timezone', 'Pacific/Auckland', true);
    end if;
    for r in
      select * from (values
        ('F sin pago', timestamptz '2030-03-10 23:59:59.999999-03', null::timestamptz, timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-03-17 23:59:59.999999-03'),
        ('pagó después de la prueba', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-04-10 23:59:59.999999-03', timestamptz '2030-04-10 23:59:59.999999-03', timestamptz '2030-04-17 23:59:59.999999-03'),
        ('pago anterior a la prueba', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-02-28 12:00:00-03', timestamptz '2030-03-10 23:59:59.999999-03', timestamptz '2030-03-17 23:59:59.999999-03')
      ) as t(etiqueta, fin_prueba, pagado, vence, gracia)
    loop
      select c.vence_el, c.fin_gracia into v_v, v_g
        from public.suscripcion_calcular(r.fin_prueba, r.pagado, timestamptz '2030-03-01 12:00:00-03') c;
      if v_v is distinct from r.vence or v_g is distinct from r.gracia then
        v_mal := v_mal || format('[pasada %s, %s: vence_el=%s fin_gracia=%s] ', v_pasada, r.etiqueta, v_v, v_g);
      end if;
    end loop;
  end loop;
  perform set_config('timezone', v_tz, true);
  perform public._test_chk(c_caso, v_mal = '', format('casos mal: %s', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.15 Días de calendario de Buenos Aires: dias_restantes (hasta vence_el) y dias_gracia_restantes (hasta fin_gracia) cuentan fechas locales, nunca menos de 0, y no dependen de la zona de la sesión: 00:00 y 23:59 de Buenos Aires del mismo día dan lo mismo; una hora UTC que ya es «mañana» pero acá es todavía «hoy» no suma un día';
  v_mal text := '';
  r record;
  v_d int; v_gd int; v_pasada int;
  v_tz text := current_setting('timezone');
begin
  for v_pasada in 1..2 loop
    if v_pasada = 2 then
      perform set_config('timezone', 'Pacific/Auckland', true);
    end if;
    for r in
      select * from (values
        ('al empezar el día del vencimiento', timestamptz '2030-03-10 00:00:00-03', null::timestamptz, 0, 7),
        ('el día antes, a un instante de medianoche', timestamptz '2030-03-09 23:59:59.999999-03', null, 1, 8),
        ('cinco días antes', timestamptz '2030-03-05 12:00:00-03', null, 5, 12),
        ('02:30 UTC del 11 = 23:30 del 10 en Buenos Aires', timestamptz '2030-03-11 02:30:00+00', null, 0, 7),
        ('03:00 UTC del 10 = 00:00 del 10 en Buenos Aires', timestamptz '2030-03-10 03:00:00+00', null, 0, 7),
        ('02:59:59 UTC del 10 = 23:59:59 del 9 en Buenos Aires', timestamptz '2030-03-10 02:59:59+00', null, 1, 8),
        ('un instante antes de fin_gracia', timestamptz '2030-03-17 23:59:59.999998-03', null, 0, 0),
        ('pasada la gracia: nunca negativo', timestamptz '2030-03-20 12:00:00-03', null, 0, 0),
        ('un día después del vencimiento', timestamptz '2030-03-11 00:00:00-03', null, 0, 6),
        ('pagada: faltan 5 días para pagado_hasta', timestamptz '2030-04-05 10:00:00-03', timestamptz '2030-04-10 23:59:59.999999-03', 5, 12)
      ) as t(etiqueta, ahora, pagado, dias, dias_gracia)
    loop
      select c.dias_restantes, c.dias_gracia_restantes into v_d, v_gd
        from public.suscripcion_calcular(timestamptz '2030-03-10 23:59:59.999999-03', r.pagado, r.ahora) c;
      if v_d is distinct from r.dias or v_gd is distinct from r.dias_gracia then
        v_mal := v_mal || format('[pasada %s, %s: dio %s/%s, esperaba %s/%s] ', v_pasada, r.etiqueta, v_d, v_gd, r.dias, r.dias_gracia);
      end if;
    end loop;
  end loop;
  perform set_config('timezone', v_tz, true);
  perform public._test_chk(c_caso, v_mal = '', format('casos mal: %s', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.16 Datos que faltan = situación desconocida = se puede escribir: suscripcion_calcular con fin_prueba o ahora NULL da situacion NULL y puede_escribir true (nunca bloquea)';
  r1 record; r2 record;
begin
  select * into r1 from public.suscripcion_calcular(null, null, now());
  select * into r2 from public.suscripcion_calcular(timestamptz '2030-03-10 23:59:59.999999-03', null, null);
  perform public._test_chk(c_caso,
    r1.situacion is null and r1.puede_escribir is true and r2.situacion is null and r2.puede_escribir is true,
    format('fin_prueba NULL: situacion=%s puede=%s | ahora NULL: situacion=%s puede=%s', r1.situacion, r1.puede_escribir, r2.situacion, r2.puede_escribir));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.17 mi_suscripcion(): la cuenta recién creada (A) y cada situación con fechas fabricadas
select public._test_s28_jwt(public._test_get('uid_a_admin'));

do $$
declare
  c_caso constant text := '28.17 mi_suscripcion() de A (cuenta nueva): UNA fila con situacion prueba, estado prueba, pagado_hasta NULL, vence_el = fin_prueba, fin_gracia = fin_prueba + 7 días, dias_restantes 30, dias_gracia_restantes 37, puede_escribir true y ahora = now()';
  r record; v_n int;
begin
  select count(*) into v_n from public.mi_suscripcion();
  select * into r from public.mi_suscripcion();
  perform public._test_chk(c_caso,
    v_n = 1 and r.situacion = 'prueba' and r.estado = 'prueba' and r.pagado_hasta is null
      and r.fin_prueba = (public._test_get('s28_fin_a'))::timestamptz and r.vence_el = r.fin_prueba
      and r.fin_gracia = r.fin_prueba + interval '7 days' and r.dias_restantes = 30 and r.dias_gracia_restantes = 37
      and r.puede_escribir is true and r.ahora = now(),
    format('filas=%s situacion=%s estado=%s pagado=%s dias=%s/%s puede=%s ahora=%s', v_n, r.situacion, r.estado, r.pagado_hasta,
      r.dias_restantes, r.dias_gracia_restantes, r.puede_escribir, r.ahora));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

select set_config('request.jwt.claims', '', true);

do $$
declare
  c_caso constant text := '28.18 mi_suscripcion() con fechas fabricadas sobre A, en los bordes de ahora: al_dia (pagado_hasta = ahora + 1 µs), gracia (pagado_hasta = ahora; fin_prueba = ahora), prueba (fin_prueba = ahora + 1 µs), gracia un instante antes de fin_gracia y solo_lectura justo en fin_gracia (puede_escribir false, dias 0/0)';
  v_tid uuid := (public._test_get('tenant_a_id'))::uuid;
  v_mal text := '';
  r record;
  v_sit text; v_est text; v_pue boolean; v_d int; v_gd int;
begin
  for r in
    select * from (values
      ('al_dia: pagado_hasta = ahora + 1 µs', now() - interval '40 days', now() + interval '1 microsecond', 'al_dia', 'pagada', true, 0, 7),
      ('gracia: pagado_hasta = ahora', now() - interval '40 days', now(), 'gracia', 'pagada', true, 0, 7),
      ('prueba: fin_prueba = ahora + 1 µs', now() + interval '1 microsecond', null::timestamptz, 'prueba', 'prueba', true, 0, 7),
      ('gracia: fin_prueba = ahora', now(), null, 'gracia', 'prueba', true, 0, 7),
      ('gracia: un instante antes de fin_gracia', public.suscripcion_sumar_ba(now(), interval '-7 days') + interval '1 microsecond', null, 'gracia', 'prueba', true, 0, 0),
      ('solo_lectura: justo en fin_gracia', public.suscripcion_sumar_ba(now(), interval '-7 days'), null, 'solo_lectura', 'prueba', false, 0, 0)
    ) as t(etiqueta, fin_prueba, pagado, situacion, estado, puede, dias, dias_gracia)
  loop
    perform public._test_s28_fijar(v_tid, r.fin_prueba, r.pagado);
    perform public._test_s28_jwt(public._test_get('uid_a_admin'));
    select m.situacion, m.estado, m.puede_escribir, m.dias_restantes, m.dias_gracia_restantes into v_sit, v_est, v_pue, v_d, v_gd
      from public.mi_suscripcion() m;
    if v_sit is distinct from r.situacion or v_est is distinct from r.estado or v_pue is distinct from r.puede
       or (r.situacion = 'solo_lectura' and (v_d is distinct from r.dias or v_gd is distinct from r.dias_gracia)) then
      v_mal := v_mal || format('[%s: dio %s/%s/%s dias %s/%s] ', r.etiqueta, v_sit, v_est, v_pue, v_d, v_gd);
    end if;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, v_mal = '', format('casos mal: %s', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.19 Cada cuenta ve la suya; sin cuenta, 0 filas; anon sin acceso
do $$
begin
  perform public._test_s28_fijar((public._test_get('tenant_a_id'))::uuid, now() - interval '40 days', null);
  perform public._test_s28_fijar((public._test_get('tenant_b_id'))::uuid, now() - interval '40 days', now() + interval '5 days');
end
$$;

select public._test_s28_jwt(public._test_get('uid_a_admin'));
set local role authenticated;
do $$
begin
  perform public._test_set('s28_19_a', (select format('%s|%s|%s', count(*), min(situacion), min(estado)) from public.mi_suscripcion()));
end
$$;
select public._test_s28_jwt(public._test_get('uid_a_chofer'));
do $$
begin
  perform public._test_set('s28_19_chofer', (select format('%s|%s|%s', count(*), min(situacion), min(estado)) from public.mi_suscripcion()));
end
$$;
select public._test_s28_jwt(public._test_get('uid_b_admin'));
do $$
begin
  perform public._test_set('s28_19_b', (select format('%s|%s|%s|%s', count(*), min(situacion), min(estado), min(dias_restantes)) from public.mi_suscripcion()));
end
$$;
select public._test_s28_jwt(public._test_get('uid_sin_tenant'));
do $$
begin
  perform public._test_set('s28_19_sin', (select count(*)::text from public.mi_suscripcion()));
end
$$;
select set_config('request.jwt.claims', '', true);
set local role anon;
do $$
begin
  perform public._test_set('s28_19_anon', public._test_s28_intentar('select * from public.mi_suscripcion()')
    || ' ## ' || public._test_s28_intentar('select public.soy_admin_elan()')
    || ' ## ' || public._test_s28_intentar('select * from public.admin_listar_suscripciones()')
    || ' ## ' || public._test_s28_intentar(format('select * from public.admin_sumar_mes(%L, gen_random_uuid())', public._test_get('tenant_a_id'))));
end
$$;
reset role;

do $$
declare
  c_caso constant text := '28.19 Como authenticated cada cuenta ve solo la suya en mi_suscripcion(): A (y su chofer) solo_lectura, B al día con 5 días restantes, el usuario sin cuenta 0 filas; anon recibe 42501 en mi_suscripcion, soy_admin_elan, admin_listar_suscripciones y admin_sumar_mes';
  v_anon text[] := string_to_array(public._test_get('s28_19_anon'), ' ## ');
begin
  perform public._test_chk(c_caso,
    public._test_get('s28_19_a') = '1|solo_lectura|prueba' and public._test_get('s28_19_chofer') = '1|solo_lectura|prueba'
      and public._test_get('s28_19_b') = '1|al_dia|pagada|5' and public._test_get('s28_19_sin') = '0'
      and cardinality(v_anon) = 4 and (select bool_and(x like '42501|%') from unnest(v_anon) x),
    format('A=%s | chofer=%s | B=%s | sin cuenta=%s | anon=%s', public._test_get('s28_19_a'), public._test_get('s28_19_chofer'),
      public._test_get('s28_19_b'), public._test_get('s28_19_sin'), public._test_get('s28_19_anon')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- ---------------------------------------------------------------------
-- BLOQUEO en solo lectura (A ya está en solo_lectura: fin_prueba hace 40 días)
-- ---------------------------------------------------------------------
do $$
declare
  v_tid uuid := (public._test_get('tenant_a_id'))::uuid;
begin
  -- Un gasto suelto de A para probar vincular_gastos_a_viaje (creado como postgres, sin JWT).
  insert into public.gastos (transportista_id, categoria_id, monto)
  values (v_tid, (public._test_get('categoria_global_peajes_id'))::uuid, 7)
  returning id into v_tid;
  perform public._test_set('s28_gasto_suelto', v_tid::text);
  perform public._test_set('s28_huella_a', public._test_s28_huella((public._test_get('tenant_a_id'))::uuid));
  perform public._test_set('s28_huella_a_viaje', (select md5(to_jsonb(v)::text) from public.viajes v where v.id = (public._test_get('viaje_a_id'))::uuid));
end
$$;

select public._test_s28_jwt(public._test_get('uid_a_admin'));
set local role authenticated;

do $$
declare
  c_esperado constant text := 'PT402|suscripcion_vencida|Tu suscripción venció. Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar la suscripción.|Paga la suscripción para volver a cargar datos.';
  c_caso text;
  r record;
  v_res text;
  v_mal text;
  v_tablas text[] := array['viajes', 'entregas', 'gastos', 'clientes', 'devoluciones', 'camiones', 'categorias_gasto'];
  v_t text;
  v_n int := 0;
begin
  foreach v_t in array v_tablas loop
    v_n := v_n + 1;
    c_caso := format('28.%s Bloqueo en solo lectura, tabla %s: INSERT, UPDATE y DELETE directos dan SQLSTATE PT402 con message suscripcion_vencida, el detail y el hint en español acordados', 19 + v_n, v_t);
    v_mal := '';
    for r in select * from public._test_s28_stmts() s where s.tabla = v_t loop
      v_res := public._test_s28_intentar(r.sql);
      if v_res is distinct from c_esperado then
        v_mal := v_mal || format('[%s: %s] ', r.op, v_res);
      end if;
    end loop;
    perform public._test_chk(c_caso, v_mal = '', format('operaciones mal: %s', v_mal));
  end loop;
exception when others then
  perform public._test_chk('28.20-28.26 Bloqueo directo en las 7 tablas', false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.27 El bloqueo es de sentencia: un UPDATE o DELETE que no afecta ninguna fila (where false) y un INSERT ... SELECT sin filas también dan PT402 en solo lectura, igual que si afectaran filas';
  v_a text; v_b text; v_c text;
begin
  v_a := public._test_s28_intentar($q$update public.viajes set observaciones = 'x' where false$q$);
  v_b := public._test_s28_intentar($q$delete from public.gastos where false$q$);
  v_c := public._test_s28_intentar($q$insert into public.clientes (nombre) select 'x' where false$q$);
  perform public._test_chk(c_caso,
    v_a like 'PT402|suscripcion_vencida|%' and v_b like 'PT402|suscripcion_vencida|%' and v_c like 'PT402|suscripcion_vencida|%',
    format('update=%s | delete=%s | insert select=%s', v_a, v_b, v_c));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_esperado constant text := 'PT402|suscripcion_vencida|Tu suscripción venció. Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar la suscripción.|Paga la suscripción para volver a cargar datos.';
  c_caso constant text := '28.28 Las funciones que escriben esas tablas también quedan bloqueadas en solo lectura (PT402 completo, sin escrituras a medias): crear_viaje_con_entregas, actualizar_viaje_con_entregas, crear_camion y vincular_gastos_a_viaje (el gasto suelto sigue suelto)';
  v_a text; v_b text; v_c text; v_d text;
begin
  v_a := public._test_s28_intentar($q$select * from public.crear_viaje_con_entregas('28000000-0000-4000-8000-0000000c0001', date '2026-03-10', 'S28 o', 'S28 d')$q$);
  v_b := public._test_s28_intentar(format($q$select public.actualizar_viaje_con_entregas(%L, date '2026-03-11', 'S28 o', 'S28 d', null::uuid, null::numeric, null::numeric, null::numeric, null::text, null::numeric, '[]'::jsonb)$q$, public._test_get('viaje_a_id')));
  v_c := public._test_s28_intentar($q$select * from public.crear_camion('S28ZZZ')$q$);
  v_d := public._test_s28_intentar(format($q$select * from public.vincular_gastos_a_viaje(%L, array[%L]::uuid[])$q$, public._test_get('viaje_a_id'), public._test_get('s28_gasto_suelto')));
  perform public._test_chk(c_caso,
    v_a = c_esperado and v_b = c_esperado and v_c = c_esperado and v_d = c_esperado,
    format('crear_viaje=%s | actualizar_viaje=%s | crear_camion=%s | vincular_gastos=%s', v_a, v_b, v_c, v_d));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_esperado constant text := 'PT402|suscripcion_vencida|Tu suscripción venció. Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar la suscripción.|Paga la suscripción para volver a cargar datos.';
  c_caso constant text := '28.29 Una función SECURITY DEFINER (dueña postgres, que se saltea RLS) que escribe las 7 tablas también recibe PT402: el bloqueo mira al usuario del JWT, no a quien ejecuta; INSERT, UPDATE y DELETE en las 7 (21 sentencias)';
  r record;
  v_res text;
  v_mal text := '';
  v_n int := 0;
begin
  for r in select * from public._test_s28_stmts() loop
    v_n := v_n + 1;
    v_res := public._test_s28_definer(r.sql);
    if v_res is distinct from c_esperado then
      v_mal := v_mal || format('[%s %s: %s] ', r.tabla, r.op, v_res);
    end if;
  end loop;
  perform public._test_chk(c_caso, v_mal = '' and v_n = 21, format('sentencias=%s | mal: %s', v_n, v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare
  c_caso constant text := '28.30 Nada quedó a medias: después de todos los intentos bloqueados, lo de negocio de A (las 7 tablas) tiene la misma huella que antes, el viaje de A no cambió, el gasto suelto sigue suelto y no existe el viaje con ese client_ref ni el camión S28ZZZ';
begin
  perform public._test_chk(c_caso,
    public._test_s28_huella((public._test_get('tenant_a_id'))::uuid) = public._test_get('s28_huella_a')
      and (select md5(to_jsonb(v)::text) from public.viajes v where v.id = (public._test_get('viaje_a_id'))::uuid) = public._test_get('s28_huella_a_viaje')
      and (select viaje_id is null from public.gastos where id = (public._test_get('s28_gasto_suelto'))::uuid)
      and not exists (select 1 from public.viajes where client_ref = '28000000-0000-4000-8000-0000000c0001')
      and not exists (select 1 from public.camiones where patente like 'S28%'),
    'huella o filas distintas');
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.31 En solo lectura se sigue leyendo y andan el tema y el color de miembros y los reportes (el nombre y el camión activo se bloquean desde la 022: ver sección 30)
select public._test_s28_jwt(public._test_get('uid_a_admin'));
set local role authenticated;

do $$
declare
  c_caso constant text := '28.31 En solo lectura se sigue leyendo (viajes, gastos, mi_suscripcion) y NO se bloquean: el tema y el color de miembros ni el insert de reportes; el nombre de la cuenta (transportistas, admin) sí se bloquea con PT402 y no cambia (022)';
  v_leer int; v_sit text; v_a text; v_b text; v_c text; v_d text; v_nombre text; v_tema text; v_color text; v_rep int;
begin
  select count(*) into v_leer from public.viajes;
  select situacion into v_sit from public.mi_suscripcion();
  v_a := public._test_s28_intentar($q$update public.miembros set tema = 'light' where user_id = auth.uid()$q$);
  v_b := public._test_s28_intentar($q$update public.miembros set color_acento = '#112233' where user_id = auth.uid()$q$);
  v_c := public._test_s28_intentar($q$update public.miembros set tema = tema, color_acento = color_acento where user_id = auth.uid()$q$);
  v_d := public._test_s28_intentar(format($q$update public.transportistas set nombre = 'Transportes A S28' where id = %L$q$, public._test_get('tenant_a_id')));
  select nombre into v_nombre from public.transportistas where id = (public._test_get('tenant_a_id'))::uuid;
  select tema, color_acento into v_tema, v_color from public.miembros where user_id = auth.uid();
  v_rep := 0;
  if public._test_s28_intentar($q$insert into public.reportes (mensaje, pantalla, contexto, client_ref) values ('S28 prueba', '/inicio', '{"version": "1.0.0", "en_linea": true, "errores": []}', '28000000-0000-4000-8000-0000000a0001')$q$) = 'OK' then
    v_rep := 1;
  end if;
  perform public._test_chk(c_caso,
    v_leer > 0 and v_sit = 'solo_lectura' and v_a = 'OK' and v_b = 'OK' and v_c = 'OK' and v_d like 'PT402|suscripcion_vencida|%'
      and v_nombre = 'Transportes A SRL' and v_tema = 'light' and v_color = '#112233' and v_rep = 1,
    format('viajes leídos=%s situacion=%s | tema=%s color=%s miembros=%s | nombre=%s (%s) | reporte=%s', v_leer, v_sit, v_a, v_b, v_c, v_d, v_nombre, v_rep));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- Se devuelven el tema, el color y el nombre a como estaban en el setup.
update public.miembros set tema = 'dark', color_acento = '#F59E0B' where user_id = (public._test_get('uid_a_admin'))::uuid;
update public.transportistas set nombre = 'Transportes A SRL' where id = (public._test_get('tenant_a_id'))::uuid;

-- 28.32 En gracia, al día y en prueba se escribe en las 7 tablas (y con las funciones)
select public._test_s28_jwt(public._test_get('uid_a_admin'));
set local role authenticated;

do $$
declare
  c_caso constant text := '28.32 Se puede escribir (alta, cambio y baja en las 7 tablas, más crear_viaje_con_entregas y crear_camion) en gracia (vencida hace 3 días), con el borde de gracia (fin_prueba = ahora), al día (pagado_hasta futuro) y en prueba; mientras que en solo_lectura el mismo ciclo falla con PT402 en la primera sentencia';
  v_mal text := '';
  r record;
  v_res text;
begin
  for r in
    select * from (values
      ('gracia (3 días vencida)', now() - interval '3 days', null::timestamptz, 'OK'),
      ('gracia (borde: fin_prueba = ahora)', now(), null, 'OK'),
      ('gracia (borde: un instante antes de fin_gracia)', (((now() at time zone 'America/Argentina/Buenos_Aires') - interval '7 days') at time zone 'America/Argentina/Buenos_Aires') + interval '1 microsecond', null, 'OK'),
      ('al_dia', now() - interval '40 days', now() + interval '10 days', 'OK'),
      ('prueba', now() + interval '10 days', null, 'OK'),
      ('solo_lectura (borde: justo en fin_gracia)', (((now() at time zone 'America/Argentina/Buenos_Aires') - interval '7 days') at time zone 'America/Argentina/Buenos_Aires'), null, 'PT402|suscripcion_vencida')
    ) as t(etiqueta, fin_prueba, pagado, esperado)
  loop
    perform public._test_s28_fijar((public._test_get('tenant_a_id'))::uuid, r.fin_prueba, r.pagado);
    v_res := public._test_s28_ciclo();
    if v_res is distinct from r.esperado then
      v_mal := v_mal || format('[%s: %s] ', r.etiqueta, v_res);
    end if;
  end loop;
  perform public._test_chk(c_caso, v_mal = '', format('casos mal: %s', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- 28.33 Falla abierta
select public._test_s28_fijar((public._test_get('tenant_a_id'))::uuid, now() - interval '40 days', null);

do $$
declare
  c_caso constant text := '28.33 Falla abierta, sin cuenta (SQL Editor / postgres sin JWT): con A en solo_lectura, postgres igual puede insertar, cambiar y borrar en las 7 tablas (service role, migraciones, borrado en cascada de un tenant)';
  v_res text;
  v_mal text := '';
  v_cli uuid;
begin
  insert into public.clientes (transportista_id, nombre) values ((public._test_get('tenant_a_id'))::uuid, 'S28 sin JWT') returning id into v_cli;
  update public.clientes set contacto_telefono = '9' where id = v_cli;
  update public.camiones set marca = marca where id = (public._test_get('camion_a_id'))::uuid;
  update public.viajes set observaciones = observaciones where id = (public._test_get('viaje_a_id'))::uuid;
  update public.entregas set incidencias = incidencias where id = (public._test_get('entrega_a_id'))::uuid;
  update public.gastos set monto = monto where id = (public._test_get('gasto_a_id'))::uuid;
  update public.devoluciones set descripcion = descripcion where id = (public._test_get('devolucion_a_id'))::uuid;
  update public.categorias_gasto set nombre = nombre where id = (public._test_get('categoria_a_id'))::uuid;
  delete from public.clientes where id = v_cli;
  insert into public.categorias_gasto (transportista_id, nombre) values ((public._test_get('tenant_a_id'))::uuid, 'S28 sin JWT') returning id into v_cli;
  delete from public.categorias_gasto where id = v_cli;
  perform public._test_chk(c_caso, true);
exception when others then
  perform public._test_chk(c_caso, false, sqlstate || ' ' || sqlerrm);
end
$$;

set local role service_role;
do $$
declare
  c_caso constant text := '28.34 Falla abierta, service_role (sin usuario en el JWT): con A en solo_lectura puede insertar, cambiar y borrar una categoría global (transportista_id NULL) y cambiar un viaje de A';
  v_a text; v_b text; v_c text; v_d text;
begin
  v_a := public._test_s28_intentar($q$insert into public.categorias_gasto (nombre, transportista_id) values ('S28 global', null)$q$);
  v_b := public._test_s28_intentar($q$update public.categorias_gasto set activa = activa where nombre = 'S28 global'$q$);
  v_c := public._test_s28_intentar($q$delete from public.categorias_gasto where nombre = 'S28 global'$q$);
  v_d := public._test_s28_intentar(format($q$update public.viajes set observaciones = observaciones where id = %L$q$, public._test_get('viaje_a_id')));
  perform public._test_chk(c_caso, v_a = 'OK' and v_b = 'OK' and v_c = 'OK' and v_d = 'OK',
    format('insert=%s | update=%s | delete=%s | viaje=%s', v_a, v_b, v_c, v_d));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;
reset role;

select public._test_s28_jwt(public._test_get('uid_sin_tenant'));
set local role authenticated;
do $$
declare
  c_caso constant text := '28.35 Falla abierta, usuario sin cuenta: el bloqueo no lo frena (no es PT402); recibe el 42501 de siempre («No perteneces a ningún transportista») al intentar crear algo';
  v_a text; v_b text;
begin
  v_a := public._test_s28_intentar($q$insert into public.categorias_gasto (nombre) values ('S28 sin cuenta')$q$);
  v_b := public._test_s28_intentar($q$insert into public.clientes (nombre) values ('S28 sin cuenta')$q$);
  perform public._test_chk(c_caso, v_a like '42501|%' and v_b like '42501|%' and v_a not like 'PT402%' and v_b not like 'PT402%',
    format('categoria=%s | cliente=%s', v_a, v_b));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;
reset role;
select set_config('request.jwt.claims', '', true);

-- 28.36 Sin fila de suscripción: se permite
do $$
begin
  delete from public.suscripciones where transportista_id = (public._test_get('tenant_a_id'))::uuid;
end
$$;

select public._test_s28_jwt(public._test_get('uid_a_admin'));
set local role authenticated;
do $$
declare
  c_caso constant text := '28.36 Falla abierta, cuenta sin fila de suscripción: A puede escribir (el ciclo completo da OK) y mi_suscripcion() devuelve 0 filas; la pantalla no la bloquea';
  v_res text; v_n int;
begin
  v_res := public._test_s28_ciclo();
  select count(*) into v_n from public.mi_suscripcion();
  perform public._test_chk(c_caso, v_res = 'OK' and v_n = 0, format('ciclo=%s filas de mi_suscripcion=%s', v_res, v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;
reset role;
select set_config('request.jwt.claims', '', true);

-- Se repone la fila de A en solo_lectura (la inserta postgres con fechas fabricadas).
insert into public.suscripciones (transportista_id, estado, fin_prueba)
values ((public._test_get('tenant_a_id'))::uuid, 'prueba', now() - interval '40 days');

-- 28.37 Borrado en cascada de una cuenta en solo_lectura
do $$
declare
  c_caso constant text := '28.37 Borrar una cuenta que está en solo_lectura (service role / SQL Editor, sin JWT) funciona: el borrado en cascada de viajes, entregas, gastos, clientes, devoluciones, camiones y categorías no recibe PT402, y se va también su fila de suscripción';
  v_e uuid; v_cli uuid; v_via uuid; v_cat uuid; v_n int;
begin
  insert into public.transportistas (nombre) values ('S28 E') returning id into v_e;
  perform public._test_s28_fijar(v_e, now() - interval '40 days', null);
  insert into public.clientes (transportista_id, nombre) values (v_e, 'S28 E cli') returning id into v_cli;
  insert into public.camiones (transportista_id, patente) values (v_e, 'S28EEE');
  insert into public.viajes (transportista_id, origen, destino) values (v_e, 'o', 'd') returning id into v_via;
  insert into public.entregas (transportista_id, viaje_id, cliente_id) values (v_e, v_via, v_cli);
  insert into public.devoluciones (transportista_id, viaje_id, cliente_id, motivo) values (v_e, v_via, v_cli, 'otro');
  insert into public.categorias_gasto (transportista_id, nombre) values (v_e, 'S28 E cat') returning id into v_cat;
  insert into public.gastos (transportista_id, categoria_id, monto, viaje_id) values (v_e, v_cat, 3, v_via);
  -- gastos tiene FK RESTRICT a viajes y a categorías: se borran primero (ya sin JWT) y después la cuenta.
  delete from public.gastos where transportista_id = v_e;
  delete from public.transportistas where id = v_e;
  select count(*) into v_n from (
    select 1 from public.viajes where transportista_id = v_e union all select 1 from public.clientes where transportista_id = v_e
    union all select 1 from public.camiones where transportista_id = v_e union all select 1 from public.entregas where transportista_id = v_e
    union all select 1 from public.devoluciones where transportista_id = v_e union all select 1 from public.categorias_gasto where transportista_id = v_e
    union all select 1 from public.suscripciones where transportista_id = v_e) s;
  perform public._test_chk(c_caso, v_n = 0, format('filas que quedaron=%s', v_n));
exception when others then
  perform public._test_chk(c_caso, false, sqlstate || ' ' || sqlerrm);
end
$$;

-- 28.37b Falla abierta por excepción: se rompe a propósito la lectura de tenant_puede_escribir()
-- (se renombra una columna que lee, dentro de la transacción, y se devuelve) con A en solo_lectura.
do $$
declare
  c_caso constant text := '28.37b Falla abierta por excepción: si tenant_puede_escribir() no puede leer la suscripción (columna renombrada a propósito) devuelve true igual (con aviso WARNING) y A, en solo_lectura, puede insertar; al devolver la columna, vuelve a bloquear con PT402';
  v_puede boolean; v_ins text; v_despues text;
begin
  perform public._test_s28_jwt(public._test_get('uid_a_admin'));
  alter table public.suscripciones rename column pagado_hasta to pagado_hasta_x;
  v_puede := public.tenant_puede_escribir();
  insert into public.clientes (transportista_id, nombre) values ((public._test_get('tenant_a_id'))::uuid, 'S28 falla abierta');
  delete from public.clientes where nombre = 'S28 falla abierta';
  alter table public.suscripciones rename column pagado_hasta_x to pagado_hasta;
  v_despues := public._test_s28_intentar($q$insert into public.clientes (nombre) values ('S28 otra')$q$);
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, v_puede is true and v_despues like 'PT402|suscripcion_vencida|%', format('puede=%s | después de devolver la columna=%s', v_puede, v_despues));
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, false, sqlstate || ' ' || sqlerrm);
end
$$;

-- ---------------------------------------------------------------------
-- Prueba de inventario: toda tabla de negocio de public tiene el trigger de bloqueo
-- ---------------------------------------------------------------------
create function public._test_s28_sin_bloqueo()
returns text[] language sql stable as $$
  select array_agg(c.relname::text order by c.relname)
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and c.relname not in ('transportistas', 'miembros', 'reportes', 'suscripciones', 'suscripciones_historial')
     and not exists (
       select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
        where t.tgrelid = c.oid and not t.tgisinternal and t.tgenabled = 'O'
          and p.proname = 'fn_bloquear_solo_lectura' and p.pronamespace = 'public'::regnamespace
          -- 30 = BEFORE (2) + INSERT (4) + DELETE (8) + UPDATE (16), y NO es de fila (1): de sentencia.
          and t.tgtype = 30)
$$;

-- Desde la 022: transportistas (UPDATE OF nombre) y miembros (UPDATE OF camion_activo_id) llevan el mismo
-- trigger pero SOLO en esa columna: BEFORE (2) + UPDATE (16) = 18, de sentencia, habilitado, con lista de columnas.
create function public._test_s28_parciales()
returns text[] language sql stable as $$
  select array_agg(t.tgrelid::regclass::text || '.' || (
           select string_agg(a.attname::text, ',' order by a.attname)
             from unnest(t.tgattr::int2[]) k(attnum) join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = k.attnum)
         order by t.tgrelid::regclass::text)
    from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal and t.tgenabled = 'O' and t.tgname = 'trg_05_bloquear_solo_lectura'
     and p.proname = 'fn_bloquear_solo_lectura' and p.pronamespace = 'public'::regnamespace
     and t.tgtype = 18 and cardinality(t.tgattr::int2[]) > 0
$$;

do $$
declare
  c_caso constant text := '28.38 Inventario: ninguna tabla de public queda fuera del bloqueo, salvo las exentas a propósito (reportes, suscripciones, suscripciones_historial, que NO llevan el trigger; transportistas y miembros lo llevan SOLO en una columna, desde la 022); las 7 de negocio que lo llevan entero son exactamente viajes, entregas, gastos, clientes, devoluciones, camiones y categorias_gasto, con trg_05_bloquear_solo_lectura BEFORE de sentencia en INSERT, UPDATE y DELETE; y transportistas (UPDATE OF nombre) y miembros (UPDATE OF camion_activo_id) llevan uno solo cada una, BEFORE UPDATE de sentencia y nada más';
  v_sin text[]; v_con text[]; v_exentas int; v_exentas_con_trigger int; v_nombres int; v_parc text[]; v_pt int;
begin
  v_sin := public._test_s28_sin_bloqueo();
  select array_agg(distinct t.tgrelid::regclass::text order by t.tgrelid::regclass::text) into v_con
    from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal and p.proname = 'fn_bloquear_solo_lectura' and p.pronamespace = 'public'::regnamespace
     and t.tgtype = 30;
  select count(*) into v_exentas from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
     and c.relname in ('transportistas', 'miembros', 'reportes', 'suscripciones', 'suscripciones_historial');
  select count(*) into v_exentas_con_trigger from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal and p.proname = 'fn_bloquear_solo_lectura'
     and t.tgrelid::regclass::text in ('reportes', 'suscripciones', 'suscripciones_historial');
  select count(*) into v_nombres from pg_trigger t
   where not t.tgisinternal and t.tgname = 'trg_05_bloquear_solo_lectura'
     and t.tgrelid::regclass::text in ('camiones', 'categorias_gasto', 'clientes', 'devoluciones', 'entregas', 'gastos', 'viajes');
  v_parc := public._test_s28_parciales();
  select count(*) into v_pt from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal and p.proname = 'fn_bloquear_solo_lectura' and p.pronamespace = 'public'::regnamespace
     and t.tgrelid::regclass::text in ('transportistas', 'miembros');
  perform public._test_chk(c_caso,
    v_sin is null and v_exentas = 5 and v_exentas_con_trigger = 0 and v_nombres = 7
      and v_con = array['camiones', 'categorias_gasto', 'clientes', 'devoluciones', 'entregas', 'gastos', 'viajes']::text[]
      and v_parc = array['miembros.camion_activo_id', 'transportistas.nombre']::text[] and v_pt = 2,
    format('tablas sin bloqueo=%s | con bloqueo entero=%s | exentas que existen=%s | exentas con trigger=%s | triggers trg_05=%s | parciales=%s | triggers en transportistas y miembros=%s', v_sin, v_con, v_exentas, v_exentas_con_trigger, v_nombres, v_parc, v_pt));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.39 El inventario detecta los olvidos: una tabla nueva de negocio en public SIN el trigger aparece en la lista de tablas sin bloqueo; con el trigger, desaparece; y un trigger apagado o de fila cuenta como ausente; a una de las 7 le falta el trigger (aparece en la lista), y a transportistas o miembros les falta, se les amplía a toda la tabla, se les cambia la columna, se les pone AFTER, de fila o apagado (la lista de parciales deja de ser la esperada), o se les suma otra columna';
  v_a text[]; v_b text[]; v_c text[]; v_d text[]; v_e text[]; v_mal text := ''; v_x text[];
  c_ok constant text[] := array['miembros.camion_activo_id', 'transportistas.nombre']::text[];
  v_def_c text; v_def_m text; v_def_t text;
begin
  -- Las definiciones reales (las de la migración) se guardan para devolverlas tal cual al final.
  select pg_get_triggerdef(oid) into v_def_c from pg_trigger where tgrelid = 'public.camiones'::regclass and tgname = 'trg_05_bloquear_solo_lectura';
  select pg_get_triggerdef(oid) into v_def_m from pg_trigger where tgrelid = 'public.miembros'::regclass and tgname = 'trg_05_bloquear_solo_lectura';
  select pg_get_triggerdef(oid) into v_def_t from pg_trigger where tgrelid = 'public.transportistas'::regclass and tgname = 'trg_05_bloquear_solo_lectura';
  create table public._test_s28_nueva (id int, transportista_id uuid);
  v_a := public._test_s28_sin_bloqueo();
  create trigger trg_05_bloquear_solo_lectura before insert or update or delete on public._test_s28_nueva
    for each statement execute function public.fn_bloquear_solo_lectura();
  v_b := public._test_s28_sin_bloqueo();
  alter table public._test_s28_nueva disable trigger trg_05_bloquear_solo_lectura;
  v_c := public._test_s28_sin_bloqueo();
  drop trigger trg_05_bloquear_solo_lectura on public._test_s28_nueva;
  create trigger trg_05_bloquear_solo_lectura before insert or update or delete on public._test_s28_nueva
    for each row execute function public.fn_bloquear_solo_lectura();
  v_d := public._test_s28_sin_bloqueo();
  drop table public._test_s28_nueva;
  -- Una de las 7 sin el trigger.
  drop trigger trg_05_bloquear_solo_lectura on public.camiones;
  v_e := public._test_s28_sin_bloqueo();
  execute v_def_c;
  -- transportistas y miembros: cada variante mala debe sacar la lista de parciales de lo esperado.
  drop trigger trg_05_bloquear_solo_lectura on public.miembros;
  v_x := public._test_s28_parciales();
  if v_x is not distinct from c_ok then v_mal := v_mal || '[miembros sin trigger] '; end if;
  create trigger trg_05_bloquear_solo_lectura before update on public.miembros
    for each statement execute function public.fn_bloquear_solo_lectura();
  v_x := public._test_s28_parciales();
  if v_x is not distinct from c_ok then v_mal := v_mal || '[miembros sin OF] '; end if;
  drop trigger trg_05_bloquear_solo_lectura on public.miembros;
  create trigger trg_05_bloquear_solo_lectura after update of camion_activo_id on public.miembros
    for each statement execute function public.fn_bloquear_solo_lectura();
  v_x := public._test_s28_parciales();
  if v_x is not distinct from c_ok then v_mal := v_mal || '[miembros AFTER] '; end if;
  drop trigger trg_05_bloquear_solo_lectura on public.miembros;
  create trigger trg_05_bloquear_solo_lectura before update of camion_activo_id on public.miembros
    for each row execute function public.fn_bloquear_solo_lectura();
  v_x := public._test_s28_parciales();
  if v_x is not distinct from c_ok then v_mal := v_mal || '[miembros de fila] '; end if;
  drop trigger trg_05_bloquear_solo_lectura on public.miembros;
  create trigger trg_05_bloquear_solo_lectura before update of camion_activo_id, tema on public.miembros
    for each statement execute function public.fn_bloquear_solo_lectura();
  v_x := public._test_s28_parciales();
  if v_x is not distinct from c_ok then v_mal := v_mal || '[miembros con otra columna] '; end if;
  drop trigger trg_05_bloquear_solo_lectura on public.miembros;
  create trigger trg_05_bloquear_solo_lectura before update of camion_activo_id on public.miembros
    for each statement execute function public.fn_bloquear_solo_lectura();
  alter table public.miembros disable trigger trg_05_bloquear_solo_lectura;
  v_x := public._test_s28_parciales();
  if v_x is not distinct from c_ok then v_mal := v_mal || '[miembros apagado] '; end if;
  alter table public.miembros enable trigger trg_05_bloquear_solo_lectura;
  drop trigger trg_05_bloquear_solo_lectura on public.transportistas;
  v_x := public._test_s28_parciales();
  if v_x is not distinct from c_ok then v_mal := v_mal || '[transportistas sin trigger] '; end if;
  create trigger trg_05_bloquear_solo_lectura before insert or update or delete on public.transportistas
    for each statement execute function public.fn_bloquear_solo_lectura();
  v_x := public._test_s28_parciales();
  if v_x is not distinct from c_ok then v_mal := v_mal || '[transportistas entera] '; end if;
  drop trigger trg_05_bloquear_solo_lectura on public.transportistas;
  drop trigger if exists trg_05_bloquear_solo_lectura on public.miembros;
  execute v_def_t;
  execute v_def_m;
  perform public._test_chk(c_caso,
    v_a = array['_test_s28_nueva']::text[] and v_b is null and v_c = array['_test_s28_nueva']::text[] and v_d = array['_test_s28_nueva']::text[]
      and public._test_s28_sin_bloqueo() is null and v_e = array['camiones']::text[]
      and v_mal = '' and public._test_s28_parciales() = c_ok,
    format('sin trigger=%s | con trigger=%s | trigger apagado=%s | trigger de fila=%s | camiones sin trigger=%s | parciales que no se detectaron: %s', v_a, v_b, v_c, v_d, v_e, v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- ---------------------------------------------------------------------
-- La dueña de la plataforma
-- ---------------------------------------------------------------------
do $$
declare
  c_caso constant text := '28.40 soy_admin_elan(): true solo para el usuario marcado en auth.users.raw_app_meta_data (elan_admin = true); false para una cuenta común (admin y chofer), para el usuario sin cuenta, para quien tiene la marca solo en user_metadata (lo edita el propio usuario), para elan_admin = false, para quien tiene la marca solo en el token (app_metadata del JWT) y para sin sesión';
  v_mal text := '';
  r record;
  v_res boolean;
begin
  for r in
    select * from (values
      ('dueña', public._test_get('uid_s28_duena'), null::jsonb, true),
      ('admin común', public._test_get('uid_a_admin'), null, false),
      ('chofer', public._test_get('uid_a_chofer'), null, false),
      ('sin cuenta', public._test_get('uid_sin_tenant'), null, false),
      ('marca en user_metadata', public._test_get('uid_s28_meta_usuario'), null, false),
      ('elan_admin false', public._test_get('uid_s28_falso'), null, false),
      ('marca solo en el token', public._test_get('uid_a_admin'), '{"elan_admin": true}'::jsonb, false),
      ('sin sesión', null, null, false)
    ) as t(etiqueta, uid, token_app_meta, esperado)
  loop
    perform set_config('request.jwt.claims',
      case when r.uid is null then ''
           else json_build_object('sub', r.uid, 'role', 'authenticated', 'app_metadata', coalesce(r.token_app_meta, '{}'::jsonb))::text end, true);
    v_res := public.soy_admin_elan();
    if v_res is distinct from r.esperado then
      v_mal := v_mal || format('[%s: dio %s] ', r.etiqueta, v_res);
    end if;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, v_mal = '', format('casos mal: %s', v_mal));
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.41 Rechazo a quien no es la dueña: admin_listar_suscripciones() y admin_sumar_mes() dan 42501 («No tienes permiso») para un admin común, un chofer, un usuario sin cuenta, la marca en user_metadata, elan_admin false y sin sesión; y NADA cambia (ni la fila de A ni la bitácora)';
  v_mal text := '';
  r record;
  v_a text; v_b text;
  v_hist_antes int; v_hist_despues int; v_pagado_antes timestamptz; v_pagado_despues timestamptz;
begin
  select count(*) into v_hist_antes from public.suscripciones_historial;
  select pagado_hasta into v_pagado_antes from public.suscripciones where transportista_id = (public._test_get('tenant_a_id'))::uuid;
  for r in
    select * from (values
      ('admin común', public._test_get('uid_a_admin')),
      ('chofer', public._test_get('uid_a_chofer')),
      ('sin cuenta', public._test_get('uid_sin_tenant')),
      ('marca en user_metadata', public._test_get('uid_s28_meta_usuario')),
      ('elan_admin false', public._test_get('uid_s28_falso')),
      ('sin sesión', null)
    ) as t(etiqueta, uid)
  loop
    perform set_config('request.jwt.claims',
      case when r.uid is null then '' else json_build_object('sub', r.uid, 'role', 'authenticated')::text end, true);
    v_a := public._test_s28_intentar('select * from public.admin_listar_suscripciones()');
    v_b := public._test_s28_intentar(format('select * from public.admin_sumar_mes(%L, gen_random_uuid())', public._test_get('tenant_a_id')));
    if v_a not like '42501|No tienes permiso para esta operación|%' or v_b not like '42501|No tienes permiso para esta operación|%' then
      v_mal := v_mal || format('[%s: listar=%s | sumar=%s] ', r.etiqueta, v_a, v_b);
    end if;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_hist_despues from public.suscripciones_historial;
  select pagado_hasta into v_pagado_despues from public.suscripciones where transportista_id = (public._test_get('tenant_a_id'))::uuid;
  perform public._test_chk(c_caso, v_mal = '' and v_hist_antes = v_hist_despues and v_pagado_antes is not distinct from v_pagado_despues,
    format('casos mal: %s | bitácora %s -> %s | pagado_hasta de A %s -> %s', v_mal, v_hist_antes, v_hist_despues, v_pagado_antes, v_pagado_despues));
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Estado de las cuentas para probar el listado y la suma:
--   C: en prueba, nunca pagó (fin_prueba +20 días)       D: pagó y venció hace 2 días (gracia)
--   G: fin_prueba 2030-01-31 (literal)                    H: en solo_lectura (vencida hace 50 días)
--   F: «cuenta existente» (relleno), en solo_lectura      A: solo_lectura       B: al día
select public._test_s28_fijar((public._test_get('s28_c_id'))::uuid, public.suscripcion_fin_del_dia_ba(now() + interval '20 days'), null);
select public._test_s28_fijar((public._test_get('s28_d_id'))::uuid, now() - interval '60 days', now() - interval '2 days');
select public._test_s28_fijar((public._test_get('s28_g_id'))::uuid, timestamptz '2030-01-31 23:59:59.999999-03', null);
select public._test_s28_fijar((public._test_get('s28_h_id'))::uuid, now() - interval '50 days', null);
select public._test_s28_fijar((public._test_get('s28_f_id'))::uuid, now() - interval '60 days', null);

select public._test_s28_jwt(public._test_get('uid_s28_duena'));
set local role authenticated;

do $$
declare
  v_soy boolean; v_n int; v_orden boolean; v_email_a text; v_email_c text; v_n_chofer int;
  r_a record;
begin
  v_soy := public.soy_admin_elan();
  select count(*) into v_n from public.admin_listar_suscripciones();
  perform public._test_set('s28_42', format('%s|%s', v_soy, v_n));
  select bool_and(ok) into v_orden from (
    select (vence_el >= lag(vence_el) over (order by rn)) is not false as ok from (
      select l.*, row_number() over () as rn from public.admin_listar_suscripciones() l) x) y;
  select email into v_email_a from public.admin_listar_suscripciones() where transportista_id = (public._test_get('tenant_a_id'))::uuid;
  select email into v_email_c from public.admin_listar_suscripciones() where transportista_id = (public._test_get('s28_c_id'))::uuid;
  select count(*) into v_n_chofer from public.admin_listar_suscripciones() where email = 'chofer-a@test.elan';
  select * into r_a from public.admin_listar_suscripciones() where transportista_id = (public._test_get('tenant_a_id'))::uuid;
  perform public._test_set('s28_42b', format('%s|%s|%s|%s|%s|%s|%s', v_orden, v_email_a, coalesce(v_email_c, 'NULL'), v_n_chofer, r_a.nombre, r_a.situacion, r_a.estado));
exception when others then
  perform public._test_set('s28_42', 'ERROR ' || sqlerrm);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare
  c_caso constant text := '28.42 La dueña (como authenticated, con la API real) llama soy_admin_elan() = true y admin_listar_suscripciones(): una fila por cuenta (tantas como transportistas), ordenada por vence_el (y después nombre), con el correo del miembro admin de cada cuenta (el de A es el del admin, no el del chofer; una cuenta sin miembros tiene correo NULL) y los mismos datos que la tabla';
  v_total int;
begin
  select count(*) into v_total from public.transportistas;
  perform public._test_chk(c_caso,
    public._test_get('s28_42') = format('t|%s', v_total)
      and public._test_get('s28_42b') = 't|admin-a@test.elan|NULL|0|Transportes A SRL|solo_lectura|prueba',
    format('s28_42=%s (total de cuentas=%s) | s28_42b=%s', public._test_get('s28_42'), v_total, public._test_get('s28_42b')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.43 admin_listar_suscripciones(): cada fila coincide con la tabla suscripciones y con la función de cálculo (estado, fin_prueba, pagado_hasta, situacion, vence_el, dias_restantes en días de calendario de Buenos Aires) y el orden es por vence_el, luego nombre y luego id';
  v_mal text := '';
  r record;
  v_ordenado boolean;
begin
  perform public._test_s28_jwt(public._test_get('uid_s28_duena'));
  for r in
    select l.*, s.estado as s_estado, s.fin_prueba as s_fin, s.pagado_hasta as s_pagado, c.situacion as c_sit, c.vence_el as c_vence, c.dias_restantes as c_dias
      from public.admin_listar_suscripciones() l
      join public.suscripciones s on s.transportista_id = l.transportista_id
      cross join lateral public.suscripcion_calcular(s.fin_prueba, s.pagado_hasta, now()) c
  loop
    if r.estado is distinct from r.s_estado or r.fin_prueba is distinct from r.s_fin or r.pagado_hasta is distinct from r.s_pagado
       or r.situacion is distinct from r.c_sit or r.vence_el is distinct from r.c_vence or r.dias_restantes is distinct from r.c_dias then
      v_mal := v_mal || format('[%s] ', r.nombre);
    end if;
  end loop;
  select (select array_agg(transportista_id order by rn) from (select l.transportista_id, row_number() over () as rn from public.admin_listar_suscripciones() l) x)
       = (select array_agg(l.transportista_id order by l.vence_el, l.nombre, l.transportista_id) from public.admin_listar_suscripciones() l)
    into v_ordenado;
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, v_mal = '' and v_ordenado, format('filas que no coinciden: %s | ordenado=%s', v_mal, v_ordenado));
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- admin_sumar_mes: cada caso de suma
do $$
declare
  c_caso constant text := '28.44 admin_sumar_mes sobre una cuenta en PRUEBA que nunca pagó (C): pagado_hasta = fin_prueba + 1 mes (suma desde el vencimiento vigente, no desde hoy), estado pagada, situacion al_dia, y la fila devuelta trae las 9 columnas con el nombre y la fecha de vencimiento = pagado_hasta; segunda suma (otro client_ref): otro mes desde ese pagado_hasta';
  v_c uuid := (public._test_get('s28_c_id'))::uuid;
  v_fin timestamptz; v_esp1 timestamptz; v_esp2 timestamptz;
  r1 record; r2 record;
begin
  select fin_prueba into v_fin from public.suscripciones where transportista_id = v_c;
  v_esp1 := ((v_fin at time zone 'America/Argentina/Buenos_Aires') + interval '1 month') at time zone 'America/Argentina/Buenos_Aires';
  v_esp2 := ((v_esp1 at time zone 'America/Argentina/Buenos_Aires') + interval '1 month') at time zone 'America/Argentina/Buenos_Aires';
  perform public._test_s28_jwt(public._test_get('uid_s28_duena'));
  select * into r1 from public.admin_sumar_mes(v_c, '28000000-0000-4000-8000-0000000b0001');
  select * into r2 from public.admin_sumar_mes(v_c, '28000000-0000-4000-8000-0000000b0002');
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso,
    r1.transportista_id = v_c and r1.nombre = 'S28 C' and r1.email is null and r1.estado = 'pagada' and r1.situacion = 'al_dia'
      and r1.fin_prueba = v_fin and r1.pagado_hasta = v_esp1 and r1.vence_el = v_esp1
      and r1.dias_restantes = ((v_esp1 at time zone 'America/Argentina/Buenos_Aires')::date - (now() at time zone 'America/Argentina/Buenos_Aires')::date)
      and r2.pagado_hasta = v_esp2 and r2.vence_el = v_esp2 and r2.estado = 'pagada' and r2.situacion = 'al_dia'
      and (select pagado_hasta from public.suscripciones where transportista_id = v_c) = v_esp2,
    format('1ª: pagado=%s esperado=%s estado=%s situacion=%s | 2ª: pagado=%s esperado=%s', r1.pagado_hasta, v_esp1, r1.estado, r1.situacion, r2.pagado_hasta, v_esp2));
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.45 admin_sumar_mes sobre una cuenta que pagó y venció hace 2 días, en gracia (D): suma desde HOY, no desde el vencimiento viejo: pagado_hasta = fin del día de Buenos Aires de (hoy + 1 mes), situacion al_dia; y la fila de B (al día con 5 días) suma desde su pagado_hasta vigente';
  v_d uuid := (public._test_get('s28_d_id'))::uuid;
  v_b uuid := (public._test_get('tenant_b_id'))::uuid;
  v_esp_d timestamptz; v_esp_b timestamptz; v_pagado_b timestamptz;
  rd record; rb record;
begin
  v_esp_d := ((((now() at time zone 'America/Argentina/Buenos_Aires') + interval '1 month')::date + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires') - interval '1 microsecond';
  select pagado_hasta into v_pagado_b from public.suscripciones where transportista_id = v_b;
  v_esp_b := ((((v_pagado_b at time zone 'America/Argentina/Buenos_Aires') + interval '1 month')::date + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires') - interval '1 microsecond';
  perform public._test_s28_jwt(public._test_get('uid_s28_duena'));
  select * into rd from public.admin_sumar_mes(v_d, '28000000-0000-4000-8000-0000000b0003');
  select * into rb from public.admin_sumar_mes(v_b, '28000000-0000-4000-8000-0000000b0004');
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso,
    rd.pagado_hasta = v_esp_d and rd.situacion = 'al_dia' and rd.estado = 'pagada'
      and (rd.pagado_hasta at time zone 'America/Argentina/Buenos_Aires')::time = time '23:59:59.999999'
      and rb.pagado_hasta = v_esp_b and rb.situacion = 'al_dia',
    format('D: pagado=%s esperado=%s situacion=%s | B: pagado=%s esperado=%s', rd.pagado_hasta, v_esp_d, rd.situacion, rb.pagado_hasta, v_esp_b));
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.46 admin_sumar_mes sobre cuentas en SOLO LECTURA (H, F): suma desde hoy (fin del día de hoy + 1 mes) y la cuenta vuelve a situacion al_dia; el borde de fin de mes se acota (fin_prueba 31/01/2030 + 1 mes = 28/02/2030 23:59:59.999999, en una cuenta G con fin_prueba en el futuro); y el resultado no depende de la zona horaria de la sesión (Pacific/Auckland)';
  v_h uuid := (public._test_get('s28_h_id'))::uuid;
  v_f uuid := (public._test_get('s28_f_id'))::uuid;
  v_g uuid := (public._test_get('s28_g_id'))::uuid;
  v_esp timestamptz; v_sit_antes text;
  rh record; rf record; rg record;
  v_tz text := current_setting('timezone');
begin
  v_esp := ((((now() at time zone 'America/Argentina/Buenos_Aires') + interval '1 month')::date + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires') - interval '1 microsecond';
  perform public._test_s28_jwt(public._test_get('uid_s28_duena'));
  select situacion into v_sit_antes from public.admin_listar_suscripciones() where transportista_id = v_h;
  select * into rh from public.admin_sumar_mes(v_h, '28000000-0000-4000-8000-0000000b0005');
  perform set_config('timezone', 'Pacific/Auckland', true);
  select * into rf from public.admin_sumar_mes(v_f, '28000000-0000-4000-8000-0000000b0006');
  select * into rg from public.admin_sumar_mes(v_g, '28000000-0000-4000-8000-0000000b0007');
  perform set_config('timezone', v_tz, true);
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso,
    v_sit_antes = 'solo_lectura' and rh.pagado_hasta = v_esp and rh.situacion = 'al_dia'
      and rf.pagado_hasta = v_esp and rf.situacion = 'al_dia'
      and rg.pagado_hasta = timestamptz '2030-02-28 23:59:59.999999-03' and rg.situacion = 'al_dia',
    format('antes=%s | H=%s (%s) | F=%s (%s) | G=%s (esperado 2030-02-28 23:59:59.999999-03) | esperado hoy+1 mes=%s', v_sit_antes, rh.pagado_hasta, rh.situacion, rf.pagado_hasta, rf.situacion, rg.pagado_hasta, v_esp));
exception when others then
  perform set_config('timezone', v_tz, true);
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.47 Idempotencia: repetir admin_sumar_mes con el MISMO client_ref no suma de nuevo y devuelve la misma fila (cuentas C y B); un client_ref nuevo sí suma; la bitácora tiene una sola fila por client_ref';
  v_c uuid := (public._test_get('s28_c_id'))::uuid;
  v_pagado_antes timestamptz; v_hist_antes int; v_hist_repe int;
  r_rep record; r_ori record; r_nuevo record;
  v_pagado_esperado timestamptz;
begin
  perform public._test_s28_jwt(public._test_get('uid_s28_duena'));
  select pagado_hasta into v_pagado_antes from public.suscripciones where transportista_id = v_c;
  select count(*) into v_hist_antes from public.suscripciones_historial where transportista_id = v_c;
  select * into r_ori from public.admin_listar_suscripciones() where transportista_id = v_c;
  -- reintento de la 2ª suma (b0002) y de la 1ª (b0001)
  select * into r_rep from public.admin_sumar_mes(v_c, '28000000-0000-4000-8000-0000000b0002');
  perform * from public.admin_sumar_mes(v_c, '28000000-0000-4000-8000-0000000b0001');
  select count(*) into v_hist_repe from public.suscripciones_historial where transportista_id = v_c;
  v_pagado_esperado := ((v_pagado_antes at time zone 'America/Argentina/Buenos_Aires') + interval '1 month') at time zone 'America/Argentina/Buenos_Aires';
  select * into r_nuevo from public.admin_sumar_mes(v_c, '28000000-0000-4000-8000-0000000b0008');
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso,
    to_jsonb(r_rep) = to_jsonb(r_ori) and v_hist_antes = 2 and v_hist_repe = 2
      and (select pagado_hasta from public.suscripciones where transportista_id = v_c) = r_nuevo.pagado_hasta
      and r_nuevo.pagado_hasta = v_pagado_esperado
      and (select count(*) from public.suscripciones_historial where transportista_id = v_c) = 3
      and (select count(distinct client_ref) from public.suscripciones_historial where transportista_id = v_c) = 3,
    format('bitácora antes=%s tras reintentos=%s | pagado_hasta repetido igual=%s | nuevo=%s esperado=%s', v_hist_antes, v_hist_repe, to_jsonb(r_rep) = to_jsonb(r_ori), r_nuevo.pagado_hasta, v_pagado_esperado));
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.48 Entradas inválidas de admin_sumar_mes (la dueña): cuenta NULL, client_ref NULL y un client_ref ya usado para OTRA cuenta dan 22023; una cuenta inexistente da P0002; en ningún caso se suma ni se escribe la bitácora';
  v_hist_antes int; v_hist_despues int; v_a text; v_b text; v_c text; v_d text; v_pagado_d_antes timestamptz;
begin
  select count(*) into v_hist_antes from public.suscripciones_historial;
  select pagado_hasta into v_pagado_d_antes from public.suscripciones where transportista_id = (public._test_get('s28_d_id'))::uuid;
  perform public._test_s28_jwt(public._test_get('uid_s28_duena'));
  v_a := public._test_s28_intentar('select * from public.admin_sumar_mes(null, gen_random_uuid())');
  v_b := public._test_s28_intentar(format('select * from public.admin_sumar_mes(%L, null)', public._test_get('s28_d_id')));
  v_c := public._test_s28_intentar(format($q$select * from public.admin_sumar_mes(%L, '28000000-0000-4000-8000-0000000b0001')$q$, public._test_get('s28_d_id')));
  v_d := public._test_s28_intentar($q$select * from public.admin_sumar_mes('28000000-0000-4000-8000-0000000e0001', '28000000-0000-4000-8000-0000000b00ff')$q$);
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_hist_despues from public.suscripciones_historial;
  perform public._test_chk(c_caso,
    v_a like '22023|%' and v_b like '22023|%' and v_c like '22023|%' and v_d like 'P0002|%'
      and v_hist_antes = v_hist_despues
      and (select pagado_hasta from public.suscripciones where transportista_id = (public._test_get('s28_d_id'))::uuid) is not distinct from v_pagado_d_antes
      and not exists (select 1 from public.suscripciones_historial where client_ref = '28000000-0000-4000-8000-0000000b00ff'),
    format('cuenta NULL=%s | client_ref NULL=%s | client_ref de otra cuenta=%s | cuenta inexistente=%s | bitácora %s -> %s', v_a, v_b, v_c, v_d, v_hist_antes, v_hist_despues));
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.49 Bitácora de cada suma: una fila por cada «Sumar 1 mes» con la cuenta, quién sumó (la dueña), creado_at = ahora, pagado_hasta antes (NULL la primera vez) y después, y el client_ref; el «antes» de una suma es el «después» de la anterior';
  v_c uuid := (public._test_get('s28_c_id'))::uuid;
  r1 record; r2 record; r3 record;
begin
  select * into r1 from public.suscripciones_historial where client_ref = '28000000-0000-4000-8000-0000000b0001';
  select * into r2 from public.suscripciones_historial where client_ref = '28000000-0000-4000-8000-0000000b0002';
  select * into r3 from public.suscripciones_historial where client_ref = '28000000-0000-4000-8000-0000000b0008';
  perform public._test_chk(c_caso,
    r1.transportista_id = v_c and r1.admin_user_id = (public._test_get('uid_s28_duena'))::uuid and r1.creado_at = now()
      and r1.pagado_hasta_antes is null and r1.pagado_hasta_despues is not null
      and r2.pagado_hasta_antes = r1.pagado_hasta_despues and r3.pagado_hasta_antes = r2.pagado_hasta_despues
      and r3.pagado_hasta_despues = (select pagado_hasta from public.suscripciones where transportista_id = v_c)
      and r2.transportista_id = v_c and r3.transportista_id = v_c,
    format('r1 antes=%s despues=%s | r2 antes=%s despues=%s | r3 antes=%s despues=%s', r1.pagado_hasta_antes, r1.pagado_hasta_despues, r2.pagado_hasta_antes, r2.pagado_hasta_despues, r3.pagado_hasta_antes, r3.pagado_hasta_despues));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '28.50 admin_sumar_mes toma el lock de la fila de la cuenta (SELECT ... FOR UPDATE sobre suscripciones) ANTES de mirar la bitácora (idempotencia) y de calcular, y tiene un search_path fijo; es la defensa contra dos pedidos simultáneos (la espera entre dos transacciones no se puede probar en un script de una sola transacción)';
  v_src text; v_lock int; v_hist int; v_upd int;
begin
  select regexp_replace(prosrc, '\s+', ' ', 'g') into v_src from pg_proc where oid = 'public.admin_sumar_mes(uuid, uuid)'::regprocedure;
  v_lock := position('for update' in lower(v_src));
  v_hist := position('from public.suscripciones_historial h' in v_src);
  v_upd := position('update public.suscripciones s' in v_src);
  perform public._test_chk(c_caso, v_lock > 0 and v_hist > v_lock and v_upd > v_hist,
    format('posiciones: for update=%s bitácora=%s update=%s', v_lock, v_hist, v_upd));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Cuentas recuperadas por la suma: A (solo_lectura) vuelve a poder escribir apenas la dueña suma un mes.
select public._test_s28_jwt(public._test_get('uid_s28_duena'));
set local role authenticated;

do $$
declare
  c_caso constant text := '28.51 La suma de la dueña (como authenticated) funciona de punta a punta: A estaba en solo_lectura y el ciclo de escritura fallaba con PT402; la dueña le suma un mes y el ciclo pasa a andar (OK) con A al día; sin que A haya tocado nada';
  v_a record; v_antes text;
begin
  select * into v_a from public.admin_sumar_mes((public._test_get('tenant_a_id'))::uuid, '28000000-0000-4000-8000-0000000b0009');
  perform public._test_set('s28_51', format('%s|%s|%s', v_a.situacion, v_a.estado, v_a.nombre));
exception when others then
  perform public._test_set('s28_51', 'ERROR ' || sqlstate || ' ' || sqlerrm);
end
$$;

select public._test_s28_jwt(public._test_get('uid_a_admin'));
do $$
begin
  perform public._test_set('s28_51_ciclo', public._test_s28_ciclo());
  perform public._test_set('s28_51_mi', (select format('%s|%s', situacion, puede_escribir) from public.mi_suscripcion()));
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare
  c_caso constant text := '28.51 La suma de la dueña (como authenticated) funciona de punta a punta: A estaba en solo_lectura y el ciclo de escritura fallaba con PT402; la dueña le suma un mes y el ciclo pasa a andar (OK) con A al día; sin que A haya tocado nada';
begin
  perform public._test_chk(c_caso,
    public._test_get('s28_51') = 'al_dia|pagada|' || 'Transportes A SRL'
      and public._test_get('s28_51_ciclo') = 'OK' and public._test_get('s28_51_mi') = 'al_dia|t',
    format('suma=%s | ciclo de A=%s | mi_suscripcion de A=%s', public._test_get('s28_51'), public._test_get('s28_51_ciclo'), public._test_get('s28_51_mi')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 28.52 La bitácora sobrevive al borrado de la cuenta
do $$
declare
  c_caso constant text := '28.52 Borrar la cuenta C (service role / SQL Editor): se va su fila de suscripción (cascada), pero las 3 filas de su bitácora quedan; y la cuenta ya no aparece en el listado de la dueña';
  v_c uuid := (public._test_get('s28_c_id'))::uuid;
  v_hist_antes int; v_hist_despues int; v_susc int; v_en_listado int;
begin
  select count(*) into v_hist_antes from public.suscripciones_historial where transportista_id = v_c;
  delete from public.transportistas where id = v_c;
  select count(*) into v_hist_despues from public.suscripciones_historial where transportista_id = v_c;
  select count(*) into v_susc from public.suscripciones where transportista_id = v_c;
  perform public._test_s28_jwt(public._test_get('uid_s28_duena'));
  select count(*) into v_en_listado from public.admin_listar_suscripciones() where transportista_id = v_c;
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, v_hist_antes = 3 and v_hist_despues = 3 and v_susc = 0 and v_en_listado = 0,
    format('bitácora antes=%s después=%s | filas de suscripción=%s | en el listado=%s', v_hist_antes, v_hist_despues, v_susc, v_en_listado));
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- ---------------------------------------------------------------------
-- Cierre: las cuentas A y B vuelven a su estado del setup y se caen los helpers
-- ---------------------------------------------------------------------
select public._test_s28_fijar((public._test_get('tenant_a_id'))::uuid, (public._test_get('s28_fin_a'))::timestamptz, null);
select public._test_s28_fijar((public._test_get('tenant_b_id'))::uuid, (public._test_get('s28_fin_b'))::timestamptz, null);

do $$
declare
  c_caso constant text := '28.53 Cierre: A y B quedan en prueba con su fin_prueba original, sin pagado_hasta; los triggers que los helpers apagaron un instante (trg_10_proteger_fin_prueba y trg_50_crear_suscripcion) quedan habilitados, y no quedaron triggers ni tablas de prueba';
begin
  perform public._test_chk(c_caso,
    (select count(*) from public.suscripciones
       where estado = 'prueba' and pagado_hasta is null
         and ((transportista_id = (public._test_get('tenant_a_id'))::uuid and fin_prueba = (public._test_get('s28_fin_a'))::timestamptz)
           or (transportista_id = (public._test_get('tenant_b_id'))::uuid and fin_prueba = (public._test_get('s28_fin_b'))::timestamptz))) = 2
      and (select tgenabled from pg_trigger where tgrelid = 'public.suscripciones'::regclass and tgname = 'trg_10_proteger_fin_prueba') = 'O'
      and (select tgenabled from pg_trigger where tgrelid = 'public.transportistas'::regclass and tgname = 'trg_50_crear_suscripcion') = 'O'
      and not exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and relname like '\_test\_s28%')
      and public._test_s28_sin_bloqueo() is null,
    'A/B no quedaron en prueba, o hay un trigger apagado, o quedó una tabla de prueba');
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

drop function public._test_s28_fijar(uuid, timestamptz, timestamptz);
drop function public._test_s28_intentar(text);
drop function public._test_s28_definer(text);
drop function public._test_s28_jwt(text);
drop function public._test_s28_stmts();
drop function public._test_s28_huella(uuid);
drop function public._test_s28_ciclo();
drop function public._test_s28_sin_bloqueo();
drop function public._test_s28_parciales();

do $$
begin
  perform public._test_chk(
    '28.54 Los helpers _test_s28_* se cayeron (ninguna función de prueba de la sección 28 queda en la base)',
    not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname like '\_test\_s28%'));
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);

-- ---------------------------------------------------------------------
-- 29) Borrar mi cuenta y una sola prueba gratis por correo (migración 021)
-- ---------------------------------------------------------------------
-- Requiere 021_borrar_cuenta.sql aplicada. Prueba: el esquema privado elan_privado
-- (la clave y las huellas no se ven ni se tocan desde la API); la normalización del
-- correo y la huella (HMAC-SHA256); el relleno de huellas; el alta con prueba normal, con
-- otro correo, con el mismo correo (con mayúsculas, +algo, puntos y googlemail de
-- gmail) y sin usuario o sin correo; la falla abierta; sin_prueba (inmutable y en
-- mi_suscripcion); borrar_mi_cuenta (con y sin cuenta, en solo lectura, palabra mal,
-- sin sesión, sin contraseña reciente o vencida, con otro miembro, que no toque lo
-- ajeno, atomicidad, cambio de correo, repetido) y el reintento de registro tras
-- borrar (sin prueba, con alta completa, y al pagar queda al día). Casos 29.0 a 29.30.
-- Datos propios: usuarios 29000000-0000-4000-8000-0000000000NN y cuentas «S29 ...».
-- Los helpers _test_s29_* se caen al final (caso 29.30).
-- Lo que NO se puede probar en un script de una sola transacción: la espera entre un
-- alta y un borrado simultáneos del mismo usuario (advisory lock) ni que Supabase Auth
-- ponga el claim amr (se prueba con claims fabricados).
-- ---------------------------------------------------------------------

reset role;
select set_config('request.jwt.claims', '', true);

create function public._test_s29_intentar(p_sql text)
returns text language plpgsql as $$
declare v_state text; v_msg text; v_det text; v_hint text;
begin
  execute p_sql;
  return 'OK';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text,
                          v_det = pg_exception_detail, v_hint = pg_exception_hint;
  return v_state || '|' || v_msg || '|' || coalesce(v_det, '') || '|' || coalesce(v_hint, '');
end;
$$;

-- Corre una sentencia con el rol pedido (authenticated o anon) y vuelve a postgres.
create function public._test_s29_rol(p_rol text, p_sql text)
returns text language plpgsql as $$
declare v_state text; v_msg text; v_det text; v_hint text;
begin
  execute format('set local role %I', p_rol);
  execute p_sql;
  reset role;
  return 'OK';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text,
                          v_det = pg_exception_detail, v_hint = pg_exception_hint;
  reset role;
  return v_state || '|' || v_msg || '|' || coalesce(v_det, '') || '|' || coalesce(v_hint, '');
end;
$$;

create function public._test_s29_jwt(p_uid text, p_amr jsonb default null)
returns void language sql as $$
  select set_config('request.jwt.claims',
    (jsonb_build_object('sub', p_uid, 'role', 'authenticated')
      || case when p_amr is null then '{}'::jsonb else jsonb_build_object('amr', p_amr) end)::text, true)
$$;

-- amr con una contraseña escrita hace p_seg segundos.
create function public._test_s29_pw(p_seg integer)
returns jsonb language sql stable as $$
  select jsonb_build_array(jsonb_build_object('method', 'password',
    'timestamp', floor(extract(epoch from now()))::bigint - p_seg))
$$;

-- Corre una sentencia como un usuario (authenticated, con su token) y deja la sesión limpia.
create function public._test_s29_como(p_uid text, p_sql text, p_amr jsonb default null)
returns text language plpgsql as $$
declare v_r text;
begin
  perform public._test_s29_jwt(p_uid, p_amr);
  v_r := public._test_s29_rol('authenticated', p_sql);
  perform set_config('request.jwt.claims', '', true);
  return v_r;
end;
$$;

create function public._test_s29_n_como(p_uid text, p_sql text)
returns bigint language plpgsql as $$
declare v bigint;
begin
  perform public._test_s29_jwt(p_uid);
  set local role authenticated;
  execute p_sql into v;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return -1;
end;
$$;

create function public._test_s29_usuario(p_n integer, p_email text)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := ('29000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid;
begin
  insert into auth.users (instance_id, id, aud, role, email)
  values ('00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', p_email);
  return v_uid::text;
end;
$$;

create function public._test_s29_tid(p_uid text)
returns uuid language sql security definer set search_path = public, pg_temp as $$
  select transportista_id from public.miembros where user_id = p_uid::uuid
$$;

create function public._test_s29_alta(p_uid text, p_nombre text)
returns text language sql as $$
  select public._test_s29_como(p_uid, format('select public.create_transportista(%L)', p_nombre))
$$;

create function public._test_s29_borrar(p_uid text, p_palabra text, p_amr jsonb)
returns text language sql as $$
  select public._test_s29_como(p_uid, format('select public.borrar_mi_cuenta(%L)', p_palabra), p_amr)
$$;

-- Datos de negocio en las 7 tablas (más un gasto con camión y categoría propia, y un reporte).
create function public._test_s29_datos(p_tid uuid, p_uid text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_old text := current_setting('request.jwt.claims', true);
  v_cat uuid; v_cam uuid; v_cli uuid; v_via uuid;
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.categorias_gasto (transportista_id, nombre) values (p_tid, 'S29 cat') returning id into v_cat;
  insert into public.camiones (transportista_id, patente) values (p_tid, 'S29AAA') returning id into v_cam;
  insert into public.clientes (transportista_id, nombre) values (p_tid, 'S29 cli') returning id into v_cli;
  insert into public.viajes (transportista_id, origen, destino, camion_id) values (p_tid, 'S29 o', 'S29 d', v_cam) returning id into v_via;
  insert into public.entregas (transportista_id, viaje_id, cliente_id) values (p_tid, v_via, v_cli);
  insert into public.devoluciones (transportista_id, viaje_id, cliente_id, motivo) values (p_tid, v_via, v_cli, 'otro');
  insert into public.gastos (transportista_id, categoria_id, monto, viaje_id, camion_id) values (p_tid, v_cat, 10, v_via, v_cam);
  insert into public.reportes (transportista_id, user_id, mensaje, client_ref) values (p_tid, p_uid::uuid, 'S29 reporte', gen_random_uuid());
  perform set_config('request.jwt.claims', coalesce(v_old, ''), true);
end;
$$;

-- Filas de una cuenta: viajes,entregas,gastos,clientes,devoluciones,camiones,categorias propias,suscripcion,miembros.
create function public._test_s29_filas(p_tid uuid)
returns text language sql security definer set search_path = public, pg_temp as $$
  select concat_ws(',',
    (select count(*) from public.viajes where transportista_id = p_tid),
    (select count(*) from public.entregas where transportista_id = p_tid),
    (select count(*) from public.gastos where transportista_id = p_tid),
    (select count(*) from public.clientes where transportista_id = p_tid),
    (select count(*) from public.devoluciones where transportista_id = p_tid),
    (select count(*) from public.camiones where transportista_id = p_tid),
    (select count(*) from public.categorias_gasto where transportista_id = p_tid),
    (select count(*) from public.suscripciones where transportista_id = p_tid),
    (select count(*) from public.miembros where transportista_id = p_tid),
    (select count(*) from public.transportistas where id = p_tid))
$$;

create function public._test_s29_huella_cuenta(p_tid uuid)
returns text language sql security definer set search_path = public, pg_temp as $$
  select md5(coalesce(string_agg(x, '|' order by x), '')) from (
    select 'v' || to_jsonb(v)::text as x from public.viajes v where v.transportista_id = p_tid
    union all select 'e' || to_jsonb(e)::text from public.entregas e where e.transportista_id = p_tid
    union all select 'g' || to_jsonb(g)::text from public.gastos g where g.transportista_id = p_tid
    union all select 'c' || to_jsonb(c)::text from public.clientes c where c.transportista_id = p_tid
    union all select 'd' || to_jsonb(d)::text from public.devoluciones d where d.transportista_id = p_tid
    union all select 'k' || to_jsonb(k)::text from public.camiones k where k.transportista_id = p_tid
    union all select 'u' || to_jsonb(u)::text from public.categorias_gasto u where u.transportista_id = p_tid
    union all select 's' || to_jsonb(s)::text from public.suscripciones s where s.transportista_id = p_tid
    union all select 'm' || to_jsonb(m)::text from public.miembros m where m.transportista_id = p_tid
    union all select 't' || to_jsonb(t)::text from public.transportistas t where t.id = p_tid
  ) s
$$;

create function public._test_s29_mi(p_uid text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  select to_jsonb(m) into v from public.mi_suscripcion() m;
  perform set_config('request.jwt.claims', '', true);
  return v;
end;
$$;

create function public._test_s29_n_huellas()
returns bigint language sql security definer set search_path = public, pg_temp as $$
  select count(*) from elan_privado.huellas_prueba
$$;

create function public._test_s29_existe(p_email text)
returns boolean language sql security definer set search_path = public, pg_temp as $$
  select exists (select 1 from elan_privado.huellas_prueba where huella = elan_privado.huella_correo(p_email))
$$;

create function public._test_s29_h(p_email text)
returns bytea language sql security definer set search_path = public, pg_temp as $$
  select elan_privado.huella_correo(p_email)
$$;

create function public._test_s29_norm(p_email text)
returns text language sql security definer set search_path = public, pg_temp as $$
  select elan_privado.normalizar_correo(p_email)
$$;

create function public._test_s29_clave()
returns bytea language sql security definer set search_path = public, pg_temp as $$
  select clave from elan_privado.clave_huella
$$;

create function public._test_s29_reauth(p_claims text, p_seg integer)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v boolean;
begin
  perform set_config('request.jwt.claims', p_claims, true);
  v := elan_privado.reautenticado(p_seg);
  perform set_config('request.jwt.claims', '', true);
  return v;
end;
$$;

-- Deja a la cuenta en solo lectura (apaga un instante el trigger que protege fin_prueba).
create function public._test_s29_solo_lectura(p_tid uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  alter table public.suscripciones disable trigger trg_10_proteger_fin_prueba;
  update public.suscripciones set fin_prueba = now() - interval '30 days', pagado_hasta = null, estado = 'prueba'
   where transportista_id = p_tid;
  alter table public.suscripciones enable trigger trg_10_proteger_fin_prueba;
end;
$$;

-- La dueña suma un mes a una cuenta (como authenticated, con su token).
create function public._test_s29_sumar(p_tid uuid)
returns text language sql as $$
  select public._test_s29_como(public._test_get('uid_s29_duena'),
    format('select * from public.admin_sumar_mes(%L, %L)', p_tid, gen_random_uuid()))
$$;

select public._test_set('uid_s29_duena', '29000000-0000-4000-8000-0000000000f1');
insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data)
values ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_s29_duena'))::uuid, 'authenticated', 'authenticated',
        'duena-s29@test.elan', '{"elan_admin": true}'::jsonb);

select public._test_set('s29_huellas_inicio', public._test_s29_n_huellas()::text);
select public._test_set('s29_users_inicio', (select count(*) from auth.users)::text);
select public._test_set('s29_hab', public._test_s29_huella_cuenta((public._test_get('tenant_a_id'))::uuid));
select public._test_set('s29_hbb', public._test_s29_huella_cuenta((public._test_get('tenant_b_id'))::uuid));

do $$
begin
  perform public._test_chk('29.0 setup: la dueña de prueba existe y la base arranca con huellas (las cuentas A y B del setup las registraron al darse de alta)',
    (select count(*) from auth.users where id = (public._test_get('uid_s29_duena'))::uuid) = 1
      and public._test_get('s29_huellas_inicio')::bigint >= 2
      and public._test_s29_existe('admin-a@test.elan') and public._test_s29_existe('admin-b@test.elan')
      and not public._test_s29_existe('chofer-a@test.elan'));
end
$$;

-- 29.1 El esquema privado: sin acceso para la API
do $$
declare
  c_caso constant text := '29.1 El esquema elan_privado (clave y huellas) no se ve desde la API: anon y authenticated sin USAGE ni permisos en las dos tablas ni en sus funciones; RLS activo y cero policies; leerlas o llamarlas con el token de un usuario da 42501; columnas solo (huella, created_at) sin correo; una sola fila de clave de 32 bytes';
  v_priv boolean; v_pol int; v_rls int; v_fn_mal text := ''; r record;
  v_a text; v_b text; v_c text; v_d text; v_e text; v_cols text[]; v_clave int; v_largo int;
begin
  v_priv := has_schema_privilege('anon', 'elan_privado', 'usage,create') or has_schema_privilege('authenticated', 'elan_privado', 'usage,create')
         or has_schema_privilege('public', 'elan_privado', 'usage,create')
         or has_table_privilege('anon', 'elan_privado.clave_huella', 'select,insert,update,delete,truncate,references,trigger')
         or has_table_privilege('authenticated', 'elan_privado.clave_huella', 'select,insert,update,delete,truncate,references,trigger')
         or has_table_privilege('anon', 'elan_privado.huellas_prueba', 'select,insert,update,delete,truncate,references,trigger')
         or has_table_privilege('authenticated', 'elan_privado.huellas_prueba', 'select,insert,update,delete,truncate,references,trigger')
         or has_any_column_privilege('authenticated', 'elan_privado.clave_huella', 'select,insert,update,references')
         or has_any_column_privilege('anon', 'elan_privado.huellas_prueba', 'select,insert,update,references');
  select count(*) into v_pol from pg_policies where schemaname = 'elan_privado';
  select count(*) into v_rls from pg_class where relnamespace = 'elan_privado'::regnamespace and relkind = 'r' and relrowsecurity;
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'elan_privado'::regnamespace loop
    if has_function_privilege('anon', r.oid, 'execute') or has_function_privilege('authenticated', r.oid, 'execute')
       or has_function_privilege('public', r.oid, 'execute') then
      v_fn_mal := v_fn_mal || r.proname || ' ';
    end if;
  end loop;
  v_a := public._test_s29_como(public._test_get('uid_a_admin'), 'select count(*) from elan_privado.clave_huella');
  v_b := public._test_s29_como(public._test_get('uid_a_admin'), 'select count(*) from elan_privado.huellas_prueba');
  v_c := public._test_s29_como(public._test_get('uid_a_admin'), $q$select elan_privado.huella_correo('a@b.com')$q$);
  v_d := public._test_s29_rol('anon', 'select count(*) from elan_privado.huellas_prueba');
  v_e := public._test_s29_rol('anon', $q$select elan_privado.normalizar_correo('a@b.com')$q$);
  select array_agg(column_name || ':' || data_type order by ordinal_position) into v_cols
    from information_schema.columns where table_schema = 'elan_privado' and table_name = 'huellas_prueba';
  select count(*), max(length(clave)) into v_clave, v_largo from elan_privado.clave_huella;
  perform public._test_chk(c_caso,
    v_priv is false and v_pol = 0 and v_rls = 2 and v_fn_mal = ''
      and v_a like '42501|%' and v_b like '42501|%' and v_c like '42501|%' and v_d like '42501|%' and v_e like '42501|%'
      and v_cols = array['huella:bytea', 'created_at:timestamp with time zone']
      and v_clave = 1 and v_largo = 32
      and obj_description('elan_privado.clave_huella'::regclass, 'pg_class') is not null
      and obj_description('elan_privado.huellas_prueba'::regclass, 'pg_class') is not null
      and obj_description('elan_privado'::regnamespace, 'pg_namespace') is not null,
    format('permisos=%s policies=%s RLS=%s funciones con acceso=[%s] | leer clave=%s | leer huellas=%s | huella_correo=%s | anon leer=%s | anon normalizar=%s | columnas=%s | claves=%s largo=%s',
      v_priv, v_pol, v_rls, v_fn_mal, v_a, v_b, v_c, v_d, v_e, v_cols, v_clave, v_largo));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.2 Contrato de las funciones nuevas
do $$
declare
  c_caso constant text := '29.2 Contrato de borrar_mi_cuenta(text): devuelve void, SECURITY DEFINER, search_path = public, comentario, EXECUTE solo para authenticated (ni anon ni public); las funciones de elan_privado son las 5 esperadas y las del esquema que mantienen datos tienen search_path fijo';
  v_ok boolean; v_priv text; v_vacio int;
begin
  select exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = 'borrar_mi_cuenta'
       and pg_get_function_arguments(p.oid) = 'p_confirmacion text' and pg_get_function_result(p.oid) = 'void'
       and p.prosecdef and p.provolatile = 'v' and coalesce(p.proconfig::text like '%search_path=public%', false)
       and obj_description(p.oid, 'pg_proc') is not null
       and has_function_privilege('authenticated', p.oid, 'execute')
       and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('public', p.oid, 'execute')) into v_ok;
  select string_agg(p.proname, ',' order by p.proname) into v_priv from pg_proc p where p.pronamespace = 'elan_privado'::regnamespace;
  select count(*) into v_vacio from pg_proc p
   where p.pronamespace = 'elan_privado'::regnamespace and not coalesce('search_path=""' = any (p.proconfig), false);
  perform public._test_chk(c_caso,
    v_ok and v_priv = 'huella_correo,normalizar_correo,reautenticado,registrar_huella,rellenar_huellas' and v_vacio = 0,
    format('borrar_mi_cuenta ok=%s | funciones de elan_privado=%s | sin search_path vacío=%s', v_ok, v_priv, v_vacio));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.3 HMAC: el vector de la RFC 4231 y que la huella sea el HMAC con la clave guardada
do $$
declare
  c_caso constant text := '29.3 La huella es HMAC-SHA256 del correo normalizado con la clave guardada: el vector de la RFC 4231 (caso 2) da el valor esperado, huella_correo coincide con hmac(normalizado, clave) y no con otra clave, tiene 32 bytes, y sin correo o sin texto no hay huella';
  v_rfc text; v_h bytea; v_esp bytea; v_otra bytea;
begin
  v_rfc := encode(extensions.hmac('what do ya want for nothing?'::bytea, 'Jefe'::bytea, 'sha256'), 'hex');
  v_h := public._test_s29_h('Prueba29.HMAC@test.elan');
  v_esp := extensions.hmac(convert_to('prueba29.hmac@test.elan', 'UTF8'), public._test_s29_clave(), 'sha256');
  v_otra := extensions.hmac(convert_to('prueba29.hmac@test.elan', 'UTF8'), extensions.gen_random_bytes(32), 'sha256');
  perform public._test_chk(c_caso,
    v_rfc = '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843'
      and v_h = v_esp and v_h is distinct from v_otra and length(v_h) = 32
      and public._test_s29_h(null) is null and public._test_s29_h('') is null and public._test_s29_h('   ') is null,
    format('RFC=%s | huella=%s esperada=%s', v_rfc, encode(v_h, 'hex'), encode(v_esp, 'hex')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.4 Normalización del correo
do $$
declare
  c_caso constant text := '29.4 Normalización del correo: minúsculas, sin espacios ni tabulaciones, sin el +algo de la parte local, en gmail.com y googlemail.com sin puntos y con el dominio unificado; fuera de gmail los puntos se respetan; una parte local que quedaría vacía se conserva; sin arroba queda tal cual; nulo da nulo';
  v_mal text := ''; r record;
begin
  for r in
    select * from (values
      ('Juan@Gmail.com', 'juan@gmail.com'),
      ('  juan@gmail.com  ', 'juan@gmail.com'),
      (E'ju\tan@x.com', 'juan@x.com'),
      ('juan+promo@gmail.com', 'juan@gmail.com'),
      ('j.u.a.n@gmail.com', 'juan@gmail.com'),
      ('J.Uan+x@GoogleMail.com', 'juan@gmail.com'),
      ('juan@googlemail.com', 'juan@gmail.com'),
      ('ana.perez+a@empresa.com', 'ana.perez@empresa.com'),
      ('ana.perez@empresa.com', 'ana.perez@empresa.com'),
      ('j.uan@gmail.com.ar', 'j.uan@gmail.com.ar'),
      ('+x@empresa.com', '+x@empresa.com'),
      ('a+b+c@empresa.com', 'a@empresa.com'),
      ('x@gmail.com.', 'x@gmail.com'),
      ('x@empresa.com..', 'x@empresa.com'),
      ('x.y@googlemail.com.', 'xy@gmail.com'),
      ('sinarroba', 'sinarroba'),
      ('', '')
    ) as t(entrada, esperado)
  loop
    if public._test_s29_norm(r.entrada) is distinct from r.esperado then
      v_mal := v_mal || format('[%s => %s, esperado %s] ', r.entrada, public._test_s29_norm(r.entrada), r.esperado);
    end if;
  end loop;
  perform public._test_chk(c_caso, v_mal = '' and public._test_s29_norm(null) is null, v_mal);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.5 Equivalencias de huella
do $$
declare
  c_caso constant text := '29.5 Las variantes del mismo correo dan la misma huella (mayúsculas, espacios, +algo, puntos y googlemail de gmail) y los correos distintos dan huellas distintas (otro nombre, otro dominio, puntos fuera de gmail)';
  v_base bytea := public._test_s29_h('maria.lopez29@gmail.com');
  v_igual boolean; v_dist boolean;
begin
  v_igual := v_base = public._test_s29_h('MariaLopez29@Gmail.com')
         and v_base = public._test_s29_h(' maria.lopez29+x@gmail.com ')
         and v_base = public._test_s29_h('m.a.r.i.a.l.o.p.e.z.2.9@googlemail.com');
  v_dist := v_base <> public._test_s29_h('maria.lopez30@gmail.com')
        and v_base <> public._test_s29_h('maria.lopez29@hotmail.com')
        and public._test_s29_h('ana.29@empresa.com') <> public._test_s29_h('ana29@empresa.com')
        and public._test_s29_h('ana29@empresa.com') = public._test_s29_h('ANA29+z@empresa.com');
  perform public._test_chk(c_caso, v_igual and v_dist, format('iguales=%s distintos=%s', v_igual, v_dist));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.6 a 29.8: una cuenta se da de alta, se borra y el mismo correo vuelve a registrarse
select public._test_set('s29_u1', public._test_s29_usuario(1, 'Prueba29.Uno+vieja@GMail.com'));
select public._test_set('s29_n_antes_alta1', public._test_s29_n_huellas()::text);
select public._test_set('s29_r_alta1', public._test_s29_alta(public._test_get('s29_u1'), 'S29 Uno'));
select public._test_set('s29_t1', public._test_s29_tid(public._test_get('s29_u1'))::text);

do $$
declare
  c_caso constant text := '29.6 Alta con un correo nuevo: prueba normal (situacion prueba, sin_prueba false, fin_prueba a 30 días, puede escribir) y la huella del correo (normalizado) queda registrada una sola vez';
  v_mi jsonb := public._test_s29_mi(public._test_get('s29_u1'));
  v_filas int;
begin
  select count(*) into v_filas from public.suscripciones where transportista_id = (public._test_get('s29_t1'))::uuid;
  perform public._test_chk(c_caso,
    public._test_get('s29_r_alta1') = 'OK' and public._test_get('s29_t1') is not null and v_filas = 1
      and v_mi ->> 'situacion' = 'prueba' and (v_mi ->> 'sin_prueba')::boolean is false and (v_mi ->> 'puede_escribir')::boolean
      and (v_mi ->> 'fin_prueba')::timestamptz > now() + interval '29 days' and (v_mi ->> 'fin_prueba')::timestamptz < now() + interval '31 days'
      and public._test_s29_n_huellas() = (public._test_get('s29_n_antes_alta1'))::bigint + 1
      and public._test_s29_existe('prueba29uno@gmail.com'),
    format('alta=%s | mi_suscripcion=%s | huellas antes=%s ahora=%s', public._test_get('s29_r_alta1'), v_mi, public._test_get('s29_n_antes_alta1'), public._test_s29_n_huellas()));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- Datos de negocio de la cuenta 1, y un mes sumado por la dueña (queda en la bitácora)
select public._test_s29_datos((public._test_get('s29_t1'))::uuid, public._test_get('s29_u1'));
select public._test_set('s29_r_sumar1', public._test_s29_sumar((public._test_get('s29_t1'))::uuid));
select public._test_set('s29_filas1_antes', public._test_s29_filas((public._test_get('s29_t1'))::uuid));
select public._test_set('s29_n_users_antes_b1', (select count(*) from auth.users)::text);
select public._test_set('s29_n_hist1_antes', (select count(*) from public.suscripciones_historial where transportista_id = (public._test_get('s29_t1'))::uuid)::text);
select public._test_set('s29_n_huellas_antes_b1', public._test_s29_n_huellas()::text);

-- 29.7 Borrar la cuenta con todo adentro
select public._test_set('s29_r_borrar1', public._test_s29_borrar(public._test_get('s29_u1'), 'BORRAR', public._test_s29_pw(10)));

do $$
declare
  c_caso constant text := '29.7 borrar_mi_cuenta con cuenta y datos: al instante borra el usuario, su miembro, la cuenta y todo lo de negocio (viajes, entregas, gastos, clientes, devoluciones, camiones, categorías propias, suscripción); conserva la bitácora de pagos y el reporte (sin cuenta ni usuario); no toca las cuentas A y B ni a otros usuarios; no deja huellas de más';
  v_antes text := public._test_get('s29_filas1_antes');
  v_despues text := public._test_s29_filas((public._test_get('s29_t1'))::uuid);
  v_user int; v_hist int; v_rep int; v_rep_total int;
begin
  select count(*) into v_user from auth.users where id = (public._test_get('s29_u1'))::uuid;
  select count(*) into v_hist from public.suscripciones_historial where transportista_id = (public._test_get('s29_t1'))::uuid;
  select count(*) into v_rep from public.reportes where mensaje = 'S29 reporte' and transportista_id is null and user_id is null;
  select count(*) into v_rep_total from public.reportes where mensaje = 'S29 reporte';
  perform public._test_chk(c_caso,
    public._test_get('s29_r_sumar1') = 'OK' and public._test_get('s29_r_borrar1') = 'OK'
      and v_antes = '1,1,1,1,1,1,1,1,1,1' and v_despues = '0,0,0,0,0,0,0,0,0,0' and v_user = 0
      and v_hist = 1 and (public._test_get('s29_n_hist1_antes'))::int = 1
      and v_rep = 1 and v_rep_total = 1
      and (select count(*) from auth.users) = (public._test_get('s29_n_users_antes_b1'))::bigint - 1
      and public._test_s29_huella_cuenta((public._test_get('tenant_a_id'))::uuid) = public._test_get('s29_hab')
      and public._test_s29_huella_cuenta((public._test_get('tenant_b_id'))::uuid) = public._test_get('s29_hbb')
      and public._test_s29_n_huellas() = (public._test_get('s29_n_huellas_antes_b1'))::bigint,
    format('borrar=%s | filas antes=%s después=%s | usuario=%s | bitácora=%s | reportes sin dueño=%s de %s | huellas antes=%s ahora=%s',
      public._test_get('s29_r_borrar1'), v_antes, v_despues, v_user, v_hist, v_rep, v_rep_total, public._test_get('s29_n_huellas_antes_b1'), public._test_s29_n_huellas()));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.8 El mismo correo (en otra forma) vuelve a registrarse: sin prueba, alta completa
select public._test_set('s29_u2', public._test_s29_usuario(2, 'prueba29.uno@googlemail.com'));
select public._test_set('s29_n_antes_alta2', public._test_s29_n_huellas()::text);
select public._test_set('s29_r_alta2', public._test_s29_alta(public._test_get('s29_u2'), 'S29 Dos'));
select public._test_set('s29_t2', public._test_s29_tid(public._test_get('s29_u2'))::text);

do $$
declare
  c_caso constant text := '29.8 Re-registro con el mismo correo (otra forma de escribirlo) tras borrar la cuenta: el alta se completa (cuenta, miembro admin, categorías globales visibles) pero sin prueba: situacion solo_lectura desde el primer momento, sin_prueba true, sin días de gracia, no puede escribir (PT402) y sí leer; la huella no se duplica';
  v_mi jsonb := public._test_s29_mi(public._test_get('s29_u2'));
  v_nombre text; v_rol text; v_globales bigint; v_leer bigint; v_ins text; v_sub text;
begin
  select t.nombre into v_nombre from public.transportistas t where t.id = (public._test_get('s29_t2'))::uuid;
  select m.rol::text into v_rol from public.miembros m where m.user_id = (public._test_get('s29_u2'))::uuid;
  v_globales := public._test_s29_n_como(public._test_get('s29_u2'), 'select count(*) from public.categorias_gasto where transportista_id is null');
  v_leer := public._test_s29_n_como(public._test_get('s29_u2'), 'select count(*) from public.viajes');
  v_ins := public._test_s29_como(public._test_get('s29_u2'),
    format('insert into public.gastos (categoria_id, monto) values (%L, 5)', public._test_get('categoria_global_peajes_id')));
  v_sub := public._test_s29_como(public._test_get('s29_u2'), $q$insert into public.camiones (patente) values ('S29ZZZ')$q$);
  perform public._test_chk(c_caso,
    public._test_get('s29_r_alta2') = 'OK' and v_nombre = 'S29 Dos' and v_rol = 'admin' and v_globales = (select count(*) from public.categorias_gasto where transportista_id is null) and v_globales >= 4 and v_leer = 0
      and v_mi ->> 'situacion' = 'solo_lectura' and (v_mi ->> 'sin_prueba')::boolean and (v_mi ->> 'puede_escribir')::boolean is false
      and (v_mi ->> 'dias_gracia_restantes')::int = 0 and (v_mi ->> 'dias_restantes')::int = 0
      and (v_mi ->> 'fin_prueba')::timestamptz < now() and v_mi ->> 'estado' = 'prueba' and v_mi ->> 'pagado_hasta' is null
      and v_ins like 'PT402|suscripcion_vencida|%' and v_sub like 'PT402|suscripcion_vencida|%'
      and public._test_s29_n_huellas() = (public._test_get('s29_n_antes_alta2'))::bigint,
    format('alta=%s nombre=%s rol=%s globales=%s | mi_suscripcion=%s | gasto=%s | camión=%s | huellas antes=%s ahora=%s',
      public._test_get('s29_r_alta2'), v_nombre, v_rol, v_globales, v_mi, v_ins, v_sub, public._test_get('s29_n_antes_alta2'), public._test_s29_n_huellas()));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.9 Pagar un mes en una cuenta sin prueba
select public._test_set('s29_r_sumar2', public._test_s29_sumar((public._test_get('s29_t2'))::uuid));

do $$
declare
  c_caso constant text := '29.9 Una cuenta sin prueba que paga un mes queda al día desde hoy (pagado_hasta entre 27 y 32 días, no desde su fin_prueba del pasado), sin_prueba sigue en true y ya puede cargar datos';
  v_mi jsonb := public._test_s29_mi(public._test_get('s29_u2'));
  v_ins text;
begin
  v_ins := public._test_s29_como(public._test_get('s29_u2'),
    format('insert into public.gastos (categoria_id, monto) values (%L, 5)', public._test_get('categoria_global_peajes_id')));
  perform public._test_chk(c_caso,
    public._test_get('s29_r_sumar2') = 'OK' and v_mi ->> 'situacion' = 'al_dia' and (v_mi ->> 'puede_escribir')::boolean
      and (v_mi ->> 'sin_prueba')::boolean and (v_mi ->> 'pagado_hasta')::timestamptz > now() + interval '27 days'
      and (v_mi ->> 'pagado_hasta')::timestamptz < now() + interval '32 days' and v_ins = 'OK',
    format('suma=%s | mi_suscripcion=%s | gasto=%s', public._test_get('s29_r_sumar2'), v_mi, v_ins));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.10 Otro correo, misma persona no: otro correo recibe su prueba normal
select public._test_set('s29_u3', public._test_s29_usuario(3, 'prueba29.unos@gmail.com'));
select public._test_set('s29_n_antes_alta3', public._test_s29_n_huellas()::text);
select public._test_set('s29_r_alta3', public._test_s29_alta(public._test_get('s29_u3'), 'S29 Tres'));

do $$
declare
  c_caso constant text := '29.10 Re-registro con OTRO correo (parecido pero distinto): prueba normal de 30 días, sin_prueba false, y su huella queda registrada';
  v_mi jsonb := public._test_s29_mi(public._test_get('s29_u3'));
begin
  perform public._test_chk(c_caso,
    public._test_get('s29_r_alta3') = 'OK' and v_mi ->> 'situacion' = 'prueba' and (v_mi ->> 'sin_prueba')::boolean is false
      and (v_mi ->> 'puede_escribir')::boolean and (v_mi ->> 'fin_prueba')::timestamptz > now() + interval '29 days'
      and public._test_s29_n_huellas() = (public._test_get('s29_n_antes_alta3'))::bigint + 1,
    format('alta=%s | mi_suscripcion=%s', public._test_get('s29_r_alta3'), v_mi));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.11 Variantes de gmail y +algo contra una cuenta que sigue viva
select public._test_set('s29_u4', public._test_s29_usuario(4, 'Pepe.Gomez29@gmail.com'));
select public._test_set('s29_r4', public._test_s29_alta(public._test_get('s29_u4'), 'S29 Cuatro'));
select public._test_set('s29_u5', public._test_s29_usuario(5, 'pepegomez29+x@googlemail.com'));
select public._test_set('s29_r5', public._test_s29_alta(public._test_get('s29_u5'), 'S29 Cinco'));
select public._test_set('s29_u6', public._test_s29_usuario(6, 'PEPEGOMEZ29@GMAIL.COM'));
select public._test_set('s29_r6', public._test_s29_alta(public._test_get('s29_u6'), 'S29 Seis'));
select public._test_set('s29_u7', public._test_s29_usuario(7, 'ana.29@empresa-test.com'));
select public._test_set('s29_r7', public._test_s29_alta(public._test_get('s29_u7'), 'S29 Siete'));
select public._test_set('s29_u8', public._test_s29_usuario(8, 'ana.29+z@empresa-test.com'));
select public._test_set('s29_r8', public._test_s29_alta(public._test_get('s29_u8'), 'S29 Ocho'));
select public._test_set('s29_u9', public._test_s29_usuario(9, 'ana29@empresa-test.com'));
select public._test_set('s29_r9', public._test_s29_alta(public._test_get('s29_u9'), 'S29 Nueve'));

do $$
declare
  c_caso constant text := '29.11 La misma casilla escrita distinto no recibe otra prueba: gmail con puntos, mayúsculas, googlemail y +algo (sin prueba), y fuera de gmail el +algo cuenta como la misma (sin prueba) pero un punto de menos es otro correo (prueba normal)';
  v4 jsonb := public._test_s29_mi(public._test_get('s29_u4'));
  v5 jsonb := public._test_s29_mi(public._test_get('s29_u5'));
  v6 jsonb := public._test_s29_mi(public._test_get('s29_u6'));
  v7 jsonb := public._test_s29_mi(public._test_get('s29_u7'));
  v8 jsonb := public._test_s29_mi(public._test_get('s29_u8'));
  v9 jsonb := public._test_s29_mi(public._test_get('s29_u9'));
begin
  perform public._test_chk(c_caso,
    public._test_get('s29_r4') = 'OK' and public._test_get('s29_r5') = 'OK' and public._test_get('s29_r6') = 'OK'
      and public._test_get('s29_r7') = 'OK' and public._test_get('s29_r8') = 'OK' and public._test_get('s29_r9') = 'OK'
      and (v4 ->> 'sin_prueba')::boolean is false and v4 ->> 'situacion' = 'prueba'
      and (v5 ->> 'sin_prueba')::boolean and v5 ->> 'situacion' = 'solo_lectura'
      and (v6 ->> 'sin_prueba')::boolean and v6 ->> 'situacion' = 'solo_lectura'
      and (v7 ->> 'sin_prueba')::boolean is false and v7 ->> 'situacion' = 'prueba'
      and (v8 ->> 'sin_prueba')::boolean and v8 ->> 'situacion' = 'solo_lectura'
      and (v9 ->> 'sin_prueba')::boolean is false and v9 ->> 'situacion' = 'prueba',
    format('4=%s/%s 5=%s/%s 6=%s/%s 7=%s/%s 8=%s/%s 9=%s/%s', v4 ->> 'sin_prueba', v4 ->> 'situacion', v5 ->> 'sin_prueba', v5 ->> 'situacion',
      v6 ->> 'sin_prueba', v6 ->> 'situacion', v7 ->> 'sin_prueba', v7 ->> 'situacion', v8 ->> 'sin_prueba', v8 ->> 'situacion', v9 ->> 'sin_prueba', v9 ->> 'situacion'));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.12 Altas sin usuario o sin correo: prueba normal y sin huella
select public._test_set('s29_n_antes_sin', public._test_s29_n_huellas()::text);
with c as (insert into public.transportistas (nombre) values ('S29 sin usuario') returning id)
select public._test_set('s29_t_sinuser', id::text) from c;
select public._test_set('s29_u10', public._test_s29_usuario(10, null));
select public._test_set('s29_r10', public._test_s29_alta(public._test_get('s29_u10'), 'S29 Sin correo'));

do $$
declare
  c_caso constant text := '29.12 Un alta sin usuario (a mano desde el panel o el servidor) y un alta de un usuario sin correo reciben la prueba normal y no registran ninguna huella';
  v_a jsonb; v_b jsonb := public._test_s29_mi(public._test_get('s29_u10'));
  v_sp boolean; v_fin timestamptz;
begin
  select s.sin_prueba, s.fin_prueba into v_sp, v_fin from public.suscripciones s where s.transportista_id = (public._test_get('s29_t_sinuser'))::uuid;
  perform public._test_chk(c_caso,
    v_sp is false and v_fin > now() + interval '29 days' and public._test_get('s29_r10') = 'OK'
      and v_b ->> 'situacion' = 'prueba' and (v_b ->> 'sin_prueba')::boolean is false
      and public._test_s29_n_huellas() = (public._test_get('s29_n_antes_sin'))::bigint,
    format('sin usuario: sin_prueba=%s fin=%s | sin correo: alta=%s mi=%s | huellas antes=%s ahora=%s', v_sp, v_fin, public._test_get('s29_r10'), v_b, public._test_get('s29_n_antes_sin'), public._test_s29_n_huellas()));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.13 Falla abierta: sin clave, el alta no se frena y recibe su prueba
do $$
declare
  c_caso constant text := '29.13 Falla abierta: si falta la clave de huellas el alta igual se completa con su prueba normal (sin_prueba false), y no queda nada a medias';
  v_uid text := public._test_s29_usuario(11, 'abierta29@test.elan');
  v_r text; v_sp boolean; v_fin timestamptz; v_nhuellas bigint := public._test_s29_n_huellas();
begin
  begin
    delete from elan_privado.clave_huella;
    v_r := public._test_s29_alta(v_uid, 'S29 Abierta');
    select s.sin_prueba, s.fin_prueba into v_sp, v_fin from public.suscripciones s where s.transportista_id = public._test_s29_tid(v_uid);
    raise exception 'deshacer';
  exception when others then
    if sqlerrm <> 'deshacer' then raise; end if;
  end;
  perform public._test_chk(c_caso,
    v_r = 'OK' and v_sp is false and v_fin > now() + interval '29 days'
      and (select count(*) from elan_privado.clave_huella) = 1
      and public._test_s29_tid(v_uid) is null and public._test_s29_n_huellas() = v_nhuellas,
    format('alta=%s sin_prueba=%s fin=%s | claves=%s | cuenta tras deshacer=%s', v_r, v_sp, v_fin, (select count(*) from elan_privado.clave_huella), public._test_s29_tid(v_uid)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.14 sin_prueba inmutable y sin escritura desde la API
do $$
declare
  c_caso constant text := '29.14 sin_prueba no se cambia nunca (trigger: 42501, también a true -> false y false -> true) y un usuario no puede escribir la tabla de suscripciones (sin permiso)';
  v_a text; v_b text; v_c text; v_ok int;
begin
  v_a := public._test_s29_intentar(format('update public.suscripciones set sin_prueba = false where transportista_id = %L', public._test_get('s29_t2')));
  v_b := public._test_s29_intentar(format('update public.suscripciones set sin_prueba = true where transportista_id = %L', public._test_get('s29_t_sinuser')));
  v_c := public._test_s29_como(public._test_get('s29_u2'), format('update public.suscripciones set sin_prueba = false where transportista_id = %L', public._test_get('s29_t2')));
  select count(*) into v_ok from public.suscripciones
   where (transportista_id = (public._test_get('s29_t2'))::uuid and sin_prueba)
      or (transportista_id = (public._test_get('s29_t_sinuser'))::uuid and not sin_prueba);
  perform public._test_chk(c_caso,
    v_a like '42501|%sin_prueba%' and v_b like '42501|%sin_prueba%' and v_c like '42501|%' and v_ok = 2,
    format('a=%s | b=%s | usuario=%s | intactas=%s', v_a, v_b, v_c, v_ok));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.15 y 29.16: borrar en solo lectura, y que el bloqueo siga firme
select public._test_set('s29_u12', public._test_s29_usuario(12, 'lectura29@test.elan'));
select public._test_set('s29_r12', public._test_s29_alta(public._test_get('s29_u12'), 'S29 Lectura'));
select public._test_set('s29_t12', public._test_s29_tid(public._test_get('s29_u12'))::text);
select public._test_s29_datos((public._test_get('s29_t12'))::uuid, public._test_get('s29_u12'));
select public._test_s29_solo_lectura((public._test_get('s29_t12'))::uuid);
select public._test_set('s29_u13', public._test_s29_usuario(13, 'lectura29b@test.elan'));
select public._test_set('s29_r13', public._test_s29_alta(public._test_get('s29_u13'), 'S29 Lectura B'));
select public._test_set('s29_t13', public._test_s29_tid(public._test_get('s29_u13'))::text);
select public._test_s29_solo_lectura((public._test_get('s29_t13'))::uuid);
select public._test_set('s29_pre_ins12', public._test_s29_como(public._test_get('s29_u12'), $q$insert into public.camiones (patente) values ('S29BBB')$q$));
select public._test_set('s29_pre_del12', public._test_s29_como(public._test_get('s29_u12'), $q$delete from public.viajes$q$));
select public._test_set('s29_filas12_antes', public._test_s29_filas((public._test_get('s29_t12'))::uuid));
select public._test_set('s29_r_borrar12', public._test_s29_borrar(public._test_get('s29_u12'), 'BORRAR', public._test_s29_pw(30)));
select public._test_set('s29_post_ins13', public._test_s29_como(public._test_get('s29_u13'), $q$insert into public.camiones (patente) values ('S29CCC')$q$));
select public._test_set('s29_post_del13', public._test_s29_como(public._test_get('s29_u13'), $q$delete from public.gastos$q$));
select public._test_set('s29_post_mal13', public._test_s29_borrar(public._test_get('s29_u13'), 'borrar', public._test_s29_pw(30)));
select public._test_set('s29_post_del13b', public._test_s29_como(public._test_get('s29_u13'), $q$update public.clientes set nombre = nombre$q$));

do $$
declare
  c_caso constant text := '29.15 Borrar en solo lectura: una cuenta vencida (la escritura estaba bloqueada con PT402, también el borrado de sus viajes) se borra igual, entera y al instante; el usuario también';
  v_user int;
begin
  select count(*) into v_user from auth.users where id = (public._test_get('s29_u12'))::uuid;
  perform public._test_chk(c_caso,
    public._test_get('s29_pre_ins12') like 'PT402|suscripcion_vencida|%' and public._test_get('s29_pre_del12') like 'PT402|suscripcion_vencida|%'
      and public._test_get('s29_filas12_antes') = '1,1,1,1,1,1,1,1,1,1'
      and public._test_get('s29_r_borrar12') = 'OK' and v_user = 0
      and public._test_s29_filas((public._test_get('s29_t12'))::uuid) = '0,0,0,0,0,0,0,0,0,0',
    format('antes: alta=%s borrado=%s | filas antes=%s | borrar=%s | usuario=%s | filas después=%s',
      public._test_get('s29_pre_ins12'), public._test_get('s29_pre_del12'), public._test_get('s29_filas12_antes'), public._test_get('s29_r_borrar12'), v_user,
      public._test_s29_filas((public._test_get('s29_t12'))::uuid)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

do $$
declare
  c_caso constant text := '29.16 El borrado no abre ningún agujero: después de borrar una cuenta en solo lectura, otra cuenta en solo lectura sigue bloqueada (insertar, borrar y cambiar dan PT402), un borrar_mi_cuenta fallido (palabra mal) no cambia nada, y el usuario de esa otra cuenta sigue en su lugar';
  v_user int; v_filas text := public._test_s29_filas((public._test_get('s29_t13'))::uuid);
begin
  select count(*) into v_user from auth.users where id = (public._test_get('s29_u13'))::uuid;
  perform public._test_chk(c_caso,
    public._test_get('s29_post_ins13') like 'PT402|suscripcion_vencida|%' and public._test_get('s29_post_del13') like 'PT402|suscripcion_vencida|%'
      and public._test_get('s29_post_del13b') like 'PT402|suscripcion_vencida|%' and public._test_get('s29_post_mal13') like '22023|%'
      and v_user = 1 and v_filas = '0,0,0,0,0,0,0,1,1,1',
    format('insert=%s delete=%s update=%s | borrar con palabra mal=%s | usuario=%s filas=%s',
      public._test_get('s29_post_ins13'), public._test_get('s29_post_del13'), public._test_get('s29_post_del13b'), public._test_get('s29_post_mal13'), v_user, v_filas));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.17 Usuario sin cuenta (no terminó el alta)
select public._test_set('s29_u14', public._test_s29_usuario(14, 'sincuenta29@test.elan'));
select public._test_set('s29_n_users_antes_14', (select count(*) from auth.users)::text);
select public._test_set('s29_n_transp_antes_14', (select count(*) from public.transportistas)::text);
select public._test_set('s29_n_huellas_antes_14', public._test_s29_n_huellas()::text);
select public._test_set('s29_r_borrar14', public._test_s29_borrar(public._test_get('s29_u14'), 'BORRAR', public._test_s29_pw(5)));
select public._test_set('s29_u15', public._test_s29_usuario(15, 'SinCuenta29@test.elan'));
select public._test_set('s29_r15', public._test_s29_alta(public._test_get('s29_u15'), 'S29 Quince'));

do $$
declare
  c_caso constant text := '29.17 Un usuario sin cuenta (no terminó el alta) se borra solo a sí mismo: no toca ninguna cuenta, no registra huella, y si vuelve a registrarse con ese correo recibe su prueba normal (nunca la había usado)';
  v_mi jsonb := public._test_s29_mi(public._test_get('s29_u15'));
begin
  perform public._test_chk(c_caso,
    public._test_get('s29_r_borrar14') = 'OK'
      and (select count(*) from auth.users where id = (public._test_get('s29_u14'))::uuid) = 0
      and public._test_get('s29_n_users_antes_14')::bigint - 1 = (select count(*) from auth.users) - 1
      and (select count(*) from public.transportistas) = (public._test_get('s29_n_transp_antes_14'))::bigint + 1
      and public._test_get('s29_r15') = 'OK' and v_mi ->> 'situacion' = 'prueba' and (v_mi ->> 'sin_prueba')::boolean is false
      and public._test_s29_n_huellas() = (public._test_get('s29_n_huellas_antes_14'))::bigint + 1,
    format('borrar=%s | usuarios antes=%s ahora=%s (el nuevo suma 1) | cuentas antes=%s ahora=%s | alta nueva=%s mi=%s | huellas antes=%s ahora=%s',
      public._test_get('s29_r_borrar14'), public._test_get('s29_n_users_antes_14'), (select count(*) from auth.users),
      public._test_get('s29_n_transp_antes_14'), (select count(*) from public.transportistas), public._test_get('s29_r15'), v_mi,
      public._test_get('s29_n_huellas_antes_14'), public._test_s29_n_huellas()));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.18 La palabra tiene que ser exactamente BORRAR
select public._test_set('s29_u16', public._test_s29_usuario(16, 'palabra29@test.elan'));
select public._test_set('s29_r16', public._test_s29_alta(public._test_get('s29_u16'), 'S29 Palabra'));
select public._test_set('s29_t16', public._test_s29_tid(public._test_get('s29_u16'))::text);
select public._test_s29_datos((public._test_get('s29_t16'))::uuid, public._test_get('s29_u16'));
select public._test_set('s29_h16', public._test_s29_huella_cuenta((public._test_get('s29_t16'))::uuid));

do $$
declare
  c_caso constant text := '29.18 Con la palabra mal (borrar, Borrar, con espacios, vacía, nula, otra) da 22023 con texto fijo y no se borra nada, aunque la contraseña sea reciente; y la palabra se revisa antes que la contraseña';
  v_mal text := ''; v_p text; v_r text;
begin
  foreach v_p in array array['borrar', 'Borrar', 'BORRAR ', ' BORRAR', 'BORRAR!', 'ELIMINAR', ''] loop
    v_r := public._test_s29_borrar(public._test_get('s29_u16'), v_p, public._test_s29_pw(10));
    if v_r not like '22023|Para borrar la cuenta escribe BORRAR|%' then v_mal := v_mal || format('[%s => %s] ', v_p, v_r); end if;
  end loop;
  v_r := public._test_s29_borrar(public._test_get('s29_u16'), null, public._test_s29_pw(10));
  if v_r not like '22023|%' then v_mal := v_mal || format('[null => %s] ', v_r); end if;
  v_r := public._test_s29_borrar(public._test_get('s29_u16'), 'borrar', null);
  if v_r not like '22023|%' then v_mal := v_mal || format('[sin contraseña y palabra mal => %s] ', v_r); end if;
  perform public._test_chk(c_caso,
    v_mal = '' and public._test_s29_huella_cuenta((public._test_get('s29_t16'))::uuid) = public._test_get('s29_h16')
      and (select count(*) from auth.users where id = (public._test_get('s29_u16'))::uuid) = 1,
    v_mal);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.19 Sin sesión
do $$
declare
  c_caso constant text := '29.19 Sin sesión: authenticated sin usuario en el token da 28000 (incluso con la palabra mal: es lo primero que se revisa) y anon no puede ni llamarla (42501, sin permiso de ejecución)';
  v_a text; v_b text; v_c text; v_d text;
begin
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  v_a := public._test_s29_rol('authenticated', $q$select public.borrar_mi_cuenta('BORRAR')$q$);
  v_b := public._test_s29_rol('authenticated', $q$select public.borrar_mi_cuenta('nada')$q$);
  perform set_config('request.jwt.claims', '', true);
  v_c := public._test_s29_rol('anon', $q$select public.borrar_mi_cuenta('BORRAR')$q$);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  v_d := public._test_s29_rol('anon', $q$select public.borrar_mi_cuenta('BORRAR')$q$);
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso,
    v_a like '28000|Hay que iniciar sesión para borrar la cuenta|%' and v_b like '28000|%' and v_c like '42501|%' and v_d like '42501|%',
    format('authenticated sin sub=%s | con palabra mal=%s | anon=%s | anon con token=%s', v_a, v_b, v_c, v_d));
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.20 Reautenticación en la función interna (con tokens fabricados)
do $$
declare
  c_caso constant text := '29.20 reautenticado(): solo vale una entrada amr con method password y timestamp dentro de la ventana; sin token, sin amr, vacío, otp o recovery, viejo (6 minutos), mezclado, no-arreglo, entradas rotas (timestamp texto, sin timestamp, gigante, no objeto, PASSWORD en mayúsculas) dan false sin lanzar error, y la ventana p_segundos se respeta';
  v_ahora bigint := floor(extract(epoch from now()))::bigint;
  v_mal text := ''; r record;
begin
  for r in
    select * from (values
      ('sin token', '', false),
      ('sin amr', '{"sub":"x"}', false),
      ('amr vacío', '{"amr":[]}', false),
      ('contraseña de hace 10 s', format('{"amr":[{"method":"password","timestamp":%s}]}', v_ahora - 10), true),
      ('contraseña de hace 4 min', format('{"amr":[{"method":"password","timestamp":%s}]}', v_ahora - 240), true),
      ('contraseña de hace 6 min', format('{"amr":[{"method":"password","timestamp":%s}]}', v_ahora - 360), false),
      ('otp reciente', format('{"amr":[{"method":"otp","timestamp":%s}]}', v_ahora - 10), false),
      ('recovery reciente', format('{"amr":[{"method":"recovery","timestamp":%s}]}', v_ahora - 10), false),
      ('contraseña vieja + otp reciente', format('{"amr":[{"method":"password","timestamp":%s},{"method":"otp","timestamp":%s}]}', v_ahora - 1000, v_ahora - 10), false),
      ('otp viejo + contraseña reciente', format('{"amr":[{"method":"otp","timestamp":%s},{"method":"password","timestamp":%s}]}', v_ahora - 1000, v_ahora - 10), true),
      ('amr es texto', '{"amr":"password"}', false),
      ('amr es objeto', format('{"amr":{"method":"password","timestamp":%s}}', v_ahora - 10), false),
      ('timestamp texto', '{"amr":[{"method":"password","timestamp":"abc"}]}', false),
      ('sin timestamp', '{"amr":[{"method":"password"}]}', false),
      ('timestamp gigante', '{"amr":[{"method":"password","timestamp":99999999999999999999}]}', false),
      ('timestamp negativo', '{"amr":[{"method":"password","timestamp":-5}]}', false),
      ('entradas que no son objetos', '{"amr":["password",5,null]}', false),
      ('PASSWORD en mayúsculas', format('{"amr":[{"method":"PASSWORD","timestamp":%s}]}', v_ahora - 10), false),
      ('otro claim con el nombre', format('{"amr_x":[{"method":"password","timestamp":%s}]}', v_ahora - 10), false)
    ) as t(caso, claims, esperado)
  loop
    if public._test_s29_reauth(r.claims, 300) is distinct from r.esperado then
      v_mal := v_mal || format('[%s => %s] ', r.caso, public._test_s29_reauth(r.claims, 300));
    end if;
  end loop;
  if public._test_s29_reauth(format('{"amr":[{"method":"password","timestamp":%s}]}', v_ahora - 10), 5) is not false
     or public._test_s29_reauth(format('{"amr":[{"method":"password","timestamp":%s}]}', v_ahora - 10), 30) is not true then
    v_mal := v_mal || '[la ventana p_segundos no se respeta] ';
  end if;
  perform public._test_chk(c_caso, v_mal = '', v_mal);
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.21 Reautenticación en borrar_mi_cuenta
do $$
declare
  c_caso constant text := '29.21 Sin contraseña reciente no se borra: sin amr, con otp, con una contraseña de hace 6 minutos o con el amr roto da PT403 con texto fijo y no se borra nada; con la palabra bien y la contraseña de hace 4 minutos sí';
  v_mal text := ''; v_r text; v_amr jsonb;
  v_ahora bigint := floor(extract(epoch from now()))::bigint;
begin
  foreach v_amr in array array[
    null::jsonb,
    '[]'::jsonb,
    jsonb_build_array(jsonb_build_object('method', 'otp', 'timestamp', v_ahora - 5)),
    public._test_s29_pw(360),
    '"password"'::jsonb,
    jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', 'ayer'))
  ] loop
    v_r := public._test_s29_borrar(public._test_get('s29_u16'), 'BORRAR', v_amr);
    if v_r not like 'PT403|Por seguridad, vuelve a escribir tu contraseña para borrar la cuenta|%' then
      v_mal := v_mal || format('[%s => %s] ', coalesce(v_amr::text, 'sin amr'), v_r);
    end if;
  end loop;
  perform public._test_set('s29_pre16', public._test_s29_huella_cuenta((public._test_get('s29_t16'))::uuid));
  if public._test_get('s29_pre16') <> public._test_get('s29_h16')
     or (select count(*) from auth.users where id = (public._test_get('s29_u16'))::uuid) <> 1 then
    v_mal := v_mal || '[se borró algo] ';
  end if;
  v_r := public._test_s29_borrar(public._test_get('s29_u16'), 'BORRAR', public._test_s29_pw(240));
  perform public._test_chk(c_caso,
    v_mal = '' and v_r = 'OK' and public._test_s29_filas((public._test_get('s29_t16'))::uuid) = '0,0,0,0,0,0,0,0,0,0'
      and (select count(*) from auth.users where id = (public._test_get('s29_u16'))::uuid) = 0,
    format('%s | con contraseña de hace 4 min=%s', v_mal, v_r));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.22 Una cuenta con otro miembro no se borra desde la app
select public._test_set('s29_filas_a', public._test_s29_filas((public._test_get('tenant_a_id'))::uuid));
select public._test_set('s29_r_a_admin', public._test_s29_borrar(public._test_get('uid_a_admin'), 'BORRAR', public._test_s29_pw(10)));
select public._test_set('s29_r_a_chofer', public._test_s29_borrar(public._test_get('uid_a_chofer'), 'BORRAR', public._test_s29_pw(10)));

do $$
declare
  c_caso constant text := '29.22 Si la cuenta tiene otro miembro (el admin o el chofer de A), borrar_mi_cuenta da PT409 con texto fijo, aunque la palabra y la contraseña estén bien, y no se borra nada: ni la cuenta A, ni sus datos, ni los dos usuarios';
begin
  perform public._test_chk(c_caso,
    public._test_get('s29_r_a_admin') like 'PT409|Esta cuenta tiene otros usuarios y no se puede borrar desde la app|%'
      and public._test_get('s29_r_a_chofer') like 'PT409|%'
      and public._test_s29_filas((public._test_get('tenant_a_id'))::uuid) = public._test_get('s29_filas_a')
      and public._test_s29_huella_cuenta((public._test_get('tenant_a_id'))::uuid) = public._test_get('s29_hab')
      and (select count(*) from auth.users where id in ((public._test_get('uid_a_admin'))::uuid, (public._test_get('uid_a_chofer'))::uuid)) = 2,
    format('admin=%s | chofer=%s | filas antes=%s ahora=%s', public._test_get('s29_r_a_admin'), public._test_get('s29_r_a_chofer'),
      public._test_get('s29_filas_a'), public._test_s29_filas((public._test_get('tenant_a_id'))::uuid)));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.23 Un usuario no ve ni borra nada ajeno
select public._test_set('s29_u17', public._test_s29_usuario(17, 'ajeno29a@test.elan'));
select public._test_set('s29_r17', public._test_s29_alta(public._test_get('s29_u17'), 'S29 Diecisiete'));
select public._test_set('s29_t17', public._test_s29_tid(public._test_get('s29_u17'))::text);
select public._test_s29_datos((public._test_get('s29_t17'))::uuid, public._test_get('s29_u17'));
select public._test_set('s29_u18', public._test_s29_usuario(18, 'ajeno29b@test.elan'));
select public._test_set('s29_r18', public._test_s29_alta(public._test_get('s29_u18'), 'S29 Dieciocho'));
select public._test_set('s29_t18', public._test_s29_tid(public._test_get('s29_u18'))::text);
select public._test_s29_datos((public._test_get('s29_t18'))::uuid, public._test_get('s29_u18'));
select public._test_set('s29_h18', public._test_s29_huella_cuenta((public._test_get('s29_t18'))::uuid));
select public._test_set('s29_n_susc_17', public._test_s29_n_como(public._test_get('s29_u17'), 'select count(*) from public.suscripciones')::text);
select public._test_set('s29_n_tr_17', public._test_s29_n_como(public._test_get('s29_u17'), 'select count(*) from public.transportistas')::text);
select public._test_set('s29_n_rep_17', public._test_s29_n_como(public._test_get('s29_u17'), 'select count(*) from public.reportes')::text);
select public._test_set('s29_r_borrar17', public._test_s29_borrar(public._test_get('s29_u17'), 'BORRAR', public._test_s29_pw(60)));

do $$
declare
  c_caso constant text := '29.23 Aislamiento: un usuario solo ve su propia suscripción y su propia cuenta (y ningún reporte); cuando borra la suya, no se pierde nada de otra cuenta (18, A y B quedan idénticas) ni de la bitácora de pagos; la función no recibe a quién borrar';
  v_hist_antes bigint; v_ok boolean;
begin
  v_ok := public._test_get('s29_n_susc_17') = '1' and public._test_get('s29_n_tr_17') = '1' and public._test_get('s29_n_rep_17') = '-1'
      and public._test_get('s29_r_borrar17') = 'OK'
      and public._test_s29_filas((public._test_get('s29_t17'))::uuid) = '0,0,0,0,0,0,0,0,0,0'
      and public._test_s29_huella_cuenta((public._test_get('s29_t18'))::uuid) = public._test_get('s29_h18')
      and public._test_s29_huella_cuenta((public._test_get('tenant_a_id'))::uuid) = public._test_get('s29_hab')
      and public._test_s29_huella_cuenta((public._test_get('tenant_b_id'))::uuid) = public._test_get('s29_hbb')
      and (select count(*) from auth.users where id = (public._test_get('s29_u18'))::uuid) = 1
      and (select count(*) from public.suscripciones_historial where transportista_id = (public._test_get('s29_t1'))::uuid) = 1
      and (select count(*) from public.reportes where mensaje = 'S29 reporte' and transportista_id = (public._test_get('s29_t18'))::uuid) = 1
      and (select count(*) from pg_proc where proname = 'borrar_mi_cuenta' and pronamespace = 'public'::regnamespace and pronargs = 1) = 1;
  perform public._test_chk(c_caso, v_ok,
    format('veía suscripciones=%s cuentas=%s reportes=%s (-1 = sin permiso) | borrar=%s', public._test_get('s29_n_susc_17'), public._test_get('s29_n_tr_17'), public._test_get('s29_n_rep_17'), public._test_get('s29_r_borrar17')));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.24 Todo o nada: si falla el borrado del usuario, no se borra nada ni queda huella
select public._test_set('s29_u19', public._test_s29_usuario(19, 'atomico29@test.elan'));
select public._test_set('s29_r19', public._test_s29_alta(public._test_get('s29_u19'), 'S29 Atomico'));
select public._test_set('s29_t19', public._test_s29_tid(public._test_get('s29_u19'))::text);
select public._test_s29_datos((public._test_get('s29_t19'))::uuid, public._test_get('s29_u19'));
update auth.users set email = 'cambiado29@test.elan' where id = (public._test_get('s29_u19'))::uuid;
select public._test_set('s29_h19', public._test_s29_huella_cuenta((public._test_get('s29_t19'))::uuid));
select public._test_set('s29_n_huellas_19', public._test_s29_n_huellas()::text);

create function public._test_s29_trg_falla() returns trigger language plpgsql as $$
begin
  raise exception 'S29 detalle interno secreto';
end;
$$;
create trigger trg_s29_falla before delete on auth.users for each row execute function public._test_s29_trg_falla();

select public._test_set('s29_r_borrar19', public._test_s29_borrar(public._test_get('s29_u19'), 'BORRAR', public._test_s29_pw(10)));

drop trigger trg_s29_falla on auth.users;
drop function public._test_s29_trg_falla();

do $$
declare
  c_caso constant text := '29.24 Atomicidad: si algo falla en el último paso (el borrado del usuario), la función da PT500 con texto fijo (sin filtrar el detalle interno), y no se borra nada: ni la cuenta, ni los datos, ni el miembro, ni el usuario, y la huella del correo nuevo no queda registrada';
begin
  perform public._test_chk(c_caso,
    public._test_get('s29_r_borrar19') like 'PT500|No se pudo borrar la cuenta. No se borró nada: intenta de nuevo en unos minutos|%'
      and public._test_get('s29_r_borrar19') not like '%secreto%'
      and public._test_s29_huella_cuenta((public._test_get('s29_t19'))::uuid) = public._test_get('s29_h19')
      and public._test_s29_filas((public._test_get('s29_t19'))::uuid) = '1,1,1,1,1,1,1,1,1,1'
      and (select count(*) from auth.users where id = (public._test_get('s29_u19'))::uuid) = 1
      and public._test_s29_n_huellas() = (public._test_get('s29_n_huellas_19'))::bigint
      and not public._test_s29_existe('cambiado29@test.elan')
      and not exists (select 1 from pg_trigger where tgname = 'trg_s29_falla'),
    format('resultado=%s | huellas antes=%s ahora=%s', public._test_get('s29_r_borrar19'), public._test_get('s29_n_huellas_19'), public._test_s29_n_huellas()));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.25 Cambio de correo antes de borrar: los dos correos quedan sin prueba
select public._test_set('s29_u20', public._test_s29_usuario(20, 'viejo29@test.elan'));
select public._test_set('s29_r20', public._test_s29_alta(public._test_get('s29_u20'), 'S29 Veinte'));
update auth.users set email = 'nuevo29@test.elan' where id = (public._test_get('s29_u20'))::uuid;
select public._test_set('s29_r_borrar20', public._test_s29_borrar(public._test_get('s29_u20'), 'BORRAR', public._test_s29_pw(10)));
select public._test_set('s29_u21', public._test_s29_usuario(21, 'Nuevo29@test.elan'));
select public._test_set('s29_r21', public._test_s29_alta(public._test_get('s29_u21'), 'S29 Veintiuno'));
select public._test_set('s29_u22', public._test_s29_usuario(22, 'viejo29@test.elan'));
select public._test_set('s29_r22', public._test_s29_alta(public._test_get('s29_u22'), 'S29 Veintidos'));

do $$
declare
  c_caso constant text := '29.25 Si el usuario cambió de correo desde el alta, al borrar queda registrado también el correo actual: volver con el correo original o con el nuevo da cuenta sin prueba';
  v21 jsonb := public._test_s29_mi(public._test_get('s29_u21'));
  v22 jsonb := public._test_s29_mi(public._test_get('s29_u22'));
begin
  perform public._test_chk(c_caso,
    public._test_get('s29_r20') = 'OK' and public._test_get('s29_r_borrar20') = 'OK' and public._test_get('s29_r21') = 'OK' and public._test_get('s29_r22') = 'OK'
      and public._test_s29_existe('viejo29@test.elan') and public._test_s29_existe('nuevo29@test.elan')
      and (v21 ->> 'sin_prueba')::boolean and v21 ->> 'situacion' = 'solo_lectura'
      and (v22 ->> 'sin_prueba')::boolean and v22 ->> 'situacion' = 'solo_lectura',
    format('21=%s/%s 22=%s/%s', v21 ->> 'sin_prueba', v21 ->> 'situacion', v22 ->> 'sin_prueba', v22 ->> 'situacion'));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.26 Repetir la llamada
select public._test_set('s29_r_borrar1_otra', public._test_s29_borrar(public._test_get('s29_u1'), 'BORRAR', public._test_s29_pw(10)));

do $$
declare
  c_caso constant text := '29.26 Llamar de nuevo con un token de un usuario que ya se borró no da error ni toca nada (la segunda vez no hay nada que borrar), y la palabra y la contraseña se siguen exigiendo';
  v_n bigint := (select count(*) from auth.users);
  v_mal text;
begin
  v_mal := public._test_s29_borrar(public._test_get('s29_u1'), 'borrar', public._test_s29_pw(10));
  perform public._test_chk(c_caso,
    public._test_get('s29_r_borrar1_otra') = 'OK' and v_mal like '22023|%' and (select count(*) from auth.users) = v_n
      and public._test_s29_filas((public._test_get('s29_t1'))::uuid) = '0,0,0,0,0,0,0,0,0,0',
    format('repetido=%s | palabra mal=%s', public._test_get('s29_r_borrar1_otra'), v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.27 Cadena completa: borrar y volver desde cero
do $$
declare
  c_caso constant text := '29.27 Cadena completa con el mismo correo: alta con prueba, borrar, volver (sin prueba), borrar otra vez y volver de nuevo: sigue sin prueba, y el correo está registrado una sola vez';
  v_a text := public._test_s29_usuario(23, 'cadena29@test.elan');
  v_r1 text; v_b1 text; v_b text; v_r2 text; v_r3 text; v_b2 text; v_c text;
  v_m1 jsonb; v_m3 jsonb; v_n bigint;
begin
  v_r1 := public._test_s29_alta(v_a, 'S29 Cadena');
  v_m1 := public._test_s29_mi(v_a);
  v_b1 := public._test_s29_borrar(v_a, 'BORRAR', public._test_s29_pw(10));
  v_b := public._test_s29_usuario(24, 'CADENA29@test.elan');
  v_n := public._test_s29_n_huellas();
  v_r2 := public._test_s29_alta(v_b, 'S29 Cadena 2');
  v_b2 := public._test_s29_borrar(v_b, 'BORRAR', public._test_s29_pw(10));
  v_c := public._test_s29_usuario(25, 'cadena29@test.elan');
  v_r3 := public._test_s29_alta(v_c, 'S29 Cadena 3');
  v_m3 := public._test_s29_mi(v_c);
  perform public._test_chk(c_caso,
    v_r1 = 'OK' and v_b1 = 'OK' and v_r2 = 'OK' and v_b2 = 'OK' and v_r3 = 'OK'
      and (v_m1 ->> 'sin_prueba')::boolean is false and (v_m3 ->> 'sin_prueba')::boolean and v_m3 ->> 'situacion' = 'solo_lectura'
      and public._test_s29_n_huellas() = v_n and public._test_s29_existe('cadena29@test.elan'),
    format('%s %s %s %s %s | primera=%s última=%s', v_r1, v_b1, v_r2, v_b2, v_r3, v_m1 ->> 'situacion', v_m3 ->> 'situacion'));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.28 Relleno de huellas (cuentas existentes, también las borradas a mano después)
do $$
declare
  c_caso constant text := '29.28 rellenar_huellas(): registra la huella (normalizada) del correo de cada miembro existente que no la tenga, devuelve cuántas agregó, es idempotente (la segunda vez 0) y no registra a quien no es miembro (un usuario sin cuenta)';
  v_antes bigint; v_n1 integer; v_n2 integer; v_u text; v_tid_chofer boolean;
begin
  -- Un miembro de gmail con puntos y +algo, y un usuario sin cuenta.
  v_u := public._test_s29_usuario(26, 'Relleno.Viejo+x@googlemail.com');
  insert into public.miembros (user_id, transportista_id, rol)
    values (v_u::uuid, (public._test_get('tenant_b_id'))::uuid, 'chofer');
  perform public._test_s29_usuario(27, 'relleno29.sincuenta@test.elan');
  delete from elan_privado.huellas_prueba;
  v_n1 := elan_privado.rellenar_huellas();
  v_antes := public._test_s29_n_huellas();
  v_n2 := elan_privado.rellenar_huellas();
  select public._test_s29_existe('chofer-a@test.elan') into v_tid_chofer;
  perform public._test_chk(c_caso,
    v_n1 > 3 and v_n1 = v_antes and v_n2 = 0 and public._test_s29_n_huellas() = v_antes
      and public._test_s29_existe('admin-a@test.elan') and public._test_s29_existe('admin-b@test.elan') and v_tid_chofer
      and public._test_s29_existe('rellenoviejo@gmail.com') and public._test_s29_existe('RellenoViejo+z@gmail.com')
      and not public._test_s29_existe('relleno29.sincuenta@test.elan')
      and v_antes = (select count(distinct elan_privado.huella_correo(u.email::text)) from public.miembros m join auth.users u on u.id = m.user_id),
    format('primera=%s segunda=%s total=%s', v_n1, v_n2, v_antes));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- 29.29 El orden del borrado no depende del orden de las cascadas
do $$
declare
  c_caso constant text := '29.29 El orden del borrado es el de la función y no el de las cascadas de claves foráneas: aunque la clave de miembros hacia la cuenta no fuera en cascada (se cambia a NO ACTION un instante, dentro de este caso), una cuenta en solo lectura se borra igual, porque la función borra primero al miembro; y la clave se restituye';
  v_uid text := public._test_s29_usuario(28, 'orden29@test.elan');
  v_r text; v_filas text; v_user int; v_tipo "char"; v_tid uuid;
begin
  perform public._test_s29_alta(v_uid, 'S29 Orden');
  v_tid := public._test_s29_tid(v_uid);
  perform public._test_s29_datos(v_tid, v_uid);
  perform public._test_s29_solo_lectura(v_tid);
  begin
    alter table public.miembros drop constraint miembros_transportista_id_fkey;
    alter table public.miembros add constraint miembros_transportista_id_fkey
      foreign key (transportista_id) references public.transportistas (id) on delete no action;
    v_r := public._test_s29_borrar(v_uid, 'BORRAR', public._test_s29_pw(10));
    v_filas := public._test_s29_filas(v_tid);
    select count(*) into v_user from auth.users where id = v_uid::uuid;
    raise exception 'deshacer';
  exception when others then
    if sqlerrm <> 'deshacer' then raise; end if;
  end;
  select c.confdeltype into v_tipo from pg_constraint c
   where c.conrelid = 'public.miembros'::regclass and c.conname = 'miembros_transportista_id_fkey';
  perform public._test_chk(c_caso,
    v_r = 'OK' and v_filas = '0,0,0,0,0,0,0,0,0,0' and v_user = 0 and v_tipo = 'c'
      and (select count(*) from auth.users where id = v_uid::uuid) = 1,
    format('borrar=%s | filas=%s | usuario=%s | clave restituida=%s', v_r, v_filas, v_user, v_tipo));
exception when others then
  perform public._test_chk(c_caso, false, sqlerrm);
end
$$;

-- ---------------------------------------------------------------------
-- Cierre: se caen los helpers
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);

drop function public._test_s29_sumar(uuid);
drop function public._test_s29_solo_lectura(uuid);
drop function public._test_s29_reauth(text, integer);
drop function public._test_s29_clave();
drop function public._test_s29_norm(text);
drop function public._test_s29_h(text);
drop function public._test_s29_existe(text);
drop function public._test_s29_n_huellas();
drop function public._test_s29_mi(text);
drop function public._test_s29_huella_cuenta(uuid);
drop function public._test_s29_filas(uuid);
drop function public._test_s29_datos(uuid, text);
drop function public._test_s29_borrar(text, text, jsonb);
drop function public._test_s29_alta(text, text);
drop function public._test_s29_tid(text);
drop function public._test_s29_usuario(integer, text);
drop function public._test_s29_n_como(text, text);
drop function public._test_s29_como(text, text, jsonb);
drop function public._test_s29_pw(integer);
drop function public._test_s29_jwt(text, jsonb);
drop function public._test_s29_rol(text, text);
drop function public._test_s29_intentar(text);

do $$
begin
  perform public._test_chk(
    '29.30 Cierre: los helpers _test_s29_* se cayeron, no quedaron triggers de prueba en auth.users, el trigger de proteger fin_prueba está habilitado y la clave sigue siendo una sola fila',
    not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname like '\_test\_s29%')
      and not exists (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal)
      and (select tgenabled from pg_trigger where tgrelid = 'public.suscripciones'::regclass and tgname = 'trg_10_proteger_fin_prueba') = 'O'
      and (select count(*) from elan_privado.clave_huella) = 1);
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);


-- ---------------------------------------------------------------------
-- 30) Solo lectura: también el nombre de la cuenta y el camión activo (migración 022)
-- ---------------------------------------------------------------------
-- Requiere 022_solo_lectura_nombre_y_camion.sql aplicada (y 021 para borrar_mi_cuenta). Prueba: en
-- solo_lectura, cambiar el nombre (transportistas) o el camión activo (miembros) da PT402 y no cambia
-- nada; el tema, el color y el tour siguen andando; en prueba, gracia y al_dia se puede; tras «Sumar 1
-- mes» vuelve a poder; borrar_mi_cuenta, el alta, el service role, el SET NULL de la FK del camión
-- activo y las otras cuentas no se ven afectados. Casos 30.0 a 30.10.
-- Datos propios: usuarios 30000000-0000-4000-8000-0000000000NN y cuentas «S30 ...».
-- Los helpers _test_s30_* se caen al final (caso 30.10).
-- ---------------------------------------------------------------------

reset role;
select set_config('request.jwt.claims', '', true);

create function public._test_s30_como(p_uid text, p_sql text, p_amr jsonb default null)
returns text language plpgsql as $$
declare v_state text; v_msg text; v_det text; v_hint text;
begin
  perform set_config('request.jwt.claims',
    (jsonb_build_object('sub', p_uid, 'role', 'authenticated')
      || case when p_amr is null then '{}'::jsonb else jsonb_build_object('amr', p_amr) end)::text, true);
  set local role authenticated;
  execute p_sql;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return 'OK';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text,
                          v_det = pg_exception_detail, v_hint = pg_exception_hint;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_state || '|' || v_msg || '|' || coalesce(v_det, '') || '|' || coalesce(v_hint, '');
end;
$$;

create function public._test_s30_pw(p_seg integer)
returns jsonb language sql stable as $$
  select jsonb_build_array(jsonb_build_object('method', 'password',
    'timestamp', floor(extract(epoch from now()))::bigint - p_seg))
$$;

create function public._test_s30_usuario(p_n integer, p_email text)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := ('30000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid;
begin
  insert into auth.users (instance_id, id, aud, role, email)
  values ('00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', p_email);
  return v_uid::text;
end;
$$;

create function public._test_s30_fijar(p_tid uuid, p_fin_prueba timestamptz, p_pagado timestamptz)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  alter table public.suscripciones disable trigger trg_10_proteger_fin_prueba;
  update public.suscripciones
     set fin_prueba = p_fin_prueba, pagado_hasta = p_pagado,
         estado = case when p_pagado is null then 'prueba' else 'pagada' end
   where transportista_id = p_tid;
  alter table public.suscripciones enable trigger trg_10_proteger_fin_prueba;
end;
$$;

-- Una cuenta de prueba: usuario, alta real, dos camiones y el primero como camión activo (todo como postgres).
create function public._test_s30_cuenta(p_n integer, p_email text, p_nombre text)
returns text language plpgsql as $$
declare v_uid text; v_tid uuid; v_c1 uuid; v_c2 uuid;
begin
  v_uid := public._test_s30_usuario(p_n, p_email);
  perform public._test_s30_como(v_uid, format('select public.create_transportista(%L)', p_nombre));
  select transportista_id into v_tid from public.miembros where user_id = v_uid::uuid;
  insert into public.camiones (transportista_id, patente) values (v_tid, 'S30A' || p_n) returning id into v_c1;
  insert into public.camiones (transportista_id, patente) values (v_tid, 'S30B' || p_n) returning id into v_c2;
  update public.miembros set camion_activo_id = v_c1 where user_id = v_uid::uuid;
  perform public._test_set('s30_t' || p_n, v_tid::text);
  perform public._test_set('s30_c1_' || p_n, v_c1::text);
  perform public._test_set('s30_c2_' || p_n, v_c2::text);
  return v_uid;
end;
$$;

create function public._test_s30_nombre(p_tid text)
returns text language sql security definer set search_path = public, pg_temp as $$
  select nombre from public.transportistas where id = p_tid::uuid
$$;

create function public._test_s30_camion(p_uid text)
returns text language sql security definer set search_path = public, pg_temp as $$
  select coalesce(camion_activo_id::text, 'ninguno') from public.miembros where user_id = p_uid::uuid
$$;

create function public._test_s30_miembro(p_uid text)
returns text language sql security definer set search_path = public, pg_temp as $$
  select tema || '|' || coalesce(color_acento, '-') || '|' || tour_version_vista from public.miembros where user_id = p_uid::uuid
$$;

-- Cuentas: X (la que se pone en solo lectura), Y (otra cuenta, al día) y Z (para borrarse en solo lectura).
select public._test_set('s30_u1', public._test_s30_cuenta(1, 'x30@test.elan', 'S30 X'));
select public._test_set('s30_u2', public._test_s30_cuenta(2, 'y30@test.elan', 'S30 Y'));
select public._test_set('s30_u3', public._test_s30_cuenta(3, 'z30@test.elan', 'S30 Z'));
select public._test_set('uid_s30_duena', '30000000-0000-4000-8000-0000000000f1');
insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data)
values ('00000000-0000-0000-0000-000000000000', (public._test_get('uid_s30_duena'))::uuid, 'authenticated', 'authenticated',
        'duena-s30@test.elan', '{"elan_admin": true}'::jsonb);

select public._test_s30_fijar((public._test_get('s30_t1'))::uuid, now() - interval '40 days', null);
select public._test_s30_fijar((public._test_get('s30_t2'))::uuid, now() - interval '40 days', now() + interval '10 days');
select public._test_s30_fijar((public._test_get('s30_t3'))::uuid, now() - interval '40 days', null);

do $$
begin
  perform public._test_chk('30.0 setup: tres cuentas con alta real, dos camiones cada una y el primero como camión activo; X y Z en solo lectura, Y al día',
    public._test_s30_nombre(public._test_get('s30_t1')) = 'S30 X'
      and public._test_s30_camion(public._test_get('s30_u1')) = public._test_get('s30_c1_1')
      and public._test_s30_camion(public._test_get('s30_u2')) = public._test_get('s30_c1_2')
      and public._test_s30_camion(public._test_get('s30_u3')) = public._test_get('s30_c1_3')
      and (select count(*) from public.suscripciones where transportista_id in (
            (public._test_get('s30_t1'))::uuid, (public._test_get('s30_t3'))::uuid)
             and fin_prueba < now() - interval '30 days' and pagado_hasta is null) = 2);
exception when others then
  perform public._test_chk('30.0 setup: tres cuentas con alta real, dos camiones cada una y el primero como camión activo; X y Z en solo lectura, Y al día', false, sqlerrm);
end
$$;

select public._test_set('s30_n1', public._test_s30_como(public._test_get('s30_u1'),
  format($q$update public.transportistas set nombre = 'S30 renombrada' where id = %L$q$, public._test_get('s30_t1'))));
select public._test_set('s30_n2', public._test_s30_como(public._test_get('s30_u1'), $q$update public.transportistas set nombre = 'S30 vacía' where false$q$));
select public._test_set('s30_n3', public._test_s30_como(public._test_get('s30_u1'),
  format($q$update public.transportistas set nombre = nombre where id = %L$q$, public._test_get('s30_t1'))));

do $$
declare
  c_esperado constant text := 'PT402|suscripcion_vencida|Tu suscripción venció. Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar la suscripción.|Paga la suscripción para volver a cargar datos.';
  c_caso constant text := '30.1 Solo lectura, nombre de la cuenta: cambiarlo da PT402 completo (el mismo error de la 020), también sin filas (where false, es de sentencia) y también reenviando el mismo valor; el nombre no cambia';
begin
  perform public._test_chk(c_caso,
    public._test_get('s30_n1') = c_esperado and public._test_get('s30_n2') = c_esperado and public._test_get('s30_n3') = c_esperado
      and public._test_s30_nombre(public._test_get('s30_t1')) = 'S30 X',
    format('cambio=%s | where false=%s | mismo valor=%s | nombre=%s', public._test_get('s30_n1'), public._test_get('s30_n2'), public._test_get('s30_n3'), public._test_s30_nombre(public._test_get('s30_t1'))));
end
$$;

select public._test_set('s30_k1', public._test_s30_como(public._test_get('s30_u1'),
  format($q$update public.miembros set camion_activo_id = %L::uuid where user_id = auth.uid()$q$, public._test_get('s30_c2_1'))));
select public._test_set('s30_k2', public._test_s30_como(public._test_get('s30_u1'), $q$update public.miembros set camion_activo_id = null where user_id = auth.uid()$q$));
select public._test_set('s30_k3', public._test_s30_como(public._test_get('s30_u1'), $q$update public.miembros set camion_activo_id = camion_activo_id, tema = 'light' where user_id = auth.uid()$q$));

do $$
declare
  c_esperado constant text := 'PT402|suscripcion_vencida|Tu suscripción venció. Puedes ver tus datos, pero para cargar o cambiar algo tienes que pagar la suscripción.|Paga la suscripción para volver a cargar datos.';
  c_caso constant text := '30.2 Solo lectura, camión activo: elegir otro camión, quitarlo, o mencionarlo junto con el tema en el mismo UPDATE dan PT402 completo; el camión activo y el tema no cambian';
begin
  perform public._test_chk(c_caso,
    public._test_get('s30_k1') = c_esperado and public._test_get('s30_k2') = c_esperado and public._test_get('s30_k3') = c_esperado
      and public._test_s30_camion(public._test_get('s30_u1')) = public._test_get('s30_c1_1')
      and public._test_s30_miembro(public._test_get('s30_u1')) like 'dark|%',
    format('otro camión=%s | quitar=%s | con tema=%s | camión=%s | miembro=%s', public._test_get('s30_k1'), public._test_get('s30_k2'), public._test_get('s30_k3'),
      public._test_s30_camion(public._test_get('s30_u1')), public._test_s30_miembro(public._test_get('s30_u1'))));
end
$$;

select public._test_set('s30_a1', public._test_s30_como(public._test_get('s30_u1'), $q$update public.miembros set tema = 'light' where user_id = auth.uid()$q$));
select public._test_set('s30_a2', public._test_s30_como(public._test_get('s30_u1'), $q$update public.miembros set color_acento = '#112233' where user_id = auth.uid()$q$));
select public._test_set('s30_a3', public._test_s30_como(public._test_get('s30_u1'), $q$update public.miembros set tour_version_vista = 3 where user_id = auth.uid()$q$));
select public._test_set('s30_a4', public._test_s30_como(public._test_get('s30_u1'), $q$update public.miembros set tema = 'dark', color_acento = '#445566', tour_version_vista = 4 where user_id = auth.uid()$q$));

do $$
declare
  c_caso constant text := '30.3 Solo lectura, apariencia: el tema, el color de acento y la versión del tour de miembros siguen andando (solos y juntos): no es dato de negocio';
begin
  perform public._test_chk(c_caso,
    public._test_get('s30_a1') = 'OK' and public._test_get('s30_a2') = 'OK' and public._test_get('s30_a3') = 'OK' and public._test_get('s30_a4') = 'OK'
      and public._test_s30_miembro(public._test_get('s30_u1')) = 'dark|#445566|4'
      and public._test_s30_camion(public._test_get('s30_u1')) = public._test_get('s30_c1_1'),
    format('tema=%s | color=%s | tour=%s | los tres=%s | miembro=%s', public._test_get('s30_a1'), public._test_get('s30_a2'), public._test_get('s30_a3'), public._test_get('s30_a4'),
      public._test_s30_miembro(public._test_get('s30_u1'))));
end
$$;

do $$
declare
  c_caso constant text := '30.4 En prueba, gracia (también el borde) y al día se puede cambiar el nombre y el camión activo (y el camión activo vuelve a quedar como estaba); en el borde justo de solo lectura (fin_gracia) da PT402 en los dos';
  v_mal text := ''; r record; v_n text; v_k text; v_n2 text;
  v_tid uuid := (public._test_get('s30_t1'))::uuid; v_uid text := public._test_get('s30_u1');
begin
  for r in
    select * from (values
      ('prueba', now() + interval '10 days', null::timestamptz, true),
      ('gracia (3 días vencida)', now() - interval '3 days', null, true),
      ('gracia (borde: fin_prueba = ahora)', now(), null, true),
      ('al_dia', now() - interval '40 days', now() + interval '10 days', true),
      ('solo_lectura (borde: justo en fin_gracia)', (((now() at time zone 'America/Argentina/Buenos_Aires') - interval '7 days') at time zone 'America/Argentina/Buenos_Aires'), null, false)
    ) as t(etiqueta, fin_prueba, pagado, puede)
  loop
    perform public._test_s30_fijar(v_tid, r.fin_prueba, r.pagado);
    v_n := public._test_s30_como(v_uid, format($q$update public.transportistas set nombre = 'S30 X cambiada' where id = %L$q$, v_tid));
    v_k := public._test_s30_como(v_uid, format($q$update public.miembros set camion_activo_id = %L::uuid where user_id = auth.uid()$q$, public._test_get('s30_c2_1')));
    if r.puede then
      if v_n <> 'OK' or v_k <> 'OK' or public._test_s30_nombre(v_tid::text) <> 'S30 X cambiada' or public._test_s30_camion(v_uid) <> public._test_get('s30_c2_1') then
        v_mal := v_mal || format('[%s: nombre=%s camión=%s] ', r.etiqueta, v_n, v_k);
      end if;
      v_n2 := public._test_s30_como(v_uid, format($q$update public.transportistas set nombre = 'S30 X' where id = %L$q$, v_tid));
      v_n2 := v_n2 || public._test_s30_como(v_uid, format($q$update public.miembros set camion_activo_id = %L::uuid where user_id = auth.uid()$q$, public._test_get('s30_c1_1')));
      if v_n2 <> 'OKOK' then v_mal := v_mal || format('[%s: volver=%s] ', r.etiqueta, v_n2); end if;
    else
      if v_n not like 'PT402|suscripcion_vencida|%' or v_k not like 'PT402|suscripcion_vencida|%'
         or public._test_s30_nombre(v_tid::text) <> 'S30 X' or public._test_s30_camion(v_uid) <> public._test_get('s30_c1_1') then
        v_mal := v_mal || format('[%s: nombre=%s camión=%s] ', r.etiqueta, v_n, v_k);
      end if;
    end if;
  end loop;
  perform public._test_chk(c_caso, v_mal = '', format('casos mal: %s', v_mal));
exception when others then
  perform public._test_chk(c_caso, false, sqlstate || ' ' || sqlerrm);
end
$$;

select public._test_s30_fijar((public._test_get('s30_t1'))::uuid, now() - interval '40 days', null);

select public._test_set('s30_p0', public._test_s30_como(public._test_get('s30_u1'),
  format($q$update public.transportistas set nombre = 'S30 X pagada' where id = %L$q$, public._test_get('s30_t1'))));
select public._test_set('s30_p1', public._test_s30_como(public._test_get('uid_s30_duena'),
  format('select * from public.admin_sumar_mes(%L, %L)', public._test_get('s30_t1'), gen_random_uuid())));
select public._test_set('s30_p2', public._test_s30_como(public._test_get('s30_u1'),
  format($q$update public.transportistas set nombre = 'S30 X pagada' where id = %L$q$, public._test_get('s30_t1'))));
select public._test_set('s30_p3', public._test_s30_como(public._test_get('s30_u1'),
  format($q$update public.miembros set camion_activo_id = %L::uuid where user_id = auth.uid()$q$, public._test_get('s30_c2_1'))));

do $$
declare
  c_caso constant text := '30.5 Tras «Sumar 1 mes» (la dueña, con admin_sumar_mes): antes del pago el nombre da PT402; después de sumar la cuenta vuelve a poder cambiar el nombre y el camión activo';
begin
  perform public._test_chk(c_caso,
    public._test_get('s30_p0') like 'PT402|suscripcion_vencida|%' and public._test_get('s30_p1') = 'OK'
      and public._test_get('s30_p2') = 'OK' and public._test_get('s30_p3') = 'OK'
      and public._test_s30_nombre(public._test_get('s30_t1')) = 'S30 X pagada'
      and public._test_s30_camion(public._test_get('s30_u1')) = public._test_get('s30_c2_1'),
    format('antes=%s | sumar=%s | nombre=%s | camión=%s | nombre ahora=%s', public._test_get('s30_p0'), public._test_get('s30_p1'), public._test_get('s30_p2'), public._test_get('s30_p3'),
      public._test_s30_nombre(public._test_get('s30_t1'))));
end
$$;

select public._test_s30_fijar((public._test_get('s30_t1'))::uuid, now() - interval '40 days', null);
update public.miembros set camion_activo_id = (public._test_get('s30_c1_1'))::uuid where user_id = (public._test_get('s30_u1'))::uuid;
update public.transportistas set nombre = 'S30 X' where id = (public._test_get('s30_t1'))::uuid;

select public._test_set('s30_b0', public._test_s30_como(public._test_get('s30_u3'), $q$update public.miembros set camion_activo_id = null where user_id = auth.uid()$q$));
select public._test_set('s30_b1', public._test_s30_como(public._test_get('s30_u3'), 'select public.borrar_mi_cuenta(''BORRAR'')', public._test_s30_pw(30)));

do $$
declare
  c_caso constant text := '30.6 borrar_mi_cuenta en solo lectura sigue andando con un camión activo elegido: el cambio de camión estaba bloqueado (PT402), y borrar la cuenta (que borra primero el miembro) borra la cuenta, el miembro, los camiones y el usuario sin error';
begin
  perform public._test_chk(c_caso,
    public._test_get('s30_b0') like 'PT402|suscripcion_vencida|%' and public._test_get('s30_b1') = 'OK'
      and not exists (select 1 from auth.users where id = (public._test_get('s30_u3'))::uuid)
      and not exists (select 1 from public.miembros where user_id = (public._test_get('s30_u3'))::uuid)
      and not exists (select 1 from public.transportistas where id = (public._test_get('s30_t3'))::uuid)
      and not exists (select 1 from public.camiones where transportista_id = (public._test_get('s30_t3'))::uuid),
    format('camión antes=%s | borrar=%s', public._test_get('s30_b0'), public._test_get('s30_b1')));
end
$$;

select public._test_set('s30_y0', public._test_s30_como(public._test_get('s30_u2'),
  format($q$update public.transportistas set nombre = 'S30 Y nueva' where id = %L$q$, public._test_get('s30_t2'))));
select public._test_set('s30_y1', public._test_s30_como(public._test_get('s30_u2'),
  format($q$update public.miembros set camion_activo_id = %L::uuid where user_id = auth.uid()$q$, public._test_get('s30_c2_2'))));
select public._test_set('s30_y2', public._test_s30_como(public._test_get('s30_u2'),
  format($q$update public.transportistas set nombre = 'S30 Y mete mano' where id = %L$q$, public._test_get('s30_t1'))));
select public._test_set('s30_y3', public._test_s30_como(public._test_get('s30_u1'),
  format($q$update public.transportistas set nombre = 'S30 X mete mano' where id = %L$q$, public._test_get('s30_t2'))));

do $$
declare
  c_caso constant text := '30.7 Otra cuenta no se ve afectada: Y (al día) cambia su nombre y su camión activo con X en solo lectura; Y no puede tocar el nombre de X (0 filas, sin error, no cambia) y X, en solo lectura, recibe PT402 aunque apunte a la cuenta de Y (el bloqueo es de la cuenta de quien llama)';
begin
  perform public._test_chk(c_caso,
    public._test_get('s30_y0') = 'OK' and public._test_get('s30_y1') = 'OK' and public._test_get('s30_y2') = 'OK'
      and public._test_get('s30_y3') like 'PT402|suscripcion_vencida|%'
      and public._test_s30_nombre(public._test_get('s30_t2')) = 'S30 Y nueva'
      and public._test_s30_camion(public._test_get('s30_u2')) = public._test_get('s30_c2_2')
      and public._test_s30_nombre(public._test_get('s30_t1')) = 'S30 X',
    format('Y nombre=%s | Y camión=%s | Y a X=%s | X a Y=%s | nombre de X=%s', public._test_get('s30_y0'), public._test_get('s30_y1'), public._test_get('s30_y2'), public._test_get('s30_y3'),
      public._test_s30_nombre(public._test_get('s30_t1'))));
end
$$;

create function public._test_s30_intentar(p_sql text)
returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  execute p_sql;
  return 'OK';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  return v_state || '|' || v_msg;
end;
$$;

do $$
declare
  c_caso constant text := '30.8 Sin cuenta de quien llama (SQL Editor / service role) con X en solo lectura: se puede cambiar el nombre y el camión activo, y borrar el camión activo hace el SET NULL de miembros_camion_activo_fk sin error (falla abierta de la 020)';
  v_a text; v_b text; v_c text; v_d text; v_e text; v_f text;
  v_t text := public._test_get('s30_t1'); v_u text := public._test_get('s30_u1');
begin
  v_a := public._test_s30_intentar(format($q$update public.transportistas set nombre = 'S30 X sin jwt' where id = %L$q$, v_t));
  v_b := public._test_s30_intentar(format($q$update public.miembros set camion_activo_id = %L::uuid where user_id = %L$q$, public._test_get('s30_c2_1'), v_u));
  v_c := public._test_s30_intentar(format($q$delete from public.camiones where id = %L$q$, public._test_get('s30_c2_1')));
  v_d := public._test_s30_camion(v_u);
  set local role service_role;
  v_e := public._test_s30_intentar(format($q$update public.transportistas set nombre = 'S30 X service' where id = %L$q$, v_t));
  v_f := public._test_s30_intentar(format($q$update public.miembros set camion_activo_id = %L::uuid where user_id = %L$q$, public._test_get('s30_c1_1'), v_u));
  reset role;
  perform public._test_chk(c_caso,
    v_a = 'OK' and v_b = 'OK' and v_c = 'OK' and v_d = 'ninguno' and v_e = 'OK' and v_f = 'OK'
      and public._test_s30_nombre(v_t) = 'S30 X service'
      and public._test_s30_camion(v_u) = public._test_get('s30_c1_1'),
    format('nombre=%s | camión=%s | borrar camión=%s | camión tras SET NULL=%s | service nombre=%s | service camión=%s', v_a, v_b, v_c, v_d, v_e, v_f));
exception when others then
  reset role;
  perform public._test_chk(c_caso, false, sqlstate || ' ' || sqlerrm);
end
$$;

select public._test_set('s30_u4', public._test_s30_usuario(4, 'nueva30@test.elan'));
select public._test_set('s30_r4', public._test_s30_como(public._test_get('s30_u4'), 'select public.create_transportista(''S30 Nueva'')'));

do $$
declare
  c_caso constant text := '30.9 El alta no se traba: un usuario nuevo crea su cuenta con create_transportista (INSERT, no UPDATE) y queda con su miembro y su prueba; el camión activo arranca en NULL';
begin
  perform public._test_chk(c_caso,
    public._test_get('s30_r4') = 'OK'
      and (select count(*) from public.miembros where user_id = (public._test_get('s30_u4'))::uuid and camion_activo_id is null) = 1
      and (select count(*) from public.suscripciones s join public.miembros m on m.transportista_id = s.transportista_id
            where m.user_id = (public._test_get('s30_u4'))::uuid and s.pagado_hasta is null and s.fin_prueba > now()) = 1,
    format('alta=%s', public._test_get('s30_r4')));
end
$$;

drop function public._test_s30_como(text, text, jsonb);
drop function public._test_s30_pw(integer);
drop function public._test_s30_usuario(integer, text);
drop function public._test_s30_fijar(uuid, timestamptz, timestamptz);
drop function public._test_s30_cuenta(integer, text, text);
drop function public._test_s30_nombre(text);
drop function public._test_s30_camion(text);
drop function public._test_s30_miembro(text);
drop function public._test_s30_intentar(text);

do $$
begin
  perform public._test_chk(
    '30.10 Cierre: los helpers _test_s30_* se cayeron, los dos triggers de la 022 siguen habilitados (solo en su columna) y el trigger de proteger fin_prueba está habilitado',
    not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname like '\_test\_s30%')
      and (select count(*) from pg_trigger t where t.tgname = 'trg_05_bloquear_solo_lectura' and t.tgenabled = 'O' and t.tgtype = 18
            and ((t.tgrelid = 'public.transportistas'::regclass and t.tgattr::text = (select a.attnum::text from pg_attribute a where a.attrelid = t.tgrelid and a.attname = 'nombre'))
              or (t.tgrelid = 'public.miembros'::regclass and t.tgattr::text = (select a.attnum::text from pg_attribute a where a.attrelid = t.tgrelid and a.attname = 'camion_activo_id')))) = 2
      and (select tgenabled from pg_trigger where tgrelid = 'public.suscripciones'::regclass and tgname = 'trg_10_proteger_fin_prueba') = 'O');
end
$$;

reset role;
select set_config('request.jwt.claims', '', true);


-- ---------------------------------------------------------------------
-- 9) Resumen final: SIEMPRE lanza excepción (fuerza el ROLLBACK)
-- ---------------------------------------------------------------------

select public._test_resumen();
