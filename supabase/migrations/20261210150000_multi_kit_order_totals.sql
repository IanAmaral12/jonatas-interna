-- With several kits, Skale sends only the first one in "product"; "transaction" has the whole order.
with latest as (
  select distinct on (archived.message #>> '{payload,skaletracking,id_venda}')
    archived.message #>> '{payload,skaletracking,id_venda}' as order_id,
    (archived.message #>> '{payload,transaction,total_price}')::numeric / 100 as total,
    (archived.message #>> '{payload,transaction,quantity}')::integer as units,
    (archived.message #>> '{payload,product,quantity}')::integer as first_kit_units
  from pgmq.a_orders_ingest as archived
  where archived.message #>> '{payload,type}' = 'order'
    and archived.message #>> '{payload,transaction,total_price}' is not null
  order by archived.message #>> '{payload,skaletracking,id_venda}', archived.msg_id desc
)
update public.orders as orders
set valor = latest.total,
    product_units = latest.units
from latest
where orders.id = latest.order_id
  and latest.units > latest.first_kit_units;
