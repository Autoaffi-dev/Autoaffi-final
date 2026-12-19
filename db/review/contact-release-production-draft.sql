-- Manual review draft for Package 1C. This is not an automatic migration.
-- Apply it only after the documented existing tables, keys, types, privileges,
-- and synthetic history are already present. Do not run it on Supabase.
-- The whole file is one transaction. A failed check leaves no new objects.
-- App rollback does not drop the five new tables, these functions, the views,
-- or the two receipt indexes. Decommissioning them needs a separate decision.
--
-- Product decision recorded here, not applied to other owners' rows:
-- one business_suppressions row per target can block every owner's send path.
-- Pipeline and claim updates in this draft stay on the calling owner.

begin;

create table public.contact_release_draft_guard (id integer primary key);

do $precheck$
declare
  found text;
  nullable text;
  default_value text;
begin
  if to_regclass('public.business_targets') is null
     or to_regclass('public.business_suppressions') is null
     or to_regclass('public.business_pipeline') is null
     or to_regclass('public.business_claims') is null
     or to_regclass('public.business_events') is null
     or to_regclass('public.contact_manager_items') is null
     or to_regclass('public.contact_manager_daily_briefs') is null
     or to_regclass('public.qr_leads') is null
     or to_regclass('public.user_qr_assets') is null then
    raise exception 'DRAFT_ABORTED required existing table is missing';
  end if;

  select c.data_type into found
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'business_suppressions' and c.column_name = 'target_id';
  if found is distinct from 'uuid' then
    raise exception 'DRAFT_ABORTED business_suppressions.target_id is %', coalesce(found, 'missing');
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.business_suppressions'::regclass and contype = 'p'
  ) then
    raise exception 'DRAFT_ABORTED business_suppressions primary key is missing';
  end if;
  if not exists (
    select 1
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.conrelid = 'public.business_suppressions'::regclass
      and c.contype = 'f'
      and a.attname = 'target_id'
  ) then
    raise exception 'DRAFT_ABORTED business_suppressions.target_id foreign key is missing';
  end if;

  select c.data_type, c.is_nullable, c.column_default
    into found, nullable, default_value
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'business_pipeline' and c.column_name = 'contact_strategy';
  if found is distinct from 'text' or nullable is distinct from 'NO' or default_value is not null then
    raise exception 'DRAFT_ABORTED business_pipeline.contact_strategy must be text not null without a default';
  end if;
  select c.data_type into found
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'business_pipeline' and c.column_name = 'target_id';
  if found is distinct from 'uuid' then
    raise exception 'DRAFT_ABORTED business_pipeline.target_id is %', coalesce(found, 'missing');
  end if;

  select c.data_type into found
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'business_targets' and c.column_name = 'id';
  if found is distinct from 'uuid' then
    raise exception 'DRAFT_ABORTED business_targets.id is %', coalesce(found, 'missing');
  end if;
  select c.data_type into found
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'business_claims' and c.column_name = 'target_id';
  if found is distinct from 'uuid' then
    raise exception 'DRAFT_ABORTED business_claims.target_id is %', coalesce(found, 'missing');
  end if;
  select c.data_type into found
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'business_events' and c.column_name = 'target_id';
  if found is distinct from 'uuid' then
    raise exception 'DRAFT_ABORTED business_events.target_id is %', coalesce(found, 'missing');
  end if;

  select c.data_type, c.is_nullable into found, nullable
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'qr_leads' and c.column_name = 'asset_id';
  if found is distinct from 'uuid' or nullable is distinct from 'NO' then
    raise exception 'DRAFT_ABORTED qr_leads.asset_id must be uuid not null';
  end if;
  select c.data_type into found
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'qr_leads' and c.column_name = 'id';
  if found is distinct from 'bigint' then
    raise exception 'DRAFT_ABORTED qr_leads.id must stay bigint';
  end if;
  if not exists (
    select 1
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.conrelid = 'public.qr_leads'::regclass and c.contype = 'f' and a.attname = 'asset_id'
  ) then
    raise exception 'DRAFT_ABORTED qr_leads.asset_id foreign key is missing';
  end if;

  select c.data_type, c.is_nullable, c.column_default
    into found, nullable, default_value
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'contact_manager_daily_briefs' and c.column_name = 'message_suggestions';
  if found is distinct from 'jsonb' or nullable is distinct from 'NO' or default_value is null then
    raise exception 'DRAFT_ABORTED message_suggestions must be jsonb not null with a default';
  end if;

  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'contact_manager_items' and column_name = 'source_record_id' and data_type = 'text') then
    raise exception 'DRAFT_ABORTED source_record_id must stay text';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'contact_manager_items' and column_name = 'notes') then
    raise exception 'DRAFT_ABORTED contact_manager_items.notes is missing';
  end if;

  if not exists (select 1 from pg_roles where rolname = 'anon')
     or not exists (select 1 from pg_roles where rolname = 'authenticated')
     or not exists (select 1 from pg_roles where rolname = 'service_role') then
    raise exception 'DRAFT_ABORTED anon, authenticated, or service_role is missing';
  end if;

  if exists (select 1 from pg_roles where rolname = 'release_definer') then
    raise exception 'DRAFT_ABORTED release_definer already exists';
  end if;
  if to_regprocedure('public.contact_release_stop_active(uuid,text)') is not null
     or to_regprocedure('public.contact_release_stop_active(uuid,text,text)') is not null
     or to_regprocedure('public.contact_release_normalize_email(text)') is not null
     or to_regprocedure('public.contact_release_item_stopped(boolean,text,text)') is not null
     or to_regprocedure('public.contact_release_row_open(boolean,text,text)') is not null
     or to_regprocedure('public.contact_release_business_block(uuid,text)') is not null
     or to_regprocedure('public.contact_release_stop_active(uuid,text,text,text)') is not null
     or to_regprocedure('public.contact_release_decide(jsonb,boolean)') is not null
     or to_regprocedure('public.contact_release_claim_batch(jsonb)') is not null
     or to_regprocedure('public.contact_release_handoff(jsonb)') is not null
     or to_regprocedure('public.contact_release_finish(jsonb)') is not null
     or to_regprocedure('public.contact_release_record_request(jsonb)') is not null
     or to_regprocedure('public.contact_release_read_request(jsonb)') is not null
     or to_regprocedure('public.contact_release_confirmed_recipient(jsonb)') is not null
     or to_regprocedure('public.contact_release_record_stop(jsonb)') is not null
     or to_regprocedure('public.contact_release_forget_request(jsonb)') is not null
     or to_regprocedure('public.contact_release_reconcile_receipt(jsonb)') is not null
     or to_regprocedure('public.contact_release_verified_count(jsonb)') is not null
     or to_regprocedure('public.contact_release_resolve_stranded(jsonb)') is not null
     or to_regprocedure('public.business_lock_target(uuid)') is not null
     or to_regprocedure('public.business_lock_target(text)') is not null
     or to_regprocedure('public.business_event_write(uuid,uuid,text,text,jsonb)') is not null
     or to_regprocedure('public.business_event_write(uuid,text,text,text,jsonb)') is not null
     or to_regprocedure('public.business_suppress_apply(uuid,uuid,text,text,timestamptz)') is not null
     or to_regprocedure('public.business_claim_finish(uuid,uuid,text)') is not null
     or to_regprocedure('public.business_claim_finish(uuid,text)') is not null
     or to_regprocedure('public.business_claim_read(uuid,uuid)') is not null
     or to_regprocedure('public.contact_release_keep_recipient_stop(uuid,text,text,text)') is not null
     or to_regprocedure('public.contact_release_guard_event()') is not null
     or to_regprocedure('public.contact_release_guard_suppression()') is not null
     or to_regprocedure('public.contact_release_guard_item()') is not null
     or to_regprocedure('public.contact_release_guard_release()') is not null then
    raise exception 'DRAFT_ABORTED a release function already exists';
  end if;
  if to_regclass('public.contact_recipient_stops') is not null
     or to_regclass('public.contact_verified_requests') is not null
     or to_regclass('public.contact_address_bindings') is not null
     or to_regclass('public.contact_permitted_actions') is not null
     or to_regclass('public.contact_send_reservations') is not null then
    raise exception 'DRAFT_ABORTED a new release table already exists';
  end if;
  if to_regclass('public.contact_release_stranded') is not null
     or to_regclass('public.contact_release_abandoned') is not null then
    raise exception 'DRAFT_ABORTED a release view already exists';
  end if;
end
$precheck$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'release_definer') then
    raise exception 'DRAFT_ABORTED release_definer already exists';
  end if;
  create role release_definer nologin nosuperuser bypassrls;
end $$;

create table public.contact_recipient_stops (
  user_id uuid not null,
  channel text not null,
  recipient_identity text not null,
  source_type text,
  source_record_id text,
  recorded_at timestamptz not null default now(),
  primary key (user_id, channel, recipient_identity),
  constraint contact_recipient_stops_channel check (channel = 'email')
);

