-- Rechazar siempre secretos ausentes o vacíos en las funciones del cron.
-- Ejecutar después de migration_v10.sql.

create or replace function public.cron_due(secret text)
returns table (item_id uuid, user_id uuid, name text, expiry_date date, days_left int,
               endpoint text, p256dh text, auth text)
language plpgsql security definer set search_path = public as $$
begin
  if secret is null or btrim(secret) = ''
     or secret is distinct from (select value from private_config where key = 'cron_secret') then
    raise exception 'unauthorized';
  end if;
  return query
    select i.id, i.user_id, coalesce(nullif(p.name, ''), i.ean), i.expiry_date,
           (i.expiry_date - current_date)::int, s.endpoint, s.p256dh, s.auth
    from items i
    left join products p on p.user_id = i.user_id and p.ean = i.ean
    join push_subscriptions s on s.user_id = i.user_id
    where i.notified_at is null and i.wasted_at is null and i.reused_at is null
      and i.quantity <> 0 and (i.expiry_date - i.notify_days) <= current_date;
end $$;

create or replace function public.cron_mark(secret text, ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if secret is null or btrim(secret) = ''
     or secret is distinct from (select value from private_config where key = 'cron_secret') then
    raise exception 'unauthorized';
  end if;
  update items set notified_at = now() where id = any(ids);
end $$;

create or replace function public.cron_drop_sub(secret text, endpoint text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if secret is null or btrim(secret) = ''
     or secret is distinct from (select value from private_config where key = 'cron_secret') then
    raise exception 'unauthorized';
  end if;
  delete from push_subscriptions s where s.endpoint = cron_drop_sub.endpoint;
end $$;
