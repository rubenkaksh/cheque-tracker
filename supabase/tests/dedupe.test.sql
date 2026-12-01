-- Card P12 — create_cheque dedupe and validation contract test (pgTAP)
-- Spec: docs/audit/opus-review.md C.2 (data model), C.4 (create_cheque, line 194),
-- C.7 (duplicate signature, lines 231-244).
-- Written BEFORE migrations exist: this intentionally fails until
-- supabase/migrations (0001_schema.sql, 0004_rpc.sql) land; it must stay valid SQL either way.
-- Verify: npx supabase test db

begin;

select plan(10);

-- Setup (superuser). Fixed ids:
--   admin  ...0a1   bank one ...0b1   bank two ...0b2   party one ...0c1   party two ...0c2

insert into auth.users (id, email)
values ('00000000-0000-0000-0000-0000000000a1', 'dedupe-admin@test.invalid');

insert into public.profiles (id, full_name, role, active)
values ('00000000-0000-0000-0000-0000000000a1', 'Dedupe Test Admin', 'admin', true);

insert into public.banks (id, name, kind, active)
values
    ('00000000-0000-0000-0000-0000000000b1', 'Test Bank One', 'bank', true),
    ('00000000-0000-0000-0000-0000000000b2', 'Test SACCOS Two', 'saccos', true);

insert into public.parties (id, name)
values
    ('00000000-0000-0000-0000-0000000000c1', 'Test Party One'),
    ('00000000-0000-0000-0000-0000000000c2', 'Test Party Two');

-- A cheque already in status 'replaced' (status is RPC-only, so seed it as superuser).
-- Same bank, cheque_no_norm and party as the replacement case below.
insert into public.cheques (
    id, ref_code, party_id, bank_id, cheque_no, cheque_no_norm,
    amount_paisa, maturity_date, received_date, status, agent_id, created_by
)
values (
    gen_random_uuid(), 'CHQ-2083-9001',
    '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b2',
    'RPL-5555', 'RPL5555',
    333300, date '2027-03-15', date '2026-11-20', 'replaced',
    '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1'
);

-- Impersonation helper. Runs create_cheque as the admin with the RLS role
-- 'authenticated' and the JWT sub set, then resets the role so pgTAP keeps working.
-- received_date is fixed (2026-11-20, before today) and initial_status is 'with_agent'
-- with the admin as agent, so every call differs only in the fields under test.
create function pg_temp.create_as_admin(
    p_party uuid,
    p_bank uuid,
    p_cheque_no text,
    p_amount bigint,
    p_maturity date,
    p_force boolean default false
)
returns text
language plpgsql
as $fn$
declare
    v_ref text;
begin
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
    set local role authenticated;
    v_ref := public.create_cheque(
        p_party, p_bank, p_cheque_no, p_amount, p_maturity, date '2026-11-20',
        'with_agent', '00000000-0000-0000-0000-0000000000a1', null, p_force
    );
    reset role;
    return v_ref;
exception when others then
    reset role;
    raise;
end
$fn$;

create temp table created_ref (ref text);

-- 1-2. First create succeeds and returns a CHQ ref_code.
select lives_ok(
    $$ insert into created_ref (ref)
       select pg_temp.create_as_admin(
           '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
           ' ab-1234', 500000, date '2027-01-15'
       ) $$,
    'first create_cheque succeeds (party one, bank one, cheque no " ab-1234")'
);

select matches(
    coalesce((select ref from created_ref limit 1), ''),
    '^CHQ-[0-9]{4}-[0-9]+$',
    'create_cheque returns a CHQ-<BS year>-<seq> ref_code'
);

-- 3. Same bank, same party, cheque_no differing only by case/spaces/dashes: hard block.
select throws_ilike(
    $$ select pg_temp.create_as_admin(
           '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
           'AB1234', 500000, date '2027-01-15'
       ) $$,
    '%duplicate%',
    'same (bank, cheque_no_norm, party) is hard-blocked (" ab-1234" vs "AB1234")'
);

-- 4-5. Same bank and cheque_no_norm, different party: soft duplicate unless forced.
select throws_ilike(
    $$ select pg_temp.create_as_admin(
           '00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000b1',
           'AB1234', 250000, date '2027-02-15'
       ) $$,
    '%duplicate%',
    'same (bank, cheque_no_norm) with another party is a soft duplicate without force_soft_dup'
);

select lives_ok(
    $$ select pg_temp.create_as_admin(
           '00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000b1',
           'AB1234', 250000, date '2027-02-15', true
       ) $$,
    'same (bank, cheque_no_norm) with another party succeeds with force_soft_dup = true'
);

-- 6-7. Same party, amount and maturity, different cheque_no: soft duplicate unless forced.
-- Party two now has a row with amount 250000 and maturity 2027-02-15 (from step 5).
select throws_ilike(
    $$ select pg_temp.create_as_admin(
           '00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000b2',
           'ZX7777', 250000, date '2027-02-15'
       ) $$,
    '%duplicate%',
    'same (party, amount, maturity) with a different cheque_no is a soft duplicate without force_soft_dup'
);

select lives_ok(
    $$ select pg_temp.create_as_admin(
           '00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000b2',
           'ZX7777', 250000, date '2027-02-15', true
       ) $$,
    'same (party, amount, maturity) with a different cheque_no succeeds with force_soft_dup = true'
);

-- 8. A 'replaced' cheque does not block a new row with the same (bank, cheque_no_norm, party).
select lives_ok(
    $$ select pg_temp.create_as_admin(
           '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b2',
           'rpl-5555', 444400, date '2027-04-15'
       ) $$,
    'a cheque with status replaced does not block a new row with the same (bank, cheque_no_norm, party)'
);

-- 9. cheque_no 'ab' (too short after normalisation) is rejected.
select throws_ilike(
    $$ select pg_temp.create_as_admin(
           '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
           'ab', 100000, date '2027-05-15'
       ) $$,
    '%cheque_no%',
    'cheque_no "ab" (too short) is rejected'
);

-- 10. amount_paisa 0 is rejected.
select throws_ilike(
    $$ select pg_temp.create_as_admin(
           '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
           'ZR0000', 0, date '2027-05-15'
       ) $$,
    '%amount%',
    'amount_paisa 0 is rejected'
);

select * from finish();

rollback;
