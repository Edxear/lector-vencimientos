import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('las funciones del cron rechazan secretos ausentes o incorrectos y aceptan el configurado', async () => {
  const database = new PGlite()
  try {
    await database.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as 'select null::uuid';
    `)
    await database.exec(await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8'))
    for (let version = 2; version <= 11; version++) {
      await database.exec(await readFile(new URL(`../supabase/migration_v${version}.sql`, import.meta.url), 'utf8'))
    }

    await database.exec(`
      insert into auth.users (id) values ('00000000-0000-4000-8000-000000000001');
      insert into public.products (user_id, ean, name)
        values ('00000000-0000-4000-8000-000000000001', '123', 'Producto');
      insert into public.items (id, user_id, ean, expiry_date)
        values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', '123', current_date + 1);
      insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
        values ('00000000-0000-4000-8000-000000000001', 'test-endpoint', 'key', 'auth');
    `)

    async function rejectsSecret(secret) {
      for (const sql of [
        'select * from public.cron_due($1)',
        "select public.cron_mark($1, array['00000000-0000-4000-8000-000000000002']::uuid[])",
        "select public.cron_drop_sub($1, 'test-endpoint')",
      ]) {
        await assert.rejects(database.query(sql, [secret]), /unauthorized/)
      }
    }

    await database.exec('set role anon')
    await rejectsSecret(null)
    await rejectsSecret('incorrecto')
    await database.exec('reset role')
    await database.exec("insert into public.private_config values ('cron_secret', '')")
    await database.exec('set role anon')
    await rejectsSecret('')
    await database.exec('reset role')
    await database.exec("update public.private_config set value = 'test-secret' where key = 'cron_secret'")

    for (const role of ['anon', 'authenticated']) {
      await database.exec(`set role ${role}`)
      for (const secret of [null, '', '  ', 'incorrecto']) await rejectsSecret(secret)
      const result = await database.query('select * from public.cron_due($1)', ['test-secret'])
      assert.equal(result.rows.length, 1)
      assert.equal(result.rows[0].name, 'Producto')
      await database.exec('reset role')
    }

    await database.exec('set role anon')
    await database.query('select public.cron_mark($1, $2::uuid[])', [
      'test-secret', ['00000000-0000-4000-8000-000000000002'],
    ])
    await database.query('select public.cron_drop_sub($1, $2)', ['test-secret', 'test-endpoint'])
    await database.exec('reset role')
    const items = await database.query('select notified_at from public.items')
    const subscriptions = await database.query('select endpoint from public.push_subscriptions')
    assert.ok(items.rows[0].notified_at)
    assert.equal(subscriptions.rows.length, 0)
  } finally {
    await database.close()
  }
})
