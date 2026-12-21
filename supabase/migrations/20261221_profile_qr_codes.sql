-- ============================================================
-- NEARIFY: profile_qr_codes — short-lived profile QR codes
-- Project: unndeygygkgodmmdnlup (Nearify web)
--
-- A signed-in member's "Your Nearify QR" carries a random code, not their
-- permanent profile id:  https://nearify.org/p/<code>/
--
-- * A code works for 30 minutes, then stops resolving. A photo of the QR
--   is useless after that.
-- * Codes are 32 random hex characters (122 random bits) and say nothing
--   about the person.
-- * Only the owner can make a code (signed in). Anyone holding a live code
--   can turn it into the profile id, exactly as scanning the QR in person
--   would; that is what the code is for.
-- * At most 5 live codes per person; expired codes are deleted as new ones
--   are made.
-- * Nobody reads the table directly: no grants, row security on with no
--   policies. Only the two functions below touch it.
-- ============================================================
begin;

do $guard$ begin
  if to_regclass('public.event_attendees') is null then
    raise exception 'WRONG PROJECT: this file is for Nearify web (unndeygygkgodmmdnlup). Nothing was changed.';
  end if;
end $guard$;

create table if not exists public.profile_qr_codes (
  code        text        primary key check (code ~ '^[0-9a-f]{32}$'),
  profile_id  uuid        not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists profile_qr_codes_profile on public.profile_qr_codes (profile_id, created_at desc);
create index if not exists profile_qr_codes_expires on public.profile_qr_codes (expires_at);

alter table public.profile_qr_codes enable row level security;
revoke all on public.profile_qr_codes from public, anon, authenticated;

-- Make a new code for the signed-in member. Returns the code and when it stops working.
create or replace function public.create_profile_qr_code()
returns table (code text, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  v_profile uuid;
  v_code text := replace(gen_random_uuid()::text, '-', '');
  v_expires timestamptz := now() + interval '30 minutes';
begin
  if auth.uid() is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  select p.id into v_profile from profiles p where p.user_id = auth.uid() limit 1;
  if v_profile is null then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  delete from profile_qr_codes q where q.expires_at < now();
  -- Keep the newest 4 so this one makes at most 5 live codes.
  delete from profile_qr_codes q
   where q.profile_id = v_profile
     and q.code not in (
       select k.code from profile_qr_codes k
        where k.profile_id = v_profile
        order by k.created_at desc
        limit 4);

  insert into profile_qr_codes (code, profile_id, expires_at) values (v_code, v_profile, v_expires);
  return query select v_code, v_expires;
end $$;

-- Turn a live code into a profile id. Returns null if the code is unknown or expired.
create or replace function public.resolve_profile_qr_code(p_code text)
returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if p_code is null or p_code !~ '^[0-9a-f]{32}$' then
    return null;
  end if;
  return (select q.profile_id from profile_qr_codes q where q.code = p_code and q.expires_at > now());
end $$;

revoke all on function public.create_profile_qr_code() from public;
revoke all on function public.resolve_profile_qr_code(text) from public;
grant execute on function public.create_profile_qr_code() to authenticated;
grant execute on function public.resolve_profile_qr_code(text) to anon, authenticated;

commit;
