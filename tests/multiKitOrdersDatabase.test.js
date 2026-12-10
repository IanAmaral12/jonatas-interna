import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('migration restores value and units only for orders that still have several kits', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create schema pgmq;
      create table pgmq.a_orders_ingest (msg_id bigint primary key, message jsonb not null);
      create table public.orders (id text primary key, valor numeric(14,2), product_units integer);
      insert into public.orders values ('two-kits',397,5), ('kit-removed',497,7), ('one-kit',497,7);
    `)
    const add = (msg, id, price, quantity, total, totalQuantity) => db.query('insert into pgmq.a_orders_ingest values ($1,$2)', [msg, { payload: {
      type: 'order', skaletracking: { id_venda: id }, product: { price, quantity }, transaction: { total_price: total, quantity: totalQuantity } } }])
    await add(1, 'two-kits', 39700, 5, 79400, 7)
    await add(2, 'two-kits', 39700, 5, 69400, 7)
    await add(3, 'kit-removed', 49700, 7, 74400, 9)
    await add(4, 'kit-removed', 49700, 7, 49700, 7)
    await add(5, 'one-kit', 49700, 7, 30000, 7)
    await db.exec(await readFile(new URL('../supabase/migrations/20261210150000_multi_kit_order_totals.sql', import.meta.url), 'utf8'))
    const { rows } = await db.query('select * from public.orders order by id')
    assert.deepEqual(rows, [
      { id: 'kit-removed', valor: '497.00', product_units: 7 },
      { id: 'one-kit', valor: '497.00', product_units: 7 },
      { id: 'two-kits', valor: '694.00', product_units: 7 },
    ])
  } finally {
    await db.close()
  }
})
