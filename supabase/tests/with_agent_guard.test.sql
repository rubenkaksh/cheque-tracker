-- with_agent needs an agent (migration 0012). Verify: npx supabase test db

begin;

select plan(6);

insert into auth.users (id, aud, role, email) values
    ('ad000000-0000-0000-0000-0000000000e1', 'authenticated', 'authenticated', 'wag-admin@test.invalid'),
    ('a0000000-0000-0000-0000-0000000000e2', 'authenticated', 'authenticated', 'wag-agent@test.invalid');
insert into public.profiles (id, full_name, role, active) values
    ('ad000000-0000-0000-0000-0000000000e1', 'Wag Admin', 'admin', true),
    ('a0000000-0000-0000-0000-0000000000e2', 'Wag Agent', 'agent', true);
insert into public.banks (id, name, kind) values
    ('d0000000-0000-0000-0000-0000000000e1', 'Wag Bank', 'bank');
insert into public.parties (id, name) values
    ('c0000000-0000-0000-0000-0000000000e1', 'Wag Party');

-- b1 in office, no agent. b2 in office, agent set.
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, agent_id, created_by
)
select ('e2000000-0000-0000-0000-0000000000' || v.n)::uuid, 'CHQ-WAG-' || v.n,
       'c0000000-0000-0000-0000-0000000000e1', 'd0000000-0000-0000-0000-0000000000e1',
       v.no, v.no, 100000, public.kathmandu_today() + 30, public.kathmandu_today() - 2,
       'in_office', v.agent::uuid, 'ad000000-0000-0000-0000-0000000000e1'
from (values
    ('b1', '300001', null),
    ('b2', '300002', 'a0000000-0000-0000-0000-0000000000e2')
) as v (n, no, agent);

-- A legacy row already stuck in with_agent with no agent (as on hosted before 0012):
-- inserted with the guard disabled to model data written before the migration.
alter table public.cheques disable trigger cheques_with_agent_needs_agent;
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, agent_id, created_by
) values (
    'e2000000-0000-0000-0000-0000000000b3', 'CHQ-WAG-b3',
    'c0000000-0000-0000-0000-0000000000e1', 'd0000000-0000-0000-0000-0000000000e1',
    '300003', '300003', 100000, public.kathmandu_today() + 30, public.kathmandu_today() - 2,
    'with_agent', null, 'ad000000-0000-0000-0000-0000000000e1'
);
alter table public.cheques enable trigger cheques_with_agent_needs_agent;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ad000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);

select throws_ok(
    $$ select public.transition_cheque('e2000000-0000-0000-0000-0000000000b1'::uuid, 'with_agent', 1) $$,
    'assign an agent before moving the cheque to with_agent',
    'admin cannot move an office cheque with no agent to with_agent'
);
select is(
    (select status::text from public.cheques where id = 'e2000000-0000-0000-0000-0000000000b1'),
    'in_office', 'the refused cheque stays in office'
);
select lives_ok(
    $$ select public.transition_cheque('e2000000-0000-0000-0000-0000000000b2'::uuid, 'with_agent', 1) $$,
    'a cheque with an agent assigned moves to with_agent'
);
select throws_ok(
    $$ select public.update_cheque('e2000000-0000-0000-0000-0000000000b2'::uuid, 2, jsonb_build_object('agent_id', null)) $$,
    NULL, NULL,
    'clearing the agent of a with_agent cheque is refused'
);
select lives_ok(
    $$ select public.update_cheque('e2000000-0000-0000-0000-0000000000b3'::uuid, 1,
         jsonb_build_object('agent_id', 'a0000000-0000-0000-0000-0000000000e2')) $$,
    'a legacy with_agent cheque with no agent can be given one'
);
select is(
    (select agent_id::text from public.cheques where id = 'e2000000-0000-0000-0000-0000000000b3'),
    'a0000000-0000-0000-0000-0000000000e2', 'the legacy cheque now names its agent'
);

select * from finish();
rollback;
