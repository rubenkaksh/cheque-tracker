-- UNVERIFIED after status rework (0015): edited 2026-12-02 without a local database (Docker down).
-- Card P13 — cheque_events / transition behaviour test (pgTAP)
-- Spec: docs/audit/opus-review.md C.2 (cheque_events, cheques), C.3 (transitions),
-- C.4 (create_cheque, transition_cheque).
-- Written BEFORE migrations exist: this intentionally fails until
-- supabase/migrations lands; it must stay valid SQL either way.
-- Verify: npx supabase test db

begin;

select plan(14);

-- Fixed fixture ids (superuser setup, bypasses RLS).
-- Auth user id = profile id = admin.
-- auth.users insert is needed because profiles.id references auth.users.
insert into auth.users (id, email)
values ('00000000-0000-0000-0000-00000000a001', 'admin.pgtap@example.test');

insert into public.profiles (id, full_name, role, active)
values ('00000000-0000-0000-0000-00000000a001', 'pgTAP Admin', 'admin', true);

insert into public.banks (id, name, kind, active)
values ('00000000-0000-0000-0000-00000000b001', 'pgTAP Bank', 'bank', true);

insert into public.parties (id, name)
values ('00000000-0000-0000-0000-00000000c001', 'pgTAP Party');

-- Impersonate the admin for RPC calls. Superuser is restored with `reset role`.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001","role":"authenticated"}', true);

-- 1. Create a cheque with a FUTURE maturity date (in_office, not yet depositable).
select lives_ok(
    $$
    select public.create_cheque(
        party_id => '00000000-0000-0000-0000-00000000c001'::uuid,
        bank_id => '00000000-0000-0000-0000-00000000b001'::uuid,
        cheque_no => '100001',
        amount_paisa => 500000,
        maturity_date => current_date + 90,
        received_date => current_date,
        initial_status => 'in_office',
        agent_id => null,
        note => 'pgtap future cheque',
        force_soft_dup => false
    )
    $$,
    'create_cheque with future maturity succeeds as admin'
);

-- 2. Create a second cheque with a PAST maturity date.
--    DEVIATION FROM BRIEF WORDING: the brief says to deposit the same future cheque
--    after moving its maturity into the past. That would need a direct UPDATE of
--    maturity_date, which is not a sanctioned path. Instead this separate cheque is
--    created with a past maturity date so that transition 'deposited' is allowed
--    (C.3: in_office -> deposited requires maturity_date <= today).
select lives_ok(
    $$
    select public.create_cheque(
        party_id => '00000000-0000-0000-0000-00000000c001'::uuid,
        bank_id => '00000000-0000-0000-0000-00000000b001'::uuid,
        cheque_no => '100002',
        amount_paisa => 250000,
        maturity_date => current_date - 30,
        received_date => current_date - 40,
        initial_status => 'in_office',
        agent_id => null,
        note => 'pgtap past cheque',
        force_soft_dup => false
    )
    $$,
    'create_cheque with past maturity succeeds as admin'
);

-- Back to superuser for reads and privileged checks.
reset role;

-- Capture ids and the pre-transition version for later assertions.
do $$
begin
    perform set_config('test.future_id',
        (select id::text from public.cheques where cheque_no = '100001'), true);
    perform set_config('test.past_id',
        (select id::text from public.cheques where cheque_no = '100002'), true);
    perform set_config('test.past_version_before',
        (select version::text from public.cheques where cheque_no = '100002'), true);
end $$;

-- 3. After create: exactly 1 cheque_events row for the future cheque.
select is(
    (select count(*)::int from public.cheque_events
      where cheque_id = current_setting('test.future_id')::uuid),
    1,
    'after create there is exactly 1 cheque_events row'
);

-- 4. That row has from_status null.
select is(
    (select from_status::text from public.cheque_events
      where cheque_id = current_setting('test.future_id')::uuid),
    null::text,
    'creation event has from_status null'
);

-- 5. That row has to_status in_office.
select is(
    (select to_status::text from public.cheque_events
      where cheque_id = current_setting('test.future_id')::uuid),
    'in_office',
    'creation event has to_status in_office'
);

-- 6. cheque_events rejects UPDATE even for a privileged (superuser) role.
select throws_ok(
    $$update public.cheque_events set note = 'tampered' where cheque_id = current_setting('test.future_id')::uuid$$,
    NULL,
    NULL,
    'cheque_events rejects UPDATE (append-only trigger, superuser)'
);

-- 7. cheque_events rejects DELETE even for a privileged (superuser) role.
select throws_ok(
    $$delete from public.cheque_events where cheque_id = current_setting('test.future_id')::uuid$$,
    NULL,
    NULL,
    'cheque_events rejects DELETE (append-only trigger, superuser)'
);

-- 8. Direct status update as authenticated is rejected (only RPCs write status).
set local role authenticated;
select throws_ok(
    $$update public.cheques set status = 'closed_full_cash' where id = current_setting('test.future_id')::uuid$$,
    NULL,
    NULL,
    'direct update of cheques.status as authenticated is rejected'
);
reset role;

-- 9. Deposit the past-maturity cheque via transition_cheque as the admin.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001","role":"authenticated"}', true);
select lives_ok(
    $$
    select public.transition_cheque(
        current_setting('test.past_id')::uuid,
        'deposited',
        current_setting('test.past_version_before')::int,
        'pgtap deposit'
    )
    $$,
    'transition_cheque to deposited succeeds for past-maturity cheque'
);
reset role;

-- 10. After the transition there are exactly 2 events for that cheque.
select is(
    (select count(*)::int from public.cheque_events
      where cheque_id = current_setting('test.past_id')::uuid),
    2,
    'after deposit there are exactly 2 cheque_events rows'
);

-- 11. cheques.version increased by exactly 1.
select is(
    (select version::int from public.cheques
      where id = current_setting('test.past_id')::uuid),
    current_setting('test.past_version_before')::int + 1,
    'cheques.version increased by 1 after transition'
);

-- 12. Re-running transition_cheque with the OLD expected_version raises (optimistic lock).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000a001","role":"authenticated"}', true);
select throws_ok(
    $$
    select public.transition_cheque(
        current_setting('test.past_id')::uuid,
        'closed_full_cash',
        current_setting('test.past_version_before')::int,
        'pgtap stale version'
    )
    $$,
    NULL,
    NULL,
    'transition_cheque with stale expected_version raises'
);
reset role;

-- 13. The rejected stale call left the status at deposited.
select is(
    (select status::text from public.cheques
      where id = current_setting('test.past_id')::uuid),
    'deposited',
    'rejected stale transition leaves status deposited'
);

-- 14. The rejected stale call left the version unchanged.
select is(
    (select version::int from public.cheques
      where id = current_setting('test.past_id')::uuid),
    current_setting('test.past_version_before')::int + 1,
    'rejected stale transition does not change version'
);

select * from finish();

rollback;