create table public.contact_verified_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  channel text not null,
  action text not null,
  recipient_identity text not null,
  source_token text not null,
  source_record_id text not null,
  created_at timestamptz not null default now(),
  constraint contact_verified_requests_channel check (channel = 'email'),
  constraint contact_verified_requests_action check (action = 'explicit_request_one_reply'),
  constraint contact_verified_requests_one_request unique (user_id, channel, action, recipient_identity, source_token)
);

create index contact_verified_requests_source_idx
  on public.contact_verified_requests (user_id, source_record_id);

create table public.contact_address_bindings (
  user_id uuid not null,
  source_type text not null,
  source_record_id text not null,
  channel text not null,
  recipient_identity text not null,
  confirmed_by text not null,
  primary key (user_id, source_type, source_record_id, channel),
  constraint contact_address_bindings_channel check (channel = 'email'),
  constraint contact_address_bindings_server check (confirmed_by = 'server')
);

create table public.contact_permitted_actions (
  user_id uuid not null,
  channel text not null,
  recipient_identity text not null,
  action text not null,
  primary key (user_id, channel, recipient_identity, action),
  constraint contact_permitted_actions_channel check (channel = 'email'),
  constraint contact_permitted_actions_action check (action = 'first_outreach')
);

create table public.contact_send_reservations (
  user_id uuid not null,
  channel text not null,
  action text not null,
  right_key text not null,
  recipient_identity text not null,
  source_type text not null,
  source_record_id text not null,
  state text not null,
  attempt_id uuid,
  attempt_deadline timestamptz,
  provider_message_id text,
  provider_thread_id text,
  delivery_target_id uuid,
  delivery_inbox_id text,
  updated_at timestamptz not null default now(),
  primary key (user_id, channel, action, right_key),
  constraint contact_send_reservations_channel check (channel = 'email'),
  constraint contact_send_reservations_action check (action in ('explicit_request_one_reply', 'first_outreach')),
  constraint contact_send_reservations_state check (state in ('reserved', 'delivering', 'sent', 'unclear', 'stopped'))
);

create index contact_send_reservations_stranded_idx
  on public.contact_send_reservations (user_id, state);

create or replace function public.contact_release_normalize_email(value text)
returns text
language sql
immutable
as $$
  select nullif(lower(btrim(coalesce(value, ''))), '');
$$;

create or replace function public.contact_release_item_stopped(
  do_not_contact boolean,
  status text,
  reason text
)
returns boolean
language sql
immutable
as $$
  select coalesce(do_not_contact, false)
    or lower(btrim(coalesce(status, ''))) = 'stop_contact'
    or length(btrim(coalesce(reason, ''))) > 0;
$$;

create or replace function public.contact_release_row_open(
  do_not_contact boolean,
  status text,
  reason text
)
returns boolean
language sql
immutable
as $$
  select not public.contact_release_item_stopped(do_not_contact, status, reason);
$$;

create or replace function public.contact_release_business_block(
  actor uuid,
  source_record text
)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  target uuid;
begin
  if actor is null or source_record is null or btrim(source_record) = '' then
    return 'TARGET_NOT_CONFIRMED';
  end if;
  select pipeline.target_id into target
  from public.business_pipeline as pipeline
  where pipeline.user_id = actor
    and pipeline.id::text = source_record;
  if target is null then
    return 'TARGET_NOT_CONFIRMED';
  end if;
  if exists (
    select 1
    from public.business_suppressions as suppression
    where suppression.target_id = target
      and (suppression.suppressed_until is null or suppression.suppressed_until > now())
  ) then
    return 'BUSINESS_SUPPRESSED';
  end if;
  return null;
exception when others then
  return 'TARGET_NOT_CONFIRMED';
end;
$$;

create or replace function public.contact_release_stop_active(
  owner_id uuid,
  recipient text,
  source_record text default null,
  source_kind text default null
)
returns boolean
language sql
stable
as $$
  select exists (
    select 1
    from public.contact_recipient_stops as stops
    where stops.user_id = owner_id
      and stops.channel = 'email'
      and stops.recipient_identity = recipient
  )
  or exists (
    select 1
    from public.contact_manager_items as items
    where items.user_id = owner_id
      and public.contact_release_normalize_email(items.email) = recipient
      and public.contact_release_item_stopped(items.do_not_contact, items.status, items.do_not_contact_reason)
  )
  or exists (
    select 1
    from public.contact_manager_items as items
    where items.user_id = owner_id
      and source_record is not null
      and source_kind is not null
      and items.source_type = source_kind
      and items.source_record_id = source_record
      and public.contact_release_item_stopped(items.do_not_contact, items.status, items.do_not_contact_reason)
  )
  or exists (
    select 1
    from public.contact_manager_items as items
    join public.contact_address_bindings as bindings
      on bindings.user_id = items.user_id
     and bindings.source_type = items.source_type
     and bindings.source_record_id = items.source_record_id
     and bindings.channel = 'email'
     and bindings.confirmed_by = 'server'
    where items.user_id = owner_id
      and bindings.recipient_identity = recipient
      and public.contact_release_item_stopped(items.do_not_contact, items.status, items.do_not_contact_reason)
  )
  or exists (
    select 1
    from public.contact_recipient_stops as stops
    where stops.user_id = owner_id
      and stops.channel = 'email'
      and source_kind is not null
      and source_record is not null
      and stops.source_type = source_kind
      and stops.source_record_id = source_record
  )
  or exists (
    select 1
    from public.contact_address_bindings as bindings
    join public.contact_recipient_stops as stops
      on stops.user_id = bindings.user_id
     and stops.channel = 'email'
     and stops.source_type = bindings.source_type
     and stops.source_record_id = bindings.source_record_id
    where bindings.user_id = owner_id
      and bindings.channel = 'email'
      and bindings.confirmed_by = 'server'
      and bindings.recipient_identity = recipient
  );
$$;

create or replace function public.contact_release_decide(payload jsonb, persist boolean)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
  recipient text;
  chosen_action text;
  chosen_source text;
  source_record text;
  binding text;
  request_id uuid;
  chosen_right text;
  inserted_count integer;
  existing_state text;
  existing_recipient text;
