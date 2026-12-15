-- Correcting a wrong payment (migration 0019). Verify: supabase test db
begin;

select plan(13);

insert into auth.users (id, email) values
    ('00000000-0000-0000-0000-000000000a01', 'reversal-admin@example.invalid'),
    ('00000000-0000-0000-0000-000000000a02', 'reversal-agent@example.invalid');
insert into public.profiles (id, full_name, role, active) values
    ('00000000-0000-0000-0000-000000000a01', 'Reversal Admin', 'admin', true),
    ('00000000-0000-0000-0000-000000000a02', 'Reversal Agent', 'agent', true);
insert into public.banks (id, name, kind, active)
values ('00000000-0000-0000-0000-000000000c01', 'Reversal Bank', 'bank', true);
insert into public.parties (id, name) values ('00000000-0000-0000-0000-000000000b01', 'Reversal Party');
insert into public.cheques
    (id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
     maturity_date, received_date, status, created_by)
values
    ('00000000-0000-0000-0000-000000001001', 'CHQ-TEST-V001',
     '00000000-0000-0000-0000-000000000b01', '00000000-0000-0000-0000-000000000c01',
     'REV-A', 'REVA', 100000, '2026-11-01', '2026-10-01', 'bounced', '00000000-0000-0000-0000-000000000a01');

set local role authenticated;
do $$
begin
    perform set_config('request.jwt.claims',
        '{"sub":"00000000-0000-0000-0000-000000000a01","role":"authenticated"}', true);
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000a01', true);
end
$$;

create temp table ids (k text primary key, id uuid) on commit drop;
insert into ids values ('first', public.record_receipt(
    '00000000-0000-0000-0000-000000001001'::uuid, 40000::bigint, 'cash', '2026-11-25'::date, 'first'));
insert into ids values ('second', public.record_receipt(
    '00000000-0000-0000-0000-000000001001'::uuid, 60000::bigint, 'cash', '2026-11-26'::date, 'typed wrong'));

-- version after two receipts
create temp table v (n int) on commit drop;
insert into v select version from public.cheques where id = '00000000-0000-0000-0000-000000001001';

select throws_ok(
    $$ select public.delete_cheque('00000000-0000-0000-0000-000000001001'::uuid, (select n from v)) $$,
    'P0001', NULL, 'a cheque with payments cannot be deleted');
select throws_ok(
    $$ select public.reverse_receipt((select id from ids where k = 'second'), (select n from v), '  ') $$,
    'P0001', NULL, 'a reason is required');
select throws_ok(
    $$ select public.reverse_receipt((select id from ids where k = 'second'), (select n from v) - 1, 'x') $$,
    'P0001', NULL, 'a stale version is refused');

select lives_ok(
    $$ select public.reverse_receipt((select id from ids where k = 'second'), (select n from v), 'wrong amount') $$,
    'admin reverses the wrong payment');
select is((select status::text from public.cheques where id = '00000000-0000-0000-0000-000000001001'),
    'partial_cash', 'a closed cheque goes back to partial_cash');
select is((select balance_paisa from public.cheque_balance where cheque_id = '00000000-0000-0000-0000-000000001001'),
    60000::bigint, 'the reversed amount is owed again');

select throws_ok(
    $$ select public.reverse_receipt((select id from ids where k = 'second'),
        (select version from public.cheques where id = '00000000-0000-0000-0000-000000001001'), 'again') $$,
    'P0001', NULL, 'a payment cannot be reversed twice');
select throws_ok(
    $$ select public.reverse_receipt((select id from public.cash_receipts where amount_paisa < 0),
        (select version from public.cheques where id = '00000000-0000-0000-0000-000000001001'), 'undo undo') $$,
    'P0001', NULL, 'a correction cannot itself be reversed');

do $$
begin
    perform set_config('request.jwt.claims',
        '{"sub":"00000000-0000-0000-0000-000000000a02","role":"authenticated"}', true);
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000a02', true);
end
$$;
select throws_ok(
    $$ select public.reverse_receipt((select id from ids where k = 'first'), 1, 'agent') $$,
    NULL, NULL, 'an agent cannot reverse a payment');
do $$
begin
    perform set_config('request.jwt.claims',
        '{"sub":"00000000-0000-0000-0000-000000000a01","role":"authenticated"}', true);
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000a01', true);
end
$$;

select lives_ok(
    $$ select public.reverse_receipt((select id from ids where k = 'first'),
        (select version from public.cheques where id = '00000000-0000-0000-0000-000000001001'), 'also wrong') $$,
    'admin reverses the remaining payment');
select is((select status::text from public.cheques where id = '00000000-0000-0000-0000-000000001001'),
    'bounced', 'with no money left the cheque returns to where it was');
select is((select balance_paisa from public.cheque_balance where cheque_id = '00000000-0000-0000-0000-000000001001'),
    100000::bigint, 'the whole amount is owed again');
select lives_ok(
    $$ select public.delete_cheque('00000000-0000-0000-0000-000000001001'::uuid,
        (select version from public.cheques where id = '00000000-0000-0000-0000-000000001001')) $$,
    'once every payment is reversed the cheque can be deleted');

select * from finish();
rollback;
