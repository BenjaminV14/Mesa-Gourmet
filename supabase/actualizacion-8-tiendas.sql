-- =====================================================================
-- Mesa Gourmet · Actualización 8: lo que piden Google Play y App Store (ejecutar UNA vez; se puede repetir)
-- Supabase > SQL Editor > New query > pegar todo > Run
--
--  1. Bloquear usuarios: cada persona puede bloquear a otra y deja de ver sus reseñas, fotos y videos.
--     Solo quien bloquea (y el administrador) ve sus bloqueos; la persona bloqueada no se entera.
--  2. Reportes de videos y de perfiles (nombre, @usuario o foto ofensivos), además de los de reseñas y locales.
--  3. Cada persona puede ver la lista de SUS archivos (fotos y videos de su carpeta). Sin este permiso,
--     "Eliminar mi cuenta" y "Eliminar mi reseña" no alcanzaban a borrar las fotos del almacenamiento.
-- =====================================================================

-- 1. Bloqueos ------------------------------------------------------------------------------------
create table if not exists public.bloqueos (
    usuario_id uuid not null references public.perfiles (id) on delete cascade,
    bloqueado_id uuid not null references public.perfiles (id) on delete cascade,
    creado_at timestamptz not null default now(),
    primary key (usuario_id, bloqueado_id),
    check (usuario_id <> bloqueado_id)
);
create index if not exists bloqueos_bloqueado_idx on public.bloqueos (bloqueado_id);
alter table public.bloqueos enable row level security;

drop policy if exists "ver mis bloqueos" on public.bloqueos;
create policy "ver mis bloqueos" on public.bloqueos for select using (usuario_id = auth.uid() or public.es_admin());
drop policy if exists "bloquear" on public.bloqueos;
-- Bloquear siempre se puede (también una cuenta suspendida): es una protección, no una publicación
create policy "bloquear" on public.bloqueos for insert with check (usuario_id = auth.uid());
drop policy if exists "desbloquear" on public.bloqueos;
create policy "desbloquear" on public.bloqueos for delete using (usuario_id = auth.uid());

-- Máximo 200 bloqueos por persona y 30 por hora (evita que alguien llene la tabla)
create or replace function public.limitar_bloqueos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if (select count(*) from public.bloqueos where usuario_id = new.usuario_id) >= 200 then
        raise exception 'Llegaste al máximo de usuarios bloqueados.';
    end if;
    if (select count(*) from public.bloqueos where usuario_id = new.usuario_id and creado_at > now() - interval '1 hour') >= 30 then
        raise exception 'Demasiados bloqueos en poco tiempo. Intenta más tarde.';
    end if;
    return new;
end $$;
drop trigger if exists limitar_bloqueos on public.bloqueos;
create trigger limitar_bloqueos before insert on public.bloqueos
    for each row execute function public.limitar_bloqueos();

-- Al bloquear a alguien se deja de seguirlo (y esa persona deja de seguir a quien la bloqueó)
create or replace function public.bloqueo_deja_de_seguir() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    delete from public.seguidores
     where (seguidor_id = new.usuario_id and seguido_id = new.bloqueado_id)
        or (seguidor_id = new.bloqueado_id and seguido_id = new.usuario_id);
    return new;
end $$;
drop trigger if exists bloqueo_deja_de_seguir on public.bloqueos;
create trigger bloqueo_deja_de_seguir after insert on public.bloqueos
    for each row execute function public.bloqueo_deja_de_seguir();

-- Quien te bloqueó no puede volver a seguirte. La comprobación va en una función porque la persona
-- bloqueada no puede leer los bloqueos de otros (y así tampoco se entera de que la bloquearon)
create or replace function public.me_bloqueo(p_usuario uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.bloqueos where usuario_id = p_usuario and bloqueado_id = auth.uid());
$$;
revoke all on function public.me_bloqueo(uuid) from public, anon;
grant execute on function public.me_bloqueo(uuid) to authenticated;

drop policy if exists "seguir" on public.seguidores;
create policy "seguir" on public.seguidores for insert with check (
    seguidor_id = auth.uid() and public.puede_publicar() and not public.me_bloqueo(seguido_id)
);

-- 2. Reportes de videos y de perfiles ------------------------------------------------------------
alter table public.reportes add column if not exists video_id uuid references public.videos (id) on delete cascade;
alter table public.reportes add column if not exists reportado_id uuid references public.perfiles (id) on delete cascade;
alter table public.reportes drop constraint if exists reportes_tipo_check;
alter table public.reportes add constraint reportes_tipo_check
    check (tipo in ('menu', 'horario', 'cerrado', 'datos', 'otro', 'resena', 'video', 'usuario'));
create index if not exists reportes_abiertos_idx on public.reportes (estado, creado_at desc);

-- 3. Cada persona ve sus propios archivos (necesario para poder borrarlos) -----------------------
drop policy if exists "ver mis fotos" on storage.objects;
create policy "ver mis fotos" on storage.objects for select to authenticated
    using (bucket_id = 'fotos-resenas' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "ver mis videos" on storage.objects;
create policy "ver mis videos" on storage.objects for select to authenticated
    using (bucket_id = 'videos' and (storage.foldername(name))[1] = auth.uid()::text);

-- Comprobación: debe mostrar 3 filas con "ok"
select 'tabla bloqueos' as que, case when to_regclass('public.bloqueos') is not null then 'ok' else 'FALTA' end as estado
union all
select 'reportes de videos y perfiles', case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reportes' and column_name = 'reportado_id') then 'ok' else 'FALTA' end
union all
select 'ver mis archivos', case when (select count(*) from pg_policies where schemaname = 'storage' and policyname in ('ver mis fotos', 'ver mis videos')) = 2 then 'ok' else 'FALTA' end;
