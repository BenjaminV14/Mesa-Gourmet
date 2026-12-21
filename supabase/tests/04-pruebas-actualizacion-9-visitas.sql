-- Pruebas de actualizacion-9-visitas-y-resenas.sql. Imprime OK o FALLA.
\set ON_ERROR_STOP off
insert into auth.users (id, email, raw_user_meta_data) values
  ('a9999999-0000-0000-0000-000000000001', 'dani@mg.cl', '{"nombre":"Dani"}') on conflict do nothing;
create function pg_temp.como(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, false);
end $$;

set role authenticated;
select pg_temp.como('a9999999-0000-0000-0000-000000000001');
-- Una reseña que la app intenta crear "publicada" entra pendiente
do $$ declare e text; begin
  insert into public.resenas (id, local_id, usuario_id, productos, nota_comida, nota_servicio, comentario, estado)
  values ('b9999999-0000-0000-0000-000000000001', 1, 'a9999999-0000-0000-0000-000000000001', array['Completo italiano (x2)', 'Coca-Cola'], 8, 8, 'Muy rico todo', 'publicada');
  select estado into e from public.resenas where id = 'b9999999-0000-0000-0000-000000000001';
  raise notice '% la reseña entra pendiente aunque la app diga publicada: %', case when e = 'pendiente' then 'OK ' else 'FALLA' end, e;
exception when others then raise notice 'FALLA crear reseña: %', sqlerrm; end $$;

-- Elecciones: máximo 3 por persona y local al día
do $$ declare n int; begin
  for i in 1..5 loop
    insert into public.elecciones_platos (local_id, usuario_id, plato, origen) values (1, 'a9999999-0000-0000-0000-000000000001', 'Completo italiano', 'azar');
  end loop;
  select count(*) into n from public.elecciones_platos where usuario_id = 'a9999999-0000-0000-0000-000000000001';
  raise notice '% 5 elecciones seguidas quedan en 3: %', case when n = 3 then 'OK ' else 'FALLA' end, n;
end $$;
do $$ begin
  insert into public.elecciones_platos (local_id, usuario_id, plato, origen) values (1, 'a8888888-0000-0000-0000-000000000003', 'X', 'azar');
  raise notice 'FALLA se eligió a nombre de otro';
exception when others then raise notice 'OK  nadie elige a nombre de otro'; end $$;
reset role;

-- Al publicar la reseña, el más pedido suma reseñas (x2) y elecciones
update public.resenas set estado = 'publicada' where id = 'b9999999-0000-0000-0000-000000000001';
set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
do $$ declare p text; v bigint; begin
  select plato, veces into p, v from public.platos_mas_pedidos(1) limit 1;
  raise notice '% el más pedido es Completo italiano con 5 (2 de la reseña + 3 elecciones): % %', case when p = 'Completo italiano' and v = 5 then 'OK ' else 'FALLA' end, p, v;
end $$;
do $$ declare n int; begin
  select count(*) into n from public.elecciones_platos;
  raise notice '% un invitado no ve quién eligió qué: %', case when n = 0 then 'OK ' else 'FALLA' end, n;
end $$;
reset role;

-- Métrica nueva
set role anon;
do $$ begin
  insert into public.metricas_locales (local_id, tipo, visitante) values (1, 'visita', 'v-9');
  raise notice 'OK  métrica de visita aceptada';
exception when others then raise notice 'FALLA métrica visita: %', sqlerrm; end $$;
reset role;
