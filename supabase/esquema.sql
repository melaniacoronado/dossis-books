-- ═══════════════════════════════════════════════════════════════════
--  Dossis · database schema
--
--  How to run it:
--    Supabase → SQL Editor → New query → paste all of this → Run
--
--  It is safe to run more than once.
-- ═══════════════════════════════════════════════════════════════════


-- ─────────────────────────── Sales ───────────────────────────
-- One row per ticket line. A normal day is about 150 rows.
-- 'empleado' (employee) and 'canal' (channel) come in the Polotab CSV. The app
-- doesn't use them yet, but they cost nothing to keep and help trace things
-- like a sale charged at $0.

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


-- ─────────────────────── Settings ───────────────────────
-- Key/value. Mirrors the settings the app keeps in the browser, such as:
--   costosManuales        ingredient cost of products without a recipe
--   costosModificadores   cost of each modifier
--   costosReceta          manual corrections to the spreadsheet cost
--   jarabe                cost of a syrup shot per size
--   lecheTabla            milk selected per row in the recipe table

create table if not exists configuracion (
  perfil          text not null default 'dossis',
  clave           text not null,
  valor           jsonb not null,
  actualizado_en  timestamptz not null default now(),
  primary key (perfil, clave)
);


-- ──────────────────────── Permissions (RLS) ────────────────────────
-- Only signed-in users get in. The anon key ships to the browser and is public,
-- so without these policies anyone could read the sales.
--
-- After running this:
--   1. Authentication → Users → Add user, to create your account
--   2. Authentication → Sign In / Providers → turn off public sign-ups.
--      This matters: these policies let in anyone who has an account.

alter table ventas        enable row level security;
alter table configuracion enable row level security;

-- From the first version, when the app had no login.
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


-- Check: two rows, both for 'authenticated'.
-- If 'anon' shows up in the roles column, something was left open.
select tablename, policyname, roles
from pg_policies
where schemaname = 'public'
order by tablename;
