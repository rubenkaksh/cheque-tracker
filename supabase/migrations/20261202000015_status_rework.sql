-- Status rework (owner-approved 2026-12-02): remove stale, pdc_hold and cleared.
--   cleared      -> closed_full_cash (now means "paid in full", whether by clearing or by cash)
--   pdc_hold     -> in_office
--   stale        -> bounced (owner decision 2026-12-02: a stale cheque is past the 6-month deposit window, so it is
--                   a recovery case; it gets a follow-up date today+7 if it has none, as every move to bounced does)
-- NOT YET APPLIED to hosted; UNVERIFIED locally (Docker was down when written): run `supabase test db`.
--
-- Enum handling (lower-risk choice): the three enum labels STAY in public.cheque_status, unused.
-- Postgres cannot drop an enum label, and recreating the type would mean rewriting the append-only
-- cheque_events history (and every function/column that uses the type). Instead:
--   1) every cheque in a removed status is moved (soft-deleted rows included), one cheque_events row each,
--   2) a CHECK constraint forbids the three labels on public.cheques.status,
--   3) allowed_transitions and every RPC stop mentioning them.
-- Existing cheque_events rows keep their old from/to labels (history stays truthful).

-- The whole file is one transaction, so a failure part-way cannot leave cheques_guard_deleted disabled.
begin;

-- 1) Data migration. The status guard needs app.rpc; soft-deleted rows are frozen by cheques_guard_deleted,
--    so that one trigger is switched off for this migration only (the migration runs as the table owner).
alter table public.cheques disable trigger cheques_guard_deleted;

select set_config('app.rpc', 'on', true);
-- One statement: the UPDATE and the event rows come from the same RETURNING, so a cheque cannot be moved
-- without its event (or the other way round). cheque_events is append-only: INSERT only, actor_id null
-- (a system move, not a person).
with moved as (
    update public.cheques c
       set status = (case o.old_status when 'cleared' then 'closed_full_cash'
                                       when 'stale' then 'bounced'
                                       else 'in_office' end)::public.cheque_status,
           next_action_date = case when o.old_status = 'stale'
                                   then coalesce(c.next_action_date, public.kathmandu_today() + 7)
                                   else c.next_action_date end
      from (select id, status as old_status
              from public.cheques
             where status in ('stale', 'pdc_hold', 'cleared')) o
     where c.id = o.id
 returning c.id as cheque_id, o.old_status, c.status as new_status
)
insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note)
select m.cheque_id, m.old_status, m.new_status, null,
       case when m.old_status = 'stale' then 'status rework 2026-12-02: stale -> bounced' else 'status rework 2026-12-02' end
  from moved m;
select set_config('app.rpc', 'off', true);

alter table public.cheques enable trigger cheques_guard_deleted;

alter table public.cheques
    add constraint cheques_status_not_removed
    check (status not in ('stale', 'pdc_hold', 'cleared'));

-- 2) The transition table, replaced wholesale.
delete from public.allowed_transitions;
insert into public.allowed_transitions (from_status, to_status, role) values
    -- admin
    ('with_agent',    'in_office',        'admin'),
    ('with_agent',    'deposited',        'admin'),
    ('paid_at_office','in_office',        'admin'),
    ('in_office',     'with_agent',       'admin'),
    ('in_office',     'deposited',        'admin'),
    ('deposited',     'closed_full_cash', 'admin'),
    ('deposited',     'partial_cash',     'admin'),
    ('deposited',     'bounced',          'admin'),
    ('deposited',     'enquiry',          'admin'),
    ('enquiry',       'closed_full_cash', 'admin'),
    ('enquiry',       'bounced',          'admin'),
    ('redeposit',     'closed_full_cash', 'admin'),
    ('redeposit',     'bounced',          'admin'),
    ('redeposit',     'enquiry',          'admin'),
    ('bounced',       'redeposit',        'admin'),
    ('bounced',       'replaced',         'admin'),
    ('bounced',       'partial_cash',     'admin'),
    ('bounced',       'closed_full_cash', 'admin'),
    ('bounced',       'bad_debt',         'admin'),
    ('partial_cash',  'closed_full_cash', 'admin'),
    ('partial_cash',  'replaced',         'admin'),
    ('partial_cash',  'bad_debt',         'admin'),
    ('bad_debt',      'party_flagged',    'admin'),
    ('bad_debt',      'closed_full_cash', 'admin'),
    -- agent (own cheques only, enforced in the RPCs)
    ('with_agent',    'deposited',        'agent'),
    ('deposited',     'closed_full_cash', 'agent'),
    ('deposited',     'partial_cash',     'agent'),
    ('deposited',     'bounced',          'agent'),
    ('bounced',       'partial_cash',     'agent'),
    ('bounced',       'closed_full_cash', 'agent'),
    ('partial_cash',  'closed_full_cash', 'agent');

