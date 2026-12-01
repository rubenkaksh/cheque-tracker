-- Card P14 — receipts behaviour test (pgTAP)
-- Spec: docs/audit/opus-review.md sections C.2-C.4 (lines 141-200).
-- Written BEFORE migrations exist: this intentionally fails until
-- supabase/migrations lands (record_receipt, cheque_balance); it must stay valid SQL either way.
-- Verify: npx supabase test db

begin;

select plan(11);

-- Fixed ids (test-only, rolled back at the end)
-- admin profile:  00000000-0000-0000-0000-000000000a01
-- party:          00000000-0000-0000-0000-000000000b01
-- bank:           00000000-0000-0000-0000-000000000c01
-- cheque A (100000, bounced -> closed by receipts)
-- cheque B, C, D (100000, bounced, fresh for the failing receipts)

-- Setup as superuser: bypass RPC, insert rows directly.
-- profiles.id = auth.users.id, so the auth user row comes first.
insert into auth.users (id, email)
values ('00000000-0000-0000-0000-000000000a01', 'receipts-test-admin@example.invalid');

insert into public.profiles (id, full_name, role, active)
values ('00000000-0000-0000-0000-000000000a01', 'Receipts Test Admin', 'admin', true);

insert into public.banks (id, name, kind, active)
values ('00000000-0000-0000-0000-000000000c01', 'Receipts Test Bank', 'bank', true);

insert into public.parties (id, name)
values ('00000000-0000-0000-0000-000000000b01', 'Receipts Test Party');

insert into public.cheques
    (id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
     maturity_date, received_date, status, created_by)
values
    ('00000000-0000-0000-0000-000000001001', 'CHQ-TEST-R001',
     '00000000-0000-0000-0000-000000000b01', '00000000-0000-0000-0000-000000000c01',
     'RCPT-A', 'RCPTA', 100000,
     '2026-11-01', '2026-10-01', 'bounced', '00000000-0000-0000-0000-000000000a01'),
    ('00000000-0000-0000-0000-000000001002', 'CHQ-TEST-R002',
     '00000000-0000-0000-0000-000000000b01', '00000000-0000-0000-0000-000000000c01',
     'RCPT-B', 'RCPTB', 100000,
     '2026-11-01', '2026-10-01', 'bounced', '00000000-0000-0000-0000-000000000a01'),
    ('00000000-0000-0000-0000-000000001003', 'CHQ-TEST-R003',
     '00000000-0000-0000-0000-000000000b01', '00000000-0000-0000-0000-000000000c01',
     'RCPT-C', 'RCPTC', 100000,
     '2026-11-01', '2026-10-01', 'bounced', '00000000-0000-0000-0000-000000000a01'),
    ('00000000-0000-0000-0000-000000001004', 'CHQ-TEST-R004',
     '00000000-0000-0000-0000-000000000b01', '00000000-0000-0000-0000-000000000c01',
     'RCPT-D', 'RCPTD', 100000,
     '2026-11-01', '2026-10-01', 'bounced', '00000000-0000-0000-0000-000000000a01');

-- Impersonate the admin for every RPC call.
set local role authenticated;
do $$
begin
    perform set_config(
        'request.jwt.claims',
        '{"sub":"00000000-0000-0000-0000-000000000a01","role":"authenticated"}',
        true
    );
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000a01', true);
end
$$;

-- 1. Partial receipt of 40000 on the bounced cheque succeeds.
select lives_ok(
    $$ select public.record_receipt(
        '00000000-0000-0000-0000-000000001001'::uuid, 40000::bigint, 'cash',
        '2026-11-25'::date, 'first partial payment') $$,
    'receipt of 40000 on a bounced cheque succeeds'
);

-- Reads run as superuser so RLS cannot hide rows from the assertions.
reset role;

-- 2-4. After the partial receipt: partial_cash, balance 60000, received 40000.
select is(
    (select status::text from public.cheques where id = '00000000-0000-0000-0000-000000001001'),
    'partial_cash',
    'cheque status becomes partial_cash after a partial receipt'
);

select is(
    (select balance_paisa from public.cheque_balance where cheque_id = '00000000-0000-0000-0000-000000001001'),
    60000::bigint,
    'cheque_balance.balance_paisa is 60000 after a 40000 receipt'
);

select is(
    (select received_paisa from public.cheque_balance where cheque_id = '00000000-0000-0000-0000-000000001001'),
    40000::bigint,
    'cheque_balance.received_paisa is 40000 after a 40000 receipt'
);

-- 5. Second receipt of 60000 clears the balance.
set local role authenticated;

select lives_ok(
    $$ select public.record_receipt(
        '00000000-0000-0000-0000-000000001001'::uuid, 60000::bigint, 'cash',
        '2026-11-25'::date, 'final payment') $$,
    'receipt of 60000 on a partial_cash cheque succeeds'
);

reset role;

-- 6-7. Closed in full.
select is(
    (select status::text from public.cheques where id = '00000000-0000-0000-0000-000000001001'),
    'closed_full_cash',
    'cheque status becomes closed_full_cash once fully paid'
);

select is(
    (select balance_paisa from public.cheque_balance where cheque_id = '00000000-0000-0000-0000-000000001001'),
    0::bigint,
    'cheque_balance.balance_paisa is 0 after full payment'
);

-- Back to the admin for the failing receipts.
set local role authenticated;

-- 8. A receipt on a closed cheque raises.
select throws_ok(
    $$ select public.record_receipt(
        '00000000-0000-0000-0000-000000001001'::uuid, 1::bigint, 'cash',
        '2026-11-25'::date, 'after close') $$,
    'P0001',
    NULL,
    'receipt of 1 on a closed_full_cash cheque raises'
);

-- 9. Receipt larger than the cheque amount raises.
select throws_ok(
    $$ select public.record_receipt(
        '00000000-0000-0000-0000-000000001002'::uuid, 100001::bigint, 'cash',
        '2026-11-25'::date, 'over amount') $$,
    'P0001',
    NULL,
    'receipt of 100001 on a 100000 bounced cheque raises'
);

-- 10. Zero-value receipt raises.
select throws_ok(
    $$ select public.record_receipt(
        '00000000-0000-0000-0000-000000001003'::uuid, 0::bigint, 'cash',
        '2026-11-25'::date, 'zero') $$,
    'P0001',
    NULL,
    'receipt of 0 on a bounced cheque raises'
);

-- 11. Only cash and bank_transfer are accepted as methods.
select throws_ok(
    $$ select public.record_receipt(
        '00000000-0000-0000-0000-000000001004'::uuid, 1000::bigint, 'cheque',
        '2026-11-25'::date, 'wrong method') $$,
    'P0001',
    NULL,
    'receipt with method cheque raises (only cash, bank_transfer)'
);

select * from finish();

rollback;
