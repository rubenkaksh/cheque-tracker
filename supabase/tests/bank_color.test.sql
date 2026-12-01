-- Bank colour test (pgTAP): default colour on insert, admin edit through update_bank, agent refused.
-- Verify: npx supabase test db

begin;

select plan(6);

insert into auth.users (id, aud, role, email) values
    ('ad000000-0000-0000-0000-0000000000c1', 'authenticated', 'authenticated', 'color-admin@test.invalid'),
    ('a0000000-0000-0000-0000-0000000000c2', 'authenticated', 'authenticated', 'color-agent@test.invalid');
insert into public.profiles (id, full_name, role, active) values
    ('ad000000-0000-0000-0000-0000000000c1', 'Color Admin', 'admin', true),
    ('a0000000-0000-0000-0000-0000000000c2', 'Color Agent', 'agent', true);

insert into public.banks (id, name, kind) values
    ('d0000000-0000-0000-0000-0000000000c1', 'Color Bank One', 'bank');

select ok(
    (select color from public.banks where id = 'd0000000-0000-0000-0000-0000000000c1') = any (public.bank_palette()),
    'a new bank gets a palette colour'
);

insert into public.banks (id, name, kind) values
    ('d0000000-0000-0000-0000-0000000000c2', 'Color Bank Two', 'saccos');
select isnt(
    (select color from public.banks where id = 'd0000000-0000-0000-0000-0000000000c2'),
    (select color from public.banks where id = 'd0000000-0000-0000-0000-0000000000c1'),
    'the next bank gets a different (least used) colour when one is free'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"ad000000-0000-0000-0000-0000000000c1","role":"authenticated"}';

select lives_ok(
    $$ select public.update_bank('d0000000-0000-0000-0000-0000000000c1', '{"color":"#8A3B2E"}') $$,
    'admin sets a colour'
);
select is(
    (select color from public.banks where id = 'd0000000-0000-0000-0000-0000000000c1'),
    '#8a3b2e',
    'colour is stored lower-case'
);
select throws_like(
    $$ select public.update_bank('d0000000-0000-0000-0000-0000000000c1', '{"color":"red"}') $$,
    '%#rrggbb%',
    'a non-hex colour is refused'
);

set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-0000000000c2","role":"authenticated"}';
select throws_ok(
    $$ select public.update_bank('d0000000-0000-0000-0000-0000000000c1', '{"color":"#174d3c"}') $$,
    null,
    'an agent cannot change a bank colour'
);

select * from finish();
rollback;