-- 3) RPCs, recreated without the removed statuses.

-- transition_cheque: same as 0008 minus the stale / pdc_hold rules. closed_full_cash is now a plain move
-- from deposited / enquiry / redeposit (the old "cleared"); from bounced / partial_cash / bad_debt it still
-- needs record_receipt (money). partial_cash is always record_receipt.
create or replace function public.transition_cheque(
    cheque_id uuid,
    to_status public.cheque_status,
    expected_version int,
    note text default null,
    next_action_date date default null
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
    if to_status = 'partial_cash'
       or (to_status = 'closed_full_cash' and r.status not in ('deposited', 'enquiry', 'redeposit')) then
        raise exception 'use record_receipt to move a cheque to %', to_status;
    end if;
    if to_status = 'replaced' then
        raise exception 'use replace_cheque to move a cheque to replaced';
    end if;
    if to_status = 'deposited' and r.maturity_date > v_today then
        raise exception 'cannot deposit before maturity_date';
    end if;
    if to_status = 'deposited' and v_today > (r.maturity_date + interval '6 months')::date then
        raise exception 'cannot deposit: cheque is more than 6 months past maturity_date (stale)';
    end if;

    perform set_config('app.rpc', 'on', true);
    update public.cheques c
       set status = to_status,
           deposited_at = case when to_status in ('deposited', 'redeposit') then v_today else c.deposited_at end,
           next_action_date = case when to_status = 'bounced'
                                   then coalesce(next_action_date, v_today + 7)
                                   else c.next_action_date end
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

-- record_receipt: as 0008, plus 'deposited' is now an accepted source (deposited -> partial_cash / closed_full_cash).
create or replace function public.record_receipt(
    cheque_id uuid,
    amount_paisa bigint,
    method text,
    received_on date,
    note text default null,
    next_action_date date default null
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
    v_today date := public.kathmandu_today();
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
    if r.status not in ('deposited', 'bounced', 'partial_cash', 'bad_debt') then
        raise exception 'receipts are only accepted on deposited, bounced, partial_cash or bad_debt cheques (status is %)', r.status;
    end if;
    if r.status = 'bad_debt' and v_role <> 'admin' then
        raise exception 'only an admin can record a receipt on a bad_debt cheque';
    end if;
    select coalesce(sum(x.amount_paisa), 0) into v_received
      from public.cash_receipts x where x.cheque_id = cheque_id;
    if amount_paisa > r.amount_paisa - v_received then
        raise exception 'receipt amount exceeds the outstanding balance of % paisa', r.amount_paisa - v_received;
    end if;

    -- Full balance -> closed_full_cash. Partial -> partial_cash, except bad_debt stays bad_debt.
    v_target := case when amount_paisa = r.amount_paisa - v_received then 'closed_full_cash'
                     when r.status = 'bad_debt' then 'bad_debt'
                     else 'partial_cash' end;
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
    update public.cheques c
       set status = v_target,
           next_action_date = case when v_target in ('partial_cash', 'bad_debt')
                                   then coalesce(next_action_date, v_today + 7)
                                   else c.next_action_date end
     where c.id = cheque_id;
    perform set_config('app.rpc', 'off', true);

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, receipt_id)
    values (cheque_id, r.status, v_target, v_uid, note, v_rid);

    return v_rid;
end;
$$;

-- replace_cheque: as 0008, but the new cheque always starts in_office (pdc_hold is gone; the maturity date
-- alone says whether it is post-dated).
create or replace function public.replace_cheque(
    cheque_id uuid,
    expected_version int,
    new_cheque_no text,
    note text default null,
    new_maturity_date date default null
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
    r public.cheques%rowtype;
    v_norm text;
    v_received bigint;
    v_balance bigint;
    v_maturity date;
    v_status public.cheque_status := 'in_office';
    v_ref text;
    v_new_id uuid;
    v_bs int;
begin
    if v_uid is null or v_role is null then
        raise exception 'not authenticated';
    end if;
    if v_role <> 'admin' then
        raise exception 'only an admin can replace a cheque';
    end if;
    if note is not null and char_length(note) > 500 then
        raise exception 'note must be at most 500 characters';
    end if;
    v_norm := upper(regexp_replace(coalesce(new_cheque_no, ''), '[\s-]', '', 'g'));
    if v_norm !~ '^[A-Z0-9]{4,20}$' then
        raise exception 'invalid cheque_no: after removing spaces and dashes it must be 4-20 letters or digits';
    end if;

    select * into r from public.cheques c where c.id = cheque_id for update;
    if not found then
        raise exception 'cheque not found';
    end if;
    if r.version <> expected_version then
        raise exception 'stale version: cheque was changed by someone else (expected %, found %)',
            expected_version, r.version;
    end if;
    if not exists (
        select 1 from public.allowed_transitions t
        where t.from_status = r.status and t.to_status = 'replaced' and t.role = v_role
    ) then
        raise exception 'transition % -> replaced is not allowed for role %', r.status, v_role;
    end if;

    select coalesce(sum(x.amount_paisa), 0) into v_received
      from public.cash_receipts x where x.cheque_id = cheque_id;
    v_balance := r.amount_paisa - v_received;
    if v_balance <= 0 then
        raise exception 'nothing to replace: the cheque has no outstanding balance';
    end if;

    v_maturity := coalesce(new_maturity_date, r.maturity_date);
    if v_maturity > (v_today + interval '12 months')::date then
        raise exception 'maturity_date is more than 12 months from today';
    end if;

    perform set_config('app.rpc', 'on', true);
    update public.cheques c set status = 'replaced' where c.id = cheque_id;
    perform set_config('app.rpc', 'off', true);

    v_bs := extract(year from v_today)::int
            + case when (extract(month from v_today)::int, extract(day from v_today)::int) >= (4, 14)
                   then 57 else 56 end;
    v_ref := 'CHQ-' || v_bs || '-' || lpad(nextval('public.cheque_ref_seq')::text, 4, '0');

    begin
        insert into public.cheques (
            ref_code, party_id, bank_id, cheque_no, cheque_no_norm, amount_paisa,
            maturity_date, received_date, status, agent_id, replaces_cheque_id, note, created_by
        )
        values (
            v_ref, r.party_id, r.bank_id, trim(new_cheque_no), v_norm, v_balance,
            v_maturity, v_today, v_status, r.agent_id, r.id, note, v_uid
        )
        returning id into v_new_id;
    exception when unique_violation then
        raise exception 'duplicate cheque: same bank, cheque number and party already exists';
    end;

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note)
    values (cheque_id, r.status, 'replaced', v_uid, note);
    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note)
    values (v_new_id, null, v_status, v_uid, note);

    return v_ref;
