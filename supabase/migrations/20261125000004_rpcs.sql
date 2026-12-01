-- Card P19 - RPCs: create_cheque, transition_cheque, record_receipt, upsert_party.
-- Spec: docs/audit/opus-review.md C.3, C.4, C.5, C.7. All SECURITY DEFINER.
-- Domain errors are plain `raise exception` (SQLSTATE P0001).

create sequence public.cheque_ref_seq;

create or replace function public.kathmandu_today()
returns date
language sql
stable
set search_path = ''
as $$ select (now() at time zone 'Asia/Kathmandu')::date; $$;

create or replace function public.upsert_party(
    name text, phone text default null, address text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_id uuid;
    v_name text := trim(name);
begin
    if auth.uid() is null or public.current_role_name() is null then
        raise exception 'not authenticated';
    end if;
    if v_name is null or char_length(v_name) < 2 or char_length(v_name) > 120 then
        raise exception 'party name must be 2-120 characters';
    end if;
    insert into public.parties (name, phone, address)
    values (v_name, phone, address)
    on conflict (name_norm) do update
        set phone = coalesce(excluded.phone, public.parties.phone),
            address = coalesce(excluded.address, public.parties.address)
    returning id into v_id;
    return v_id;
end;
$$;

create or replace function public.create_cheque(
    party_id uuid,
    bank_id uuid,
    cheque_no text,
    amount_paisa bigint,
    maturity_date date,
    received_date date,
    initial_status public.cheque_status,
    agent_id uuid,
    note text default null,
    force_soft_dup boolean default false
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_uid uuid := auth.uid();
    v_role text := public.current_role_name();
    v_today date := public.kathmandu_today();
    v_norm text;
    v_ref text;
    v_id uuid;
    v_bs int;
begin
    if v_uid is null or v_role is null then
        raise exception 'not authenticated';
    end if;

    v_norm := upper(regexp_replace(coalesce(cheque_no, ''), '[\s-]', '', 'g'));
    if v_norm !~ '^[A-Z0-9]{4,20}$' then
        raise exception 'invalid cheque_no: after removing spaces and dashes it must be 4-20 letters or digits';
    end if;
    if amount_paisa is null or amount_paisa <= 0 then
        raise exception 'invalid amount: must be greater than 0';
    end if;
    if maturity_date is null or received_date is null then
        raise exception 'maturity_date and received_date are required';
    end if;
    if received_date > v_today then
        raise exception 'received_date cannot be in the future';
    end if;
    if maturity_date > (received_date + interval '12 months')::date then
        raise exception 'maturity_date is more than 12 months after received_date';
    end if;
    if note is not null and char_length(note) > 500 then
        raise exception 'note must be at most 500 characters';
    end if;

    -- C.5: agents create with_agent only, for themselves. Admin may start in
    -- with_agent, paid_at_office, in_office or pdc_hold.
    if v_role = 'agent' then
        if initial_status <> 'with_agent' then
            raise exception 'agents can only create cheques with status with_agent';
        end if;
        agent_id := v_uid;
    elsif initial_status not in ('with_agent', 'paid_at_office', 'in_office', 'pdc_hold') then
        raise exception 'initial_status % is not allowed for a new cheque', initial_status;
    end if;
    if initial_status = 'with_agent' and agent_id is null then
        raise exception 'agent_id is required when status is with_agent';
    end if;

    -- C.7 hard block.
    if exists (
        select 1 from public.cheques c
        where c.bank_id = bank_id and c.cheque_no_norm = v_norm
          and c.party_id = party_id and c.status <> 'replaced'
    ) then
        raise exception 'duplicate cheque: same bank, cheque number and party already exists';
    end if;
    -- C.7 soft warning.
    if not coalesce(force_soft_dup, false) then
        if exists (
            select 1 from public.cheques c
            where c.bank_id = bank_id and c.cheque_no_norm = v_norm
              and c.party_id <> party_id and c.status <> 'replaced'
        ) then
            raise exception 'duplicate warning: same bank and cheque number exists for another party (set force_soft_dup to continue)';
        end if;
        if exists (
            select 1 from public.cheques c
            where c.party_id = party_id and c.amount_paisa = amount_paisa
              and c.maturity_date = maturity_date and c.status <> 'replaced'
        ) then
            raise exception 'duplicate warning: same party, amount and maturity date exists (set force_soft_dup to continue)';
        end if;
    end if;

    -- Approximate BS year: AD year + 56, or +57 from mid-April.
    v_bs := extract(year from v_today)::int
            + case when (extract(month from v_today)::int, extract(day from v_today)::int) >= (4, 14)
                   then 57 else 56 end;
    v_ref := 'CHQ-' || v_bs || '-' || lpad(nextval('public.cheque_ref_seq')::text, 4, '0');

    begin
        insert into public.cheques (
            ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
            maturity_date, received_date, status, agent_id, note, created_by
        )
        values (
            v_ref, party_id, bank_id, trim(cheque_no), v_norm, amount_paisa,
            maturity_date, received_date, initial_status, agent_id, note, v_uid
        )
        returning id into v_id;
    exception when unique_violation then
        raise exception 'duplicate cheque: same bank, cheque number and party already exists';
    end;

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note)
    values (v_id, null, initial_status, v_uid, note);

    return v_ref;
end;
$$;

create or replace function public.transition_cheque(
    cheque_id uuid,
    to_status public.cheque_status,
    expected_version int,
    note text default null
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_uid uuid := auth.uid();
    v_role text := public.current_role_name();
    v_today date := public.kathmandu_today();
    r public.cheques%rowtype;
begin
    if v_uid is null or v_role is null then
        raise exception 'not authenticated';
    end if;
    select * into r from public.cheques c where c.id = cheque_id for update;
    if not found then
        raise exception 'cheque not found';
    end if;
    if r.version <> expected_version then
        raise exception 'stale version: cheque was changed by someone else (expected %, found %)',
            expected_version, r.version;
    end if;
    if v_role = 'agent' and r.agent_id is distinct from v_uid then
        raise exception 'agents can only move their own cheques';
    end if;
    if not exists (
        select 1 from public.allowed_transitions t
        where t.from_status = r.status and t.to_status = to_status and t.role = v_role
    ) then
        raise exception 'transition % -> % is not allowed for role %', r.status, to_status, v_role;
    end if;
    if r.status in ('bounced', 'partial_cash') and to_status in ('partial_cash', 'closed_full_cash') then
        raise exception 'use record_receipt to move a cheque to %', to_status;
    end if;
    if to_status = 'deposited' and r.maturity_date > v_today then
        raise exception 'cannot deposit before maturity_date';
    end if;
    if to_status = 'pdc_hold' and r.maturity_date <= v_today then
        raise exception 'pdc_hold needs a maturity_date in the future';
    end if;

    perform set_config('app.rpc', 'on', true);
    update public.cheques c
       set status = to_status,
           deposited_at = case when to_status in ('deposited', 'redeposit') then v_today else c.deposited_at end
     where c.id = cheque_id;
    perform set_config('app.rpc', 'off', true);

    if to_status = 'party_flagged' then
        update public.parties p
           set is_flagged = true, flag_reason = coalesce(note, 'bad debt'),
               flagged_at = now(), flagged_by = v_uid
         where p.id = r.party_id;
    end if;

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note)
    values (cheque_id, r.status, to_status, v_uid, note);

    return r.version + 1;
end;
$$;

create or replace function public.record_receipt(
    cheque_id uuid,
    amount_paisa bigint,
    method text,
    received_on date,
    note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_uid uuid := auth.uid();
    v_role text := public.current_role_name();
    r public.cheques%rowtype;
    v_received bigint;
    v_target public.cheque_status;
    v_rid uuid;
begin
    if v_uid is null or v_role is null then
        raise exception 'not authenticated';
    end if;
    if method is null or method not in ('cash', 'bank_transfer') then
        raise exception 'invalid method: only cash or bank_transfer';
    end if;
    if amount_paisa is null or amount_paisa <= 0 then
        raise exception 'invalid amount: must be greater than 0';
    end if;
    if received_on is null then
        raise exception 'received_on is required';
    end if;
    select * into r from public.cheques c where c.id = cheque_id for update;
    if not found then
        raise exception 'cheque not found';
    end if;
    if v_role = 'agent' and r.agent_id is distinct from v_uid then
        raise exception 'agents can only record receipts on their own cheques';
    end if;
    if r.status not in ('bounced', 'partial_cash') then
        raise exception 'receipts are only accepted on bounced or partial_cash cheques (status is %)', r.status;
    end if;
    select coalesce(sum(x.amount_paisa), 0) into v_received
      from public.cash_receipts x where x.cheque_id = cheque_id;
    if amount_paisa > r.amount_paisa - v_received then
        raise exception 'receipt amount exceeds the outstanding balance of % paisa', r.amount_paisa - v_received;
    end if;

    v_target := case when amount_paisa = r.amount_paisa - v_received
                     then 'closed_full_cash' else 'partial_cash' end;
    if v_target <> r.status and not exists (
        select 1 from public.allowed_transitions t
        where t.from_status = r.status and t.to_status = v_target and t.role = v_role
    ) then
        raise exception 'transition % -> % is not allowed for role %', r.status, v_target, v_role;
    end if;

    insert into public.cash_receipts (cheque_id, amount_paisa, method, received_on, received_by, note)
    values (cheque_id, amount_paisa, method, received_on, v_uid, note)
    returning id into v_rid;

    perform set_config('app.rpc', 'on', true);
    update public.cheques c set status = v_target where c.id = cheque_id;
    perform set_config('app.rpc', 'off', true);

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, receipt_id)
    values (cheque_id, r.status, v_target, v_uid, note, v_rid);

    return v_rid;
end;
$$;

revoke all on function public.kathmandu_today() from public, anon;
revoke all on function public.upsert_party(text, text, text) from public, anon;
revoke all on function public.create_cheque(uuid, uuid, text, bigint, date, date, public.cheque_status, uuid, text, boolean) from public, anon;
revoke all on function public.transition_cheque(uuid, public.cheque_status, int, text) from public, anon;
revoke all on function public.record_receipt(uuid, bigint, text, date, text) from public, anon;
revoke all on function public.current_role_name() from public, anon;
grant execute on function public.kathmandu_today() to authenticated;
grant execute on function public.upsert_party(text, text, text) to authenticated;
grant execute on function public.create_cheque(uuid, uuid, text, bigint, date, date, public.cheque_status, uuid, text, boolean) to authenticated;
grant execute on function public.transition_cheque(uuid, public.cheque_status, int, text) to authenticated;
grant execute on function public.record_receipt(uuid, bigint, text, date, text) to authenticated;
grant execute on function public.current_role_name() to authenticated;
