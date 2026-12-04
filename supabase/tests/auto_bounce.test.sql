-- auto_bounce_overdue (migration 0017). Verify: npx supabase test db

begin;

select plan(8);

insert into auth.users (id, aud, role, email) values
    ('ad000000-0000-0000-0000-0000000000f1', 'authenticated', 'authenticated', 'ab-admin@test.invalid'),
    ('a0000000-0000-0000-0000-0000000000f2', 'authenticated', 'authenticated', 'ab-agent@test.invalid');
insert into public.profiles (id, full_name, role, active) values
    ('ad000000-0000-0000-0000-0000000000f1', 'Ab Admin', 'admin', true),
    ('a0000000-0000-0000-0000-0000000000f2', 'Ab Agent', 'agent', true);
insert into public.banks (id, name, kind) values
    ('d0000000-0000-0000-0000-0000000000f1', 'Ab Bank', 'bank');
insert into public.parties (id, name) values
    ('c0000000-0000-0000-0000-0000000000f1', 'Ab Party');

-- f1-f3 overdue, not yet banked. f4 matures today. f5 overdue but deposited. f6 overdue but soft-deleted.
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
    maturity_date, received_date, status, agent_id, created_by
)
select ('e3000000-0000-0000-0000-0000000000' || v.n)::uuid, 'CHQ-AB-' || v.n,
       'c0000000-0000-0000-0000-0000000000f1', 'd0000000-0000-0000-0000-0000000000f1',
       v.no, v.no, 100000, public.kathmandu_today() + v.days, public.kathmandu_today() - 10,
       v.status::public.cheque_status, v.agent::uuid, 'ad000000-0000-0000-0000-0000000000f1'
from (values
    ('f1', '400001', -1, 'in_office', null),
    ('f2', '400002', -3, 'with_agent', 'a0000000-0000-0000-0000-0000000000f2'),
    ('f3', '400003', -2, 'paid_at_office', null),
    ('f4', '400004', 0, 'in_office', null),
    ('f5', '400005', -5, 'deposited', null),
    ('f6', '400006', -5, 'in_office', null)
) as v (n, no, days, status, agent);

select set_config('app.rpc', 'on', true);
update public.cheques set deleted_at = now() where id = 'e3000000-0000-0000-0000-0000000000f6';
select set_config('app.rpc', 'off', true);

select is(public.auto_bounce_overdue(), 3, 'moves the three overdue cheques that were never banked');

select is(
    (select count(*)::int from public.cheques
      where cheque_no in ('400001', '400002', '400003') and status = 'bounced'
        and next_action_date = public.kathmandu_today() + 7),
    3, 'they are bounced with a follow-up date a week out');

select is(
    (select count(*)::int from public.cheques
      where (cheque_no = '400004' and status = 'in_office')
         or (cheque_no = '400005' and status = 'deposited')
         or (cheque_no = '400006' and status = 'in_office')),
    3, 'maturing today, deposited and deleted cheques are left alone');

select is(
    (select count(*)::int from public.cheques
      where cheque_no = '400002' and agent_id = 'a0000000-0000-0000-0000-0000000000f2'),
    1, 'the agent keeps the cheque');

select is(
    (select count(*)::int from public.cheque_events e join public.cheques c on c.id = e.cheque_id
      where c.cheque_no in ('400001', '400002', '400003') and e.note = 'auto: overdue'
        and e.actor_id is null and e.to_status = 'bounced' and e.from_status <> 'bounced'),
    3, 'each move is logged as a system event');

select is(public.auto_bounce_overdue(), 0, 'a second run does nothing');

select is(
    (select count(*)::int from public.cheque_events where note = 'auto: overdue'
        and cheque_id::text like 'e3000000-%'),
    3, 'and writes no more events');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ad000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);

select throws_ok(
    $$ select public.auto_bounce_overdue() $$,
    '42501', 'permission denied for function auto_bounce_overdue',
    'app users cannot run it');

select * from finish();
rollback;
