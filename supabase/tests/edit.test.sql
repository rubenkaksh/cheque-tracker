-- Edit RPCs test (pgTAP): update_cheque, update_bank, update_party, set_profile_active.
-- Verify: npx supabase test db

begin;

select plan(17);

insert into auth.users (id, aud, role, email) values
    ('ad000000-0000-0000-0000-0000000000e1', 'authenticated', 'authenticated', 'edit-admin@test.invalid'),
    ('a0000000-0000-0000-0000-0000000000e2', 'authenticated', 'authenticated', 'edit-agent@test.invalid');
insert into public.profiles (id, full_name, role, active) values
    ('ad000000-0000-0000-0000-0000000000e1', 'Edit Admin', 'admin', true),
    ('a0000000-0000-0000-0000-0000000000e2', 'Edit Agent', 'agent', true);
insert into public.banks (id, name, kind) values
    ('d0000000-0000-0000-0000-0000000000e1', 'Edit Bank One', 'bank'),
    ('d0000000-0000-0000-0000-0000000000e2', 'Edit Bank Two', 'bank');
insert into public.parties (id, name) values
    ('c0000000-0000-0000-0000-0000000000e1', 'Edit Party One'),
    ('c0000000-0000-0000-0000-0000000000e2', 'Edit Party Two');

-- c1 in_office, c2 in_office (dedupe target), c3 pdc_hold, c4 cleared, c5 bounced with a receipt.
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, created_by
)
select ('e0000000-0000-0000-0000-0000000000' || v.n)::uuid, 'CHQ-EDIT-' || v.n,
       'c0000000-0000-0000-0000-0000000000e1', 'd0000000-0000-0000-0000-0000000000e1',
       v.no, v.no, 100000, current_date + v.mat, current_date - 5, v.st::public.cheque_status,
       'ad000000-0000-0000-0000-0000000000e1'
from (values
    ('f1', '100001', 30, 'in_office'),
    ('f2', '100002', 30, 'in_office'),
    ('f3', '100003', 30, 'pdc_hold'),
    ('f4', '100004', -3, 'cleared'),
    ('f5', '100005', -3, 'bounced')
) as v (n, no, mat, st);

insert into public.cash_receipts (cheque_id, amount_paisa, method, received_on, received_by)
values ('e0000000-0000-0000-0000-0000000000f5', 60000, 'cash', current_date,
        'ad000000-0000-0000-0000-0000000000e1');

-- Admin session.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ad000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);

select lives_ok(
    $$ select public.update_cheque('e0000000-0000-0000-0000-0000000000f1', 1, '{"cheque_no":"100009"}') $$,
    'admin edits cheque_no'
);
select is(
    (select count(*)::int from public.cheque_events
      where cheque_id = 'e0000000-0000-0000-0000-0000000000f1' and payload is not null),
    1, 'exactly one edit event written'
);
select is(
    (select payload::text from public.cheque_events
      where cheque_id = 'e0000000-0000-0000-0000-0000000000f1' and payload is not null),
    '{"cheque_no": {"new": "100009", "old": "100001"}}',
    'event payload holds old and new of the changed field only'
);
select is(
    (select version from public.cheques where id = 'e0000000-0000-0000-0000-0000000000f1'),
    2, 'version bumped'
);
select throws_ok(
    $$ select public.update_cheque('e0000000-0000-0000-0000-0000000000f1', 1, '{"cheque_no":"100010"}') $$,
    'P0001', null, 'stale version raises'
);
select throws_ok(
    $$ select public.update_cheque('e0000000-0000-0000-0000-0000000000f4', 1, '{"cheque_no":"100011"}') $$,
    'P0001', 'cheque in status cleared can no longer be edited', 'terminal cheque edit raises'
);
select throws_ok(
    $$ select public.update_cheque('e0000000-0000-0000-0000-0000000000f5', 1, '{"amount_paisa":50000}') $$,
    'P0001', 'amount cannot be below the 60000 paisa already received', 'amount below receipts raises'
);
select throws_ok(
    $$ select public.update_cheque('e0000000-0000-0000-0000-0000000000f2', 1, '{"cheque_no":"100009"}') $$,
    'P0001', 'duplicate cheque: same bank, cheque number and party already exists', 'dedupe clash raises'
);
select throws_ok(
    $$ select public.update_cheque('e0000000-0000-0000-0000-0000000000f2', 1, '{"status":"cleared"}') $$,
    'P0001', 'field status cannot be edited', 'unknown patch key raises'
);
select throws_ok(
    format($$ select public.update_cheque('e0000000-0000-0000-0000-0000000000f3', 1, '{"maturity_date":"%s"}') $$,
           current_date - 1),
    'P0001', 'pdc_hold needs a maturity_date in the future', 'pdc_hold maturity into the past raises'
);
select throws_ok(
    $$ select public.update_bank('d0000000-0000-0000-0000-0000000000e2', '{"name":"  edit BANK one "}') $$,
    'P0001', 'duplicate bank: "edit BANK one" already exists', 'bank name clash raises'
);
select throws_ok(
    $$ select public.update_party('c0000000-0000-0000-0000-0000000000e2', '{"name":"edit   party ONE"}') $$,
    'P0001', 'duplicate party: "edit   party ONE" already exists (names are compared ignoring case and extra spaces)',
    'party name clash raises'
);
select throws_ok(
    $$ select public.set_profile_active('ad000000-0000-0000-0000-0000000000e1', false) $$,
    'P0001', 'you cannot deactivate yourself', 'admin cannot deactivate self'
);
select lives_ok(
    $$ select public.set_profile_active('a0000000-0000-0000-0000-0000000000e2', false) $$,
    'admin deactivates an agent'
);

-- Agent session.
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-0000000000e2","role":"authenticated"}', true);

select throws_ok(
    $$ select public.update_cheque('e0000000-0000-0000-0000-0000000000f2', 1, '{"note":"x"}') $$,
    'P0001', 'admin only', 'agent cannot call update_cheque'
);
select throws_ok(
    $$ select public.update_bank('d0000000-0000-0000-0000-0000000000e2', '{"active":false}') $$,
    'P0001', 'admin only', 'agent cannot call update_bank'
);
select throws_ok(
    $$ select public.update_party('c0000000-0000-0000-0000-0000000000e2', '{"phone":"1"}') $$,
    'P0001', 'admin only', 'agent cannot call update_party'
);

select * from finish();
rollback;
