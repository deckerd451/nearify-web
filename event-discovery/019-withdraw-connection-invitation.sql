-- Allow the sender to withdraw an unaccepted connection invitation.
-- Reuses the existing ignored state; no new relationship status is introduced.
begin;
create or replace function public.web_contact_action(p_other uuid,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_me uuid:=public.current_profile_id(); v_state jsonb;
begin
 if v_me is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if v_me=p_other or not exists(select 1 from public.profiles where id=p_other) then raise exception 'Invalid person'; end if;
 perform pg_advisory_xact_lock(hashtextextended(least(v_me,p_other)::text||greatest(v_me,p_other)::text,0));
 v_state:=public.web_followup_state(p_other);
 if p_action='unblock' then
  update public.connections set status='ignored',updated_at=now() where requester_profile_id=v_me and addressee_profile_id=p_other and status='blocked';
  return public.web_followup_state(p_other);
 end if;
 if v_state->>'status'='blocked' then raise exception 'Contact exchange unavailable' using errcode='42501'; end if;
 if p_action='request' then
  if v_state->>'status' not in ('accepted','pending','incoming') then
   if exists(select 1 from public.connections where requester_profile_id=v_me and addressee_profile_id=p_other) then
    update public.connections set status='pending',updated_at=now()
    where id=(select id from public.connections where requester_profile_id=v_me and addressee_profile_id=p_other order by updated_at desc nulls last,id limit 1);
   else
    insert into public.connections(requester_profile_id,addressee_profile_id,event_id,status) values(v_me,p_other,null,'pending');
   end if;
  end if;
 elsif p_action='withdraw' then
  update public.connections set status='ignored',updated_at=now()
  where requester_profile_id=v_me and addressee_profile_id=p_other and status='pending';
 elsif p_action in ('approve','ignore') then
  update public.connections set status=case when p_action='approve' then 'accepted' else 'ignored' end,updated_at=now()
  where requester_profile_id=p_other and addressee_profile_id=v_me and status='pending';
 elsif p_action='block' then
  update public.connections set status='blocked',updated_at=now()
  where requester_profile_id=v_me and addressee_profile_id=p_other;
  if not found then insert into public.connections(requester_profile_id,addressee_profile_id,event_id,status) values(v_me,p_other,null,'blocked'); end if;
 else raise exception 'Invalid action'; end if;
 return public.web_followup_state(p_other);
end; $$;
notify pgrst,'reload schema';
commit;
