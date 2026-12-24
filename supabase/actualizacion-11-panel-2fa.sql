-- =====================================================================
-- Mesa Gourmet · Actualización 11: el administrador necesita el código de seguridad (ejecutar UNA vez; se puede repetir)
-- Supabase > SQL Editor > New query > pegar todo > Run
--
-- EJECUTAR SOLO DESPUÉS de activar el código de seguridad en el panel (pantalla "Activa el código de seguridad").
-- Desde ahora, todo lo que solo puede hacer el administrador (editar locales, cartas, moderar, ver reportes...)
-- exige una sesión que pasó el segundo paso (código de la app autenticadora). Si alguien roba la contraseña
-- del administrador, igual no puede cambiar nada.
--
-- Si algún día pierdes el celular con la app autenticadora: en Supabase > Authentication > Users > tu usuario,
-- borra el factor MFA y vuelve a activarlo desde el panel.
-- =====================================================================

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.perfiles where id = auth.uid() and rol = 'admin')
       and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;

-- Comprobación: debe mostrar "ok"
select 'el administrador necesita el código de seguridad' as que,
    case when (select prosrc from pg_proc where proname = 'es_admin') like '%aal2%' then 'ok' else 'FALTA' end as estado;
