-- =====================================================================
-- Mesa Gourmet · Actualización 12: fotos repetidas (ejecutar UNA vez; se puede repetir)
-- Supabase > SQL Editor > New query > pegar todo > Run
--
-- Cada foto nueva guarda su "huella" (64 bits que resumen cómo se ve). Antes de preguntarle a la IA,
-- la función verificar-foto revisa si la foto es igual o casi igual a una de OTRA reseña
-- (la misma foto recomprimida, achicada o con otro brillo). Si lo es, la reseña queda en Moderación
-- con el motivo "Foto repetida" y no se gasta la IA.
-- =====================================================================

alter table public.resena_fotos add column if not exists huella bigint;
create index if not exists resena_fotos_huella_idx on public.resena_fotos (huella) where huella is not null;

-- ¿La foto se parece a una de otra reseña? Devuelve el motivo para Moderación, o null si no se repite.
-- Dos huellas que difieren en 8 bits o menos (de 64) son, en la práctica, la misma foto.
create or replace function public.foto_repetida(p_foto uuid) returns text
language sql stable security definer set search_path = '' as $$
    select 'Foto repetida: es igual a una foto de otra reseña'
           || case when o.usuario_id = f.usuario_id then ' de la misma persona' else ' de otra persona' end
    from public.resena_fotos f
    join public.resena_fotos o
      on o.resena_id <> f.resena_id
     and o.huella is not null
     and bit_count((o.huella # f.huella)::bit(64)) <= 8
    where f.id = p_foto and f.huella is not null
    order by (o.usuario_id = f.usuario_id), o.creado_at
    limit 1;
$$;
-- Solo la usa el servidor (función verificar-foto), nunca la app
revoke all on function public.foto_repetida(uuid) from public, anon, authenticated;
grant execute on function public.foto_repetida(uuid) to service_role;

-- Comprobación: debe mostrar 2 filas con "ok"
select 'huella de las fotos' as que,
       case when exists (select 1 from information_schema.columns
                         where table_schema = 'public' and table_name = 'resena_fotos' and column_name = 'huella')
            then 'ok' else 'FALTA' end as estado
union all
select 'detector de fotos repetidas',
       case when exists (select 1 from pg_proc where proname = 'foto_repetida') then 'ok' else 'FALTA' end;
