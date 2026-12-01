-- Transitions fix test (pgTAP). Spec: docs/audit/transitions-review.md section 4 (15 cases)
-- against migration 20261127000008_transitions_fix.sql.
-- Verify: npx supabase test db

begin;

select plan(53);

-- Setup as superuser: users, bank, parties, fixture cheques (inserted directly in the
-- status each case needs; dates are relative to the Asia/Kathmandu today). Rolled back at the end.
insert into auth.users (id, aud, role, email)
values
    ('a0000000-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', 'tt-agent-a@test.invalid'),
    ('b0000000-0000-0000-0000-00000000000b', 'authenticated', 'authenticated', 'tt-agent-b@test.invalid'),
    ('ad000000-0000-0000-0000-0000000000ad', 'authenticated', 'authenticated', 'tt-admin@test.invalid');

insert into public.profiles (id, full_name, role)
values
    ('a0000000-0000-0000-0000-00000000000a', 'TT Agent A', 'agent'),
    ('b0000000-0000-0000-0000-00000000000b', 'TT Agent B', 'agent'),
    ('ad000000-0000-0000-0000-0000000000ad', 'TT Admin', 'admin');

insert into public.banks (id, name, kind) values ('d0000000-0000-0000-0000-0000000000d1', 'TT Bank', 'bank');
insert into public.parties (id, name)
values ('c0000000-0000-0000-0000-0000000000c1', 'TT Party One'), ('c0000000-0000-0000-0000-0000000000c2', 'TT Party Two');

insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, agent_id, created_by
)
values
    ('10000000-0000-0000-0000-000000000001', 'CHQ-TT-0001', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0001', 'TT0001', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'paid_at_office', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000002', 'CHQ-TT-0002', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0002', 'TT0002', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'bounced', 'a0000000-0000-0000-0000-00000000000a', 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000003', 'CHQ-TT-0003', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0003', 'TT0003', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'partial_cash', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000004', 'CHQ-TT-0004', 'c0000000-0000-0000-0000-0000000000c2', 'd0000000-0000-0000-0000-0000000000d1', 'TT0004', 'TT0004', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'bad_debt', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000005', 'CHQ-TT-0005', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0005', 'TT0005', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'cleared', 'a0000000-0000-0000-0000-00000000000a', 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000006', 'CHQ-TT-0006', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0006', 'TT0006', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'closed_full_cash', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000007', 'CHQ-TT-0007', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0007', 'TT0007', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'replaced', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000008', 'CHQ-TT-0008', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0008', 'TT0008', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'party_flagged', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000009', 'CHQ-TT-0009', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0009', 'TT0009', 100000, public.kathmandu_today() + (10), public.kathmandu_today() - 20, 'in_office', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000010', 'CHQ-TT-0010', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0010', 'TT0010', 100000, public.kathmandu_today() + (-300), public.kathmandu_today() - 20, 'in_office', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000011', 'CHQ-TT-0011', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0011', 'TT0011', 100000, public.kathmandu_today() + (30), public.kathmandu_today() - 20, 'pdc_hold', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000012', 'CHQ-TT-0012', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0012', 'TT0012', 100000, public.kathmandu_today() + (-30), public.kathmandu_today() - 20, 'in_office', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000013', 'CHQ-TT-0013', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0013', 'TT0013', 100000, public.kathmandu_today() + (-300), public.kathmandu_today() - 20, 'pdc_hold', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000014', 'CHQ-TT-0014', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0014', 'TT0014', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'partial_cash', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000015', 'CHQ-TT-0015', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0015', 'TT0015', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'bounced', 'b0000000-0000-0000-0000-00000000000b', 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000016', 'CHQ-TT-0016', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0016', 'TT0016', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'bad_debt', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000017', 'CHQ-TT-0017', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0017', 'TT0017', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'in_office', null, 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000018', 'CHQ-TT-0018', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0018', 'TT0018', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'bounced', 'a0000000-0000-0000-0000-00000000000a', 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000019', 'CHQ-TT-0019', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0019', 'TT0019', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'bounced', 'a0000000-0000-0000-0000-00000000000a', 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000020', 'CHQ-TT-0020', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0020', 'TT0020', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'bad_debt', 'a0000000-0000-0000-0000-00000000000a', 'ad000000-0000-0000-0000-0000000000ad'),
    ('10000000-0000-0000-0000-000000000021', 'CHQ-TT-0021', 'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1', 'TT0021', 'TT0021', 100000, public.kathmandu_today() + (-10), public.kathmandu_today() - 20, 'deposited', null, 'ad000000-0000-0000-0000-0000000000ad');

