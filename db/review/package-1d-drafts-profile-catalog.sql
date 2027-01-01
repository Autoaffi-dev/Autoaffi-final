-- Review draft only. Do not apply to a live database from this package.
-- Assumptions:
--   user_brand_profile already stores one row per user_id.
--   user_offers.id is the saved offer key.
--   No automatic migration runs this file.
-- Authoritative production catalog: data/catalog/production.json.
-- Only for a fresh installation. Abort the whole transaction on any collision.
-- Server routes scope reads and writes to the authenticated account.
-- Rollback: stop using the routes and retain both tables and all saved work.

begin;

create table public.user_content_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  client_draft_key text not null,
  channel text not null check (channel in ('posts', 'reels')),
  hook text not null default '',
  caption text not null default '',
  body text not null default '',
  offer_id uuid,
  offer_link text,
  offer_state text not null check (offer_state in ('none', 'attached', 'missing')),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, client_draft_key)
);

create table public.discovery_catalog_hidden (
  user_id uuid not null,
  item_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, item_id)
);

alter table public.user_content_drafts enable row level security;
alter table public.discovery_catalog_hidden enable row level security;

-- Default table grants can include TRUNCATE, which bypasses row policies.
revoke all privileges on table public.user_content_drafts, public.discovery_catalog_hidden
  from public, anon, authenticated, service_role;
grant select on table public.user_content_drafts, public.discovery_catalog_hidden
  to authenticated;
grant select, insert, update on table public.user_content_drafts, public.discovery_catalog_hidden
  to service_role;

create policy user_content_drafts_owner_select on public.user_content_drafts
  for select to authenticated using ((select auth.uid()) = user_id);

create policy discovery_catalog_hidden_owner_select on public.discovery_catalog_hidden
  for select to authenticated using ((select auth.uid()) = user_id);

commit;
