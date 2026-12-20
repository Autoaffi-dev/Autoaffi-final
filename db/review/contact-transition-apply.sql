-- Manual review only. Phase B follows contact-transition-receive and the
-- exact reviewed 1C production draft. No activation of mail or permission.
begin;
grant usage on schema contact_transition to release_definer;
grant select on all tables in schema contact_transition to release_definer;
grant update (applied_result) on contact_transition.receipts to release_definer;
grant select (target_id) on public.business_wins to release_definer;

-- Drain with the original user_id, target_id and receipt_id, oldest first.
-- A lost HTTP acknowledgement repeats this read, never the history write.
create function public.business_stop_apply(p_owner uuid, p_target uuid, p_receipt uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  receipt contact_transition.receipts%rowtype;
  result jsonb;
begin
  perform public.business_lock_target(p_target);
  perform 1 from public.business_pipeline where target_id=p_target and user_id=p_owner for update;
  if not found then raise exception 'TARGET_NOT_CONFIRMED'; end if;
  select * into strict receipt from contact_transition.receipts
    where receipt_id=p_receipt and user_id=p_owner and target_id=p_target for update;
  if (select inventory_verified and apply_ready from contact_transition.control) is not true
     or exists(select 1 from contact_transition.unresolved where target_id=p_target) then
    raise exception 'STOP_RECONCILIATION_REQUIRED';
  end if;
  result := receipt.applied_result;
  if result is null then
    if exists (select 1 from contact_transition.receipts r
      where r.target_id=p_target and r.applied_result is null
        and (r.received_at,r.receipt_id)<(receipt.received_at,p_receipt)) then
      raise exception 'EARLIER_STOP_PENDING';
    end if;
    result := public.business_suppress_apply(p_owner,p_target,'hard',receipt.requested_reason,null);
    if result->>'status' is distinct from 'SUPPRESSED'
       or result->'ok' is distinct from 'true'::jsonb
       or jsonb_typeof(result->'claimRemoved') is distinct from 'boolean' then
      raise exception 'STOP_NOT_APPLIED';
    end if;
    -- The shared procedure already appends history for a preserved row.
    if result->'preserved' = 'false'::jsonb then
      insert into public.business_events(user_id,target_id,event_type,channel,meta)
        values(p_owner,p_target,'stop','note',jsonb_build_object('stopReceiptId',p_receipt,
          'requestedReason',receipt.requested_reason,'receivedAt',receipt.received_at));
    end if;
    result := result || jsonb_build_object('receiptId',p_receipt,'targetId',p_target,
      'ownerId',p_owner,'state','applied');
    update contact_transition.receipts set applied_result=result where receipt_id=p_receipt;
  end if;
  if not exists (select 1 from public.business_suppressions s where s.target_id=p_target
    and s.suppressed_until is null and s.reason is not distinct from (result->>'reason')
    and s.suppressed_at is not distinct from (result->>'suppressedAt')::timestamptz) then
    raise exception 'STOP_RECONCILIATION_REQUIRED';
  end if;
  return result;
end $$;

-- A missing control row, a lost stop or a single queued request closes both paths.
create function public.contact_transition_send_ready()
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  select exists(select 1 from contact_transition.control
                 where inventory_verified and apply_ready and send_enabled)
    and not exists(select 1 from contact_transition.unresolved)
    and not exists(select 1 from contact_transition.receipts r
      where r.applied_result is null or not exists(
        select 1 from public.business_suppressions s where s.target_id=r.target_id
          and s.suppressed_until is null
          and s.reason is not distinct from (r.applied_result->>'reason')
          and s.suppressed_at is not distinct from (r.applied_result->>'suppressedAt')::timestamptz));
$$;

-- Recheck the snapshot AFTER waiting for the same target lock as the event
-- and claim writers. A claim update also serializes on its own row.
create function public.business_cooldown_if_idle(
  p_owner uuid, p_target uuid, p_activity timestamptz, p_cutoff timestamptz, p_until timestamptz
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  claim public.business_claims%rowtype;
  result jsonb;
  skipped text;
begin
  perform public.business_lock_target(p_target);
  select * into claim from public.business_claims where target_id=p_target for update;
  if not found or p_owner is null or claim.claimed_by is distinct from p_owner
     or p_activity is null or claim.last_activity_at is distinct from p_activity
     or p_cutoff is null or p_activity > p_cutoff or p_activity > clock_timestamp()
     or not exists (select 1 from public.business_pipeline where target_id=p_target and user_id=p_owner for update) then
    skipped := 'claim_changed';
  elsif exists(select 1 from public.business_events where target_id=p_target and event_type='reply') then
    skipped := 'has_reply';
  elsif exists(select 1 from public.business_wins where target_id=p_target) then
    skipped := 'already_won';
  elsif exists(select 1 from public.business_suppressions where target_id=p_target
                  and (suppressed_until is null or suppressed_until>clock_timestamp()))
     or exists(select 1 from contact_transition.unresolved where target_id=p_target)
     or exists(select 1 from contact_transition.receipts where target_id=p_target and applied_result is null) then
    skipped := 'already_suppressed';
  end if;
  if skipped is not null then
    return jsonb_build_object('ok',true,'applied',false,'reason',skipped);
  end if;
  result := public.business_suppress_apply(p_owner,p_target,'cooldown','no_reply_45d',p_until);
  if result->'preserved'='true'::jsonb then
    return jsonb_build_object('ok',true,'applied',false,'reason','already_suppressed');
  end if;
  if result->>'status' is distinct from 'COOLDOWN' or result->'claimRemoved' is distinct from 'true'::jsonb
     or result->'ok' is distinct from 'true'::jsonb or result->'preserved' is distinct from 'false'::jsonb then
    raise exception 'COOLDOWN_NOT_APPLIED';
  end if;
  return jsonb_build_object('ok',true,'applied',true,'reason','inactive_no_reply');
end $$;

alter function public.business_stop_apply(uuid,uuid,uuid) owner to release_definer;
alter function public.contact_transition_send_ready() owner to release_definer;
alter function public.business_cooldown_if_idle(uuid,uuid,timestamptz,timestamptz,timestamptz) owner to release_definer;
revoke all on function public.business_stop_apply(uuid,uuid,uuid),
  public.contact_transition_send_ready(),
  public.business_cooldown_if_idle(uuid,uuid,timestamptz,timestamptz,timestamptz)
  from public, anon, authenticated;
grant execute on function public.business_stop_apply(uuid,uuid,uuid),
  public.contact_transition_send_ready(),
  public.business_cooldown_if_idle(uuid,uuid,timestamptz,timestamptz,timestamptz)
  to service_role;
update contact_transition.control set apply_ready=true;
commit;
