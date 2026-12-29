-- Review draft only. Do not apply to a live database from this package.
-- Assumptions:
--   user_brand_profile already stores one row per user_id.
--   user_offers.id is the saved offer key.
--   No automatic migration runs this file.
-- Authoritative production catalog: data/catalog/production.json.
-- discovery_catalog_items is unused review text and is not a second live store.
-- Intended rights:
--   authenticated owners may select their own drafts and hidden rows.
--   insert/update/delete of drafts goes through the server.
--   customers cannot change user_id, version, offer_state or offer_link directly.
-- Rollback: keep user_content_drafts. Stop reading the new routes.
-- Do not drop draft tables as a normal app rollback.

create table if not exists public.user_content_drafts (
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

create table if not exists public.discovery_catalog_hidden (
  user_id uuid not null,
  item_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, item_id)
);

alter table public.user_content_drafts enable row level security;
alter table public.discovery_catalog_hidden enable row level security;

create policy user_content_drafts_owner_select on public.user_content_drafts
  for select using (auth.uid() = user_id);

create policy discovery_catalog_hidden_owner_select on public.discovery_catalog_hidden
  for select using (auth.uid() = user_id);

revoke all on public.user_content_drafts from public;
revoke all on public.discovery_catalog_hidden from public;