end;
$$;

-- admin_reset_status: as 0014 (party_flagged still refused as a target), plus the removed statuses are refused as a target
-- and closed_full_cash is allowed as a source (receipts still block).
create or replace function public.admin_reset_status(
    cheque_id uuid,
    expected_version int,
    new_status public.cheque_status,
    reason text
)
returns int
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
    if reason is null or btrim(reason) = '' then
        raise exception 'a reason is required to reset a status';
    end if;
    if new_status in ('partial_cash', 'closed_full_cash', 'replaced') then
        raise exception 'cannot reset to %: it is tied to cash receipts or a replacement', new_status;
    end if;
    if new_status in ('stale', 'pdc_hold', 'cleared') then
        raise exception 'status % no longer exists', new_status;
    end if;
    -- kept from 0014: party_flagged also sets parties.is_flagged; a bare status reset would leave an unflagged party
    if new_status = 'party_flagged' then
        raise exception 'cannot reset to party_flagged: flag the party instead';
    end if;

    select * into r from public.cheques c where c.id = cheque_id for update;
    if not found or r.deleted_at is not null then
        raise exception 'cheque not found';
    end if;
    if r.version <> expected_version then
        raise exception 'stale version: cheque was changed by someone else (expected %, found %)',
            expected_version, r.version;
    end if;
    -- closed_full_cash is a valid source (a paid-in-full cheque closed by mistake); receipts still block the reset.
    if r.status in ('partial_cash', 'replaced')
       or exists (select 1 from public.cash_receipts cr where cr.cheque_id = r.id) then
        raise exception 'cannot reset a cheque that has cash receipts or was replaced';
    end if;
    if r.status = new_status then
        raise exception 'cheque is already %', new_status;
    end if;

    perform set_config('app.rpc', 'on', true);
    update public.cheques c set status = new_status where c.id = cheque_id;
    perform set_config('app.rpc', 'off', true);

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note)
    values (cheque_id, r.status, new_status, v_uid, 'admin_reset: ' || btrim(reason));

    return r.version + 1;
