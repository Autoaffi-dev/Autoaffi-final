-- Manual review only. Overlay the exact helper installed by the 1C draft.
-- Preserve the trigger caller's EXECUTE grant, signature and definer.
begin;
do $$
begin
  if (select proowner from pg_proc
      where oid='public.contact_release_keep_recipient_stop(uuid,text,text,text)'::regprocedure)
      is distinct from 'release_definer'::regrole::oid then
    raise exception 'WRONG_HELPER_OWNER';
  end if;
end $$;
grant usage on schema auth to release_definer;
grant execute on function auth.uid() to release_definer;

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
  single_sub uuid;
  json_sub uuid;
  verified uuid;
begin
  if current_setting('role', true) = 'authenticated' then
    begin
      single_sub := nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
      json_sub := (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid;
      verified := auth.uid();
    exception when invalid_text_representation then
      raise exception 'OWNER_MISMATCH' using errcode = 'P0001';
    end;
    if verified is null or verified is distinct from owner
       or coalesce(single_sub,json_sub) is distinct from verified
       or (json_sub is not null and json_sub is distinct from verified) then
      raise exception 'OWNER_MISMATCH' using errcode = 'P0001';
    end if;
  end if;
  if owner is null then return; end if;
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
commit;
