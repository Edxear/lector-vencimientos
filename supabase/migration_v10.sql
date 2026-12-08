-- Migracion v10: detección automática del orden de fechas (Paso 18).
-- Ejecutar en Supabase > SQL Editor después de migration_v9.sql. Es idempotente.

alter table public.user_settings
  alter column date_order set default 'AUTO';

-- Opcional: pasar a AUTO a quienes nunca eligieron un orden (el valor 'DMY' era el default anterior).
-- Descomentar solo si querés aplicar la detección automática a las cuentas existentes.
-- update public.user_settings set date_order = 'AUTO' where date_order = 'DMY';
