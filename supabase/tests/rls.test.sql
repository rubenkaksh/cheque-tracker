-- UNVERIFIED after status rework (0015): edited 2026-12-02 without a local database (Docker down).
-- Card P11 — RLS behaviour test (pgTAP)
-- Spec: docs/audit/opus-review.md section C.2 (data model) and C.5 (role permissions),
-- lines 141-154 and 202-213.
-- Written BEFORE migrations exist: this intentionally fails until
-- supabase/migrations lands; it must stay valid SQL either way.
-- Verify: npx supabase test db

begin;

select plan(13);

-- Setup (as superuser): 3 auth users, matching profiles, 1 bank, 1 party,
-- 2 cheques (one per agent), 2 cash receipts. Everything rolls back at the end.
insert into auth.users (id, aud, role, email)
values
    ('a0000000-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', 'agent-a@test.invalid'),
    ('b0000000-0000-0000-0000-00000000000b', 'authenticated', 'authenticated', 'agent-b@test.invalid'),
    ('ad000000-0000-0000-0000-0000000000ad', 'authenticated', 'authenticated', 'admin@test.invalid');

insert into public.profiles (id, full_name, role)
values
    ('a0000000-0000-0000-0000-00000000000a', 'Test Agent A', 'agent'),
    ('b0000000-0000-0000-0000-00000000000b', 'Test Agent B', 'agent'),
    ('ad000000-0000-0000-0000-0000000000ad', 'Test Admin', 'admin');

insert into public.banks (id, name, kind)
values ('d0000000-0000-0000-0000-0000000000d1', 'Test Bank', 'bank');

insert into public.parties (id, name)
values ('c0000000-0000-0000-0000-0000000000c1', 'Test Party');

insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm,
    amount_paisa, maturity_date, received_date, status, agent_id, created_by
)
values
    ('e0000000-0000-0000-0000-00000000e0a1', 'CHQ-TEST-0001',
     'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1',
     '000101', '000101', 100000, '2027-01-10', '2026-11-20', 'with_agent',
     'a0000000-0000-0000-0000-00000000000a', 'ad000000-0000-0000-0000-0000000000ad'),
    ('e0000000-0000-0000-0000-00000000e0b1', 'CHQ-TEST-0002',
     'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1',
     '000102', '000102', 200000, '2027-01-11', '2026-11-20', 'with_agent',
     'b0000000-0000-0000-0000-00000000000b', 'ad000000-0000-0000-0000-0000000000ad');

insert into public.cash_receipts (id, cheque_id, amount_paisa, method, received_on, received_by)
values
    ('f0000000-0000-0000-0000-00000000f0a1', 'e0000000-0000-0000-0000-00000000e0a1',
     10000, 'cash', '2026-11-22', 'a0000000-0000-0000-0000-00000000000a'),
    ('f0000000-0000-0000-0000-00000000f0b1', 'e0000000-0000-0000-0000-00000000e0b1',
     50000, 'cash', '2026-11-22', 'ad000000-0000-0000-0000-0000000000ad');

-- Agent A: sees only own cheque
set local role authenticated;
set local request.jwt.claim.sub = 'a0000000-0000-0000-0000-00000000000a';
set local request.jwt.claims = '{"sub":"a0000000-0000-0000-0000-00000000000a","role":"authenticated"}';

select is(
    (select count(*)::int from public.cheques),
    1,
    'agent A sees only their own cheque (1 of 2)'
);

-- Agent A: direct status update is rejected (status moves only via RPC)
select throws_ok(
    $$
    update public.cheques
       set status = 'closed_full_cash'
     where id = 'e0000000-0000-0000-0000-00000000e0a1'
    $$,
    NULL,
    NULL,
    'agent A direct UPDATE of cheques.status is rejected'
);

-- Agent A: inserting a cheque straight into in_office is rejected
select throws_ok(
    $$
    insert into public.cheques (
        ref_code, party_id, bank_id, cheque_no, cheque_no_norm,
        amount_paisa, maturity_date, received_date, status, agent_id, created_by
    )
    values (
        'CHQ-TEST-0010', 'c0000000-0000-0000-0000-0000000000c1',
        'd0000000-0000-0000-0000-0000000000d1', '000110', '000110',
        5000, '2027-02-01', '2026-11-25', 'in_office',
        'a0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a'
    )
    $$,
    NULL,
    NULL,
    'agent A cannot insert a cheque with status in_office'
);

