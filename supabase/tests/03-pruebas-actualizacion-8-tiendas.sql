-- Pruebas de actualizacion-8-tiendas.sql (bloqueos, reportes de videos y perfiles, ver mis archivos). Imprime OK o FALLA.
\set ON_ERROR_STOP off
insert into auth.users (id, email, raw_user_meta_data) values
  ('a8888888-0000-0000-0000-000000000001', 'ana@mg.cl', '{"nombre":"Ana"}'),
  ('a8888888-0000-0000-0000-000000000002', 'beto@mg.cl', '{"nombre":"Beto"}'),
  ('a8888888-0000-0000-0000-000000000003', 'caro@mg.cl', '{"nombre":"Caro"}')
  on conflict do nothing;
create function pg_temp.como(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, false);
end $$;

-- Beto sigue a Ana; Ana bloquea a Beto
set role authenticated;
select pg_temp.como('a8888888-0000-0000-0000-000000000002');
insert into public.seguidores (seguidor_id, seguido_id) values ('a8888888-0000-0000-0000-000000000002', 'a8888888-0000-0000-0000-000000000001');
select pg_temp.como('a8888888-0000-0000-0000-000000000001');
do $$ begin
  insert into public.bloqueos (usuario_id, bloqueado_id) values ('a8888888-0000-0000-0000-000000000001', 'a8888888-0000-0000-0000-000000000002');
  raise notice 'OK  Ana bloquea a Beto';
exception when others then raise notice 'FALLA bloquear: %', sqlerrm; end $$;
reset role;
do $$ declare n int; begin
  select count(*) into n from public.seguidores where seguidor_id = 'a8888888-0000-0000-0000-000000000002' and seguido_id = 'a8888888-0000-0000-0000-000000000001';
  raise notice '% al bloquear, Beto deja de seguir a Ana: %', case when n = 0 then 'OK ' else 'FALLA' end, n;
end $$;

-- Beto no puede volver a seguir a Ana ni ver los bloqueos de Ana
set role authenticated;
select pg_temp.como('a8888888-0000-0000-0000-000000000002');
do $$ begin
  insert into public.seguidores (seguidor_id, seguido_id) values ('a8888888-0000-0000-0000-000000000002', 'a8888888-0000-0000-0000-000000000001');
  raise notice 'FALLA Beto volvió a seguir a quien lo bloqueó';
exception when others then raise notice 'OK  Beto no puede seguir a quien lo bloqueó'; end $$;
do $$ declare n int; begin
  select count(*) into n from public.bloqueos;
  raise notice '% Beto no ve que lo bloquearon: %', case when n = 0 then 'OK ' else 'FALLA' end, n;
end $$;
-- Beto no puede crear un bloqueo a nombre de Ana ni borrar el de Ana
do $$ begin
  insert into public.bloqueos (usuario_id, bloqueado_id) values ('a8888888-0000-0000-0000-000000000001', 'a8888888-0000-0000-0000-000000000003');
  raise notice 'FALLA Beto bloqueó a nombre de Ana';
exception when others then raise notice 'OK  nadie bloquea a nombre de otro'; end $$;
delete from public.bloqueos where usuario_id = 'a8888888-0000-0000-0000-000000000001';
reset role;
do $$ declare n int; begin
  select count(*) into n from public.bloqueos where usuario_id = 'a8888888-0000-0000-0000-000000000001';
  raise notice '% Beto no puede borrar el bloqueo de Ana: %', case when n = 1 then 'OK ' else 'FALLA' end, n;
end $$;

-- Nadie se bloquea a sí mismo; Ana ve y deshace su bloqueo; Caro sí puede seguir a Ana
set role authenticated;
select pg_temp.como('a8888888-0000-0000-0000-000000000001');
do $$ begin
  insert into public.bloqueos (usuario_id, bloqueado_id) values ('a8888888-0000-0000-0000-000000000001', 'a8888888-0000-0000-0000-000000000001');
  raise notice 'FALLA Ana se bloqueó a sí misma';
exception when others then raise notice 'OK  nadie se bloquea a sí mismo'; end $$;
do $$ declare n int; begin
  select count(*) into n from public.bloqueos;
  raise notice '% Ana ve su bloqueo: %', case when n = 1 then 'OK ' else 'FALLA' end, n;
end $$;
delete from public.bloqueos where bloqueado_id = 'a8888888-0000-0000-0000-000000000002';
do $$ declare n int; begin
  select count(*) into n from public.bloqueos;
  raise notice '% Ana desbloquea a Beto: %', case when n = 0 then 'OK ' else 'FALLA' end, n;
end $$;
select pg_temp.como('a8888888-0000-0000-0000-000000000003');
do $$ begin
  insert into public.seguidores (seguidor_id, seguido_id) values ('a8888888-0000-0000-0000-000000000003', 'a8888888-0000-0000-0000-000000000001');
  raise notice 'OK  seguir sigue funcionando sin bloqueos';
exception when others then raise notice 'FALLA seguir: %', sqlerrm; end $$;

-- Reportes de perfiles y de videos
do $$ begin
  insert into public.reportes (usuario_id, tipo, reportado_id, detalle) values ('a8888888-0000-0000-0000-000000000003', 'usuario', 'a8888888-0000-0000-0000-000000000002', 'Nombre ofensivo');
  raise notice 'OK  Caro reporta el perfil de Beto';
exception when others then raise notice 'FALLA reportar perfil: %', sqlerrm; end $$;
do $$ begin
  insert into public.reportes (usuario_id, tipo, detalle) values ('a8888888-0000-0000-0000-000000000003', 'inventado', 'x');
  raise notice 'FALLA se aceptó un tipo de reporte inventado';
exception when others then raise notice 'OK  tipo de reporte inventado rechazado'; end $$;
reset role;

-- Ver mis archivos: Ana ve los de su carpeta, no los de Beto
insert into storage.objects (bucket_id, name) values
  ('fotos-resenas', 'a8888888-0000-0000-0000-000000000001/r1/f1.jpg'),
  ('fotos-resenas', 'a8888888-0000-0000-0000-000000000002/r2/f2.jpg'),
  ('videos', 'a8888888-0000-0000-0000-000000000001/v1.mp4');
set role authenticated;
select pg_temp.como('a8888888-0000-0000-0000-000000000001');
do $$ declare n int; m int; begin
  select count(*) into n from storage.objects where name like 'a8888888-0000-0000-0000-000000000001/%';
  select count(*) into m from storage.objects where name like 'a8888888-0000-0000-0000-000000000002/%';
  raise notice '% Ana ve sus 2 archivos y ninguno de Beto: % y %', case when n = 2 and m = 0 then 'OK ' else 'FALLA' end, n, m;
end $$;
reset role;

-- Al eliminar la cuenta de Beto se van sus bloqueos y los reportes sobre él
insert into public.bloqueos (usuario_id, bloqueado_id) values ('a8888888-0000-0000-0000-000000000002', 'a8888888-0000-0000-0000-000000000003');
delete from auth.users where id = 'a8888888-0000-0000-0000-000000000002';
do $$ declare n int; begin
  select (select count(*) from public.bloqueos where 'a8888888-0000-0000-0000-000000000002' in (usuario_id, bloqueado_id))
       + (select count(*) from public.reportes where reportado_id = 'a8888888-0000-0000-0000-000000000002') into n;
  raise notice '% borrar la cuenta borra sus bloqueos y los reportes sobre ella: %', case when n = 0 then 'OK ' else 'FALLA' end, n;
end $$;
