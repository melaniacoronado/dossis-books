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
-- Hoy la app no tiene login, así que el navegador entra como 'anon' y
-- necesita poder leer y escribir. Esto es seguro SOLO si el sitio está
-- protegido con Vercel Authentication.

alter table ventas        enable row level security;
alter table configuracion enable row level security;

drop policy if exists ventas_abierto on ventas;
create policy ventas_abierto on ventas
  for all to anon, authenticated
  using (true) with check (true);

drop policy if exists configuracion_abierto on configuracion;
create policy configuracion_abierto on configuracion
  for all to anon, authenticated
  using (true) with check (true);


-- ═══════════════════════════════════════════════════════════════════
--  El día que agreguemos login de verdad, se corre esto y cada quien
--  solo alcanza sus propios datos. No hay que migrar nada: basta con
--  llenar 'perfil' con el id de usuario.
--
--    drop policy ventas_abierto on ventas;
--    create policy ventas_propias on ventas
--      for all to authenticated
--      using (perfil = auth.uid()::text)
--      with check (perfil = auth.uid()::text);
--
--    drop policy configuracion_abierto on configuracion;
--    create policy configuracion_propia on configuracion
--      for all to authenticated
--      using (perfil = auth.uid()::text)
--      with check (perfil = auth.uid()::text);
-- ═══════════════════════════════════════════════════════════════════