begin
  begin
    actor := (payload->>'actor_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'reason', 'OWNER_MISMATCH');
  end;
  if actor is null then
    return jsonb_build_object('ok', false, 'reason', 'OWNER_MISMATCH');
  end if;

  chosen_action := payload->>'action';
  chosen_source := payload->>'source_type';
  source_record := btrim(coalesce(payload->>'source_record_id', ''));
  recipient := public.contact_release_normalize_email(payload->>'recipient');

  if payload->>'channel' is distinct from 'email' then
    return jsonb_build_object('ok', false, 'reason', 'CHANNEL_NOT_AVAILABLE');
  end if;
  if chosen_source not in ('qr-leads', 'business-finder') or source_record = '' then
    return jsonb_build_object('ok', false, 'reason', 'CONTACT_NOT_AVAILABLE');
  end if;
  if recipient is null or recipient !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    return jsonb_build_object('ok', false, 'reason', 'RECIPIENT_MISSING');
  end if;
  if public.contact_release_stop_active(actor, recipient, source_record, chosen_source) then
    return jsonb_build_object('ok', false, 'reason', 'STOP_HAS_PRIORITY');
  end if;

  if chosen_action = 'explicit_request_one_reply' and chosen_source = 'qr-leads' then
    select requests.id into request_id
    from public.contact_verified_requests as requests
    where requests.user_id = actor
      and requests.source_record_id = source_record
      and requests.recipient_identity = recipient
      and requests.action = 'explicit_request_one_reply'
      and requests.channel = 'email';
    if request_id is null then
      return jsonb_build_object('ok', false, 'reason', 'PURPOSE_NOT_VERIFIED');
    end if;
    chosen_right := request_id::text;
  elsif chosen_action = 'first_outreach' and chosen_source = 'business-finder' then
    select bindings.recipient_identity into binding
    from public.contact_address_bindings as bindings
    where bindings.user_id = actor
      and bindings.source_type = 'business-finder'
      and bindings.source_record_id = source_record
      and bindings.channel = 'email'
      and bindings.confirmed_by = 'server';
    if binding is null then
      return jsonb_build_object('ok', false, 'reason', 'ADDRESS_NOT_CONFIRMED');
    end if;
    if binding is distinct from recipient then
      return jsonb_build_object('ok', false, 'reason', 'RECIPIENT_MISMATCH');
    end if;
    if not exists (
      select 1
      from public.contact_permitted_actions as permissions
      where permissions.user_id = actor
        and permissions.channel = 'email'
        and permissions.recipient_identity = recipient
        and permissions.action = 'first_outreach'
    ) then
      return jsonb_build_object('ok', false, 'reason', 'PRODUCT_RULE_MISSING', 'rule', 'FIRST_OUTREACH_PERMISSION');
    end if;
    if public.contact_release_business_block(actor, source_record) is not null then
      return jsonb_build_object(
        'ok', false,
        'suggest', false,
        'send', false,
        'claimed', false,
        'reason', public.contact_release_business_block(actor, source_record)
      );
    end if;
    chosen_right := recipient;
  else
    return jsonb_build_object('ok', false, 'reason', 'PURPOSE_NOT_VERIFIED');
  end if;

  select reservations.state into existing_state
  from public.contact_send_reservations as reservations
  where reservations.user_id = actor
    and reservations.channel = 'email'
    and reservations.action = chosen_action
    and reservations.right_key = chosen_right;
  if existing_state is not null then
    return jsonb_build_object(
      'ok', false,
      'suggest', false,
      'claimed', false,
      'reason', case existing_state
        when 'sent' then 'ONE_REPLY_ALREADY_USED'
        when 'stopped' then 'STOP_HAS_PRIORITY'
        else 'DELIVERY_UNRESOLVED'
      end
    );
  end if;

  if not persist then
    return jsonb_build_object('ok', true, 'suggest', true, 'send', true, 'action', chosen_action);
  end if;

  insert into public.contact_send_reservations (
    user_id, channel, action, right_key, recipient_identity, source_type, source_record_id, state
  ) values (
    actor, 'email', chosen_action, chosen_right, recipient, chosen_source, source_record, 'reserved'
  )
  on conflict (user_id, channel, action, right_key) do nothing;
  get diagnostics inserted_count = row_count;

  if inserted_count = 1 then
    return jsonb_build_object('ok', true, 'claimed', true, 'action', chosen_action, 'right_key', chosen_right);
  end if;

  select reservations.state, reservations.recipient_identity
    into existing_state, existing_recipient
  from public.contact_send_reservations as reservations
  where reservations.user_id = actor
    and reservations.channel = 'email'
    and reservations.action = chosen_action
    and reservations.right_key = chosen_right;

  if existing_recipient is distinct from recipient then
    return jsonb_build_object('ok', false, 'claimed', false, 'reason', 'RECIPIENT_CHANGED');
  end if;
  if existing_state = 'sent' then
    return jsonb_build_object('ok', false, 'claimed', false, 'reason', 'ONE_REPLY_ALREADY_USED');
  end if;
  if existing_state = 'stopped' then
    return jsonb_build_object('ok', false, 'claimed', false, 'reason', 'STOP_HAS_PRIORITY');
  end if;
  return jsonb_build_object('ok', false, 'claimed', false, 'reason', 'DELIVERY_UNRESOLVED');
end;
$$;

create or replace function public.contact_release_claim_batch(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
  entry jsonb;
  decision jsonb;
  inserted_keys text[] := '{}';
begin
  begin
    actor := (payload->>'actor_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'reason', 'OWNER_MISMATCH');
  end;
  if jsonb_typeof(payload->'recipients') is distinct from 'array' or jsonb_array_length(payload->'recipients') = 0 then
    return jsonb_build_object('ok', false, 'reason', 'RECIPIENT_MISSING');
  end if;

  for entry in select value from jsonb_array_elements(payload->'recipients')
  loop
    decision := public.contact_release_decide(
      jsonb_build_object(
        'actor_id', payload->>'actor_id',
        'channel', 'email',
        'action', 'first_outreach',
        'source_type', 'business-finder',
        'source_record_id', entry->>'source_record_id',
        'recipient', entry->>'recipient'
      ),
      false
    );
    if coalesce(decision->>'ok', 'false') <> 'true' then
      return decision;
    end if;
  end loop;

  for entry in select value from jsonb_array_elements(payload->'recipients')
  loop
    decision := public.contact_release_decide(
      jsonb_build_object(
        'actor_id', payload->>'actor_id',
        'channel', 'email',
        'action', 'first_outreach',
        'source_type', 'business-finder',
        'source_record_id', entry->>'source_record_id',
        'recipient', entry->>'recipient'
      ),
      true
    );
    if coalesce(decision->>'claimed', 'false') <> 'true' then
      delete from public.contact_send_reservations
      where user_id = actor
        and channel = 'email'
        and action = 'first_outreach'
        and right_key = any(inserted_keys)
        and state = 'reserved';
      return decision;
    end if;
    inserted_keys := inserted_keys || (decision->>'right_key');
  end loop;

  return jsonb_build_object('ok', true, 'claimed', true, 'count', cardinality(inserted_keys));
end;
$$;

create or replace function public.contact_release_handoff(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
  existing_state text;
  existing_recipient text;
  reserved_source text;
  reserved_kind text;
  source_record text;
  chosen_action text;
  updated_count integer;
  request_id uuid;
  binding text;
  attempt uuid;
  inbox_id text;
  delivery_target uuid;
  confirmed_target uuid;
  block_reason text;
begin
  begin
    actor := (payload->>'actor_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'OWNER_MISMATCH');
  end;

  chosen_action := payload->>'action';
  source_record := btrim(coalesce(payload->>'source_record_id', ''));

  select reservations.state, reservations.recipient_identity, reservations.source_record_id, reservations.source_type
    into existing_state, existing_recipient, reserved_source, reserved_kind
  from public.contact_send_reservations as reservations
  where reservations.user_id = actor
    and reservations.channel = 'email'
    and reservations.action = chosen_action
    and reservations.right_key = payload->>'right_key'
  for update;

  if source_record = '' or source_record is distinct from reserved_source then
    return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'SOURCE_MISMATCH');
  end if;
  if payload ? 'recipient' and public.contact_release_normalize_email(payload->>'recipient') is distinct from existing_recipient then
    return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'RECIPIENT_CHANGED');
  end if;

  if existing_state is distinct from 'reserved' then
    return jsonb_build_object(
      'ok', false,
      'proceed', false,
      'reason', case existing_state
        when 'sent' then 'ONE_REPLY_ALREADY_USED'
        when 'stopped' then 'STOP_HAS_PRIORITY'
        else 'DELIVERY_UNRESOLVED'
      end
    );
  end if;

  if public.contact_release_stop_active(actor, existing_recipient, source_record, reserved_kind) then
    update public.contact_send_reservations
      set state = 'stopped', updated_at = now()
    where user_id = actor
      and channel = 'email'
      and action = chosen_action
      and right_key = payload->>'right_key'
      and state = 'reserved';
    return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'STOP_HAS_PRIORITY');
  end if;

  if exists (
    select 1
    from public.contact_manager_items as items
    where items.user_id = actor
      and items.source_type = reserved_kind
      and items.source_record_id = source_record
      and items.is_archived is true
  ) then
    update public.contact_send_reservations
      set state = 'stopped', updated_at = now()
    where user_id = actor
      and channel = 'email'
      and action = chosen_action
      and right_key = payload->>'right_key'
      and state = 'reserved';
    return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'CONTACT_ARCHIVED');
  end if;

  if chosen_action = 'explicit_request_one_reply' then
    select requests.id into request_id
    from public.contact_verified_requests as requests
    where requests.user_id = actor
      and requests.id::text = payload->>'right_key'
      and requests.source_record_id = source_record
      and requests.recipient_identity = existing_recipient
      and requests.channel = 'email'
      and requests.action = 'explicit_request_one_reply';
    if request_id is null then
      update public.contact_send_reservations
        set state = 'unclear', updated_at = now()
      where user_id = actor
        and channel = 'email'
        and action = chosen_action
        and right_key = payload->>'right_key'
        and state = 'reserved';
      return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'PURPOSE_NOT_VERIFIED');
    end if;
  elsif chosen_action = 'first_outreach' then
    select bindings.recipient_identity into binding
    from public.contact_address_bindings as bindings
    where bindings.user_id = actor
      and bindings.source_type = 'business-finder'
      and bindings.source_record_id = source_record
      and bindings.channel = 'email'
      and bindings.confirmed_by = 'server';
    if binding is distinct from existing_recipient or not exists (
      select 1
      from public.contact_permitted_actions as permissions
      where permissions.user_id = actor
        and permissions.channel = 'email'
        and permissions.recipient_identity = existing_recipient
        and permissions.action = 'first_outreach'
    ) then
      update public.contact_send_reservations
        set state = 'unclear', updated_at = now()
      where user_id = actor
        and channel = 'email'
        and action = chosen_action
        and right_key = payload->>'right_key'
        and state = 'reserved';
      return jsonb_build_object(
        'ok', false, 'proceed', false,
        'reason', case when binding is null then 'ADDRESS_NOT_CONFIRMED' else 'PRODUCT_RULE_MISSING' end,
        'rule', case when binding is not null then 'FIRST_OUTREACH_PERMISSION' else null end
      );
    end if;
  else
    return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'PURPOSE_NOT_VERIFIED');
  end if;

  if chosen_action = 'first_outreach' then
    inbox_id := btrim(coalesce(payload->>'inbox_id', ''));
    if inbox_id = '' then
      update public.contact_send_reservations
        set state = 'unclear', updated_at = now()
      where user_id = actor
        and channel = 'email'
        and action = chosen_action
        and right_key = payload->>'right_key'
        and state = 'reserved';
      return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'INBOX_NOT_CONFIRMED');
    end if;
    select pipeline.target_id into delivery_target
    from public.business_pipeline as pipeline
    where pipeline.user_id = actor
      and pipeline.id::text = source_record;
    if delivery_target is null then
      update public.contact_send_reservations
        set state = 'stopped', updated_at = now()
      where user_id = actor
        and channel = 'email'
        and action = chosen_action
        and right_key = payload->>'right_key'
        and state = 'reserved';
      return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'TARGET_NOT_CONFIRMED');
    end if;
    begin
      perform public.business_lock_target(delivery_target);
    exception when others then
      update public.contact_send_reservations
        set state = 'stopped', updated_at = now()
      where user_id = actor
        and channel = 'email'
        and action = chosen_action
        and right_key = payload->>'right_key'
        and state = 'reserved';
      return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'TARGET_NOT_CONFIRMED');
    end;
    select pipeline.target_id into confirmed_target
    from public.business_pipeline as pipeline
    where pipeline.user_id = actor
      and pipeline.id::text = source_record
    for update;
    if confirmed_target is distinct from delivery_target then
      return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'TARGET_NOT_CONFIRMED');
    end if;
    if public.contact_release_stop_active(actor, existing_recipient, source_record, reserved_kind) then
      update public.contact_send_reservations
        set state = 'stopped', updated_at = now()
      where user_id = actor
        and channel = 'email'
        and action = chosen_action
        and right_key = payload->>'right_key'
        and state = 'reserved';
      return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'STOP_HAS_PRIORITY');
    end if;
    if exists (
      select 1
      from public.contact_manager_items as items
      where items.user_id = actor
        and items.source_type = reserved_kind
        and items.source_record_id = source_record
        and items.is_archived is true
    ) then
      update public.contact_send_reservations
        set state = 'stopped', updated_at = now()
      where user_id = actor
        and channel = 'email'
        and action = chosen_action
        and right_key = payload->>'right_key'
        and state = 'reserved';
      return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'CONTACT_ARCHIVED');
    end if;
    select bindings.recipient_identity into binding
    from public.contact_address_bindings as bindings
    where bindings.user_id = actor
      and bindings.source_type = 'business-finder'
      and bindings.source_record_id = source_record
      and bindings.channel = 'email'
      and bindings.confirmed_by = 'server';
    if binding is distinct from existing_recipient then
      update public.contact_send_reservations
        set state = 'stopped', updated_at = now()
      where user_id = actor
        and channel = 'email'
        and action = chosen_action
        and right_key = payload->>'right_key'
        and state = 'reserved';
      return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'ADDRESS_NOT_CONFIRMED');
    end if;
    if not exists (
      select 1
      from public.contact_permitted_actions as permissions
      where permissions.user_id = actor
        and permissions.channel = 'email'
        and permissions.recipient_identity = existing_recipient
        and permissions.action = 'first_outreach'
    ) then
      update public.contact_send_reservations
        set state = 'unclear', updated_at = now()
      where user_id = actor
        and channel = 'email'
        and action = chosen_action
        and right_key = payload->>'right_key'
        and state = 'reserved';
      return jsonb_build_object(
        'ok', false, 'proceed', false,
        'reason', 'PRODUCT_RULE_MISSING',
        'rule', 'FIRST_OUTREACH_PERMISSION'
      );
    end if;
    block_reason := public.contact_release_business_block(actor, source_record);
    if block_reason is not null then
      update public.contact_send_reservations
        set state = 'stopped', updated_at = now()
      where user_id = actor
        and channel = 'email'
        and action = chosen_action
        and right_key = payload->>'right_key'
        and state = 'reserved';
      return jsonb_build_object('ok', false, 'proceed', false, 'reason', block_reason);
    end if;
  end if;

  attempt := gen_random_uuid();
  update public.contact_send_reservations
    set state = 'delivering',
        attempt_id = attempt,
        attempt_deadline = clock_timestamp() + interval '2 minutes',
        delivery_target_id = delivery_target,
        delivery_inbox_id = nullif(inbox_id, ''),
        updated_at = now()
  where user_id = actor
    and channel = 'email'
    and action = chosen_action
    and right_key = payload->>'right_key'
    and state = 'reserved';
  get diagnostics updated_count = row_count;
  if updated_count = 1 then
    return jsonb_build_object('ok', true, 'proceed', true, 'attempt_id', attempt);
  end if;
  return jsonb_build_object('ok', false, 'proceed', false, 'reason', 'DELIVERY_UNRESOLVED');
