import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('Carlos Eduardo (Cadu) and Fernando Luis get past and future orders and campaigns', async () => {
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
    const toledo = await readFile(
      new URL('../supabase/migrations/20261216120000_add_pedro_toledo_seller_mapping.sql', import.meta.url),
      'utf8',
    )
    await db.exec(toledo.match(/create or replace function public\.resolve_meta_campaign_seller[\s\S]*?\$\$;/)[0])
    await db.exec(`
      create trigger assign_order_seller_before_write
      before insert or update of atendente on public.orders
      for each row execute function public.assign_order_seller();
      insert into public.sellers(name) values ('William Ferreira');
      insert into public.seller_aliases(seller_id, alias) select id, 'William' from public.sellers;
      insert into public.orders(id, atendente) values
        ('cadu', 'Carlos Eduardo'), ('fernando', 'Fernando Luis'), ('other', 'Nicoly Garcia');
      insert into public.meta_campaigns(id, name, mapping_source, seller_id) values
        ('cadu', 'CP CADU 🟠🟠 22/12 ABERTA — Cópia', 'unmatched', null),
        ('fernando', 'CP FERNANDO 🟣🟣 MXCV 22/12 TRAQUEADA', 'unmatched', null),
        ('other', 'Post do Instagram: Aqui o negócio é bater meta', 'unmatched', null),
        ('manual', 'CP CADU MANUAL', 'manual', (select id from public.sellers));
    `)

    const migration = await readFile(
      new URL('../supabase/migrations/20261226120000_add_cadu_and_fernando_seller_mappings.sql', import.meta.url),
      'utf8',
    )
    await db.exec(migration)
    await db.exec(migration)

    const names = async (table) => (await db.query(`
      select t.id, s.name from public.${table} t left join public.sellers s on s.id = t.seller_id order by t.id
    `)).rows
    assert.deepEqual(await names('orders'), [
      { id: 'cadu', name: 'Carlos Eduardo' },
      { id: 'fernando', name: 'Fernando Luis' },
      { id: 'other', name: null },
    ])
    assert.deepEqual(await names('meta_campaigns'), [
      { id: 'cadu', name: 'Carlos Eduardo' },
      { id: 'fernando', name: 'Fernando Luis' },
      { id: 'manual', name: 'William Ferreira' },
      { id: 'other', name: null },
    ])

    await db.exec("insert into public.orders(id, atendente) values ('new', 'FERNANDO LUIS')")
    assert.equal((await names('orders')).find(({ id }) => id === 'new').name, 'Fernando Luis')
    const { rows: [future] } = await db.query(`
      select s.name, r.mapping_source from public.resolve_meta_campaign_seller('CP CADU 27/12') r
      join public.sellers s on s.id = r.seller_id
    `)
    assert.deepEqual(future, { name: 'Carlos Eduardo', mapping_source: 'auto' })
  } finally {
    await db.close()
  }
})
