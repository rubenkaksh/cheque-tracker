-- UNVERIFIED after status rework (0015): edited 2026-12-02 without a local database (Docker down).
-- T365 admin_reset_status. Verify: npx supabase test db   (UNVERIFIED when written: Docker was down)

begin;

select plan(14);

insert into auth.users (id, aud, role, email) values
    ('ad000000-0000-0000-0000-0000000000f1', 'authenticated', 'authenticated', 'rst-admin@test.invalid'),
    ('a0000000-0000-0000-0000-0000000000f2', 'authenticated', 'authenticated', 'rst-agent@test.invalid');
insert into public.profiles (id, full_name, role, active) values
    ('ad000000-0000-0000-0000-0000000000f1', 'Rst Admin', 'admin', true),
    ('a0000000-0000-0000-0000-0000000000f2', 'Rst Agent', 'agent', true);
insert into public.banks (id, name, kind) values ('d0000000-0000-0000-0000-0000000000f1', 'Rst Bank', 'bank');
insert into public.parties (id, name) values ('c0000000-0000-0000-0000-0000000000f1', 'Rst Party');

-- one cheque, closed_full_cash (terminal): the case an admin wants to undo
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, created_by
) values (
    'f2000000-0000-0000-0000-0000000000a1', 'CHQ-RST-a1',
    'c0000000-0000-0000-0000-0000000000f1', 'd0000000-0000-0000-0000-0000000000f1',
    '400001', '400001', 100000, public.kathmandu_today() + 30, public.kathmandu_today() - 2,
    'closed_full_cash', 'ad000000-0000-0000-0000-0000000000f1'
);

-- a paid-in-cash cheque with a receipt: must not be resettable
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, created_by
) values (
    'f2000000-0000-0000-0000-0000000000a2', 'CHQ-RST-a2',
    'c0000000-0000-0000-0000-0000000000f1', 'd0000000-0000-0000-0000-0000000000f1',
    '400002', '400002', 100000, public.kathmandu_today() + 30, public.kathmandu_today() - 2,
    'partial_cash', 'ad000000-0000-0000-0000-0000000000f1'
);
insert into public.cash_receipts (cheque_id, amount_paisa, method, received_on, received_by)
values ('f2000000-0000-0000-0000-0000000000a2', 40000, 'cash', public.kathmandu_today(), 'ad000000-0000-0000-0000-0000000000f1');

-- a plain in_office cheque with no money: the same-status check runs on it
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, created_by
) values (
    'f2000000-0000-0000-0000-0000000000a3', 'CHQ-RST-a3',
    'c0000000-0000-0000-0000-0000000000f1', 'd0000000-0000-0000-0000-0000000000f1',
    '400003', '400003', 100000, public.kathmandu_today() + 30, public.kathmandu_today() - 2,
    'in_office', 'ad000000-0000-0000-0000-0000000000f1'
);

-- agent first
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'in_office', 'oops') $$,
    'admin only', 'agent cannot reset'
);

select set_config('request.jwt.claims', '{"sub":"ad000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'in_office', '  ') $$,
    'a reason is required to reset a status', 'blank reason raises'
);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 9, 'in_office', 'wrong move') $$,
    NULL, NULL, 'stale version raises'
);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a3'::uuid, 1, 'in_office', 'same') $$,
    'cheque is already in_office', 'same status raises (non-money cheque)'
);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'closed_full_cash', 'same') $$,
    NULL, NULL, 'closed_full_cash is refused as a reset target'
);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'partial_cash', 'money') $$,
    NULL, NULL, 'money target partial_cash raises'
);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'replaced', 'swap') $$,
    NULL, NULL, 'replaced target raises'
);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'party_flagged', 'flag') $$,
    'cannot reset to party_flagged: flag the party instead', 'party_flagged target raises'
);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a2'::uuid, 1, 'in_office', 'undo cash') $$,
    'cannot reset a cheque that has cash receipts or was replaced', 'cheque with receipts cannot be reset'
);
select is(
    public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'in_office', 'closed by mistake'),
    2, 'admin resets closed_full_cash -> in_office and gets version 2'
);
select is(
    (select status::text from public.cheques where id = 'f2000000-0000-0000-0000-0000000000a1'),
    'in_office', 'status is now in_office'
);
select is(
    (select note from public.cheque_events where cheque_id = 'f2000000-0000-0000-0000-0000000000a1' order by id desc limit 1),
    'admin_reset: closed by mistake', 'event row written with the reason'
);
-- as table owner, so RLS cannot hide the guard trigger
reset role;
select throws_ok(
    $$ update public.cheques set status = 'bounced' where id = 'f2000000-0000-0000-0000-0000000000a1' $$,
    NULL, NULL, 'direct update of status still raises'
);

-- a deactivated admin is refused (owner flips active, then act as that admin again)
update public.profiles set active = false where id = 'ad000000-0000-0000-0000-0000000000f1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ad000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 2, 'closed_full_cash', 'inactive admin') $$,
    'admin only', 'deactivated admin cannot reset'
);
reset role;

select * from finish();
rollback;