end;
$$;

create or replace function public.contact_release_finish(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
  next_state text;
  attempt uuid;
  updated_count integer;
  current_state text;
  stored_message text;
  stored_thread text;
  incoming_message text;
  incoming_thread text;
  history_message text;
  history_thread text;
begin
  begin
    actor := (payload->>'actor_id')::uuid;
    attempt := (payload->>'attempt_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end;
  next_state := payload->>'state';
  if attempt is null or next_state not in ('sent', 'unclear', 'stopped') then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;

  select reservations.state, reservations.provider_message_id, reservations.provider_thread_id
    into current_state, stored_message, stored_thread
  from public.contact_send_reservations as reservations
  where reservations.user_id = actor
    and reservations.channel = 'email'
    and reservations.action = payload->>'action'
    and reservations.right_key = payload->>'right_key'
    and reservations.attempt_id = attempt
  for update;
  if stored_message is null or stored_thread is null then
    select events.meta->>'providerMessageId', nullif(events.meta->>'providerThreadId', '')
      into history_message, history_thread
    from public.business_events as events
    where events.user_id = actor
      and events.event_type = 'sent'
      and events.channel = 'email'
      and events.meta->>'attemptId' = attempt::text
    order by events.created_at
    limit 1;
    if found then
      stored_message := coalesce(stored_message, history_message);
      stored_thread := coalesce(stored_thread, history_thread);
    end if;
  end if;
  incoming_message := nullif(btrim(coalesce(payload->>'provider_message_id', '')), '');
  incoming_thread := nullif(btrim(coalesce(payload->>'provider_thread_id', '')), '');
  if stored_message is not null
     and incoming_message is not null
     and stored_message is distinct from incoming_message then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;
  if stored_thread is not null
     and incoming_thread is not null
     and stored_thread is distinct from incoming_thread then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;
  if next_state = 'sent' and incoming_message is null then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;
  if current_state = 'sent' and next_state = 'sent' then
    return jsonb_build_object('ok', true, 'finished', true, 'state', 'sent');
  end if;
  if current_state is distinct from 'delivering' then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;
  if next_state in ('unclear', 'stopped') and stored_message is not null then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;

  update public.contact_send_reservations
    set state = next_state,
        provider_message_id = coalesce(incoming_message, stored_message),
        provider_thread_id = coalesce(incoming_thread, stored_thread),
        updated_at = now()
  where user_id = actor
    and channel = 'email'
    and action = payload->>'action'
    and right_key = payload->>'right_key'
    and attempt_id = attempt
    and state = 'delivering';
  get diagnostics updated_count = row_count;
  if updated_count = 1 then
    return jsonb_build_object('ok', true, 'finished', true, 'state', next_state);
  end if;
  return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
end;
$$;

create or replace function public.contact_release_record_request(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
  recipient text;
  new_id uuid;
begin
  if payload->>'reply_intent' is distinct from 'one_reply_from_link_owner' then
    return jsonb_build_object('recorded', false, 'reason', 'INTENT_REQUIRED');
  end if;
  if payload->>'owner_kind' is distinct from 'qr_asset' then
    return jsonb_build_object('recorded', false, 'reason', 'NOT_A_QR_REQUEST');
  end if;
  begin
    actor := (payload->>'actor_id')::uuid;
  exception when others then
    return jsonb_build_object('recorded', false, 'reason', 'OWNER_MISMATCH');
  end;
  recipient := public.contact_release_normalize_email(payload->>'recipient');
  if actor is null or recipient is null or btrim(coalesce(payload->>'source_token', '')) = '' or btrim(coalesce(payload->>'source_record_id', '')) = '' then
    return jsonb_build_object('recorded', false, 'reason', 'INTENT_REQUIRED');
  end if;
  if public.contact_release_stop_active(actor, recipient, btrim(payload->>'source_record_id'), 'qr-leads') then
    return jsonb_build_object('recorded', false, 'reason', 'STOP_HAS_PRIORITY');
  end if;

  insert into public.contact_verified_requests (
    user_id, channel, action, recipient_identity, source_token, source_record_id
  ) values (
    actor, 'email', 'explicit_request_one_reply', recipient, btrim(payload->>'source_token'), btrim(payload->>'source_record_id')
  )
  on conflict (user_id, channel, action, recipient_identity, source_token) do nothing
  returning id into new_id;
  if not found then
    new_id := null;
  end if;

  if new_id is null then
    select requests.id into new_id
    from public.contact_verified_requests as requests
    where requests.user_id = actor
      and requests.channel = 'email'
      and requests.action = 'explicit_request_one_reply'
      and requests.recipient_identity = recipient
      and requests.source_token = btrim(payload->>'source_token')
      and requests.source_record_id = btrim(payload->>'source_record_id');
    if new_id is not null then
      return jsonb_build_object('recorded', true, 'request_id', new_id, 'reconciled', true);
    end if;
    return jsonb_build_object('recorded', false, 'reason', 'NOT_A_NEW_REQUEST');
  end if;
  return jsonb_build_object('recorded', true, 'request_id', new_id);
end;
$$;

create or replace function public.contact_release_read_request(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
  recipient text;
  found uuid;
begin
  begin
    actor := (payload->>'actor_id')::uuid;
  exception when others then
    return jsonb_build_object('recorded', false, 'reason', 'OWNER_MISMATCH');
  end;
  recipient := public.contact_release_normalize_email(payload->>'recipient');
  select requests.id into found
  from public.contact_verified_requests as requests
  where requests.user_id = actor
    and requests.channel = 'email'
    and requests.action = 'explicit_request_one_reply'
    and requests.recipient_identity = recipient
    and requests.source_token = btrim(coalesce(payload->>'source_token', ''))
    and requests.source_record_id = btrim(coalesce(payload->>'source_record_id', ''));
  if found is null then
    return jsonb_build_object('recorded', false, 'reason', 'PURPOSE_NOT_VERIFIED');
  end if;
  return jsonb_build_object('recorded', true, 'request_id', found, 'reconciled', true);
end;
$$;

create or replace function public.contact_release_confirmed_recipient(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
  recipient text;
begin
  begin
    actor := (payload->>'actor_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false);
  end;
  select bindings.recipient_identity into recipient
  from public.contact_address_bindings as bindings
  where bindings.user_id = actor
    and bindings.source_type = payload->>'source_type'
    and bindings.source_record_id = payload->>'source_record_id'
    and bindings.channel = 'email'
    and bindings.confirmed_by = 'server';
  if recipient is null then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true, 'recipient', recipient);
end;
$$;

create or replace function public.contact_release_record_stop(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
  recipient text;
begin
  begin
    actor := (payload->>'actor_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false);
  end;
  recipient := public.contact_release_normalize_email(payload->>'recipient');
  if actor is null or recipient is null then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.contact_recipient_stops (
    user_id, channel, recipient_identity, source_type, source_record_id
  ) values (
    actor, 'email', recipient, nullif(payload->>'source_type', ''), nullif(payload->>'source_record_id', '')
  )
  on conflict (user_id, channel, recipient_identity) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.contact_release_forget_request(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
begin
  begin
    actor := (payload->>'actor_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false);
  end;
  return jsonb_build_object('ok', false, 'reason', 'FORGET_REFUSED');
end;
$$;

create or replace function public.contact_release_reconcile_receipt(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
  attempt uuid;
  current_state text;
  stored_message text;
  stored_thread text;
  incoming_message text;
  incoming_thread text;
  history_message text;
  history_thread text;
  updated_count integer;
begin
  begin
    actor := (payload->>'actor_id')::uuid;
    attempt := (payload->>'attempt_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end;
  incoming_message := nullif(btrim(coalesce(payload->>'provider_message_id', '')), '');
  incoming_thread := nullif(btrim(coalesce(payload->>'provider_thread_id', '')), '');
  if attempt is null or incoming_message is null then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;
  select reservations.state, reservations.provider_message_id, reservations.provider_thread_id
    into current_state, stored_message, stored_thread
  from public.contact_send_reservations as reservations
  where reservations.user_id = actor
    and reservations.channel = 'email'
    and reservations.action = payload->>'action'
    and reservations.right_key = payload->>'right_key'
    and reservations.attempt_id = attempt
  for update;
  if stored_message is null or stored_thread is null then
    select events.meta->>'providerMessageId', nullif(events.meta->>'providerThreadId', '')
      into history_message, history_thread
    from public.business_events as events
    where events.user_id = actor
      and events.event_type = 'sent'
      and events.channel = 'email'
      and events.meta->>'attemptId' = attempt::text
    order by events.created_at
    limit 1;
    if found then
      stored_message := coalesce(stored_message, history_message);
      stored_thread := coalesce(stored_thread, history_thread);
    end if;
  end if;
  if stored_message is not null and stored_message is distinct from incoming_message then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;
  if stored_thread is not null
     and incoming_thread is not null
     and stored_thread is distinct from incoming_thread then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;
  if current_state = 'sent' then
    return jsonb_build_object('ok', true, 'finished', true, 'state', 'sent');
  end if;
  if current_state is distinct from 'delivering' then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;
  update public.contact_send_reservations
    set state = 'sent',
        provider_message_id = incoming_message,
        provider_thread_id = coalesce(incoming_thread, stored_thread),
        updated_at = now()
  where user_id = actor
    and channel = 'email'
    and action = payload->>'action'
    and right_key = payload->>'right_key'
    and attempt_id = attempt
    and state = 'delivering';
  get diagnostics updated_count = row_count;
  if updated_count = 1 then
    return jsonb_build_object('ok', true, 'finished', true, 'state', 'sent');
  end if;
  return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
end;
$$;

create or replace function public.contact_release_verified_count(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
  open_count integer;
begin
  begin
    actor := (payload->>'actor_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false);
  end;
  if actor is null then
    return jsonb_build_object('ok', false);
  end if;
  select count(*) into open_count
  from public.contact_verified_requests as requests
  where requests.user_id = actor
    and requests.channel = 'email'
    and not public.contact_release_stop_active(actor, requests.recipient_identity, requests.source_record_id, 'qr-leads')
    and not exists (
      select 1
      from public.contact_send_reservations as reservations
      where reservations.user_id = actor
        and reservations.channel = 'email'
        and reservations.action = 'explicit_request_one_reply'
        and reservations.right_key = requests.id::text
    )
    and not exists (
      select 1
      from public.contact_manager_items as items
      where items.user_id = actor
        and items.source_type = 'qr-leads'
        and items.source_record_id = requests.source_record_id
        and items.is_archived is true
    );
  return jsonb_build_object('ok', true, 'count', open_count);
end;
$$;

create or replace function public.contact_release_resolve_stranded(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  actor uuid;
  next_state text;
  updated_count integer;
begin
  begin
    actor := (payload->>'actor_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'reason', 'OWNER_MISMATCH');
  end;
  next_state := payload->>'state';
  if next_state not in ('sent', 'stopped') then
    return jsonb_build_object('ok', false, 'reason', 'STRANDED_OUTCOME_REQUIRED');
  end if;
  update public.contact_send_reservations
    set state = next_state, updated_at = now()
  where user_id = actor
    and channel = 'email'
    and action = payload->>'action'
    and right_key = payload->>'right_key'
    and state in ('reserved', 'unclear');
  get diagnostics updated_count = row_count;
  return jsonb_build_object('ok', updated_count = 1, 'state', next_state);
end;
$$;



create or replace function public.business_lock_target(p_target uuid)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_target is null then
    raise exception 'TARGET_NOT_CONFIRMED';
  end if;
  perform 1 from public.business_targets where id = p_target for update;
  if not found then
    raise exception 'TARGET_NOT_CONFIRMED';
  end if;
end;
$$;

create or replace function public.business_event_write(
  p_owner uuid,
  p_target uuid,
  p_kind text,
  p_channel text,
  p_meta jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  m jsonb := coalesce(p_meta, '{}'::jsonb);
  receipt boolean := p_kind = 'sent' and p_channel = 'email';
  prior public.business_events%rowtype;
  attempt public.contact_send_reservations%rowtype;
  event_id uuid;
  stamp timestamptz;
  hard_stop boolean;
  on_hold boolean;
  row_exists boolean;
  stop_reason text;
begin
  if p_owner is null or p_kind is null or p_kind not in ('sent', 'reply', 'stop', 'no', 'bounce')
     or jsonb_typeof(m) <> 'object' then
    raise exception 'INVALID_BUSINESS_EVENT';
  end if;
  if p_kind = 'sent' and (p_channel is null or p_channel not in ('email', 'dm', 'form')) then
    raise exception 'CHANNEL_REQUIRED';
  end if;

  if receipt then
    if m ? 'providerThreadId' and jsonb_typeof(m->'providerThreadId') not in ('string', 'null') then
      raise exception 'INVALID_THREAD_ID';
    end if;
    if exists (
      select 1
      from unnest(array['attemptId', 'inboxId', 'providerMessageId', 'pipelineId', 'recipient']) as keys(k)
      where jsonb_typeof(m->k) is distinct from 'string'
         or btrim(m->>k) = ''
         or btrim(m->>k) <> m->>k
    ) then
      raise exception 'INCOMPLETE_RECEIPT';
    end if;
    select * into strict attempt
    from public.contact_send_reservations as reservations
    where reservations.user_id = p_owner
      and reservations.channel = 'email'
      and reservations.action = 'first_outreach'
      and reservations.source_type = 'business-finder'
      and reservations.source_record_id = m->>'pipelineId'
      and reservations.attempt_id::text = m->>'attemptId'
      and reservations.delivery_target_id = p_target
      and reservations.delivery_inbox_id = m->>'inboxId'
      and reservations.recipient_identity = lower(m->>'recipient')
      and reservations.right_key = reservations.recipient_identity
    for update;
    if attempt.state not in ('sent', 'delivering')
       or (attempt.state = 'sent' and attempt.provider_message_id is distinct from m->>'providerMessageId')
       or (attempt.state = 'delivering' and attempt.provider_message_id is not null and attempt.provider_message_id is distinct from m->>'providerMessageId')
       or (
         attempt.provider_thread_id is not null
         and nullif(m->>'providerThreadId', '') is not null
         and attempt.provider_thread_id is distinct from m->>'providerThreadId'
       )
    then
      raise exception 'RECEIPT_CONFLICT';
    end if;
    if exists (
      select 1
      from public.business_events as events
      where events.user_id = p_owner
        and events.event_type = 'sent'
        and events.channel = 'email'
        and events.meta->>'attemptId' = m->>'attemptId'
        and events.meta->>'providerMessageId' is distinct from m->>'providerMessageId'
    ) then
      raise exception 'RECEIPT_CONFLICT';
    end if;
    if exists (
      select 1
      from public.business_events as events
      where events.user_id = p_owner
        and events.event_type = 'sent'
        and events.channel = 'email'
        and events.meta->>'attemptId' = m->>'attemptId'
        and nullif(events.meta->>'providerThreadId', '') is not null
        and nullif(m->>'providerThreadId', '') is not null
        and events.meta->>'providerThreadId' is distinct from m->>'providerThreadId'
    ) then
      raise exception 'RECEIPT_CONFLICT';
    end if;
    if attempt.state = 'delivering' and attempt.provider_message_id is null then
      update public.contact_send_reservations
        set provider_message_id = m->>'providerMessageId',
            provider_thread_id = nullif(m->>'providerThreadId', ''),
            updated_at = clock_timestamp()
      where user_id = p_owner
        and attempt_id = attempt.attempt_id
        and state = 'delivering'
        and provider_message_id is null;
    elsif attempt.provider_thread_id is null and nullif(m->>'providerThreadId', '') is not null then
      update public.contact_send_reservations
        set provider_thread_id = m->>'providerThreadId',
            updated_at = clock_timestamp()
      where user_id = p_owner
        and attempt_id = attempt.attempt_id
        and provider_thread_id is null;
    end if;
    m := jsonb_set(m, '{recipient}', to_jsonb(attempt.recipient_identity));
  end if;

  perform public.business_lock_target(p_target);
  stamp := clock_timestamp();
  perform 1
  from public.business_pipeline as pipeline
  where pipeline.user_id = p_owner
    and pipeline.target_id = p_target
    and (receipt is not true or pipeline.id::text = m->>'pipelineId')
  for update;
  if not found then
    raise exception 'TARGET_NOT_CONFIRMED';
  end if;

  insert into public.business_events (user_id, target_id, event_type, channel, meta, created_at)
  values (p_owner, p_target, p_kind, p_channel, m, stamp)
  on conflict do nothing
  returning id into event_id;
  if event_id is null then
    if receipt is not true then
      raise exception 'EVENT_NOT_SAVED';
    end if;
    select * into prior
    from public.business_events as events
    where events.user_id = p_owner
      and events.target_id = p_target
      and events.event_type = 'sent'
      and events.channel = 'email'
      and events.meta->>'attemptId' = m->>'attemptId'
      and events.meta->>'inboxId' = m->>'inboxId'
      and events.meta->>'providerMessageId' = m->>'providerMessageId'
      and (
        nullif(m->>'providerThreadId', '') is null
        or (events.meta->>'providerThreadId') is not distinct from (m->>'providerThreadId')
      )
      and events.meta->>'pipelineId' = m->>'pipelineId'
      and events.meta->>'recipient' = m->>'recipient';
    if not found then
      raise exception 'RECEIPT_CONFLICT';
    end if;
    return jsonb_build_object('saved', true, 'duplicate', true, 'id', prior.id);
  end if;

  select true, suppressed_until is null, suppressed_until > stamp
    into row_exists, hard_stop, on_hold
  from public.business_suppressions
  where target_id = p_target
  for update;
  if not found then
    row_exists := false;
    hard_stop := false;
    on_hold := false;
  end if;
  if p_kind in ('stop', 'no', 'bounce') then
    stop_reason := case p_kind
      when 'stop' then 'explicit_stop'
      when 'no' then 'negative_reply_no'
      else 'bounce_invalid_contact'
    end;
    if row_exists and not hard_stop then
      update public.business_suppressions
        set type = 'hard',
            reason = stop_reason,
            suppressed_at = stamp,
            suppressed_until = null
      where target_id = p_target
        and suppressed_until is not null;
    elsif not row_exists then
      insert into public.business_suppressions (target_id, type, reason, suppressed_at, suppressed_until)
      values (p_target, 'hard', stop_reason, stamp, null);
    end if;
    hard_stop := true;
  end if;
  if hard_stop or on_hold then
    update public.business_pipeline
      set status = case when hard_stop then 'SUPPRESSED' else 'COOLDOWN' end,
          updated_at = stamp
    where target_id = p_target
      and user_id = p_owner;
    delete from public.business_claims
    where target_id = p_target
      and claimed_by = p_owner;
  else
    update public.business_claims
      set last_activity_at = stamp
    where target_id = p_target
      and claimed_by = p_owner;
    if found then
      update public.business_pipeline
        set status = 'CLAIMED',
            updated_at = stamp
      where user_id = p_owner
        and target_id = p_target;
    end if;
  end if;
  return jsonb_build_object('saved', true, 'duplicate', false, 'id', event_id);
end;
$$;

create or replace function public.business_suppress_apply(
  p_owner uuid,
  p_target uuid,
  p_type text,
  p_reason text,
  p_until timestamptz
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  stamp timestamptz;
  existing public.business_suppressions%rowtype;
  stored_reason text;
  removed integer := 0;
  requested text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  -- The shared suppression row can block every owner's send path.
  -- This function changes pipeline and claim rows for p_owner only.
  if p_owner is null or p_type not in ('hard', 'cooldown') then
    raise exception 'INVALID_SUPPRESSION';
  end if;
  if p_type = 'cooldown' and p_until is null then
    raise exception 'COOLDOWN_UNTIL_REQUIRED';
  end if;
  if p_type = 'cooldown' and p_until = 'infinity'::timestamptz then
    raise exception 'COOLDOWN_UNTIL_INVALID';
  end if;
  if p_type = 'cooldown' and p_until <= clock_timestamp() then
    raise exception 'COOLDOWN_UNTIL_PAST';
  end if;
  perform public.business_lock_target(p_target);
  stamp := clock_timestamp();
  if p_type = 'cooldown' and p_until <= stamp then
    raise exception 'COOLDOWN_UNTIL_PAST';
  end if;
  if not exists (
    select 1 from public.business_pipeline
    where user_id = p_owner and target_id = p_target
  ) then
    raise exception 'TARGET_NOT_CONFIRMED';
  end if;

  select * into existing
  from public.business_suppressions
  where target_id = p_target
  for update;

  if found and existing.suppressed_until is null then
    insert into public.business_events (user_id, target_id, event_type, channel, meta, created_at)
    values (
      p_owner,
      p_target,
      'stop',
      'note',
      jsonb_build_object('history', true, 'requestedType', p_type, 'requestedReason', requested),
      stamp
    );
    update public.business_pipeline
      set status = 'SUPPRESSED',
          updated_at = stamp
    where user_id = p_owner
      and target_id = p_target;
    delete from public.business_claims
    where target_id = p_target
      and claimed_by = p_owner;
    get diagnostics removed = row_count;
    return jsonb_build_object(
      'ok', true,
      'preserved', true,
      'status', 'SUPPRESSED',
      'type', 'hard',
      'reason', existing.reason,
      'suppressedAt', existing.suppressed_at,
      'suppressedUntil', null,
      'claimRemoved', removed = 1,
      'requestedReason', requested
    );
  end if;

  stored_reason := requested;
  if found then
    update public.business_suppressions
      set type = p_type,
          reason = case when p_type = 'hard' then stored_reason else stored_reason end,
          suppressed_at = stamp,
          suppressed_until = case when p_type = 'hard' then null else p_until end
    where target_id = p_target;
  else
    insert into public.business_suppressions (target_id, type, reason, suppressed_at, suppressed_until)
    values (
      p_target,
      p_type,
      stored_reason,
      stamp,
      case when p_type = 'hard' then null else p_until end
    );
  end if;
  update public.business_pipeline
    set status = case when p_type = 'hard' then 'SUPPRESSED' else 'COOLDOWN' end,
        updated_at = stamp
  where user_id = p_owner
    and target_id = p_target;
  delete from public.business_claims
  where target_id = p_target
    and claimed_by = p_owner;
  get diagnostics removed = row_count;
  return jsonb_build_object(
    'ok', true,
    'preserved', false,
    'status', case when p_type = 'hard' then 'SUPPRESSED' else 'COOLDOWN' end,
    'type', p_type,
    'reason', stored_reason,
    'suppressedAt', stamp,
    'suppressedUntil', case when p_type = 'hard' then null else p_until end,
    'claimRemoved', removed = 1,
    'requestedReason', requested
  );
end;
$$;

create or replace function public.business_claim_finish(p_owner uuid, p_target uuid, p_strategy text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  stamp timestamptz;
  other_owner uuid;
  mode text := 'created';
  strategy text := btrim(coalesce(p_strategy, ''));
begin
  if p_owner is null then
    raise exception 'OWNER_MISMATCH';
  end if;
  if strategy = '' then
    raise exception 'STRATEGY_REQUIRED';
  end if;
  perform public.business_lock_target(p_target);
  stamp := clock_timestamp();
  if exists (
    select 1 from public.business_suppressions
    where target_id = p_target
      and (suppressed_until is null or suppressed_until > stamp)
  ) then
    return jsonb_build_object('ok', false, 'error', 'TARGET_SUPPRESSED');
  end if;
  select claimed_by into other_owner
  from public.business_claims
  where target_id = p_target
  for update;
  if other_owner is not null and other_owner <> p_owner then
    return jsonb_build_object('ok', false, 'error', 'CLAIMED_BY_OTHER');
  end if;
  if other_owner = p_owner then
    mode := 'existing';
    update public.business_claims
      set last_activity_at = stamp
    where target_id = p_target
      and claimed_by = p_owner;
  else
    insert into public.business_claims (target_id, claimed_by, claimed_at, last_activity_at)
    values (p_target, p_owner, stamp, stamp);
  end if;
  update public.business_pipeline
    set status = 'CLAIMED',
        contact_strategy = strategy,
        updated_at = stamp
  where user_id = p_owner
    and target_id = p_target;
  if not found then
    insert into public.business_pipeline (id, user_id, target_id, status, contact_strategy, updated_at)
    values (gen_random_uuid(), p_owner, p_target, 'CLAIMED', strategy, stamp);
  end if;
  return jsonb_build_object('ok', true, 'claimMode', mode, 'status', 'CLAIMED', 'contactStrategy', strategy);
end;
$$;

create or replace function public.business_claim_read(p_owner uuid, p_target uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  stored public.business_pipeline%rowtype;
begin
  if p_owner is null or p_target is null then
    return jsonb_build_object('found', false);
  end if;
  select * into stored
  from public.business_pipeline as pipeline
  where pipeline.user_id = p_owner
    and pipeline.target_id = p_target
  order by pipeline.updated_at desc nulls last
  limit 1;
  if not found then
    return jsonb_build_object('found', false);
  end if;
  return jsonb_build_object(
    'found', true,
    'status', stored.status,
    'contactStrategy', stored.contact_strategy,
    'score', stored.score,
    'why', stored.why,
    'scoreIsSqlNull', stored.score is null,
    'whyIsSqlNull', stored.why is null,
    'whyIsJsonNull', stored.why = 'null'::jsonb
  );
end;
$$;


create view public.contact_release_stranded as
select user_id, channel, action, state, source_type, source_record_id, updated_at
from public.contact_send_reservations
where state in ('reserved', 'unclear');

create view public.contact_release_abandoned as
select user_id, channel, action, state, attempt_id, attempt_deadline
from public.contact_send_reservations
where state = 'delivering'
  and attempt_deadline is not null
  and attempt_deadline < now();

create unique index business_once_per_attempt
  on public.business_events (user_id, (meta->>'attemptId'))
  where event_type = 'sent'
    and channel = 'email'
    and nullif(btrim(meta->>'attemptId'), '') is not null;

create unique index business_once_per_receipt
  on public.business_events (user_id, (meta->>'inboxId'), (meta->>'providerMessageId'))
  where event_type = 'sent'
    and channel = 'email'
    and nullif(btrim(meta->>'inboxId'), '') is not null
    and nullif(btrim(meta->>'providerMessageId'), '') is not null;

create or replace function public.contact_release_keep_recipient_stop(
  owner uuid,
  email text,
  source_kind text,
  source_record text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  recipient text := public.contact_release_normalize_email(email);
  bound text;
  source_key text;
begin
  if owner is null then
    return;
  end if;
  if current_setting('role', true) = 'authenticated' then
    if nullif(current_setting('request.jwt.claim.sub', true), '')::uuid is distinct from owner then
      raise exception 'OWNER_MISMATCH' using errcode = 'P0001';
    end if;
  end if;
  if nullif(source_kind, '') is not null and nullif(source_record, '') is not null then
    source_key := 'source:' || source_kind || ':' || source_record;
    insert into public.contact_recipient_stops (user_id, channel, recipient_identity, source_type, source_record_id)
    values (owner, 'email', source_key, source_kind, source_record)
    on conflict (user_id, channel, recipient_identity) do nothing;
    select bindings.recipient_identity into bound
    from public.contact_address_bindings as bindings
    where bindings.user_id = owner
      and bindings.source_type = source_kind
      and bindings.source_record_id = source_record
      and bindings.channel = 'email'
      and bindings.confirmed_by = 'server';
    if bound is not null then
      insert into public.contact_recipient_stops (user_id, channel, recipient_identity, source_type, source_record_id)
      values (owner, 'email', bound, source_kind, source_record)
      on conflict (user_id, channel, recipient_identity) do nothing;
    end if;
  end if;
  if recipient is null then
    return;
  end if;
  insert into public.contact_recipient_stops (user_id, channel, recipient_identity, source_type, source_record_id)
  values (owner, 'email', recipient, nullif(source_kind, ''), nullif(source_record, ''))
  on conflict (user_id, channel, recipient_identity) do nothing;
end;
$$;

create or replace function public.contact_release_guard_event()
returns trigger
language plpgsql
as $$
declare
  reserved boolean;
begin
  if current_user = 'release_definer' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.event_type = 'sent' and old.channel = 'email'
       or old.event_type in ('stop', 'no', 'bounce', 'reply')
       or nullif(btrim(coalesce(old.meta->>'attemptId', '')), '') is not null
       or nullif(btrim(coalesce(old.meta->>'inboxId', '')), '') is not null
       or nullif(btrim(coalesce(old.meta->>'providerMessageId', '')), '') is not null then
      raise exception 'SERVER_WRITE_REQUIRED' using errcode = 'P0001';
    end if;
    return old;
  end if;
  reserved := nullif(btrim(coalesce(new.meta->>'attemptId', '')), '') is not null
    or nullif(btrim(coalesce(new.meta->>'inboxId', '')), '') is not null
    or nullif(btrim(coalesce(new.meta->>'providerMessageId', '')), '') is not null
    or nullif(btrim(coalesce(new.meta->>'providerThreadId', '')), '') is not null;
  if tg_op = 'INSERT' then
    if reserved
       or (new.event_type = 'sent' and new.channel = 'email')
       or new.event_type in ('stop', 'no', 'bounce', 'reply') then
      if not (new.channel = 'dm' and new.event_type in ('dm', 'note') and not reserved) then
        raise exception 'SERVER_WRITE_REQUIRED' using errcode = 'P0001';
      end if;
    end if;
    return new;
  end if;
  if old.event_type = 'sent' and old.channel = 'email'
     or old.event_type in ('stop', 'no', 'bounce', 'reply')
     or nullif(btrim(coalesce(old.meta->>'attemptId', '')), '') is not null
     or nullif(btrim(coalesce(old.meta->>'inboxId', '')), '') is not null
     or nullif(btrim(coalesce(old.meta->>'providerMessageId', '')), '') is not null
     or new.event_type is distinct from old.event_type
     or new.channel is distinct from old.channel
     or new.target_id is distinct from old.target_id
     or new.user_id is distinct from old.user_id
     or new.meta->>'recipient' is distinct from old.meta->>'recipient'
     or new.meta->>'providerThreadId' is distinct from old.meta->>'providerThreadId'
     or new.meta->>'attemptId' is distinct from old.meta->>'attemptId'
     or new.meta->>'inboxId' is distinct from old.meta->>'inboxId'
     or new.meta->>'providerMessageId' is distinct from old.meta->>'providerMessageId'
     or reserved then
    raise exception 'SERVER_WRITE_REQUIRED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger contact_release_guard_event
  before insert or update or delete on public.business_events
  for each row execute function public.contact_release_guard_event();

create or replace function public.contact_release_guard_suppression()
returns trigger
language plpgsql
as $$
begin
  if current_user = 'release_definer' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  raise exception 'SERVER_WRITE_REQUIRED' using errcode = 'P0001';
end;
$$;

create trigger contact_release_guard_suppression
  before insert or update or delete on public.business_suppressions
  for each row execute function public.contact_release_guard_suppression();

create or replace function public.contact_release_guard_item()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if public.contact_release_item_stopped(old.do_not_contact, old.status, old.do_not_contact_reason) then
      perform public.contact_release_keep_recipient_stop(old.user_id, old.email, old.source_type, old.source_record_id);
    end if;
    return old;
  end if;
  if current_user = 'release_definer' then
    return new;
  end if;
  if public.contact_release_item_stopped(old.do_not_contact, old.status, old.do_not_contact_reason)
     and (
       new.source_type is distinct from old.source_type
       or new.source_record_id is distinct from old.source_record_id
       or new.email is distinct from old.email
     ) then
    perform public.contact_release_keep_recipient_stop(old.user_id, old.email, old.source_type, old.source_record_id);
  end if;
  if public.contact_release_item_stopped(old.do_not_contact, old.status, old.do_not_contact_reason) and (
    (coalesce(old.do_not_contact, false) and coalesce(new.do_not_contact, false) is distinct from true)
    or (
      lower(btrim(coalesce(old.status, ''))) = 'stop_contact'
      and lower(btrim(coalesce(new.status, ''))) is distinct from 'stop_contact'
    )
    or (
      length(btrim(coalesce(old.do_not_contact_reason, ''))) > 0
      and length(btrim(coalesce(new.do_not_contact_reason, ''))) = 0
    )
  ) then
    raise exception 'STOP_HAS_PRIORITY' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger contact_release_guard_item
  before update or delete on public.contact_manager_items
  for each row execute function public.contact_release_guard_item();

create or replace function public.contact_release_guard_release()
returns trigger
language plpgsql
as $$
begin
  if current_user = 'release_definer' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  raise exception 'SERVER_WRITE_REQUIRED' using errcode = 'P0001';
end;
$$;

create trigger contact_release_guard_stops
  before insert or update or delete on public.contact_recipient_stops
  for each row execute function public.contact_release_guard_release();

create trigger contact_release_guard_requests
  before insert or update or delete on public.contact_verified_requests
  for each row execute function public.contact_release_guard_release();

create trigger contact_release_guard_bindings
  before insert or update or delete on public.contact_address_bindings
  for each row execute function public.contact_release_guard_release();

create trigger contact_release_guard_permissions
  before insert or update or delete on public.contact_permitted_actions
  for each row execute function public.contact_release_guard_release();

create trigger contact_release_guard_reservations
  before insert or update or delete on public.contact_send_reservations
  for each row execute function public.contact_release_guard_release();

do $$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.contact_release_normalize_email(text)'::regprocedure,
    'public.contact_release_item_stopped(boolean,text,text)'::regprocedure,
    'public.contact_release_row_open(boolean,text,text)'::regprocedure,
    'public.contact_release_business_block(uuid,text)'::regprocedure,
    'public.contact_release_stop_active(uuid,text,text,text)'::regprocedure,
    'public.contact_release_decide(jsonb,boolean)'::regprocedure,
    'public.contact_release_claim_batch(jsonb)'::regprocedure,
    'public.contact_release_handoff(jsonb)'::regprocedure,
    'public.contact_release_finish(jsonb)'::regprocedure,
    'public.contact_release_record_request(jsonb)'::regprocedure,
    'public.contact_release_read_request(jsonb)'::regprocedure,
    'public.contact_release_confirmed_recipient(jsonb)'::regprocedure,
    'public.contact_release_record_stop(jsonb)'::regprocedure,
    'public.contact_release_forget_request(jsonb)'::regprocedure,
    'public.contact_release_reconcile_receipt(jsonb)'::regprocedure,
    'public.contact_release_verified_count(jsonb)'::regprocedure,
    'public.contact_release_resolve_stranded(jsonb)'::regprocedure,
    'public.business_lock_target(uuid)'::regprocedure,
    'public.business_event_write(uuid,uuid,text,text,jsonb)'::regprocedure,
    'public.business_suppress_apply(uuid,uuid,text,text,timestamptz)'::regprocedure,
    'public.business_claim_finish(uuid,uuid,text)'::regprocedure,
    'public.business_claim_read(uuid,uuid)'::regprocedure,
    'public.contact_release_keep_recipient_stop(uuid,text,text,text)'::regprocedure,
    'public.contact_release_guard_event()'::regprocedure,
    'public.contact_release_guard_suppression()'::regprocedure,
    'public.contact_release_guard_item()'::regprocedure,
    'public.contact_release_guard_release()'::regprocedure
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    execute format('alter function %s owner to release_definer', fn);
    execute format('grant execute on function %s to release_definer', fn);
  end loop;
end $$;

grant execute on function public.contact_release_decide(jsonb, boolean) to service_role;
grant execute on function public.contact_release_claim_batch(jsonb) to service_role;
grant execute on function public.contact_release_handoff(jsonb) to service_role;
grant execute on function public.contact_release_finish(jsonb) to service_role;
grant execute on function public.contact_release_record_request(jsonb) to service_role;
grant execute on function public.contact_release_read_request(jsonb) to service_role;
grant execute on function public.contact_release_confirmed_recipient(jsonb) to service_role;
grant execute on function public.contact_release_record_stop(jsonb) to service_role;
grant execute on function public.contact_release_forget_request(jsonb) to service_role;
grant execute on function public.contact_release_verified_count(jsonb) to service_role;
grant execute on function public.contact_release_resolve_stranded(jsonb) to service_role;
grant execute on function public.contact_release_reconcile_receipt(jsonb) to service_role;
grant execute on function public.business_event_write(uuid, uuid, text, text, jsonb) to service_role;
grant execute on function public.business_suppress_apply(uuid, uuid, text, text, timestamptz) to service_role;
grant execute on function public.business_claim_finish(uuid, uuid, text) to service_role;
grant execute on function public.business_claim_read(uuid, uuid) to service_role;
grant execute on function public.contact_release_keep_recipient_stop(uuid, text, text, text) to service_role, authenticated;
grant execute on function public.contact_release_item_stopped(boolean, text, text) to service_role, authenticated;

revoke all on function public.business_lock_target(uuid) from public, anon, authenticated, service_role;
grant execute on function public.business_lock_target(uuid) to release_definer;

alter table public.contact_recipient_stops owner to release_definer;
alter table public.contact_verified_requests owner to release_definer;
alter table public.contact_address_bindings owner to release_definer;
alter table public.contact_permitted_actions owner to release_definer;
alter table public.contact_send_reservations owner to release_definer;
alter view public.contact_release_stranded owner to release_definer;
alter view public.contact_release_abandoned owner to release_definer;

revoke all on table public.contact_recipient_stops from public, anon, authenticated, service_role;
revoke all on table public.contact_verified_requests from public, anon, authenticated, service_role;
revoke all on table public.contact_address_bindings from public, anon, authenticated, service_role;
revoke all on table public.contact_permitted_actions from public, anon, authenticated, service_role;
revoke all on table public.contact_send_reservations from public, anon, authenticated, service_role;
revoke all on table public.contact_release_stranded from public, anon, authenticated, service_role;
revoke all on table public.contact_release_abandoned from public, anon, authenticated, service_role;
grant select on table public.contact_release_stranded to service_role;
grant select on table public.contact_release_abandoned to service_role;

grant select, insert, update, delete on public.business_targets to release_definer;
grant select, insert, update, delete on public.business_suppressions to release_definer;
grant select, insert, update, delete on public.business_pipeline to release_definer;
grant select, insert, update, delete on public.business_claims to release_definer;
grant select, insert, update, delete on public.business_events to release_definer;
grant select, insert, update, delete on public.contact_manager_items to release_definer;

alter table public.contact_recipient_stops enable row level security;
alter table public.contact_verified_requests enable row level security;
alter table public.contact_address_bindings enable row level security;
alter table public.contact_permitted_actions enable row level security;
alter table public.contact_send_reservations enable row level security;
alter table public.contact_recipient_stops force row level security;
alter table public.contact_verified_requests force row level security;
alter table public.contact_address_bindings force row level security;
alter table public.contact_permitted_actions force row level security;
alter table public.contact_send_reservations force row level security;

drop table public.contact_release_draft_guard;
commit;
