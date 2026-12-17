-- Review SQL for one contact reply. This is not a migration.
-- Run it only on an empty temporary PostgreSQL database with synthetic rows.
-- Do not apply it to Supabase, a shared database, or any database whose host
-- is not the temporary server started for this review.
--
-- A stop is per owner, channel, and normalized recipient. A new source id,
-- a reimport, or the other send route does not open a stopped recipient.
-- A send right is separate. QR uses the verified request id. A first business
-- email uses the recipient. source_record_id is stored for traceability and
-- is not part of either primary key.
--
-- Direct browser roles cannot read or write these tables. Existing
-- contact_manager_items rows are not deleted, including duplicates. The stop
-- scan reads every row for that owner and recipient.
--
-- Rollback of the send right, without losing stops:
--   drop the send, request, binding, and permission tables and their functions;
--   keep contact_recipient_stops;
--   keep contact_manager_items.do_not_contact, status, and do_not_contact_reason.
-- A stranded reservation stays reserved or unclear. Inspect
-- contact_release_stranded. It has no recipient address. Do not call Gmail
-- while the state is reserved, delivering, or unclear.
-- contact_release_handoff moves reserved to delivering only once, after it
-- rechecks the stop, archive, binding, and right. delivering is in progress
-- and contact_release_resolve_stranded cannot change it.
-- contact_release_resolve_stranded can record sent or stopped for reserved or
-- unclear after the outcome is known elsewhere. It cannot set the row back to
-- reserved and it does not send.

create table if not exists public.contact_manager_items (
  id uuid primary key,
  user_id uuid not null,
  source_type text,
  source_record_id text,
  email text,
  do_not_contact boolean,
  status text,
  do_not_contact_reason text,
  is_archived boolean
);

create index if not exists contact_manager_items_owner_email_idx
  on public.contact_manager_items (user_id, email);

create table if not exists public.business_pipeline (
  id uuid primary key,
  user_id uuid not null,
  target_id text,
  status text
);

create table if not exists public.business_suppressions (
  target_id text not null,
  type text,
  reason text,
  suppressed_until timestamptz
);

create table if not exists public.contact_recipient_stops (
  user_id uuid not null,
  channel text not null,
  recipient_identity text not null,
  source_type text,
  source_record_id text,
  recorded_at timestamptz not null default now(),
  primary key (user_id, channel, recipient_identity),
  constraint contact_recipient_stops_channel check (channel = 'email')
);

