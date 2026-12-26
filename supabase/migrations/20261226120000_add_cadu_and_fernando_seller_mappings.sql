-- Skale supplies "Carlos Eduardo" and "Fernando Luis"; their Meta campaigns say "CP CADU" and "CP FERNANDO".
insert into public.sellers (name)
select names.name
from (values ('Carlos Eduardo'), ('Fernando Luis')) as names(name)
where not exists (
  select 1 from public.sellers
  where normalized_name = public.normalize_match_text(names.name)
);

insert into public.seller_aliases (seller_id, alias)
select sellers.id, aliases.alias
from (values
  ('Carlos Eduardo', 'Carlos Eduardo'),
  ('Carlos Eduardo', 'Cadu'),
  ('Fernando Luis', 'Fernando Luis'),
  ('Fernando Luis', 'Fernando')
) as aliases(seller, alias)
join public.sellers as sellers
  on sellers.normalized_name = public.normalize_match_text(aliases.seller)
on conflict (normalized_alias) do update set seller_id = excluded.seller_id;

-- Recover orders received before the aliases existed.
update public.orders
set atendente = atendente
where seller_id is null
  and atendente is not null;

-- Attribute stored campaigns that had no seller; manual mappings stay as they are.
update public.meta_campaigns as campaigns
set seller_id = resolved.seller_id,
    mapping_source = resolved.mapping_source,
    updated_at = now()
from (
  select stored.id, matched.seller_id, matched.mapping_source
  from public.meta_campaigns as stored
  cross join lateral public.resolve_meta_campaign_seller(stored.name) as matched
  where stored.mapping_source = 'unmatched'
) as resolved
where campaigns.id = resolved.id
  and resolved.mapping_source <> 'unmatched';
