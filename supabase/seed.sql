-- LOCAL DEV ONLY. Synthetic data. Never apply to the hosted Supabase project.
-- Loaded by `npx supabase db reset` (config.toml [db.seed]). Do not `db push` this.
-- Local dev password for both users: "localdev-only" (local dev only).

insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
)
values
    ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111101',
     'authenticated', 'authenticated', 'admin.dev@test.invalid',
     extensions.crypt('localdev-only', extensions.gen_salt('bf')), now(),
     '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''),
    ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111102',
     'authenticated', 'authenticated', 'agent.dev@test.invalid',
     extensions.crypt('localdev-only', extensions.gen_salt('bf')), now(),
     '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id, u.id, u.id::text,
       jsonb_build_object('sub', u.id::text, 'email', u.email),
       'email', now(), now(), now()
from auth.users u
where u.email in ('admin.dev@test.invalid', 'agent.dev@test.invalid');

insert into public.profiles (id, full_name, role, active) values
    ('11111111-1111-1111-1111-111111111101', 'Test Admin', 'admin', true),
    ('11111111-1111-1111-1111-111111111102', 'Test Agent', 'agent', true);

insert into public.banks (name, kind) values
    ('Test Bank Alpha', 'bank'),
    ('Test Bank Beta', 'bank'),
    ('Test Bank Gamma', 'bank'),
    ('Test Bank Delta', 'bank'),
    ('Test Bank Epsilon (SACCOS)', 'saccos'),
    ('Test Bank Zeta (SACCOS)', 'saccos');

insert into public.parties (name, phone, address) values
    ('Test Party Alpha', null, 'Test Town'),
    ('Test Party Beta', null, 'Test Town'),
    ('Test Party Gamma', null, 'Test Town'),
    ('Test Party Delta', null, 'Test Town');
