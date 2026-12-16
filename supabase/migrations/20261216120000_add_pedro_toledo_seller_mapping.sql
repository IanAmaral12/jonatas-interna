-- Skale names this seller "PEDRO TOLEDO"; his Meta campaigns start with "CP PEDRO TOLEDO".
insert into public.sellers (name)
select 'Pedro Toledo'
where not exists (
  select 1 from public.sellers
  where normalized_name = public.normalize_match_text('Pedro Toledo')
);

insert into public.seller_aliases (seller_id, alias)
select id, 'Pedro Toledo'
from public.sellers
where normalized_name = public.normalize_match_text('Pedro Toledo')
on conflict (normalized_alias) do update set seller_id = excluded.seller_id;

-- An alias inside a longer matching alias ("Pedro" in "Pedro Toledo") is part of that
-- longer name, so it no longer counts as a second seller.
create or replace function public.resolve_meta_campaign_seller(campaign_name text)
returns table (seller_id uuid, mapping_source text)
language sql
stable
security definer
set search_path = ''
as $$
  with matched as (
    select aliases.seller_id, aliases.normalized_alias
    from public.seller_aliases as aliases
    where position(
      aliases.normalized_alias in public.normalize_match_text(campaign_name)
    ) > 0
  ),
  matches as (
    select distinct matched.seller_id
    from matched
    where not exists (
      select 1
      from matched as longer
      where longer.normalized_alias <> matched.normalized_alias
        and position(matched.normalized_alias in longer.normalized_alias) > 0
    )
  ),
  summary as (
    select count(*) as match_count, min(matches.seller_id::text)::uuid as matched_seller
    from matches
  )
  select
    case when summary.match_count = 1 then summary.matched_seller end,
    case
      when summary.match_count = 1 then 'auto'
      when summary.match_count > 1 then 'ambiguous'
      else 'unmatched'
    end
  from summary;
$$;

-- Recover orders received before the alias existed.
update public.orders
set atendente = atendente
where seller_id is null
  and atendente is not null;

-- Re-resolve stored campaigns with the new rule; manual mappings stay as they are.
with resolved_campaigns as (
  select campaigns.id, resolved.seller_id, resolved.mapping_source
  from public.meta_campaigns as campaigns
  cross join lateral public.resolve_meta_campaign_seller(campaigns.name) as resolved
  where campaigns.mapping_source <> 'manual'
)
update public.meta_campaigns as campaigns
set seller_id = resolved_campaigns.seller_id,
    mapping_source = resolved_campaigns.mapping_source,
    updated_at = now()
from resolved_campaigns
where campaigns.id = resolved_campaigns.id
  and (campaigns.seller_id is distinct from resolved_campaigns.seller_id
    or campaigns.mapping_source is distinct from resolved_campaigns.mapping_source);
