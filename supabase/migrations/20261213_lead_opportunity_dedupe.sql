-- Lead Opportunity Engine dedupe.
-- Do not apply this file until a migration run is approved.
--
-- Statement order:
-- 1. lead_refresh_locks serializes overlapping runs of one scope.
-- 2. lead_signals_user_external_id_key keeps one signal row per user and key.
-- 3. contact_manager_items_platform_author_key keeps one contact per
--    user, source type, platform and author id.
--
-- The lock does not stop a manual refresh and the scheduled scan from
-- fetching the same conversation. They use different scopes. If this
-- table is missing, both callers continue. The signal unique index is
-- what rejects a second row when both writers use the same external_id.
-- Creating that index fails if duplicate pairs already exist.

create table if not exists public.lead_refresh_locks (
  scope text primary key,
  status text not null,
  claimed_at timestamptz not null,
  updated_at timestamptz not null default now(),
  constraint lead_refresh_locks_status_check
    check (status in ('claimed', 'released'))
);

alter table public.lead_refresh_locks enable row level security;

revoke all on table public.lead_refresh_locks from public;
revoke all on table public.lead_refresh_locks from anon;
revoke all on table public.lead_refresh_locks from authenticated;
revoke all on table public.lead_refresh_locks from service_role;

grant select, insert, update on table public.lead_refresh_locks to service_role;

create unique index if not exists lead_signals_user_external_id_key
  on public.lead_signals (user_id, external_id);

create unique index if not exists contact_manager_items_platform_author_key
  on public.contact_manager_items (
    user_id,
    source_type,
    (meta->>'identity_platform'),
    (meta->>'identity_author_id')
  )
  where coalesce(meta->>'identity_platform', '') <> ''
    and coalesce(meta->>'identity_author_id', '') <> '';
