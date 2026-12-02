-- Card: admin soft delete of a cheque (normal list and month view share one control).
-- Soft delete only: the row and its cheque_events history stay; deleted_at hides it from every
-- select (admin included) and frees its bank/number/party for re-entry.
-- Admin (active) only, optimistic lock like update_cheque, one 'deleted' event for the audit trail.

alter table public.cheques add column if not exists deleted_at timestamptz;
alter table public.cheques add column if not exists deleted_by uuid references public.profiles (id);

-- A deleted cheque no longer blocks entering the same bank + number + party again.
drop index if exists public.cheques_hard_block_uq;
create unique index cheques_hard_block_uq
    on public.cheques (bank_id, cheque_no_norm, party_id)
    where status <> 'replaced' and deleted_at is null;

-- Deleted rows are invisible to the API (agents and admins).
drop policy if exists cheques_select on public.cheques;
create policy cheques_select on public.cheques for select to authenticated
    using (deleted_at is null and (public.current_role_name() = 'admin' or agent_id = auth.uid()));

create or replace function public.delete_cheque(cheque_id uuid, expected_version int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_uid uuid;
    r public.cheques%rowtype;
begin
    v_uid := public.require_active_admin();

    select * into r from public.cheques c where c.id = cheque_id and c.deleted_at is null for update;
    if not found then
        raise exception 'cheque not found';
    end if;
    if r.version <> expected_version then
        raise exception 'stale version: cheque was changed by someone else (expected %, found %)',
            expected_version, r.version;
    end if;

    update public.cheques c
       set deleted_at = now(), deleted_by = v_uid
     where c.id = cheque_id;

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, payload)
    values (cheque_id, r.status, r.status, v_uid, 'deleted',
            jsonb_build_object('deleted', jsonb_build_object('old', false, 'new', true)));
end;
$$;

revoke all on function public.delete_cheque(uuid, int) from public, anon;
grant execute on function public.delete_cheque(uuid, int) to authenticated;


