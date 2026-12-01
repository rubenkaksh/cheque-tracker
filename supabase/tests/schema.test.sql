-- Card P10 — schema contract test (pgTAP)
-- Spec: docs/audit/opus-review.md section C.2 (lines 141-154).
-- Written BEFORE migrations exist: this intentionally fails until
-- supabase/migrations lands; it must stay valid SQL either way.
-- Verify: npx supabase test db

begin;

select plan(21);

-- Tables (7)
select has_table('public', 'profiles', 'public.profiles exists');
select has_table('public', 'banks', 'public.banks exists');
select has_table('public', 'parties', 'public.parties exists');
select has_table('public', 'cheques', 'public.cheques exists');
select has_table('public', 'cheque_events', 'public.cheque_events exists');
select has_table('public', 'cash_receipts', 'public.cash_receipts exists');
select has_table('public', 'allowed_transitions', 'public.allowed_transitions exists');

-- View (1)
select has_view('public', 'cheque_balance', 'public.cheque_balance view exists');

-- Enum cheque_status: exactly these 15 labels, any order (2)
select enum_has_labels(
    'public',
    'cheque_status',
    array[
        'with_agent', 'paid_at_office', 'in_office', 'pdc_hold', 'deposited',
        'cleared', 'bounced', 'enquiry', 'stale', 'closed_full_cash',
        'partial_cash', 'replaced', 'redeposit', 'bad_debt', 'party_flagged'
    ],
    'cheque_status has exactly the 15 specified labels'
);

select is(
    (
        select count(*)::int
          from pg_enum e
          join pg_type t on t.oid = e.enumtypid
          join pg_namespace n on n.oid = t.typnamespace
         where n.nspname = 'public'
           and t.typname = 'cheque_status'
    ),
    15,
    'cheque_status has exactly 15 values in pg_enum'
);

-- Columns (8)
select col_type_is('public', 'cheques', 'amount_paisa', 'bigint', 'cheques.amount_paisa is bigint');
select col_type_is('public', 'cheques', 'version', 'integer', 'cheques.version is int');
select col_type_is('public', 'cheques', 'maturity_date', 'date', 'cheques.maturity_date is date');
select col_type_is('public', 'cheques', 'received_date', 'date', 'cheques.received_date is date');
select has_column('public', 'cheques', 'ref_code', 'cheques.ref_code exists');
select has_column('public', 'cheques', 'cheque_no_norm', 'cheques.cheque_no_norm exists');
select has_column('public', 'parties', 'name_norm', 'parties.name_norm exists');
select col_is_unique('public', 'parties', 'name_norm', 'parties.name_norm is unique');

-- Check constraints (3): each insert must fail with SQLSTATE 23514 (check_violation)
select throws_ok(
    $$
    insert into public.banks (id, name, kind)
    values (gen_random_uuid(), 'pgtap-kind-probe', 'x')
    $$,
    '23514',
    NULL,
    'banks.kind allows only bank|saccos'
);

select throws_ok(
    $$
    insert into public.profiles (id, full_name, role)
    values (gen_random_uuid(), 'pgtap-role-probe', 'x')
    $$,
    '23514',
    NULL,
    'profiles.role allows only admin|agent'
);

select throws_ok(
    $$
    insert into public.cash_receipts (id, cheque_id, amount_paisa, method, received_on, received_by)
    values (
        gen_random_uuid(),
        '00000000-0000-0000-0000-000000000001',
        0,
        'cash',
        current_date,
        '00000000-0000-0000-0000-000000000002'
    )
    $$,
    '23514',
    NULL,
    'cash_receipts.amount_paisa must be > 0'
);

select * from finish();

rollback;
