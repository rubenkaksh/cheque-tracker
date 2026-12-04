-- delete_party (pgTAP): unused party deleted by admin; used party and agent callers refused.
-- Verify: npx supabase test db

begin;

select plan(5);

insert into auth.users (id, aud, role, email) values
    ('ad000000-0000-0000-0000-0000000000d1', 'authenticated', 'authenticated', 'del-admin@test.invalid'),
    ('a0000000-0000-0000-0000-0000000000d2', 'authenticated', 'authenticated', 'del-agent@test.invalid');
insert into public.profiles (id, full_name, role, active) values
    ('ad000000-0000-0000-0000-0000000000d1', 'Del Admin', 'admin', true),
    ('a0000000-0000-0000-0000-0000000000d2', 'Del Agent', 'agent', true);
insert into public.banks (id, name, kind) values
    ('d0000000-0000-0000-0000-0000000000d1', 'Del Bank', 'bank');
insert into public.parties (id, name) values
    ('e0000000-0000-0000-0000-0000000000d1', 'Unused Party'),
    ('e0000000-0000-0000-0000-0000000000d2', 'Used Party');
-- direct insert as the test owner (the API path is the create_cheque RPC)
select set_config('app.rpc', 'on', true);
insert into public.cheques (party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa, received_date, maturity_date, status, created_by)
values ('e0000000-0000-0000-0000-0000000000d2', 'd0000000-0000-0000-0000-0000000000d1', '1001', '1001', 100, current_date, current_date, 'in_office',
        'ad000000-0000-0000-0000-0000000000d1');
select set_config('app.rpc', 'off', true);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-0000000000d2","role":"authenticated"}', true);
select throws_ok(
    $$ select public.delete_party('e0000000-0000-0000-0000-0000000000d1') $$,
    'P0001', 'admin only', 'an agent cannot delete a party'
);

select set_config('request.jwt.claims', '{"sub":"ad000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
select throws_like(
    $$ select public.delete_party('e0000000-0000-0000-0000-0000000000d2') $$,
    '%1 cheque(s) use it%', 'a party with a cheque is kept'
);
select lives_ok(
    $$ select public.delete_party('e0000000-0000-0000-0000-0000000000d1') $$,
    'admin deletes an unused party'
);
select is((select count(*)::int from public.parties where id = 'e0000000-0000-0000-0000-0000000000d1'), 0, 'it is gone');
select throws_ok(
    $$ select public.delete_party('e0000000-0000-0000-0000-0000000000d1') $$,
    'P0001', 'party not found', 'a second delete says so'
);

select * from finish();
rollback;
