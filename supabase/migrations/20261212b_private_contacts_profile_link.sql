-- Link an owner's existing private contact/context record to a Nearify profile.
-- The record remains owner-only under the existing private_contacts RLS policies.
-- A partial unique index prevents duplicate private context rows for one person.
begin;

alter table public.private_contacts
  add column if not exists nearify_profile_id uuid;

create unique index if not exists private_contacts_owner_nearify_profile_uidx
  on public.private_contacts (owner_user_id, nearify_profile_id)
  where nearify_profile_id is not null;

comment on column public.private_contacts.nearify_profile_id is
  'Optional Nearify profile association for this owner-only private contact. Never exposed to the linked person.';

commit;
