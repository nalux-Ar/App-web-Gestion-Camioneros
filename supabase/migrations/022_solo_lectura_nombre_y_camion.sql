-- =====================================================================
-- 022_solo_lectura_nombre_y_camion.sql — Elan (solo lectura: también nombre y camión activo)
-- =====================================================================
-- Qué hace:
--   Una cuenta en «solo_lectura» ya no puede cambiar el nombre de la cuenta
--   (transportistas.nombre) ni el camión activo (miembros.camion_activo_id). Se usa la
--   MISMA función de la 020, fn_bloquear_solo_lectura(): mismo error PT402 (HTTP 402),
--   message 'suscripcion_vencida' y mismos detail/hint. No se crea ninguna función nueva.
--
-- Por qué:
--   Pedido de la dueña: en solo lectura el cliente «solo ve sus datos». La 020 había
--   dejado exentas a transportistas y miembros a propósito.
--
-- Cómo:
--   Dos triggers BEFORE UPDATE OF <columna>, de sentencia (igual que los de la 020),
--   con el nombre trg_05_bloquear_solo_lectura:
--     * transportistas: BEFORE UPDATE OF nombre
--     * miembros:       BEFORE UPDATE OF camion_activo_id
--   Un UPDATE OF solo se dispara si la columna aparece en el SET; por eso siguen
--   andando en solo lectura, a propósito: tema, color_acento y tour_version_vista de
--   miembros (cómo se ve la app, no datos), los reportes y borrar_mi_cuenta() (021, que
--   borra primero el miembro, así que no hay UPDATE ni «cuenta de quien llama»).
--   Siguen sin trabarse: create_transportista (es INSERT), el borrado en cascada y el
--   SET NULL de miembros_camion_activo_fk (012) cuando lo hace el service role o el SQL
--   Editor (sin cuenta de quien llama, la falla abierta de la 020 permite). Si en solo
--   lectura un usuario intenta borrar un camión, ya lo frena el trigger de camiones.
--   Los triggers de fila existentes (updated_at, trg_10, trg_15) no se tocan; los de
--   sentencia BEFORE corren antes de cualquier trigger de fila.
--
-- Cómo revertir (a mano, en una transacción):
--   drop trigger trg_05_bloquear_solo_lectura on public.transportistas;
--   drop trigger trg_05_bloquear_solo_lectura on public.miembros;
-- =====================================================================

set local lock_timeout = '5s';

create trigger trg_05_bloquear_solo_lectura
  before update of nombre on public.transportistas
  for each statement execute function public.fn_bloquear_solo_lectura();

create trigger trg_05_bloquear_solo_lectura
  before update of camion_activo_id on public.miembros
  for each statement execute function public.fn_bloquear_solo_lectura();