-- Review fixes (Opus, PR #12): a deleted cheque must not block re-entry, and must not be changed.
-- 1) Duplicate checks in create_cheque / update_cheque ignore deleted rows (bodies copied from 0008 / 0009,
--    only the `deleted_at is null` filter added). replace_cheque leans on the unique index, which already skips them.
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
    -- 0008: an initial pdc_hold needs a future maturity_date (same rule as transition_cheque).
    if initial_status = 'pdc_hold' and maturity_date <= v_today then
        raise exception 'pdc_hold needs a maturity_date in the future';
    end if;

    -- C.7 hard block.
    if exists (
        select 1 from public.cheques c
        where c.bank_id = bank_id and c.cheque_no_norm = v_norm
          and c.party_id = party_id and c.status <> 'replaced' and c.deleted_at is null
    ) then
        raise exception 'duplicate cheque: same bank, cheque number and party already exists';
    end if;
    -- C.7 soft warning.
    if not coalesce(force_soft_dup, false) then
        if exists (
            select 1 from public.cheques c
            where c.bank_id = bank_id and c.cheque_no_norm = v_norm
              and c.party_id <> party_id and c.status <> 'replaced' and c.deleted_at is null
        ) then
            raise exception 'duplicate warning: same bank and cheque number exists for another party (set force_soft_dup to continue)';
        end if;
        if exists (
            select 1 from public.cheques c
            where c.party_id = party_id and c.amount_paisa = amount_paisa
              and c.maturity_date = maturity_date and c.status <> 'replaced' and c.deleted_at is null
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

create or replace function public.update_cheque(
    cheque_id uuid,
    expected_version int,
    patch jsonb
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_uid uuid;
    v_today date := public.kathmandu_today();
    v_allowed text[] := array['cheque_no', 'amount_paisa', 'bank_id', 'party_id',
                              'received_date', 'maturity_date', 'agent_id', 'note'];
    v_key text;
    r public.cheques%rowtype;
    n public.cheques%rowtype;
    v_norm text;
    v_received bigint;
    v_changes jsonb := '{}'::jsonb;
begin
    v_uid := public.require_active_admin();
    if patch is null or jsonb_typeof(patch) <> 'object' then
        raise exception 'patch must be a JSON object';
    end if;
    for v_key in select k from jsonb_object_keys(patch) as k loop
        if not (v_key = any (v_allowed)) then
            raise exception 'field % cannot be edited', v_key;
        end if;
    end loop;

    select * into r from public.cheques c where c.id = cheque_id for update;
    if not found then
        raise exception 'cheque not found';
    end if;
    if r.version <> expected_version then
        raise exception 'stale version: cheque was changed by someone else (expected %, found %)',
            expected_version, r.version;
    end if;
    if r.status in ('cleared', 'closed_full_cash', 'replaced', 'party_flagged') then
        raise exception 'cheque in status % can no longer be edited', r.status;
    end if;

    n := r;
    if patch ? 'cheque_no' then
        n.cheque_no := trim(patch ->> 'cheque_no');
        n.cheque_no_norm := upper(regexp_replace(coalesce(n.cheque_no, ''), '[\s-]', '', 'g'));
        if n.cheque_no_norm !~ '^[A-Z0-9]{4,20}$' then
            raise exception 'invalid cheque_no: after removing spaces and dashes it must be 4-20 letters or digits';
        end if;
    end if;
    if patch ? 'amount_paisa' then
        n.amount_paisa := (patch ->> 'amount_paisa')::bigint;
        if n.amount_paisa is null or n.amount_paisa <= 0 then
            raise exception 'invalid amount: must be greater than 0';
        end if;
    end if;
    if patch ? 'bank_id' then
        n.bank_id := (patch ->> 'bank_id')::uuid;
        if n.bank_id is null or not exists (select 1 from public.banks b where b.id = n.bank_id) then
            raise exception 'bank not found';
        end if;
    end if;
    if patch ? 'party_id' then
        n.party_id := (patch ->> 'party_id')::uuid;
        if n.party_id is null or not exists (select 1 from public.parties p where p.id = n.party_id) then
            raise exception 'party not found';
        end if;
    end if;
    if patch ? 'received_date' then
        n.received_date := (patch ->> 'received_date')::date;
    end if;
    if patch ? 'maturity_date' then
        n.maturity_date := (patch ->> 'maturity_date')::date;
    end if;
    if patch ? 'agent_id' then
        n.agent_id := (patch ->> 'agent_id')::uuid;
        if n.agent_id is not null and not exists (
            select 1 from public.profiles pr
            where pr.id = n.agent_id and pr.role = 'agent' and pr.active = true
        ) then
            raise exception 'agent not found or not active';
        end if;
    end if;
    if patch ? 'note' then
        n.note := patch ->> 'note';
        if n.note is not null and char_length(n.note) > 500 then
            raise exception 'note must be at most 500 characters';
        end if;
    end if;

    if n.received_date is null or n.maturity_date is null then
        raise exception 'maturity_date and received_date are required';
    end if;
    if n.received_date <> r.received_date and n.received_date > v_today then
        raise exception 'received_date cannot be in the future';
    end if;
    if (n.received_date <> r.received_date or n.maturity_date <> r.maturity_date)
       and n.maturity_date > (n.received_date + interval '12 months')::date then
        raise exception 'maturity_date is more than 12 months after received_date';
    end if;
    if r.status = 'pdc_hold' and n.maturity_date <> r.maturity_date and n.maturity_date <= v_today then
        raise exception 'pdc_hold needs a maturity_date in the future';
    end if;
    if r.status = 'with_agent' and n.agent_id is null then
        raise exception 'agent_id is required when status is with_agent';
    end if;

    if n.amount_paisa <> r.amount_paisa then
        select coalesce(sum(x.amount_paisa), 0) into v_received
          from public.cash_receipts x where x.cheque_id = cheque_id;
        if n.amount_paisa < v_received then
            raise exception 'amount cannot be below the % paisa already received', v_received;
        end if;
    end if;

    if n.cheque_no_norm <> r.cheque_no_norm or n.bank_id <> r.bank_id or n.party_id <> r.party_id then
        if exists (
            select 1 from public.cheques c
            where c.id <> cheque_id and c.bank_id = n.bank_id
              and c.cheque_no_norm = n.cheque_no_norm and c.party_id = n.party_id
              and c.status <> 'replaced' and c.deleted_at is null
        ) then
            raise exception 'duplicate cheque: same bank, cheque number and party already exists';
        end if;
    end if;

    -- Changed fields only, old and new.
    if n.cheque_no is distinct from r.cheque_no then
        v_changes := v_changes || jsonb_build_object('cheque_no', jsonb_build_object('old', r.cheque_no, 'new', n.cheque_no));
    end if;
    if n.amount_paisa is distinct from r.amount_paisa then
        v_changes := v_changes || jsonb_build_object('amount_paisa', jsonb_build_object('old', r.amount_paisa, 'new', n.amount_paisa));
    end if;
    if n.bank_id is distinct from r.bank_id then
        v_changes := v_changes || jsonb_build_object('bank_id', jsonb_build_object('old', r.bank_id, 'new', n.bank_id));
    end if;
    if n.party_id is distinct from r.party_id then
        v_changes := v_changes || jsonb_build_object('party_id', jsonb_build_object('old', r.party_id, 'new', n.party_id));
    end if;
    if n.received_date is distinct from r.received_date then
        v_changes := v_changes || jsonb_build_object('received_date', jsonb_build_object('old', r.received_date, 'new', n.received_date));
    end if;
    if n.maturity_date is distinct from r.maturity_date then
        v_changes := v_changes || jsonb_build_object('maturity_date', jsonb_build_object('old', r.maturity_date, 'new', n.maturity_date));
    end if;
    if n.agent_id is distinct from r.agent_id then
        v_changes := v_changes || jsonb_build_object('agent_id', jsonb_build_object('old', r.agent_id, 'new', n.agent_id));
    end if;
    if n.note is distinct from r.note then
        v_changes := v_changes || jsonb_build_object('note', jsonb_build_object('old', r.note, 'new', n.note));
    end if;
    if v_changes = '{}'::jsonb then
        raise exception 'nothing to change';
    end if;

    perform set_config('app.rpc', 'on', true);
    begin
        update public.cheques c
           set cheque_no = n.cheque_no, cheque_no_norm = n.cheque_no_norm,
               amount_paisa = n.amount_paisa, bank_id = n.bank_id, party_id = n.party_id,
               received_date = n.received_date, maturity_date = n.maturity_date,
               agent_id = n.agent_id, note = n.note
         where c.id = cheque_id;
    exception when unique_violation then
        perform set_config('app.rpc', 'off', true);
        raise exception 'duplicate cheque: same bank, cheque number and party already exists';
    end;
    perform set_config('app.rpc', 'off', true);

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, payload)
    values (cheque_id, r.status, r.status, v_uid, 'edited', v_changes);

    return r.version + 1;
end;
$$;

-- 2) Deleted rows are frozen: every RPC that changes a cheque (transition, receipt, replace, update, remark date)
--    ends in an UPDATE of public.cheques, so one trigger covers them all. The delete itself passes (old.deleted_at is null).
create or replace function public.guard_deleted_cheque()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if old.deleted_at is not null then
        raise exception 'cheque not found';
    end if;
    return new;
end;
$$;

create trigger cheques_guard_deleted
before update on public.cheques
for each row execute function public.guard_deleted_cheque();
