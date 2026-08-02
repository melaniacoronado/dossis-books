-- ═══════════════════════════════════════════════════════════════════
--  Dossis Books · cerrar el acceso anónimo
--
--  Córrelo DESPUÉS de haber creado tu usuario en
--  Authentication → Users → Add user.
--
--  Antes de esto, cualquiera con la URL podía leer y escribir.
--  Después, hay que iniciar sesión para tocar un solo renglón.
--
--  Supabase → SQL Editor → New query → pega esto → Run
-- ═══════════════════════════════════════════════════════════════════


-- Fuera las políticas abiertas.
drop policy if exists ventas_abierto        on ventas;
drop policy if exists configuracion_abierto on configuracion;


-- Solo con sesión iniciada.
--
-- No filtramos por usuario todavía: como eres la única con cuenta (y los
-- registros públicos están apagados), con exigir sesión basta. La columna
-- 'perfil' ya está ahí para el día que entre alguien más; ese día se cambia
-- 'using (true)' por 'using (perfil = auth.uid()::text)'.

create policy ventas_con_sesion on ventas
  for all to authenticated
  using (true) with check (true);

create policy configuracion_con_sesion on configuracion
  for all to authenticated
  using (true) with check (true);


-- ─────────────────────── Comprobación ───────────────────────
-- Debe devolver exactamente dos renglones, los dos para 'authenticated'.
-- Si aparece 'anon' en la columna roles, algo quedó abierto.

select tablename, policyname, roles
from pg_policies
where schemaname = 'public'
order by tablename;