create table if not exists public.contact_verified_requests (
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

create index if not exists contact_verified_requests_source_idx
  on public.contact_verified_requests (user_id, source_record_id);

create table if not exists public.contact_address_bindings (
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

create table if not exists public.contact_permitted_actions (
  user_id uuid not null,
  channel text not null,
  recipient_identity text not null,
  action text not null,
  primary key (user_id, channel, recipient_identity, action),
  constraint contact_permitted_actions_channel check (channel = 'email'),
  constraint contact_permitted_actions_action check (action = 'first_outreach')
);

create table if not exists public.contact_send_reservations (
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
  updated_at timestamptz not null default now(),
  primary key (user_id, channel, action, right_key),
  constraint contact_send_reservations_channel check (channel = 'email'),
  constraint contact_send_reservations_action check (action in ('explicit_request_one_reply', 'first_outreach')),
  constraint contact_send_reservations_state check (state in ('reserved', 'delivering', 'sent', 'unclear', 'stopped'))
);

create index if not exists contact_send_reservations_stranded_idx
  on public.contact_send_reservations (user_id, state);

create or replace function public.contact_release_normalize_email(value text)
returns text
language sql
immutable
as $$
  select nullif(lower(btrim(coalesce(value, ''))), '');
$$;

drop function if exists public.contact_release_stop_active(uuid, text);
drop function if exists public.contact_release_stop_active(uuid, text, text);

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
as $$
declare
  target text;
begin
  if actor is null or source_record is null or btrim(source_record) = '' then
    return 'TARGET_NOT_CONFIRMED';
  end if;
  select pipeline.target_id into target
  from public.business_pipeline as pipeline
  where pipeline.user_id = actor
    and pipeline.id::text = source_record;
  if target is null or btrim(target) = '' then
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

  if chosen_action = 'first_outreach' and public.contact_release_business_block(actor, source_record) is not null then
    update public.contact_send_reservations
      set state = 'stopped', updated_at = now()
    where user_id = actor
      and channel = 'email'
      and action = chosen_action
      and right_key = payload->>'right_key'
      and state = 'reserved';
    return jsonb_build_object(
      'ok', false,
      'proceed', false,
      'reason', public.contact_release_business_block(actor, source_record)
    );
  end if;

  attempt := gen_random_uuid();
  update public.contact_send_reservations
    set state = 'delivering',
        attempt_id = attempt,
        attempt_deadline = now() + interval '2 minutes',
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

  select reservations.state, reservations.provider_message_id
    into current_state, stored_message
  from public.contact_send_reservations as reservations
  where reservations.user_id = actor
    and reservations.channel = 'email'
    and reservations.action = payload->>'action'
    and reservations.right_key = payload->>'right_key'
    and reservations.attempt_id = attempt;
  if current_state = 'sent' and next_state = 'sent' then
    if stored_message is not null
       and nullif(payload->>'provider_message_id', '') is not null
       and stored_message is distinct from nullif(payload->>'provider_message_id', '') then
      return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
    end if;
    return jsonb_build_object('ok', true, 'finished', true, 'state', 'sent');
  end if;
  if current_state is distinct from 'delivering' then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;

  update public.contact_send_reservations
    set state = next_state,
        provider_message_id = nullif(payload->>'provider_message_id', ''),
        provider_thread_id = nullif(payload->>'provider_thread_id', ''),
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
  updated_count integer;
begin
  begin
    actor := (payload->>'actor_id')::uuid;
    attempt := (payload->>'attempt_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end;
  if attempt is null or btrim(coalesce(payload->>'provider_message_id', '')) = '' then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;
  select reservations.state, reservations.provider_message_id
    into current_state, stored_message
  from public.contact_send_reservations as reservations
  where reservations.user_id = actor
    and reservations.channel = 'email'
    and reservations.action = payload->>'action'
    and reservations.right_key = payload->>'right_key'
    and reservations.attempt_id = attempt
  for update;
  if current_state = 'sent' then
    if stored_message is not null and stored_message is distinct from payload->>'provider_message_id' then
      return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
    end if;
    return jsonb_build_object('ok', true, 'finished', true, 'state', 'sent');
  end if;
  if current_state is distinct from 'delivering' then
    return jsonb_build_object('ok', false, 'finished', false, 'reason', 'DELIVERY_UNRESOLVED');
  end if;
  update public.contact_send_reservations
    set state = 'sent',
        provider_message_id = payload->>'provider_message_id',
        provider_thread_id = nullif(payload->>'provider_thread_id', ''),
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
    and not public.contact_release_stop_active(actor, requests.recipient_identity, requests.source_record_id)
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

create or replace view public.contact_release_stranded as
select user_id, channel, action, state, source_type, source_record_id, updated_at
from public.contact_send_reservations
where state in ('reserved', 'unclear');

create or replace view public.contact_release_abandoned as
select user_id, channel, action, state, attempt_id, attempt_deadline
from public.contact_send_reservations
where state = 'delivering'
  and attempt_deadline is not null
  and attempt_deadline < now();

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

revoke all on table public.contact_manager_items from public, anon, authenticated;
revoke all on table public.contact_recipient_stops from public, anon, authenticated;
revoke all on table public.contact_verified_requests from public, anon, authenticated;
revoke all on table public.contact_address_bindings from public, anon, authenticated;
revoke all on table public.contact_permitted_actions from public, anon, authenticated;
revoke all on table public.contact_send_reservations from public, anon, authenticated;
revoke all on table public.contact_release_stranded from public, anon, authenticated;
revoke all on table public.contact_release_abandoned from public, anon, authenticated;

revoke all on function public.contact_release_normalize_email(text) from public, anon, authenticated;
revoke all on function public.contact_release_item_stopped(boolean, text, text) from public, anon, authenticated;
revoke all on function public.contact_release_stop_active(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.contact_release_read_request(jsonb) from public, anon, authenticated;
revoke all on function public.contact_release_reconcile_receipt(jsonb) from public, anon, authenticated;
revoke all on function public.contact_release_row_open(boolean, text, text) from public, anon, authenticated;
revoke all on function public.contact_release_business_block(uuid, text) from public, anon, authenticated;
revoke all on function public.contact_release_decide(jsonb, boolean) from public, anon, authenticated;
revoke all on function public.contact_release_claim_batch(jsonb) from public, anon, authenticated;
revoke all on function public.contact_release_handoff(jsonb) from public, anon, authenticated;
revoke all on function public.contact_release_finish(jsonb) from public, anon, authenticated;
revoke all on function public.contact_release_record_request(jsonb) from public, anon, authenticated;
revoke all on function public.contact_release_confirmed_recipient(jsonb) from public, anon, authenticated;
revoke all on function public.contact_release_record_stop(jsonb) from public, anon, authenticated;
revoke all on function public.contact_release_forget_request(jsonb) from public, anon, authenticated;
revoke all on function public.contact_release_verified_count(jsonb) from public, anon, authenticated;
revoke all on function public.contact_release_resolve_stranded(jsonb) from public, anon, authenticated;

grant select, insert, update on table public.contact_manager_items to service_role;
grant select, insert, update on table public.contact_recipient_stops to service_role;
grant select, insert on table public.contact_verified_requests to service_role;
grant select, insert on table public.contact_address_bindings to service_role;
grant select, insert on table public.contact_permitted_actions to service_role;
grant select, insert, update on table public.contact_send_reservations to service_role;
grant select on table public.contact_release_stranded to service_role;
grant select on table public.contact_release_abandoned to service_role;

grant execute on function public.contact_release_decide(jsonb, boolean) to service_role;
grant execute on function public.contact_release_claim_batch(jsonb) to service_role;
grant execute on function public.contact_release_handoff(jsonb) to service_role;
grant execute on function public.contact_release_finish(jsonb) to service_role;
grant execute on function public.contact_release_record_request(jsonb) to service_role;
grant execute on function public.contact_release_confirmed_recipient(jsonb) to service_role;
grant execute on function public.contact_release_record_stop(jsonb) to service_role;
grant execute on function public.contact_release_forget_request(jsonb) to service_role;
grant execute on function public.contact_release_verified_count(jsonb) to service_role;
grant execute on function public.contact_release_resolve_stranded(jsonb) to service_role;
grant execute on function public.contact_release_stop_active(uuid, text, text, text) to service_role;
grant execute on function public.contact_release_read_request(jsonb) to service_role;
grant execute on function public.contact_release_reconcile_receipt(jsonb) to service_role;
grant execute on function public.contact_release_row_open(boolean, text, text) to service_role;
grant execute on function public.contact_release_business_block(uuid, text) to service_role;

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
