-- Status rework (migration 20261202000015): stale, pdc_hold and cleared removed; closed_full_cash = paid in full.
-- UNVERIFIED: written 2026-12-02 without a local database (Docker was down). Run: npx supabase test db
-- Not covered here: the one-off data migration (it ran before any test can seed old rows, and the CHECK constraint
-- now blocks them). Check it on the hosted copy after the owner applies it:
--   select count(*) from cheque_events where note like 'status rework 2026-12-02%';  -- = number of migrated cheques
--   select count(*) from cheque_events where note = 'status rework 2026-12-02: stale -> bounced';  -- = old stale cheques
--   select count(*) from cheques c join cheque_events e on e.cheque_id = c.id
--    where e.note = 'status rework 2026-12-02: stale -> bounced' and c.status = 'bounced' and c.next_action_date is null;  -- must be 0
-- Mapping (owner 2026-12-02): stale -> bounced (+ follow-up date today+7 if none), pdc_hold -> in_office, cleared -> closed_full_cash.

begin;

select plan(22);

insert into auth.users (id, aud, role, email) values
    ('ad000000-0000-0000-0000-0000000000a1', 'authenticated', 'authenticated', 'sr-admin@test.invalid'),
    ('a0000000-0000-0000-0000-0000000000a2', 'authenticated', 'authenticated', 'sr-agent@test.invalid'),
    ('a0000000-0000-0000-0000-0000000000a3', 'authenticated', 'authenticated', 'sr-agent2@test.invalid');
insert into public.profiles (id, full_name, role, active) values
    ('ad000000-0000-0000-0000-0000000000a1', 'SR Admin', 'admin', true),
    ('a0000000-0000-0000-0000-0000000000a2', 'SR Agent', 'agent', true),
    ('a0000000-0000-0000-0000-0000000000a3', 'SR Agent Two', 'agent', true);
insert into public.banks (id, name, kind) values ('d0000000-0000-0000-0000-0000000000a1', 'SR Bank', 'bank');
insert into public.parties (id, name) values ('c0000000-0000-0000-0000-0000000000a1', 'SR Party');

-- x1 in_office, x2 in_office, x3 with_agent (agent), x4 with_agent (nobody), x5 in_office (agent), x6 deposited.
-- All matured 3 days ago, so the deposit hop is allowed.
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, agent_id, created_by
)
select ('f4000000-0000-0000-0000-0000000000' || v.n)::uuid, 'CHQ-SR-' || v.n,
       'c0000000-0000-0000-0000-0000000000a1', 'd0000000-0000-0000-0000-0000000000a1',
       v.no, v.no, 100000, public.kathmandu_today() - 3, public.kathmandu_today() - 20,
       v.st::public.cheque_status,
       case when v.no = '500004' then 'a0000000-0000-0000-0000-0000000000a3'::uuid
            when v.ag then 'a0000000-0000-0000-0000-0000000000a2'::uuid end,
       'ad000000-0000-0000-0000-0000000000a1'
from (values
    ('b1', '500001', 'in_office',   false),
    ('b2', '500002', 'in_office',   false),
    ('b3', '500003', 'with_agent',  true),
    ('b4', '500004', 'with_agent',  true),
    ('b5', '500005', 'in_office',   true),
    ('b6', '500006', 'deposited',   false)
) as v(n, no, st, ag);

-- 1-4. The transition table.
select is((select count(*)::int from public.allowed_transitions), 36, 'allowed_transitions has 36 rows (31 + 5 from 0018)');
select is((select count(*)::int from public.allowed_transitions where role = 'admin'), 26, '26 admin rows');
select is((select count(*)::int from public.allowed_transitions where role = 'agent'), 10, '10 agent rows');
select is(
    (select count(*)::int from public.allowed_transitions
      where from_status in ('stale', 'pdc_hold', 'cleared') or to_status in ('stale', 'pdc_hold', 'cleared')),
    0, 'no allowed_transitions row names a removed status'
);

-- 5-7. The CHECK constraint refuses the removed labels (the enum keeps them, unused).
select throws_ok(
    $$ insert into public.cheques (ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa, maturity_date, received_date, status, created_by)
       values ('CHQ-SR-x1', 'c0000000-0000-0000-0000-0000000000a1', 'd0000000-0000-0000-0000-0000000000a1', '599991', '599991', 1000,
               public.kathmandu_today(), public.kathmandu_today(), 'cleared', 'ad000000-0000-0000-0000-0000000000a1') $$,
    '23514', NULL, 'status cleared is refused by the CHECK constraint'
);
select throws_ok(
    $$ insert into public.cheques (ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa, maturity_date, received_date, status, created_by)
       values ('CHQ-SR-x2', 'c0000000-0000-0000-0000-0000000000a1', 'd0000000-0000-0000-0000-0000000000a1', '599992', '599992', 1000,
               public.kathmandu_today(), public.kathmandu_today(), 'pdc_hold', 'ad000000-0000-0000-0000-0000000000a1') $$,
    '23514', NULL, 'status pdc_hold is refused by the CHECK constraint'
);
select throws_ok(
    $$ insert into public.cheques (ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa, maturity_date, received_date, status, created_by)
       values ('CHQ-SR-x3', 'c0000000-0000-0000-0000-0000000000a1', 'd0000000-0000-0000-0000-0000000000a1', '599993', '599993', 1000,
               public.kathmandu_today(), public.kathmandu_today(), 'stale', 'ad000000-0000-0000-0000-0000000000a1') $$,
    '23514', NULL, 'status stale is refused by the CHECK constraint'
);

