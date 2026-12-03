-- UNVERIFIED after status rework (0015): edited 2026-12-02 without a local database (Docker down).
-- add_remark + with_agent -> deposited (migration 0010). Verify: npx supabase test db

begin;

select plan(18);

insert into auth.users (id, aud, role, email) values
    ('ad000000-0000-0000-0000-0000000000f1', 'authenticated', 'authenticated', 'rem-admin@test.invalid'),
    ('a0000000-0000-0000-0000-0000000000f2', 'authenticated', 'authenticated', 'rem-agent@test.invalid'),
    ('a0000000-0000-0000-0000-0000000000f3', 'authenticated', 'authenticated', 'rem-agent2@test.invalid');
insert into public.profiles (id, full_name, role, active) values
    ('ad000000-0000-0000-0000-0000000000f1', 'Rem Admin', 'admin', true),
    ('a0000000-0000-0000-0000-0000000000f2', 'Rem Agent', 'agent', true),
    ('a0000000-0000-0000-0000-0000000000f3', 'Rem Agent Two', 'agent', true);
insert into public.banks (id, name, kind) values
    ('d0000000-0000-0000-0000-0000000000f1', 'Rem Bank', 'bank');
insert into public.parties (id, name) values
    ('c0000000-0000-0000-0000-0000000000f1', 'Rem Party');

-- r1 bounced (agent f2), r2 closed_full_cash, r3 with_agent matured (agent f2).
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, agent_id, created_by
)
select ('e1000000-0000-0000-0000-0000000000' || v.n)::uuid, 'CHQ-REM-' || v.n,
       'c0000000-0000-0000-0000-0000000000f1', 'd0000000-0000-0000-0000-0000000000f1',
       v.no, v.no, 100000, public.kathmandu_today() - 3, public.kathmandu_today() - 20,
       v.st::public.cheque_status,
       case when v.n in ('a1', 'a3', 'a4', 'a5') then 'a0000000-0000-0000-0000-0000000000f2'::uuid end,
       'ad000000-0000-0000-0000-0000000000f1'
from (values
    ('a1', '200001', 'bounced'),
    ('a2', '200002', 'closed_full_cash'),
    ('a3', '200003', 'with_agent'),
    ('a4', '200004', 'with_agent'),
    ('a5', '200005', 'with_agent')
) as v (n, no, st);

-- Admin session.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ad000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);

select lives_ok(
    $$ select public.add_remark('e1000000-0000-0000-0000-0000000000a1'::uuid, 'Called party, promised Friday') $$,
    'admin adds a remark'
);
select is(
    (select count(*)::int from public.cheque_events
      where cheque_id = 'e1000000-0000-0000-0000-0000000000a1'
        and payload ->> 'kind' = 'remark' and from_status = to_status and note = 'Called party, promised Friday'),
    1, 'remark written as a same-status event with payload kind remark'
);
select is(
    (select version from public.cheques where id = 'e1000000-0000-0000-0000-0000000000a1'),
    1, 'a plain remark does not bump the cheque version'
);
select lives_ok(
    $$ select public.add_remark('e1000000-0000-0000-0000-0000000000a1'::uuid, 'Visit again', public.kathmandu_today() + 3) $$,
    'admin sets a follow-up date with a remark'
);
select is(
    (select next_action_date from public.cheques where id = 'e1000000-0000-0000-0000-0000000000a1'),
    public.kathmandu_today() + 3, 'next_action_date updated'
);
select throws_ok(
    $$ select public.add_remark('e1000000-0000-0000-0000-0000000000a1'::uuid, '   ') $$,
    'P0001', 'remark cannot be empty', 'blank remark raises'
);
select throws_ok(
    $$ select public.add_remark('e1000000-0000-0000-0000-0000000000a1'::uuid, 'x', public.kathmandu_today() - 1) $$,
    'P0001', 'follow-up date cannot be in the past', 'past follow-up date raises'
);
select throws_ok(
    $$ select public.add_remark('e1000000-0000-0000-0000-0000000000a2'::uuid, 'x', public.kathmandu_today() + 1) $$,
    'P0001', 'cannot set a follow-up date on a cheque in status closed_full_cash', 'follow-up date on a closed_full_cash cheque raises'
);

-- Agent sessions.
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
select lives_ok(
    $$ select public.add_remark('e1000000-0000-0000-0000-0000000000a1'::uuid, 'Party not at shop') $$,
    'agent adds a remark on own cheque'
);
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-0000000000f3","role":"authenticated"}', true);
select throws_ok(
    $$ select public.add_remark('e1000000-0000-0000-0000-0000000000a1'::uuid, 'not mine') $$,
    'P0001', 'agents can only add remarks to their own cheques', 'agent cannot remark on another agent''s cheque'
);

-- with_agent -> deposited (admin), matured cheque.
select set_config('request.jwt.claims', '{"sub":"ad000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
select lives_ok(
    $$ select public.transition_cheque('e1000000-0000-0000-0000-0000000000a3'::uuid, 'deposited', 1) $$,
    'admin moves a matured with_agent cheque straight to deposited'
);
select is(
    (select status::text from public.cheques where id = 'e1000000-0000-0000-0000-0000000000a3'),
    'deposited', 'status is deposited'
);

-- Agent withdraw flow: own with_agent cheque -> deposited -> bounced -> follow-up remark.
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-0000000000f3","role":"authenticated"}', true);
select throws_ok(
    $$ select public.transition_cheque('e1000000-0000-0000-0000-0000000000a4'::uuid, 'deposited', 1) $$,
    'P0001', 'agents can only move their own cheques', 'agent cannot deposit another agent''s cheque'
);
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
select lives_ok(
    $$ select public.transition_cheque('e1000000-0000-0000-0000-0000000000a4'::uuid, 'deposited', 1) $$,
    'agent deposits own matured cheque at the bank'
);
select lives_ok(
    $$ select public.transition_cheque('e1000000-0000-0000-0000-0000000000a4'::uuid, 'bounced', 2) $$,
    'agent records the bounce'
);
select is(
    (select next_action_date from public.cheques where id = 'e1000000-0000-0000-0000-0000000000a4'),
    public.kathmandu_today() + 7, 'bounce sets follow-up date to today + 7'
);
select lives_ok(
    $$ select public.add_remark('e1000000-0000-0000-0000-0000000000a4'::uuid, 'Party promised cash next week') $$,
    'agent logs a follow-up remark on the bounced cheque'
);
select throws_ok(
    $$ select public.transition_cheque('e1000000-0000-0000-0000-0000000000a5'::uuid, 'closed_full_cash', 1) $$,
    'P0001', null, 'agent cannot close a cheque that was never deposited'
);

select * from finish();
rollback;
