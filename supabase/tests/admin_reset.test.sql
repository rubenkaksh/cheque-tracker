-- T365 admin_reset_status. Verify: npx supabase test db   (UNVERIFIED when written: Docker was down)

begin;

select plan(10);

insert into auth.users (id, aud, role, email) values
    ('ad000000-0000-0000-0000-0000000000f1', 'authenticated', 'authenticated', 'rst-admin@test.invalid'),
    ('a0000000-0000-0000-0000-0000000000f2', 'authenticated', 'authenticated', 'rst-agent@test.invalid');
insert into public.profiles (id, full_name, role, active) values
    ('ad000000-0000-0000-0000-0000000000f1', 'Rst Admin', 'admin', true),
    ('a0000000-0000-0000-0000-0000000000f2', 'Rst Agent', 'agent', true);
insert into public.banks (id, name, kind) values ('d0000000-0000-0000-0000-0000000000f1', 'Rst Bank', 'bank');
insert into public.parties (id, name) values ('c0000000-0000-0000-0000-0000000000f1', 'Rst Party');

-- one cheque, cleared (terminal): the case an admin wants to undo
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, created_by
) values (
    'f2000000-0000-0000-0000-0000000000a1', 'CHQ-RST-a1',
    'c0000000-0000-0000-0000-0000000000f1', 'd0000000-0000-0000-0000-0000000000f1',
    '400001', '400001', 100000, public.kathmandu_today() + 30, public.kathmandu_today() - 2,
    'cleared', 'ad000000-0000-0000-0000-0000000000f1'
);

-- agent first
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'in_office', 'oops') $$,
    'only an admin can reset a cheque status', 'agent cannot reset'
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
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'cleared', 'same') $$,
    'cheque is already cleared', 'same status raises'
);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'partial_cash', 'money') $$,
    NULL, NULL, 'money target partial_cash raises'
);
select throws_ok(
    $$ select public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'replaced', 'swap') $$,
    NULL, NULL, 'replaced target raises'
);
select is(
    public.admin_reset_status('f2000000-0000-0000-0000-0000000000a1'::uuid, 1, 'in_office', 'cleared by mistake'),
    2, 'admin resets cleared -> in_office and gets version 2'
);
select is(
    (select status::text from public.cheques where id = 'f2000000-0000-0000-0000-0000000000a1'),
    'in_office', 'status is now in_office'
);
select is(
    (select note from public.cheque_events where cheque_id = 'f2000000-0000-0000-0000-0000000000a1' order by id desc limit 1),
    'admin_reset: cleared by mistake', 'event row written with the reason'
);
-- as table owner, so RLS cannot hide the guard trigger
reset role;
select throws_ok(
    $$ update public.cheques set status = 'bounced' where id = 'f2000000-0000-0000-0000-0000000000a1' $$,
    NULL, NULL, 'direct update of status still raises'
);

select * from finish();
rollback;
