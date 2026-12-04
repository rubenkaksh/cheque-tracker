-- Agent status moves (migration 20261205000018): follow up with a new date, Full / Partial on a New cheque,
-- returned, and part paid now with the rest on a new cheque.

begin;

select plan(53);

insert into auth.users (id, aud, role, email) values
    ('ad000000-0000-0000-0000-000000000081', 'authenticated', 'authenticated', 'ag-admin@test.invalid'),
    ('a0000000-0000-0000-0000-000000000082', 'authenticated', 'authenticated', 'ag-a@test.invalid'),
    ('a0000000-0000-0000-0000-000000000083', 'authenticated', 'authenticated', 'ag-b@test.invalid');
insert into public.profiles (id, full_name, role, active) values
    ('ad000000-0000-0000-0000-000000000081', 'AG Admin', 'admin', true),
    ('a0000000-0000-0000-0000-000000000082', 'AG Agent A', 'agent', true),
    ('a0000000-0000-0000-0000-000000000083', 'AG Agent B', 'agent', true);
insert into public.banks (id, name, kind) values ('d0000000-0000-0000-0000-000000000081', 'AG Bank', 'bank');
insert into public.parties (id, name) values ('c0000000-0000-0000-0000-000000000081', 'AG Party');

select set_config('app.rpc', 'on', true);
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, agent_id, created_by
)
select ('f8000000-0000-0000-0000-0000000000' || v.n)::uuid, 'CHQ-AG-' || v.n,
       'c0000000-0000-0000-0000-000000000081', 'd0000000-0000-0000-0000-000000000081',
       v.no, v.no, 100000, public.kathmandu_today() + v.d, public.kathmandu_today() - 300,
       v.st::public.cheque_status, v.ag::uuid, 'ad000000-0000-0000-0000-000000000081'
from (values
    ('c1', '800001', 'with_agent', 'a0000000-0000-0000-0000-000000000082', -3),
    ('c2', '800002', 'with_agent', 'a0000000-0000-0000-0000-000000000082', 20),
    ('c3', '800003', 'with_agent', 'a0000000-0000-0000-0000-000000000082', -3),
    ('c4', '800004', 'bounced', 'a0000000-0000-0000-0000-000000000082', -30),
    ('c5', '800005', 'bounced', 'a0000000-0000-0000-0000-000000000082', -30),
    ('c6', '800006', 'with_agent', 'a0000000-0000-0000-0000-000000000083', -3),
    ('c7', '800007', 'with_agent', 'a0000000-0000-0000-0000-000000000082', -250),
    ('c8', '800008', 'deposited', 'a0000000-0000-0000-0000-000000000082', -3),
    ('c9', '800009', 'bounced', 'a0000000-0000-0000-0000-000000000082', -30),
    ('ca', '800010', 'bounced', 'a0000000-0000-0000-0000-000000000082', -30),
    ('cb', '800011', 'bounced', null, -30)
) as v(n, no, st, ag, d);
select set_config('app.rpc', 'off', true);