end;
$$;

-- move_cheque_path: walk allowed_transitions from the cheque's current status to target_status, atomically.
-- One cheque_events row per hop (each hop is a normal, logged move). Rules per hop are the same as
-- transition_cheque: role edges only, no hop into partial_cash / replaced / with_agent (those need their own
-- RPC), closed_full_cash only from deposited / enquiry / redeposit, deposit maturity window, party flag on
-- party_flagged. The shortest path wins. Optimistic lock on expected_version. The note goes on the last hop;
-- earlier hops are marked 'via path to <target>'.
create or replace function public.move_cheque_path(
    cheque_id uuid,
    target_status public.cheque_status,
    expected_version int,
    note text default null,
    next_action_date date default null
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
    v_path public.cheque_status[];
    v_from public.cheque_status;
    v_to public.cheque_status;
    v_last int;
    i int;
    v_version int;
begin
    if v_uid is null or v_role is null then
        raise exception 'not authenticated';
    end if;
    select * into r from public.cheques c where c.id = cheque_id and c.deleted_at is null for update;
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
    if r.status = target_status then
        raise exception 'cheque is already %', target_status;
    end if;
    if target_status in ('partial_cash', 'replaced', 'with_agent') then
        raise exception 'cannot move a cheque to % by path: use its own action', target_status;
    end if;

    with recursive walk(cur, path) as (
        select r.status, array[r.status]
        union all
        select t.to_status, w.path || t.to_status
          from walk w
          join public.allowed_transitions t on t.from_status = w.cur and t.role = v_role
         where w.cur <> target_status
           and not (t.to_status = any (w.path))
           and array_length(w.path, 1) < 6
           and t.to_status not in ('partial_cash', 'replaced', 'with_agent')
           and (t.to_status <> 'closed_full_cash' or t.from_status in ('deposited', 'enquiry', 'redeposit'))
    )
    select w.path into v_path
      from walk w
     where w.cur = target_status
     order by array_length(w.path, 1)
     limit 1;

    if v_path is null then
        raise exception 'no allowed path from % to % for role %', r.status, target_status, v_role;
    end if;
    v_last := array_length(v_path, 1);

    for i in 2 .. v_last loop
        v_from := v_path[i - 1];
        v_to := v_path[i];
        if v_to = 'deposited' and r.maturity_date > v_today then
            raise exception 'cannot deposit before maturity_date';
        end if;
        if v_to = 'deposited' and v_today > (r.maturity_date + interval '6 months')::date then
            raise exception 'cannot deposit: cheque is more than 6 months past maturity_date (stale)';
        end if;

        perform set_config('app.rpc', 'on', true);
        update public.cheques c
           set status = v_to,
               deposited_at = case when v_to in ('deposited', 'redeposit') then v_today else c.deposited_at end,
               next_action_date = case when v_to = 'bounced'
                                       then coalesce(next_action_date, v_today + 7)
                                       else c.next_action_date end
         where c.id = cheque_id;
        perform set_config('app.rpc', 'off', true);

        if v_to = 'party_flagged' then
            update public.parties p
               set is_flagged = true, flag_reason = coalesce(note, 'bad debt'),
                   flagged_at = now(), flagged_by = v_uid
             where p.id = r.party_id;
        end if;

        insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note)
        values (cheque_id, v_from, v_to, v_uid,
                case when i = v_last then note else 'via path to ' || target_status end);
    end loop;

    select c.version into v_version from public.cheques c where c.id = cheque_id;
    return v_version;
