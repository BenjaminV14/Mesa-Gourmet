-- =====================================================================
-- Mesa Gourmet · Actualización 9: visitas, platos más pedidos y reseñas revisadas (ejecutar UNA vez; se puede repetir)
-- Supabase > SQL Editor > New query > pegar todo > Run
--
--  1. Toda reseña nueva entra "pendiente". La IA (función verificar-foto) publica sola las que son claramente
--     correctas; las dudosas quedan en Moderación y lo que decidas ahí le enseña a la IA para la próxima.
--  2. Elecciones de platos: cuando alguien está en un local y elige "lo pido" en la recomendación
--     (al azar o lo más pedido del mes) se guarda el plato. Con eso y los platos de las reseñas se calcula
--     el plato más pedido de cada local en el mes.
--  3. Métricas nuevas: visita confirmada en el local, invitación mostrada cerca de un local y recomendación vista.
--  4. Cambios del panel en vivo: los locales, cartas, eventos y promociones avisan a la app abierta cuando cambian
--     (tiempo real), así lo que editas en el panel aparece en los celulares sin cerrar la app.
-- =====================================================================

-- 1. Reseñas: siempre entran pendientes (salvo las del administrador) ---------------------------
create or replace function public.resena_valores_servidor() returns trigger
language plpgsql set search_path = '' as $$
begin
    -- Lo decide la IA en el servidor (función verificar-foto), nunca la app
    new.comentario_revisado := false;
    if not public.es_admin() then
        new.estado := 'pendiente';
    end if;
    return new;
end $$;
drop trigger if exists resena_valores_servidor on public.resenas;
create trigger resena_valores_servidor before insert on public.resenas
    for each row execute function public.resena_valores_servidor();

-- 2. Elecciones de platos -----------------------------------------------------------------------
create table if not exists public.elecciones_platos (
    id bigint generated always as identity primary key,
    local_id bigint not null references public.locales (id) on delete cascade,
    usuario_id uuid references public.perfiles (id) on delete cascade,
    plato text not null check (char_length(plato) between 1 and 160),
    origen text not null check (origen in ('azar', 'mas_pedido')),
    creado_at timestamptz not null default now()
);
create index if not exists elecciones_platos_local_idx on public.elecciones_platos (local_id, creado_at);
alter table public.elecciones_platos enable row level security;

drop policy if exists "elegir plato" on public.elecciones_platos;
create policy "elegir plato" on public.elecciones_platos for insert
    with check (usuario_id = auth.uid() and public.puede_publicar());
drop policy if exists "ver mis elecciones" on public.elecciones_platos;
create policy "ver mis elecciones" on public.elecciones_platos for select
    using (usuario_id = auth.uid() or public.es_admin());

-- Máximo 3 elecciones por persona y local al día (nadie infla el "más pedido")
create or replace function public.limitar_elecciones() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    new.creado_at := now();
    if (select count(*) from public.elecciones_platos
        where usuario_id = new.usuario_id and local_id = new.local_id and creado_at > now() - interval '1 day') >= 3 then
        return null;   -- se ignora sin error
    end if;
    return new;
end $$;
drop trigger if exists limitar_elecciones on public.elecciones_platos;
create trigger limitar_elecciones before insert on public.elecciones_platos
    for each row execute function public.limitar_elecciones();

-- Platos más pedidos de un local desde una fecha: suma las elecciones y los platos de las reseñas publicadas
-- ("Completo italiano (x2)" cuenta 2). Solo devuelve conteos, nunca quién los pidió.
create or replace function public.platos_mas_pedidos(p_local bigint, p_desde timestamptz default date_trunc('month', now()))
returns table (plato text, veces bigint)
language sql stable security definer set search_path = '' as $$
    with de_resenas as (
        select trim(regexp_replace(p.valor, '\s*\(x\d+\)\s*$', '')) as plato,
               coalesce((regexp_match(p.valor, '\(x(\d+)\)\s*$'))[1]::int, 1) as veces
        from public.resenas r, lateral jsonb_array_elements_text(to_jsonb(r.productos)) as p(valor)
        where r.local_id = p_local and r.estado = 'publicada' and r.creado_at >= p_desde
    ), de_elecciones as (
        select plato, 1 as veces from public.elecciones_platos
        where local_id = p_local and creado_at >= p_desde
    )
    select plato, sum(veces)::bigint as veces
    from (select * from de_resenas union all select * from de_elecciones) t
    where plato <> ''
    group by plato
    order by veces desc, plato
    limit 30;
$$;
grant execute on function public.platos_mas_pedidos(bigint, timestamptz) to anon, authenticated;

-- 3. Métricas nuevas ---------------------------------------------------------------------------
alter table public.metricas_locales drop constraint if exists metricas_locales_tipo_check;
alter table public.metricas_locales add constraint metricas_locales_tipo_check
    check (tipo in ('vista', 'whatsapp', 'llamar', 'como_llegar', 'carta', 'instagram', 'facebook', 'tiktok', 'web', 'compartir',
                    'visita', 'invitacion', 'recomendacion'));

-- 4. Tiempo real para el catálogo -------------------------------------------------------------
do $$
declare t text;
begin
    if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then return; end if;
    foreach t in array array['locales', 'platos', 'eventos', 'promociones', 'resenas', 'resena_fotos', 'videos'] loop
        if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
            execute format('alter publication supabase_realtime add table public.%I', t);
        end if;
    end loop;
end $$;

-- Comprobación: debe mostrar 4 filas con "ok"
select 'reseñas entran pendientes' as que, case when exists (select 1 from pg_proc where proname = 'resena_valores_servidor' and prosrc like '%pendiente%') then 'ok' else 'FALTA' end as estado
union all
select 'elecciones de platos', case when to_regclass('public.elecciones_platos') is not null then 'ok' else 'FALTA' end
union all
select 'platos más pedidos', case when exists (select 1 from pg_proc where proname = 'platos_mas_pedidos') then 'ok' else 'FALTA' end
union all
select 'cambios del panel en vivo', case when not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then 'ok (sin tiempo real en esta base)'
    when (select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename in ('locales', 'platos', 'eventos', 'promociones')) = 4 then 'ok' else 'FALTA' end;