set local role authenticated;
select is((select count(*)::int from public.allowed_transitions), 36, '36 transition rows');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000082","role":"authenticated"}', true);
-- Follow up (new date) on a New cheque.
select throws_ok($$ select public.postpone_cheque('f8000000-0000-0000-0000-0000000000c1'::uuid, 1, public.kathmandu_today()) $$, 'P0001', null, 'the new date must be after today');
select throws_ok($$ select public.postpone_cheque('f8000000-0000-0000-0000-0000000000c2'::uuid, 1, public.kathmandu_today() + 5) $$, 'P0001', null, 'the new date cannot be before the date written on the cheque');
select throws_ok($$ select public.postpone_cheque('f8000000-0000-0000-0000-0000000000c1'::uuid, 1, (public.kathmandu_today() - 3 + interval '6 months')::date + 1) $$, 'P0001', null, 'no date past 6 months from the cheque date');
select throws_ok($$ select public.postpone_cheque('f8000000-0000-0000-0000-0000000000c6'::uuid, 1, public.kathmandu_today() + 5) $$, 'P0001', null, 'not another agents cheque');
select throws_ok($$ select public.postpone_cheque('f8000000-0000-0000-0000-0000000000c8'::uuid, 1, public.kathmandu_today() + 5) $$, 'P0001', null, 'a deposited cheque cannot be given a new date');
select lives_ok($$ select public.postpone_cheque('f8000000-0000-0000-0000-0000000000c1'::uuid, 1, public.kathmandu_today() + 10, 'party asked') $$, 'agent moves the date');
select is((select maturity_date from public.cheques where id = 'f8000000-0000-0000-0000-0000000000c1'), public.kathmandu_today() + 10, 'maturity date is the new date');
select is((select original_maturity_date from public.cheques where id = 'f8000000-0000-0000-0000-0000000000c1'), public.kathmandu_today() - 3, 'the written date is kept');
select is((select next_action_date from public.cheques where id = 'f8000000-0000-0000-0000-0000000000c1'), public.kathmandu_today() + 10, 'follow-up date is the new date');
select is((select status::text from public.cheques where id = 'f8000000-0000-0000-0000-0000000000c1'), 'with_agent', 'status stays New');
select lives_ok($$ select public.postpone_cheque('f8000000-0000-0000-0000-0000000000c1'::uuid, 2, public.kathmandu_today() + 20) $$, 'a second move is allowed');
select is((select original_maturity_date from public.cheques where id = 'f8000000-0000-0000-0000-0000000000c1'), public.kathmandu_today() - 3, 'the written date does not move');
select throws_ok($$ select public.transition_cheque('f8000000-0000-0000-0000-0000000000c1'::uuid, 'closed_full_cash', 3) $$, 'P0001', null, 'no Full before the new date');
-- Full on a New cheque.
select throws_ok($$ select public.transition_cheque('f8000000-0000-0000-0000-0000000000c2'::uuid, 'closed_full_cash', 1) $$, 'P0001', null, 'no Full on a post-dated cheque');
select throws_ok($$ select public.transition_cheque('f8000000-0000-0000-0000-0000000000c7'::uuid, 'closed_full_cash', 1) $$, 'P0001', null, 'no Full on a cheque more than 6 months old');
select lives_ok($$ select public.transition_cheque('f8000000-0000-0000-0000-0000000000c3'::uuid, 'closed_full_cash', 1, 'paid') $$, 'agent marks a matured New cheque Full');
select is((select balance_paisa from public.cheque_balance where cheque_id = 'f8000000-0000-0000-0000-0000000000c3'), 0::bigint, 'a closed cheque owes nothing without a receipt');
-- Partial on a New cheque.
select lives_ok($$ select public.record_receipt('f8000000-0000-0000-0000-0000000000c7'::uuid, 40000, 'cash', public.kathmandu_today()) $$, 'partial cash on a New cheque');
select is((select status::text from public.cheques where id = 'f8000000-0000-0000-0000-0000000000c7'), 'partial_cash', 'it becomes partly paid');
select is((select balance_paisa from public.cheque_balance where cheque_id = 'f8000000-0000-0000-0000-0000000000c7'), 60000::bigint, 'the rest is outstanding');
-- Returned.
select throws_ok($$ select public.return_cheque('f8000000-0000-0000-0000-0000000000c8'::uuid, 1) $$, 'P0001', null, 'a deposited cheque cannot be returned');
select throws_ok($$ select public.return_cheque('f8000000-0000-0000-0000-0000000000c6'::uuid, 1) $$, 'P0001', null, 'not another agents cheque (return)');
select lives_ok($$ select public.return_cheque('f8000000-0000-0000-0000-0000000000c2'::uuid, 1, 'party left town') $$, 'agent returns a New cheque');
-- Part paid now, the rest on a new cheque.
select throws_ok($$ select public.part_paid_new_cheque('f8000000-0000-0000-0000-0000000000c4'::uuid, 1, 100000, 'cash', public.kathmandu_today(), '900001', public.kathmandu_today() + 30) $$, 'P0001', null, 'the amount must be less than the balance');
select throws_ok($$ select public.part_paid_new_cheque('f8000000-0000-0000-0000-0000000000c4'::uuid, 1, 0, 'cash', public.kathmandu_today(), '900001', public.kathmandu_today() + 30) $$, 'P0001', null, 'a bounced cheque needs a payment');
select throws_ok($$ select public.part_paid_new_cheque('f8000000-0000-0000-0000-0000000000c4'::uuid, 1, 30000, 'cash', public.kathmandu_today(), '800004', public.kathmandu_today() + 30) $$, 'P0001', null, 'the new cheque needs its own number');
select throws_ok($$ select public.part_paid_new_cheque('f8000000-0000-0000-0000-0000000000c4'::uuid, 1, 30000, 'cash', public.kathmandu_today(), '800005', public.kathmandu_today() + 30) $$, 'P0001', null, 'a number already on file is refused');
select is((select count(*)::int from public.cash_receipts where cheque_id = 'f8000000-0000-0000-0000-0000000000c4'), 0, 'the refused call left no receipt behind');
select throws_ok($$ select public.part_paid_new_cheque('f8000000-0000-0000-0000-0000000000c4'::uuid, 1, 30000, 'cash', public.kathmandu_today(), '900001', public.kathmandu_today() - 1) $$, 'P0001', null, 'the new cheque date is not in the past');
select throws_ok($$ select public.part_paid_new_cheque('f8000000-0000-0000-0000-0000000000c8'::uuid, 1, 30000, 'cash', public.kathmandu_today(), '900002', public.kathmandu_today() + 30) $$, 'P0001', null, 'not from deposited');
select lives_ok($$ select public.part_paid_new_cheque('f8000000-0000-0000-0000-0000000000c4'::uuid, 1, 30000, 'cash', public.kathmandu_today(), 'NEW-900001', public.kathmandu_today() + 30) $$, 'agent takes part payment and a new cheque');
select is((select status::text from public.cheques where id = 'f8000000-0000-0000-0000-0000000000c4'), 'replaced', 'old cheque is replaced');
select is((select balance_paisa from public.cheque_balance where cheque_id = 'f8000000-0000-0000-0000-0000000000c4'), 0::bigint, 'the old cheque owes nothing');
select is((select amount_paisa from public.cheques where replaces_cheque_id = 'f8000000-0000-0000-0000-0000000000c4'), 70000::bigint, 'new cheque carries the rest');
select is((select status::text || ' ' || agent_id::text from public.cheques where replaces_cheque_id = 'f8000000-0000-0000-0000-0000000000c4'), 'with_agent a0000000-0000-0000-0000-000000000082', 'new cheque stays with the agent');
select is((select count(*)::int from public.cheque_events where cheque_id = 'f8000000-0000-0000-0000-0000000000c4'), 2, 'receipt event and replace event');
select lives_ok($$ select public.record_receipt('f8000000-0000-0000-0000-0000000000c5'::uuid, 20000, 'cash', public.kathmandu_today()) $$, 'part payment first');
select lives_ok($$ select public.part_paid_new_cheque('f8000000-0000-0000-0000-0000000000c5'::uuid, 2, 0, null, null, '900003', public.kathmandu_today() + 30) $$, 'then a new cheque for the rest with nothing paid now');
select is((select amount_paisa from public.cheques where replaces_cheque_id = 'f8000000-0000-0000-0000-0000000000c5'), 80000::bigint, 'carries the balance');
select lives_ok($$ select public.return_cheque('f8000000-0000-0000-0000-0000000000c9'::uuid, 1) $$, 'agent returns a bounced cheque');
reset role;
select is((select status::text || ' ' || coalesce(agent_id::text, '-') from public.cheques where id = 'f8000000-0000-0000-0000-0000000000c2'), 'in_office -', 'returned New cheque is back in the office');
select is((select status::text || ' ' || coalesce(agent_id::text, '-') from public.cheques where id = 'f8000000-0000-0000-0000-0000000000c9'), 'bounced -', 'returned bounced cheque stays bounced');
select is((select payload ->> 'agent_id' from public.cheque_events where cheque_id = 'f8000000-0000-0000-0000-0000000000c2' order by id desc limit 1), 'a0000000-0000-0000-0000-000000000082'::text, 'the event remembers who returned it');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ad000000-0000-0000-0000-000000000081","role":"authenticated"}', true);
select lives_ok($$ select public.return_cheque('f8000000-0000-0000-0000-0000000000c6'::uuid, 1) $$, 'admin returns any agents cheque');
select throws_ok($$ select public.return_cheque('f8000000-0000-0000-0000-0000000000c9'::uuid, 2) $$, 'P0001', null, 'nothing to return when no agent holds it');

