import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('Pedro Toledo gets his orders and campaigns without taking Pedro Henrique ones', async () => {
  const db = new PGlite()
  try {
    const original = await readFile(
      new URL('../supabase/migrations/20260826200000_create_meta_ads_analytics.sql', import.meta.url),
      'utf8',
    )
    const definition = (name) =>
      original.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$\\$;`))[0]
    await db.exec(definition('normalize_match_text'))
    await db.exec(`
      create table public.sellers (
        id uuid primary key default gen_random_uuid(), name text not null unique,
        normalized_name text generated always as (public.normalize_match_text(name)) stored,
        created_at timestamptz not null default now()
      );
      create table public.seller_aliases (
        seller_id uuid not null references public.sellers(id), alias text not null,
        normalized_alias text generated always as (public.normalize_match_text(alias)) stored,
        unique (normalized_alias)
      );
      create table public.orders (id text primary key, atendente text, seller_id uuid references public.sellers(id));
      create table public.meta_campaigns (
        id text primary key, name text not null,
        normalized_name text generated always as (public.normalize_match_text(name)) stored,
        seller_id uuid references public.sellers(id),
        mapping_source text not null default 'unmatched',
        updated_at timestamptz not null default now()
      );
    `)
    await db.exec(definition('assign_order_seller'))
    await db.exec(definition('resolve_meta_campaign_seller'))
    await db.exec(`
      create trigger assign_order_seller_before_write
      before insert or update of atendente on public.orders
      for each row execute function public.assign_order_seller();
      insert into public.sellers(name) values ('Pedro Henrique da Costa'), ('William Ferreira');
      insert into public.seller_aliases(seller_id, alias)
      select id, alias from public.sellers
      join (values ('Pedro Henrique da Costa', 'Pedro'), ('William Ferreira', 'William')) as a(seller, alias)
        on a.seller = sellers.name;
      insert into public.orders(id, atendente) values ('toledo', 'PEDRO TOLEDO'), ('henrique', 'Pedro');
      insert into public.meta_campaigns(id, name, mapping_source, seller_id) values
        ('toledo', 'CP PEDRO TOLEDO 🟤🟤 MXCP 14/12', 'auto', (select id from public.sellers where name = 'Pedro Henrique da Costa')),
        ('henrique', 'CP PEDRO 🔵🔵 MXCP 16/12', 'auto', (select id from public.sellers where name = 'Pedro Henrique da Costa')),
        ('manual', 'CP PEDRO TOLEDO MANUAL', 'manual', (select id from public.sellers where name = 'William Ferreira'));
    `)

    const migration = await readFile(
      new URL('../supabase/migrations/20261216120000_add_pedro_toledo_seller_mapping.sql', import.meta.url),
      'utf8',
    )
    await db.exec(migration)
    await db.exec(migration)

    const { rows: [{ id: toledo }] } = await db.query("select id from public.sellers where name = 'Pedro Toledo'")
    const { rows: [{ id: henrique }] } = await db.query("select id from public.sellers where name = 'Pedro Henrique da Costa'")
    const { rows: [{ id: william }] } = await db.query("select id from public.sellers where name = 'William Ferreira'")
    const sellerOf = async (table, id) =>
      (await db.query(`select seller_id from public.${table} where id = $1`, [id])).rows[0].seller_id
    assert.equal(await sellerOf('orders', 'toledo'), toledo)
    assert.equal(await sellerOf('orders', 'henrique'), henrique)
    assert.equal(await sellerOf('meta_campaigns', 'toledo'), toledo)
    assert.equal(await sellerOf('meta_campaigns', 'henrique'), henrique)
    assert.equal(await sellerOf('meta_campaigns', 'manual'), william)

    const resolve = async (name) => (await db.query('select * from public.resolve_meta_campaign_seller($1)', [name])).rows[0]
    assert.deepEqual(await resolve('CP PEDRO TOLEDO 🟤🟤 MXCP 17/12'), { seller_id: toledo, mapping_source: 'auto' })
    assert.deepEqual(await resolve('CP PEDRO 🔵🔵 MXCP 17/12'), { seller_id: henrique, mapping_source: 'auto' })
    assert.deepEqual(await resolve('CP PEDRO WILLIAM'), { seller_id: null, mapping_source: 'ambiguous' })
    const { rows: [future] } = await db.query("insert into public.orders(id, atendente) values ('new', 'Pedro Toledo') returning seller_id")
    assert.equal(future.seller_id, toledo)
  } finally {
    await db.close()
  }
})
