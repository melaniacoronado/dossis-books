-- Runs against a throwaway Postgres after esquema.sql. Any failed check stops it.
\set ON_ERROR_STOP on

grant usage on schema public to anon, authenticated;
grant all on all tables in schema public to anon, authenticated;

set role authenticated;

select reemplazar_dias('dossis', '{
  "2026-08-03": [["2026-08-03","9:00 a.m.","1","Latte","16oz","Frio","Coffee",1,84,"Ana",""],
                 ["2026-08-03","9:00 a.m.","1","Brownie","","","Food",2,90]],
  "2026-08-04": [["2026-08-04","9:00 a.m.","2","Latte","16oz","Frio","Coffee",1,84]]}');

do $$ begin
  assert (select count(*) from ventas) = 3, 'rows stored';
  assert (select total from ventas where item = 'Brownie') = 90, 'values stored';
  assert (select empleado = 'Ana' and canal is null from ventas where item = 'Latte' and folio = '1'), 'optional fields';
  assert (select array_agg(item order by id) from ventas where fecha = '2026-08-03') = '{Latte,Brownie}', 'order kept';
end $$;

-- Uploading a day again replaces it and leaves the others alone.
select reemplazar_dias('dossis', '{"2026-08-03": [["2026-08-03","","1","Mocha","","","",1,98]]}');
do $$ begin
  assert (select array_agg(item) from ventas where fecha = '2026-08-03') = '{Mocha}', 'day replaced';
  assert (select count(*) from ventas where fecha = '2026-08-04') = 1, 'other day kept';
end $$;

-- A broken second row must not cost the sales already stored.
do $$ begin
  begin
    perform reemplazar_dias('dossis', '{"2026-08-03": [["2026-08-03","","1","Latte","","","",1,84],
                                                       ["2026-08-03","","1",null,"","","",1,84]]}');
    raise exception 'the broken upload was accepted';
  exception when not_null_violation then null;
  end;
  assert (select array_agg(item) from ventas where fecha = '2026-08-03') = '{Mocha}', 'sales survive a failed upload';
end $$;

-- Without a session there is nothing to see and nothing to run.
set role anon;
do $$ begin
  assert (select count(*) from ventas) = 0, 'anon reads nothing';
  begin
    perform reemplazar_dias('dossis', '{}');
    raise exception 'anon could run the function';
  exception when insufficient_privilege then null;
  end;
end $$;

\echo 'All schema checks passed'