end;
$$;

-- create_cheque / update_cheque / add_remark: bodies copied from 0013 / 0013 / 0010 with only the removed-status rules deleted.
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
    -- with_agent, paid_at_office, or in_office.
    if v_role = 'agent' then
        if initial_status <> 'with_agent' then
            raise exception 'agents can only create cheques with status with_agent';
        end if;
        agent_id := v_uid;
    elsif initial_status not in ('with_agent', 'paid_at_office', 'in_office') then
        raise exception 'initial_status % is not allowed for a new cheque', initial_status;
    end if;
    if initial_status = 'with_agent' and agent_id is null then
        raise exception 'agent_id is required when status is with_agent';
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
    if r.status in ('closed_full_cash', 'replaced', 'party_flagged') then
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

create or replace function public.add_remark(
    cheque_id uuid,
    remark text,
    next_action_date date default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_uid uuid := auth.uid();
    v_role text := public.current_role_name();
    v_today date := public.kathmandu_today();
    v_text text := btrim(coalesce(remark, ''));
    r public.cheques%rowtype;
    v_event bigint;
begin
    if v_uid is null or v_role is null then
        raise exception 'not authenticated';
    end if;
    if not exists (select 1 from public.profiles pr where pr.id = v_uid and pr.active = true) then
        raise exception 'account is not active';
    end if;
    if length(v_text) = 0 then
        raise exception 'remark cannot be empty';
    end if;
    if length(v_text) > 500 then
        raise exception 'remark is too long (max 500 characters)';
    end if;
    select * into r from public.cheques c where c.id = cheque_id for update;
    if not found then
        raise exception 'cheque not found';
    end if;
    if v_role = 'agent' and r.agent_id is distinct from v_uid then
        raise exception 'agents can only add remarks to their own cheques';
    end if;
    if next_action_date is not null then
        if r.status in ('closed_full_cash', 'replaced', 'party_flagged') then
            raise exception 'cannot set a follow-up date on a cheque in status %', r.status;
        end if;
        if next_action_date < v_today then
            raise exception 'follow-up date cannot be in the past';
        end if;
        update public.cheques c
           set next_action_date = next_action_date
         where c.id = cheque_id;
    end if;

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, payload)
    values (cheque_id, r.status, r.status, v_uid, v_text,
            jsonb_build_object('kind', 'remark', 'next_action_date', next_action_date))
    returning id into v_event;

    return v_event;
end;
$$;

revoke all on function public.create_cheque(uuid, uuid, text, bigint, date, date, public.cheque_status, uuid, text, boolean) from public, anon;
revoke all on function public.update_cheque(uuid, int, jsonb) from public, anon;
revoke all on function public.transition_cheque(uuid, public.cheque_status, int, text, date) from public, anon;
revoke all on function public.record_receipt(uuid, bigint, text, date, text, date) from public, anon;
revoke all on function public.replace_cheque(uuid, int, text, text, date) from public, anon;
revoke all on function public.add_remark(uuid, text, date) from public, anon;
revoke all on function public.admin_reset_status(uuid, int, public.cheque_status, text) from public, anon;
revoke all on function public.move_cheque_path(uuid, public.cheque_status, int, text, date) from public, anon;
grant execute on function public.create_cheque(uuid, uuid, text, bigint, date, date, public.cheque_status, uuid, text, boolean) to authenticated;
grant execute on function public.update_cheque(uuid, int, jsonb) to authenticated;
grant execute on function public.transition_cheque(uuid, public.cheque_status, int, text, date) to authenticated;
grant execute on function public.record_receipt(uuid, bigint, text, date, text, date) to authenticated;
grant execute on function public.replace_cheque(uuid, int, text, text, date) to authenticated;
grant execute on function public.add_remark(uuid, text, date) to authenticated;
grant execute on function public.admin_reset_status(uuid, int, public.cheque_status, text) to authenticated;
grant execute on function public.move_cheque_path(uuid, public.cheque_status, int, text, date) to authenticated;

commit;
