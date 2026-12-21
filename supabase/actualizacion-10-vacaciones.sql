-- =====================================================================
-- Mesa Gourmet · Actualización 10: vacaciones de los locales (ejecutar UNA vez; se puede repetir)
-- Supabase > SQL Editor > New query > pegar todo > Run
--
-- Cada local puede tener un periodo de vacaciones (primer y último día cerrado, y una nota opcional),
-- que se anota y cambia desde Panel → Locales → 🏖️ Vacaciones. La app lo muestra como "De vacaciones".
-- =====================================================================

alter table public.locales add column if not exists vacaciones_desde date;
alter table public.locales add column if not exists vacaciones_hasta date;
alter table public.locales add column if not exists vacaciones_nota text check (vacaciones_nota is null or char_length(vacaciones_nota) <= 120);
alter table public.locales drop constraint if exists locales_vacaciones_orden;
alter table public.locales add constraint locales_vacaciones_orden
    check (vacaciones_desde is null or vacaciones_hasta is null or vacaciones_hasta >= vacaciones_desde);

-- Comprobación: debe mostrar "ok"
select 'vacaciones de los locales' as que,
    case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'locales'
               and column_name in ('vacaciones_desde', 'vacaciones_hasta', 'vacaciones_nota')) = 3 then 'ok' else 'FALTA' end as estado;
