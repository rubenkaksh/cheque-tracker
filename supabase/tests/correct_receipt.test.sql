-- Atomic receipt correction (migration 0021). Verify: supabase test db
begin;

select plan(5);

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


create temp table v (n int) on commit drop;
insert into v select version from public.cheques where id = '00000000-0000-0000-0000-000000001001';

select throws_ok(
    $$ select public.correct_receipt((select id from ids where k = 'second'), (select n from v), 90000, 'wrong') $$,
    'P0001', NULL, 'excessive replacement is refused');
select is((select count(*) from public.cash_receipts where reverses_id = (select id from ids where k = 'second')),
    0::bigint, 'failed correction leaves no reversal');
select is((select version from public.cheques where id = '00000000-0000-0000-0000-000000001001'),
    (select n from v), 'failed correction leaves the version unchanged');
select lives_ok(
    $$ select public.correct_receipt((select id from ids where k = 'second'), (select n from v), 50000, 'corrected') $$,
    'admin corrects a payment');
select is((select balance_paisa from public.cheque_balance where cheque_id = '00000000-0000-0000-0000-000000001001'),
    10000::bigint, 'replacement changes the outstanding balance');
select * from finish();
rollback;
