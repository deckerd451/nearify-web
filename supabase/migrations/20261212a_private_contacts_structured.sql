-- Structured fields for owner-only private contacts.
-- Existing reach values are retained and interpreted by the app as legacy data.
begin;
alter table public.private_contacts
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists organization text,
  add column if not exists website text;
alter table public.private_contacts
  drop constraint if exists private_contacts_phone_length,
  drop constraint if exists private_contacts_email_length,
  drop constraint if exists private_contacts_organization_length,
  drop constraint if exists private_contacts_website_length;
alter table public.private_contacts
  add constraint private_contacts_phone_length check (phone is null or char_length(phone) <= 40),
  add constraint private_contacts_email_length check (email is null or char_length(email) <= 254),
  add constraint private_contacts_organization_length check (organization is null or char_length(organization) <= 120),
  add constraint private_contacts_website_length check (website is null or char_length(website) <= 300);
comment on column public.private_contacts.phone is 'Owner-only contact phone number.';
comment on column public.private_contacts.email is 'Owner-only contact email address.';
comment on column public.private_contacts.organization is 'Owner-only contact organization.';
comment on column public.private_contacts.website is 'Owner-only contact website URL.';
commit;
