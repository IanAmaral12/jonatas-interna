-- Skale reports a cancellation made by the team as "Suspenso" in the tracking status.
comment on column public.orders.cancelado is
  'Indica se o status de pagamento ou de rastreio mais recente contém a palavra cancelado ou suspenso.';

update public.orders
set cancelado = true
where not cancelado
  and (status_rastreio ilike '%suspenso%' or status_pagamento ilike '%suspenso%');
