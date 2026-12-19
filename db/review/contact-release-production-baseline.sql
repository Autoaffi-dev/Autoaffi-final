-- Local fixture only. This is not a migration and it is not the review draft.
-- It recreates the documented existing shape so the draft can be applied
-- afterwards. Do not run it on Supabase, Vercel Preview, or Production.
--
-- Open questions, not invented as production facts:
--   policy names below are local stand-ins, not names copied from Supabase
--   extra columns on these tables are not fully listed in this repository
--   uniqueness of contact_manager_items (user_id, source_type, source_record_id)
--     is unknown and is not added here
--   score and why are nullable here and have no default. An earlier read-only
--     check reported both NOT NULL with defaults. Those default expressions
--     are not recorded in this repository, so this fixture does not invent them.
--   the production owner of privileged functions is unknown
--   authenticated still has the broad business_suppressions read and the
--     own-inbox-token read; those stay for a separate decision

create schema if not exists auth;

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end $$;

create table public.business_targets (
  id uuid primary key,
  name text,
  source text,
  source_id text
);

create table public.business_suppressions (
  target_id uuid primary key references public.business_targets (id),
  type text,
  reason text,
  suppressed_at timestamptz,
  suppressed_until timestamptz
);

create table public.business_pipeline (
  id uuid primary key,
  user_id uuid not null,
  target_id uuid not null references public.business_targets (id),
  status text,
  score integer,
  why jsonb,
  contact_strategy text not null,
  updated_at timestamptz
);

create table public.business_claims (
  target_id uuid primary key references public.business_targets (id),
  claimed_by uuid not null,
  claimed_at timestamptz,
  last_activity_at timestamptz
);

create table public.business_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  target_id uuid not null references public.business_targets (id),
  event_type text not null,
  channel text,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.contact_manager_items (
  id uuid primary key,
  user_id uuid not null,
  source_type text,
  source_record_id text,
  name text,
  email text,
  phone text,
  notes text,
  status text,
  do_not_contact boolean,
  do_not_contact_reason text,
  next_step text,
  suggested_opener text,
  next_follow_up_at timestamptz,
  is_archived boolean
);

create table public.contact_manager_daily_briefs (
  user_id uuid not null,
  brief_date date not null,
  title text,
  summary text,
  priority_focus text,
  manual_lead_task text,
  warning text,
  success_task text,
  hot_lead_ids jsonb,
  warm_lead_ids jsonb,
  follow_up_lead_ids jsonb,
  no_answer_lead_ids jsonb,
  successful_lead_ids jsonb,
  plan_items jsonb,
  message_suggestions jsonb not null default '{}'::jsonb,
  meta jsonb,
  updated_at timestamptz,
  primary key (user_id, brief_date)
);

create table public.user_qr_assets (
  id uuid primary key,
  user_id uuid not null
);

create table public.qr_leads (
  id bigint generated always as identity primary key,
  asset_id uuid not null references public.user_qr_assets (id),
  user_id uuid not null,
  email text,
  source_token text,
  source_type text
);

create table public.user_connected_inbox_tokens (
  id uuid primary key,
  user_id uuid not null,
  inbox_id uuid,
  access_token text
);

alter table public.business_suppressions enable row level security;
alter table public.business_events enable row level security;
alter table public.contact_manager_items enable row level security;
alter table public.user_connected_inbox_tokens enable row level security;
alter table public.business_pipeline enable row level security;
alter table public.business_claims enable row level security;
alter table public.business_targets enable row level security;
alter table public.qr_leads enable row level security;
alter table public.user_qr_assets enable row level security;
alter table public.contact_manager_daily_briefs enable row level security;

create policy business_suppressions_read_all
  on public.business_suppressions
  for select
  to authenticated
  using (true);

create policy business_events_owner_all
  on public.business_events
  for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy contact_manager_items_owner_update
  on public.contact_manager_items
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy contact_manager_items_owner_select
  on public.contact_manager_items
  for select
  to authenticated
  using (user_id = auth.uid());

create policy inbox_tokens_owner_select
  on public.user_connected_inbox_tokens
  for select
  to authenticated
  using (user_id = auth.uid());

grant select on public.business_suppressions to authenticated;
grant select, insert, update, delete on public.business_events to authenticated;
grant select, update on public.contact_manager_items to authenticated;
grant select on public.user_connected_inbox_tokens to authenticated;

grant select, insert, update, delete on public.business_targets to service_role;
grant select, insert, update, delete on public.business_suppressions to service_role;
grant select, insert, update, delete on public.business_pipeline to service_role;
grant select, insert, update, delete on public.business_claims to service_role;
grant select, insert, update, delete on public.business_events to service_role;
grant select, insert, update, delete on public.contact_manager_items to service_role;
grant select, insert, update, delete on public.contact_manager_daily_briefs to service_role;
grant select, insert, update, delete on public.qr_leads to service_role;
grant select, insert, update, delete on public.user_qr_assets to service_role;
grant select, insert, update, delete on public.user_connected_inbox_tokens to service_role;