-- Agent A: direct insert of a with_agent cheque for self is now DENIED (Q4 closed, migration 0007):
-- cheques are created only through create_cheque.
select throws_ok(
    $$
    insert into public.cheques (
        ref_code, party_id, bank_id, cheque_no, cheque_no_norm,
        amount_paisa, maturity_date, received_date, status, agent_id, created_by
    )
    values (
        'CHQ-TEST-0011', 'c0000000-0000-0000-0000-0000000000c1',
        'd0000000-0000-0000-0000-0000000000d1', '000111', '000111',
        7000, '2027-02-02', '2026-11-25', 'with_agent',
        'a0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a'
    )
    $$,
    NULL,
    NULL,
    'agent A direct INSERT into cheques is denied (create_cheque only)'
);

-- Agent A: create_cheque works, forces with_agent and agent_id = self even if another agent is passed
select lives_ok(
    $$
    select public.create_cheque(
        'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1',
        'RPC0001', 7000, '2027-02-02', '2026-11-25', 'with_agent',
        'b0000000-0000-0000-0000-00000000000b', 'agent rpc test'
    )
    $$,
    'agent A can create a cheque through create_cheque'
);

select is(
    (select agent_id::text || '/' || status::text from public.cheques where cheque_no_norm = 'RPC0001'),
    'a0000000-0000-0000-0000-00000000000a/with_agent',
    'create_cheque forced agent_id to agent A (not B) and status with_agent'
);

select throws_ok(
    $$
    select public.create_cheque(
        'c0000000-0000-0000-0000-0000000000c1', 'd0000000-0000-0000-0000-0000000000d1',
        'RPC0002', 7000, '2027-02-02', '2026-11-25', 'in_office',
        'a0000000-0000-0000-0000-00000000000a'
    )
    $$,
    'P0001',
    'agents can only create cheques with status with_agent',
    'agent A cannot create an in_office cheque through create_cheque'
);

-- Agent A: cannot insert into banks
select throws_ok(
    $$
    insert into public.banks (name, kind)
    values ('Agent Bank Attempt', 'bank')
    $$,
    NULL,
    NULL,
    'agent A cannot insert into banks'
);

-- Agent A: cannot select cash_receipts on agent B's cheque
select is(
    (select count(*)::int from public.cash_receipts
      where cheque_id = 'e0000000-0000-0000-0000-00000000e0b1'),
    0,
    'agent A cannot select cash_receipts on agent B cheque'
);

-- Agent A: can still select a receipt on own cheque (guards against a deny-all policy)
select is(
    (select count(*)::int from public.cash_receipts
      where cheque_id = 'e0000000-0000-0000-0000-00000000e0a1'),
    1,
    'agent A sees the cash receipt on own cheque'
);

-- Admin: sees all cheques and may insert banks
set local role authenticated;
set local request.jwt.claim.sub = 'ad000000-0000-0000-0000-0000000000ad';
set local request.jwt.claims = '{"sub":"ad000000-0000-0000-0000-0000000000ad","role":"authenticated"}';

select is(
    (select count(*)::int from public.cheques
      where ref_code in ('CHQ-TEST-0001', 'CHQ-TEST-0002')),
    2,
    'admin sees both seeded cheques'
);

select lives_ok(
    $$
    insert into public.banks (name, kind)
    values ('Test Bank Two', 'saccos')
    $$,
    'admin can insert into banks'
);

select throws_ok(
    $$
    insert into public.cheques (
        ref_code, party_id, bank_id, cheque_no, cheque_no_norm,
        amount_paisa, maturity_date, received_date, status, agent_id, created_by
    )
    values (
        'CHQ-TEST-0012', 'c0000000-0000-0000-0000-0000000000c1',
        'd0000000-0000-0000-0000-0000000000d1', '000112', '000112',
        7000, '2027-02-02', '2026-11-25', 'in_office',
        null, 'ad000000-0000-0000-0000-0000000000ad'
    )
    $$,
    NULL,
    NULL,
    'admin direct INSERT into cheques is denied (create_cheque only)'
);

select * from finish();

rollback;