-- Cheque 14 (partial_cash) has 30000 already received, for the replace test.
insert into public.cash_receipts (cheque_id, amount_paisa, method, received_on, received_by)
values ('10000000-0000-0000-0000-000000000014', 30000, 'cash', public.kathmandu_today() - 5, 'ad000000-0000-0000-0000-0000000000ad');
-- 1. allowed_transitions equals the review section 5 set.
reset role;
select set_eq(
    $$ select from_status::text, to_status::text, role from public.allowed_transitions $$,
    $$ select * from (values
    ('with_agent','in_office','admin'),('with_agent','pdc_hold','admin'),('with_agent','deposited','admin'),('paid_at_office','in_office','admin'),
    ('in_office','with_agent','admin'),('in_office','pdc_hold','admin'),('in_office','deposited','admin'),
    ('in_office','stale','admin'),('pdc_hold','in_office','admin'),('pdc_hold','deposited','admin'),
    ('pdc_hold','stale','admin'),('deposited','cleared','admin'),('deposited','bounced','admin'),
    ('deposited','enquiry','admin'),('enquiry','cleared','admin'),('enquiry','bounced','admin'),
    ('redeposit','cleared','admin'),('redeposit','bounced','admin'),('redeposit','enquiry','admin'),
    ('bounced','redeposit','admin'),('bounced','replaced','admin'),('bounced','partial_cash','admin'),
    ('bounced','closed_full_cash','admin'),('bounced','bad_debt','admin'),('partial_cash','closed_full_cash','admin'),
    ('partial_cash','replaced','admin'),('partial_cash','bad_debt','admin'),('stale','replaced','admin'),
    ('stale','bad_debt','admin'),('bad_debt','party_flagged','admin'),('bad_debt','closed_full_cash','admin'),
    ('with_agent','deposited','agent'),('deposited','cleared','agent'),('deposited','bounced','agent'),('bounced','partial_cash','agent'),('bounced','closed_full_cash','agent'),('partial_cash','closed_full_cash','agent')
) as v(f,t,r) $$,
    'allowed_transitions is exactly the 37 rows (review section 5 plus 0010 rows)'
);
select is(
    (select count(*)::int from public.allowed_transitions),
    37,
    'allowed_transitions has 37 rows'
);
-- 2. transition_cheque into cash states raises from every from; replaced only via replace_cheque.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-0000000000ad';
set local request.jwt.claims = '{"sub":"ad000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000001'::uuid, 'closed_full_cash', 1) $$,
    'P0001',
    NULL,
    'transition_cheque paid_at_office -> closed_full_cash raises'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000001'::uuid, 'partial_cash', 1) $$,
    'P0001',
    NULL,
    'transition_cheque paid_at_office -> partial_cash raises'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000002'::uuid, 'partial_cash', 1) $$,
    'P0001',
    NULL,
    'transition_cheque bounced -> partial_cash raises'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000002'::uuid, 'closed_full_cash', 1) $$,
    'P0001',
    NULL,
    'transition_cheque bounced -> closed_full_cash raises'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000003'::uuid, 'closed_full_cash', 1) $$,
    'P0001',
    NULL,
    'transition_cheque partial_cash -> closed_full_cash raises'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000004'::uuid, 'closed_full_cash', 1) $$,
    'P0001',
    NULL,
    'transition_cheque bad_debt -> closed_full_cash raises'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000002'::uuid, 'replaced', 1) $$,
    'P0001',
    NULL,
    'transition_cheque bounced -> replaced raises (use replace_cheque)'
);
-- 3. terminal states have no exit (admin and agent).
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000005'::uuid, 'in_office', 1) $$,
    'P0001',
    NULL,
    'admin cannot move a cleared cheque'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000006'::uuid, 'in_office', 1) $$,
    'P0001',
    NULL,
    'admin cannot move a closed_full_cash cheque'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000007'::uuid, 'in_office', 1) $$,
    'P0001',
    NULL,
    'admin cannot move a replaced cheque'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000008'::uuid, 'in_office', 1) $$,
    'P0001',
    NULL,
    'admin cannot move a party_flagged cheque'
);
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'a0000000-0000-0000-0000-00000000000a';
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000005'::uuid, 'in_office', 1) $$,
    'P0001',
    NULL,
    'agent cannot move a cleared cheque'
);
-- 4. Admin cannot skip in_office -> cleared.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-0000000000ad';
set local request.jwt.claims = '{"sub":"ad000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000017'::uuid, 'cleared', 1) $$,
    'P0001',
    NULL,
    'in_office -> cleared raises'
);
-- 5. Agents have no transition_cheque arrows.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'a0000000-0000-0000-0000-00000000000a';
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000002'::uuid, 'redeposit', 1) $$,
    'P0001',
    NULL,
    'agent bounced -> redeposit via transition_cheque raises'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000002'::uuid, 'closed_full_cash', 1) $$,
    'P0001',
    NULL,
    'agent bounced -> closed_full_cash via transition_cheque raises'
);
-- 6. Agent cannot record a receipt on another agent's cheque.
select throws_ok(
    $$ select public.record_receipt('10000000-0000-0000-0000-000000000015'::uuid, 1000::bigint, 'cash', public.kathmandu_today(), 'tt') $$,
    'P0001',
    NULL,
    'agent A receipt on agent B cheque raises'
);
-- 7. Agent: bounced, partial, partial, closed (covers the partial_cash self-loop).
select lives_ok(
    $$ select public.record_receipt('10000000-0000-0000-0000-000000000018'::uuid, 30000::bigint, 'cash', public.kathmandu_today(), 'tt') $$,
    'agent partial receipt 30000 on own bounced cheque'
);
reset role;
select is(
    (select status::text from public.cheques where id = '10000000-0000-0000-0000-000000000018'),
    'partial_cash',
    'status partial_cash after the first partial receipt'
);
select is(
    (select next_action_date from public.cheques where id = '10000000-0000-0000-0000-000000000018'),
    public.kathmandu_today() + 7,
    'partial receipt sets next_action_date = today + 7'
);
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'a0000000-0000-0000-0000-00000000000a';
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select lives_ok(
    $$ select public.record_receipt('10000000-0000-0000-0000-000000000018'::uuid, 30000::bigint, 'cash', public.kathmandu_today(), 'tt') $$,
    'second partial receipt (partial_cash self-loop) succeeds'
);
reset role;
select is(
    (select status::text from public.cheques where id = '10000000-0000-0000-0000-000000000018'),
    'partial_cash',
    'status stays partial_cash after the second partial receipt'
);
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'a0000000-0000-0000-0000-00000000000a';
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select lives_ok(
    $$ select public.record_receipt('10000000-0000-0000-0000-000000000018'::uuid, 40000::bigint, 'cash', public.kathmandu_today(), 'tt') $$,
    'final receipt of the remaining 40000 succeeds'
);
reset role;
select is(
    (select status::text from public.cheques where id = '10000000-0000-0000-0000-000000000018'),
    'closed_full_cash',
    'status closed_full_cash after the final receipt'
);
-- 8. Agent full-amount receipt closes a bounced cheque.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'a0000000-0000-0000-0000-00000000000a';
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select lives_ok(
    $$ select public.record_receipt('10000000-0000-0000-0000-000000000019'::uuid, 100000::bigint, 'cash', public.kathmandu_today(), 'tt') $$,
    'agent receipt of the full 100000 on a bounced cheque'
);
reset role;
select is(
    (select status::text from public.cheques where id = '10000000-0000-0000-0000-000000000019'),
    'closed_full_cash',
    'bounced + full receipt -> closed_full_cash'
);
-- 9. Agent cannot record a receipt on bad_debt.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'a0000000-0000-0000-0000-00000000000a';
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select throws_ok(
    $$ select public.record_receipt('10000000-0000-0000-0000-000000000020'::uuid, 1000::bigint, 'cash', public.kathmandu_today(), 'tt') $$,
    'P0001',
    NULL,
    'agent receipt on a bad_debt cheque raises'
);
-- 10. Deposit guards: before maturity and after validity.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-0000000000ad';
set local request.jwt.claims = '{"sub":"ad000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000009'::uuid, 'deposited', 1) $$,
    'P0001',
    NULL,
    'deposit before maturity_date raises'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000010'::uuid, 'deposited', 1) $$,
    'P0001',
    NULL,
    'deposit more than 6 months after maturity raises'
);
-- 11. pdc_hold with a past maturity raises on transition and on create.
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000012'::uuid, 'pdc_hold', 1) $$,
    'P0001',
    NULL,
    'in_office -> pdc_hold with a past maturity raises'
);
select throws_ok(
    $$ select public.create_cheque(
        party_id => 'c0000000-0000-0000-0000-0000000000c1'::uuid, bank_id => 'd0000000-0000-0000-0000-0000000000d1'::uuid, cheque_no => 'TTNEW01',
        amount_paisa => 50000, maturity_date => public.kathmandu_today() - 30,
        received_date => public.kathmandu_today() - 60, initial_status => 'pdc_hold',
        agent_id => null) $$,
    'P0001',
    NULL,
    'create_cheque pdc_hold with a past maturity raises'
);
select lives_ok(
    $$ select public.create_cheque(
        party_id => 'c0000000-0000-0000-0000-0000000000c1'::uuid, bank_id => 'd0000000-0000-0000-0000-0000000000d1'::uuid, cheque_no => 'TTNEW02',
        amount_paisa => 50000, maturity_date => public.kathmandu_today() + 30,
        received_date => public.kathmandu_today(), initial_status => 'pdc_hold',
        agent_id => null) $$,
    'create_cheque pdc_hold with a future maturity succeeds'
);
-- 12. Stale: raises before validity, succeeds after (in_office and pdc_hold).
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000012'::uuid, 'stale', 1) $$,
    'P0001',
    NULL,
    'in_office -> stale within 6 months of maturity raises'
);
select throws_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000011'::uuid, 'stale', 1) $$,
    'P0001',
    NULL,
    'pdc_hold -> stale before maturity raises'
);
select lives_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000010'::uuid, 'stale', 1) $$,
    'in_office -> stale more than 6 months after maturity succeeds'
);
select lives_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000013'::uuid, 'stale', 1) $$,
    'pdc_hold -> stale more than 6 months after maturity succeeds'
);
-- 13. replace_cheque: admin only, creates a linked cheque for the outstanding balance.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'a0000000-0000-0000-0000-00000000000a';
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select throws_ok(
    $$ select public.replace_cheque('10000000-0000-0000-0000-000000000002'::uuid, 1, 'TTREP001') $$,
    'P0001',
    NULL,
    'agent cannot call replace_cheque'
);
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-0000000000ad';
set local request.jwt.claims = '{"sub":"ad000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
select throws_ok(
    $$ select public.replace_cheque('10000000-0000-0000-0000-000000000005'::uuid, 1, 'TTREP002') $$,
    'P0001',
    NULL,
    'replace_cheque from cleared raises'
);
select throws_ok(
    $$ select public.replace_cheque('10000000-0000-0000-0000-000000000014'::uuid, 9, 'TTREP003') $$,
    'P0001',
    NULL,
    'replace_cheque with a wrong version raises'
);
select lives_ok(
    $$ select public.replace_cheque('10000000-0000-0000-0000-000000000014'::uuid, 1, 'TTREP004', 'swap') $$,
    'replace_cheque on a partial_cash cheque succeeds'
);
reset role;
select is(
    (select status::text from public.cheques where id = '10000000-0000-0000-0000-000000000014'),
    'replaced',
    'old cheque is replaced'
);
select is(
    (select amount_paisa from public.cheques where replaces_cheque_id = '10000000-0000-0000-0000-000000000014'),
    70000::bigint,
    'new cheque amount is the outstanding balance (100000 - 30000)'
);
select is(
    (select count(*)::int from public.cheques where replaces_cheque_id = '10000000-0000-0000-0000-000000000014' and party_id = 'c0000000-0000-0000-0000-0000000000c1' and status = 'in_office'),
    1,
    'new cheque links to the old one, same party, in_office'
);
select is(
    (select count(*)::int from public.cheque_events e join public.cheques c on c.id = e.cheque_id where c.id = '10000000-0000-0000-0000-000000000014' or c.replaces_cheque_id = '10000000-0000-0000-0000-000000000014'),
    2,
    'one event for the old cheque (replaced) and one for the new cheque'
);
-- 14. bad_debt: partial receipt stays bad_debt, full receipt closes.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-0000000000ad';
set local request.jwt.claims = '{"sub":"ad000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
select lives_ok(
    $$ select public.record_receipt('10000000-0000-0000-0000-000000000016'::uuid, 40000::bigint, 'cash', public.kathmandu_today(), 'tt') $$,
    'admin partial receipt 40000 on bad_debt'
);
reset role;
select is(
    (select status::text from public.cheques where id = '10000000-0000-0000-0000-000000000016'),
    'bad_debt',
    'bad_debt stays bad_debt after a partial receipt'
);
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-0000000000ad';
set local request.jwt.claims = '{"sub":"ad000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
select lives_ok(
    $$ select public.record_receipt('10000000-0000-0000-0000-000000000016'::uuid, 60000::bigint, 'cash', public.kathmandu_today(), 'tt') $$,
    'admin receipt of the remaining 60000 on bad_debt'
);
reset role;
select is(
    (select status::text from public.cheques where id = '10000000-0000-0000-0000-000000000016'),
    'closed_full_cash',
    'bad_debt + full balance -> closed_full_cash'
);
-- 15. party_flagged sets parties.is_flagged.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-0000000000ad';
set local request.jwt.claims = '{"sub":"ad000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
select lives_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000004'::uuid, 'party_flagged', 1) $$,
    'bad_debt -> party_flagged succeeds'
);
reset role;
select is(
    (select is_flagged from public.parties where id = 'c0000000-0000-0000-0000-0000000000c2'),
    true,
    'party is flagged after party_flagged'
);
-- Extra: bounce sets next_action_date = today + 7, or the given date.
reset role;
set local role authenticated;
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-0000000000ad';
set local request.jwt.claims = '{"sub":"ad000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
select lives_ok(
    $$ select public.transition_cheque('10000000-0000-0000-0000-000000000021'::uuid, 'bounced', 1) $$,
    'deposited -> bounced succeeds'
);
reset role;
select is(
    (select next_action_date from public.cheques where id = '10000000-0000-0000-0000-000000000021'),
    public.kathmandu_today() + 7,
    'bounce sets next_action_date = today + 7'
);
select * from finish();

rollback;
