-- ═══════════════════════════════════════════════════════════════════
--  Dossis · esquema de la base
--
--  Cómo correrlo:
--    Supabase → SQL Editor → New query → pega todo esto → Run
--
--  Se puede correr varias veces sin romper nada.
-- ═══════════════════════════════════════════════════════════════════


-- ─────────────────────────── Ventas ───────────────────────────
-- Una fila por línea de ticket. Un día normal son ~150 filas.
-- 'empleado' y 'canal' vienen en el CSV de Polotab y todavía no los usa
-- la app, pero se guardan porque no cuestan nada y sirven para rastrear
-- cosas como una venta cobrada en $0.

create table if not exists ventas (
  id             bigint generated always as identity primary key,
  perfil         text not null default 'dossis',
  fecha          date not null,
  hora           text,
  folio          text,
  item           text not null,
  tamano         text,
  modificadores  text,
  menu           text,
  cantidad       numeric not null,
  total          numeric not null,
  empleado       text,
  canal          text,
  creado_en      timestamptz not null default now()
);

create index if not exists ventas_fecha_idx on ventas (perfil, fecha);


-- ─────────────────────── Configuración ───────────────────────
-- Llave/valor. Refleja exactamente lo que la app guardaba en el navegador:
--   costosManuales        costo de insumos de productos sin receta
--   costosModificadores   costo de cada modificador
--   costosReceta          correcciones a mano sobre el costo del Excel
--   jarabe                costo del shot de jarabe por tamaño
--   lecheTabla            leche elegida por renglón en la tabla de recetas

create table if not exists configuracion (
  perfil          text not null default 'dossis',
  clave           text not null,
  valor           jsonb not null,
  actualizado_en  timestamptz not null default now(),
  primary key (perfil, clave)
);


-- ──────────────────────── Permisos (RLS) ────────────────────────
-- Solo entra quien inició sesión. La 'anon key' viaja en el navegador y es
-- pública, así que sin estas políticas cualquiera podría leer las ventas.
--
-- Después de correr esto:
--   1. Authentication → Users → Add user, para crear tu cuenta
--   2. Authentication → Sign In / Providers → apaga los registros públicos.
--      Importa: estas políticas dejan pasar a cualquiera que tenga cuenta.

alter table ventas        enable row level security;
alter table configuracion enable row level security;

-- Las de la primera versión, cuando la app no tenía login.
drop policy if exists ventas_abierto        on ventas;
drop policy if exists configuracion_abierto on configuracion;

drop policy if exists ventas_con_sesion on ventas;
create policy ventas_con_sesion on ventas
  for all to authenticated
  using (true) with check (true);

drop policy if exists configuracion_con_sesion on configuracion;
create policy configuracion_con_sesion on configuracion
  for all to authenticated
  using (true) with check (true);


-- Comprobación: dos renglones, los dos para 'authenticated'.
-- Si aparece 'anon' en la columna roles, algo quedó abierto.
select tablename, policyname, roles
from pg_policies
where schemaname = 'public'
order by tablename;
