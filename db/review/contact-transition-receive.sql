-- Manual review only. Phase A precedes the 1C schema and the switch of writers.
-- This script cannot reconstruct a DELETE that committed before it acquired the lock.
-- Keep inventory_verified false until independent records and in-flight writes agree.
begin;
lock table public.business_suppressions in share row exclusive mode;
create schema contact_transition;
revoke all on schema contact_transition from public, anon, authenticated, service_role;
grant usage on schema contact_transition to service_role;

create table contact_transition.control (
  singleton boolean primary key default true check (singleton),
  inventory_verified boolean not null default false,
  apply_ready boolean not null default false,
  send_enabled boolean not null default false
);
insert into contact_transition.control default values;

-- Only the operator can record or clear discrepancies. Absence of evidence is
-- not evidence that a target was open. No inferred cause or timestamp.
create table contact_transition.unresolved (target_id uuid primary key);
create table contact_transition.receipts (
  user_id uuid not null,
  target_id uuid not null references public.business_targets(id),
  requested_reason text,
  received_at timestamptz not null default clock_timestamp(),
  receipt_id uuid not null unique default gen_random_uuid(),
  applied_result jsonb,
  primary key (user_id, target_id)
);
create index pending_stops on contact_transition.receipts(target_id,received_at)
  where applied_result is null;
revoke all on all tables in schema contact_transition from public, anon, authenticated, service_role;
grant select on all tables in schema contact_transition to service_role;
grant insert (user_id,target_id,requested_reason) on contact_transition.receipts to service_role;

-- Install while old addresses still exist. Fail the old two-request replacement
-- BEFORE its first commit, even if the second request would have succeeded.
create function contact_transition.keep_permanent() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if old.suppressed_until is null and (tg_op = 'DELETE' or new is distinct from old) then
    raise exception 'PERMANENT_STOP_KEPT';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function contact_transition.keep_permanent() from public, anon, authenticated, service_role;
create trigger keep_original_permanent before delete or update on public.business_suppressions
  for each row execute function contact_transition.keep_permanent();

-- One logical permanent stop per owner and company. A retry never changes
-- the first request. The API can acknowledge receipt only after this RPC commits.
create function public.business_stop_receive(p_owner uuid, p_target uuid, p_reason text)
returns jsonb language plpgsql security invoker set search_path = pg_catalog as $$
declare
  receipt contact_transition.receipts%rowtype;
  ready boolean;
  uncertain boolean;
begin
  perform 1 from public.business_targets where id=p_target for update;
  if not found then raise exception 'TARGET_NOT_CONFIRMED'; end if;
  perform 1 from public.business_pipeline where target_id=p_target and user_id=p_owner for share;
  if not found then raise exception 'TARGET_NOT_CONFIRMED'; end if;
  insert into contact_transition.receipts(user_id,target_id,requested_reason)
    values(p_owner,p_target,nullif(btrim(p_reason),''))
    on conflict (user_id,target_id) do nothing;
  select * into strict receipt from contact_transition.receipts
    where user_id=p_owner and target_id=p_target;
  select inventory_verified and apply_ready into strict ready from contact_transition.control;
  uncertain := exists(select 1 from contact_transition.unresolved where target_id=p_target);
  return jsonb_build_object('ok',true,'receiptId',receipt.receipt_id,'targetId',p_target,'ownerId',p_owner,
    'state',case when uncertain then 'unresolved' else 'received' end,
    'applyReady',ready and not uncertain);
end $$;
revoke all on function public.business_stop_receive(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.business_stop_receive(uuid,uuid,text) to service_role;
commit;