-- Admin.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ad000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);

-- 8-11. Multi-hop: in_office -> closed_full_cash goes through deposited, one event per hop, one version bump per hop.
select is(
    public.move_cheque_path('f4000000-0000-0000-0000-0000000000b1'::uuid, 'closed_full_cash', 1, 'paid in full'),
    3, 'admin path in_office -> closed_full_cash returns version 3 (two hops)'
);
select is(
    (select status::text from public.cheques where id = 'f4000000-0000-0000-0000-0000000000b1'),
    'closed_full_cash', 'cheque is closed_full_cash after the path'
);
select is(
    (select string_agg(from_status::text || '>' || to_status::text, ',' order by id)
       from public.cheque_events where cheque_id = 'f4000000-0000-0000-0000-0000000000b1'),
    'in_office>deposited,deposited>closed_full_cash', 'one event per hop, in order'
);
select is(
    (select note from public.cheque_events where cheque_id = 'f4000000-0000-0000-0000-0000000000b1' and to_status = 'closed_full_cash'),
    'paid in full', 'the note sits on the last hop'
);

-- 12-13. in_office -> bounced via deposited; the bounce gets a follow-up date.
select is(
    public.move_cheque_path('f4000000-0000-0000-0000-0000000000b2'::uuid, 'bounced', 1),
    3, 'admin path in_office -> bounced returns version 3'
);
select isnt(
    (select next_action_date from public.cheques where id = 'f4000000-0000-0000-0000-0000000000b2'),
    null, 'bounce path sets a follow-up date'
);

-- 14-16. Refusals: stale version, receipt-only and own-action targets.
select throws_ok(
    $$ select public.move_cheque_path('f4000000-0000-0000-0000-0000000000b6'::uuid, 'bounced', 9) $$,
    'P0001', NULL, 'stale expected_version raises'
);
select throws_ok(
    $$ select public.move_cheque_path('f4000000-0000-0000-0000-0000000000b6'::uuid, 'partial_cash', 1) $$,
    'P0001', NULL, 'a path may not end in partial_cash (needs a receipt)'
);
select throws_ok(
    $$ select public.move_cheque_path('f4000000-0000-0000-0000-0000000000b6'::uuid, 'with_agent', 1) $$,
    'P0001', NULL, 'a path may not end in with_agent (needs an agent)'
);

-- 17-18. A plain move: deposited -> closed_full_cash (the old "cleared"), no receipt needed.
select is(
    public.transition_cheque('f4000000-0000-0000-0000-0000000000b6'::uuid, 'closed_full_cash', 1),
    2, 'deposited -> closed_full_cash is a plain transition'
);
select is(
    (select to_status::text from public.cheque_events where cheque_id = 'f4000000-0000-0000-0000-0000000000b6' order by id desc limit 1),
    'closed_full_cash', 'and it is logged'
);

-- Agent.
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);

-- 19. Own cheque, with_agent -> closed_full_cash (direct since 0018).
select is(
    public.move_cheque_path('f4000000-0000-0000-0000-0000000000b3'::uuid, 'closed_full_cash', 1),
    2, 'agent with_agent -> closed_full_cash is now one hop (0018), version 2'
);
-- 20. Another agent''s cheque.
select throws_ok(
    $$ select public.move_cheque_path('f4000000-0000-0000-0000-0000000000b4'::uuid, 'closed_full_cash', 1) $$,
    'P0001', NULL, 'agent cannot walk a cheque that is not theirs'
);
-- 21. Agents have nothing from in_office.
select throws_ok(
    $$ select public.move_cheque_path('f4000000-0000-0000-0000-0000000000b5'::uuid, 'bounced', 1) $$,
    'P0001', NULL, 'agent has no path from in_office'
);
-- 22. An agent still cannot use the removed statuses.
select throws_ok(
    $$ select public.transition_cheque('f4000000-0000-0000-0000-0000000000b3'::uuid, 'cleared', 3) $$,
    NULL, NULL, 'transition to the removed status cleared raises'
);

select * from finish();
rollback;
