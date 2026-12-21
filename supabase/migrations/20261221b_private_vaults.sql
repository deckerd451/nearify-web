-- ============================================================
-- NEARIFY: private_vaults — a member's Private people, sealed
-- Project: unndeygygkgodmmdnlup (Nearify web)
-- Design: docs/PRIVATE_CONNECTIONS_DESIGN.md §4
--
-- One opaque blob per account so Private people (Your People handshakes)
-- follow a member across devices.
--
-- * The blob is encrypted on the device with a key the server never sees.
--   The server cannot read who is in it, or even how many people.
-- * `unlockers` holds only wrapped copies of that key plus public
--   parameters (salts, a passkey credential id). No secrets.
-- * Only the owner can read or write their row, and only through the
--   functions below. No direct table access.
-- * Writes are compare-and-swap on `version`, so two devices never
--   silently overwrite each other: the loser re-reads, merges, retries.
-- * About 1 MB cap, so this is not general storage.
-- ============================================================
begin;

do $guard$ begin
  if to_regclass('public.event_attendees') is null then
    raise exception 'WRONG PROJECT: this file is for Nearify web (unndeygygkgodmmdnlup). Nothing was changed.';
  end if;
end $guard$;

create table if not exists public.private_vaults (
  user_id     uuid        primary key references auth.users(id) on delete cascade,
  version     bigint      not null check (version > 0),
  ciphertext  text        not null check (ciphertext ~ '^[A-Za-z0-9_-]+$' and char_length(ciphertext) between 40 and 1400000),
  unlockers   jsonb       not null check (jsonb_typeof(unlockers) = 'array' and jsonb_array_length(unlockers) between 1 and 10),
  updated_at  timestamptz not null default now()
);

alter table public.private_vaults enable row level security;
revoke all on public.private_vaults from public, anon, authenticated;

-- The caller's vault, or no row if they have none yet.
create or replace function public.get_private_vault()
returns table (version bigint, ciphertext text, unlockers jsonb, updated_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  return query
    select v.version, v.ciphertext, v.unlockers, v.updated_at
      from private_vaults v where v.user_id = auth.uid();
end $$;

-- Write the caller's vault if it is still at p_expected_version (0 = create).
-- Returns the new version. Raises 'vault changed' (40001) if another device
-- wrote first; the client should re-read, merge and retry.
create or replace function public.put_private_vault(p_expected_version bigint, p_ciphertext text, p_unlockers jsonb)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_version bigint;
begin
  if auth.uid() is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if p_expected_version is null or p_expected_version < 0
     or p_ciphertext is null or p_ciphertext !~ '^[A-Za-z0-9_-]+$'
     or char_length(p_ciphertext) not between 40 and 1400000
     or p_unlockers is null or jsonb_typeof(p_unlockers) <> 'array'
     or jsonb_array_length(p_unlockers) not between 1 and 10
     or pg_column_size(p_unlockers) > 20000 then
    raise exception 'invalid vault' using errcode = '22023';
  end if;

  if p_expected_version = 0 then
    insert into private_vaults (user_id, version, ciphertext, unlockers)
    values (auth.uid(), 1, p_ciphertext, p_unlockers)
    on conflict (user_id) do nothing
    returning version into v_version;
  else
    update private_vaults
       set version = version + 1, ciphertext = p_ciphertext, unlockers = p_unlockers, updated_at = now()
     where user_id = auth.uid() and version = p_expected_version
    returning version into v_version;
  end if;

  if v_version is null then
    raise exception 'vault changed' using errcode = '40001';
  end if;
  return v_version;
end $$;

-- Delete the caller's vault ("Delete everything").
create or replace function public.delete_private_vault()
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  delete from private_vaults where user_id = auth.uid();
end $$;

revoke all on function public.get_private_vault() from public, anon;
revoke all on function public.put_private_vault(bigint, text, jsonb) from public, anon;
revoke all on function public.delete_private_vault() from public, anon;
grant execute on function public.get_private_vault() to authenticated;
grant execute on function public.put_private_vault(bigint, text, jsonb) to authenticated;
grant execute on function public.delete_private_vault() to authenticated;

commit;