-- Follow up (new date) on a bounced cheque: back to New.
select throws_ok($$ select public.postpone_cheque('f8000000-0000-0000-0000-0000000000cb'::uuid, 1, public.kathmandu_today() + 5) $$, 'P0001', null, 'a bounced cheque with no agent cannot go back to New');
select throws_ok($$ select public.transition_cheque('f8000000-0000-0000-0000-0000000000ca'::uuid, 'with_agent', 1) $$, 'P0001', null, 'no way back to New without a new date');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000082","role":"authenticated"}', true);
select lives_ok($$ select public.postpone_cheque('f8000000-0000-0000-0000-0000000000ca'::uuid, 1, public.kathmandu_today() + 15, 'pays later') $$, 'agent gives a bounced cheque a new date');
select is((select status::text || ' ' || agent_id::text from public.cheques where id = 'f8000000-0000-0000-0000-0000000000ca'), 'with_agent a0000000-0000-0000-0000-000000000082', 'it is New again with the same agent');
select is((select (maturity_date = public.kathmandu_today() + 15 and original_maturity_date = public.kathmandu_today() - 30 and next_action_date = maturity_date) from public.cheques where id = 'f8000000-0000-0000-0000-0000000000ca'), true, 'new date set, written date kept');
select is((select from_status::text || ' ' || to_status::text from public.cheque_events where cheque_id = 'f8000000-0000-0000-0000-0000000000ca'), 'bounced with_agent', 'history shows the move back');
reset role;
select public.auto_bounce_overdue() \g /dev/null
select is((select status::text from public.cheques where id = 'f8000000-0000-0000-0000-0000000000ca'), 'with_agent', 'the nightly job leaves it until the new date passes');

select * from finish();
rollback;
