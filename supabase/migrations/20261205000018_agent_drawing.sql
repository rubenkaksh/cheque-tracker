-- Agent status moves from the owner's drawing (2026-12-04): Returned, Follow up (new date; a bounced cheque
-- goes back to New), Partial / Full on a
-- New (with_agent) cheque, and "part paid now, the rest on a new cheque".
-- NOT YET APPLIED to hosted. Apply the whole file once, then build the app with VITE_AGENT_DRAWING=on.

begin;

-- The date written on the cheque, kept the first time a follow-up moves maturity_date. The bank's 6-month
-- limit counts from it.
alter table public.cheques add column original_maturity_date date;

insert into public.allowed_transitions (from_status, to_status, role) values
    ('with_agent',   'partial_cash',     'agent'),
    ('with_agent',   'closed_full_cash', 'agent'),
    ('partial_cash', 'replaced',         'agent'),
    ('with_agent',   'partial_cash',     'admin'),
    ('with_agent',   'closed_full_cash', 'admin');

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
       or (to_status = 'closed_full_cash' and r.status not in ('with_agent', 'deposited', 'enquiry', 'redeposit')) then
        raise exception 'use record_receipt to move a cheque to %', to_status;
    end if;
    if to_status = 'replaced' then
        raise exception 'use replace_cheque to move a cheque to replaced';
    end if;
    -- a New cheque marked Full by the agent: only a cheque whose date has come and that a bank would still take
    if to_status = 'closed_full_cash' and r.status = 'with_agent' then
        if r.maturity_date > v_today then
            raise exception 'cannot mark full before the cheque date';
        end if;
        if v_today > (coalesce(r.original_maturity_date, r.maturity_date) + interval '6 months')::date then
            raise exception 'cannot mark full: cheque is more than 6 months past its date (stale)';
        end if;
    end if;
    if to_status = 'deposited' and r.maturity_date > v_today then
        raise exception 'cannot deposit before maturity_date';
    end if;
    if to_status = 'deposited' and v_today > (coalesce(r.original_maturity_date, r.maturity_date) + interval '6 months')::date then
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
    if r.status not in ('with_agent', 'deposited', 'bounced', 'partial_cash', 'bad_debt') then
        raise exception 'receipts are only accepted on with_agent, deposited, bounced, partial_cash or bad_debt cheques (status is %)', r.status;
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
           and (t.to_status <> 'closed_full_cash' or t.from_status in ('with_agent', 'deposited', 'enquiry', 'redeposit'))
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
        if v_to = 'closed_full_cash' and v_from = 'with_agent' then
            if r.maturity_date > v_today then
                raise exception 'cannot mark full before the cheque date';
            end if;
            if v_today > (coalesce(r.original_maturity_date, r.maturity_date) + interval '6 months')::date then
                raise exception 'cannot mark full: cheque is more than 6 months past its date (stale)';
            end if;
        end if;
        if v_to = 'deposited' and r.maturity_date > v_today then
            raise exception 'cannot deposit before maturity_date';
        end if;
        if v_to = 'deposited' and v_today > (coalesce(r.original_maturity_date, r.maturity_date) + interval '6 months')::date then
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

create or replace function public.return_cheque(
    cheque_id uuid,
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
    v_to public.cheque_status;
begin
    if v_uid is null or v_role is null then
        raise exception 'not authenticated';
    end if;
    if note is not null and char_length(note) > 500 then
        raise exception 'note must be at most 500 characters';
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
    if r.status not in ('with_agent', 'bounced', 'partial_cash') then
        raise exception 'a % cheque cannot be returned', r.status;
    end if;
    if r.agent_id is null then
        raise exception 'no agent holds this cheque';
    end if;
    v_to := case when r.status = 'with_agent' then 'in_office'::public.cheque_status else r.status end;

    perform set_config('app.rpc', 'on', true);
    update public.cheques c set status = v_to, agent_id = null where c.id = cheque_id;
    perform set_config('app.rpc', 'off', true);

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, payload)
    values (cheque_id, r.status, v_to, v_uid, 'returned: ' || coalesce(note, ''),
            jsonb_build_object('kind', 'returned', 'agent_id', r.agent_id));

    return r.version + 1;
end;
$$;

create or replace function public.postpone_cheque(
    cheque_id uuid,
    expected_version int,
    new_date date,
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
    v_written date;
    v_limit date;
begin
    if v_uid is null or v_role is null then
        raise exception 'not authenticated';
    end if;
    if note is not null and char_length(note) > 500 then
        raise exception 'note must be at most 500 characters';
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
    -- A bounced cheque given a new date goes back to New (owner 2026-12-04, replaces the 3 December rule).
    -- Only through here: there is no bounced -> with_agent row in allowed_transitions, so it cannot go back
    -- without a new date (it would bounce again overnight).
    if r.status not in ('with_agent', 'bounced') then
        raise exception 'only a New or bounced cheque can be given a new date (status is %)', r.status;
    end if;
    if r.agent_id is null then
        raise exception 'hand the cheque to an agent before giving it a new date';
    end if;
    v_written := coalesce(r.original_maturity_date, r.maturity_date);
    v_limit := (v_written + interval '6 months')::date;
    if new_date is null or new_date <= v_today then
        raise exception 'the new date must be after today';
    end if;
    -- never earlier than the date written on the cheque: the bank would not take it before then
    if new_date < v_written then
        raise exception 'the new date cannot be before the cheque date %', v_written;
    end if;
    if new_date > v_limit then
        raise exception 'the bank will not honour this cheque after %; take a new cheque instead', v_limit;
    end if;

    perform set_config('app.rpc', 'on', true);
    update public.cheques c
       set status = 'with_agent',
           original_maturity_date = v_written,
           maturity_date = new_date,
           next_action_date = new_date
     where c.id = cheque_id;
    perform set_config('app.rpc', 'off', true);

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, payload)
    values (cheque_id, r.status, 'with_agent', v_uid, note,
            jsonb_build_object('kind', 'postponed', 'from', r.maturity_date, 'to', new_date));

    return r.version + 1;
end;
$$;

create or replace function public.part_paid_new_cheque(
    cheque_id uuid,
    expected_version int,
    amount_paisa bigint,
    method text,
    received_on date,
    new_cheque_no text,
    new_maturity_date date,
    new_bank_id uuid default null,
    note text default null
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
    v_balance bigint;
    v_bank uuid;
    v_rid uuid;
    v_from public.cheque_status;
    v_status public.cheque_status;
    v_ref text;
    v_new_id uuid;
    v_bs int;
begin
    if v_uid is null or v_role is null then
        raise exception 'not authenticated';
    end if;
    if note is not null and char_length(note) > 500 then
        raise exception 'note must be at most 500 characters';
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
    if r.status not in ('bounced', 'partial_cash') then
        raise exception 'only a bounced or part-paid cheque can be exchanged for a new one (status is %)', r.status;
    end if;
    v_norm := upper(regexp_replace(coalesce(new_cheque_no, ''), '[\s-]', '', 'g'));
    if v_norm !~ '^[A-Z0-9]{4,20}$' then
        raise exception 'invalid cheque_no: after removing spaces and dashes it must be 4-20 letters or digits';
    end if;
    if amount_paisa is null or amount_paisa < 0 or (r.status = 'bounced' and amount_paisa = 0) then
        raise exception 'invalid amount: enter what was paid now';
    end if;
    select r.amount_paisa - coalesce(sum(x.amount_paisa), 0) into v_balance
      from public.cash_receipts x where x.cheque_id = cheque_id;
    if amount_paisa >= v_balance then
        raise exception 'the amount paid now must be less than the outstanding balance of % paisa', v_balance;
    end if;
    if amount_paisa > 0 and (method is null or method not in ('cash', 'bank_transfer')) then
        raise exception 'invalid method: only cash or bank_transfer';
    end if;
    if amount_paisa > 0 and received_on is null then
        raise exception 'received_on is required';
    end if;
    if new_maturity_date is null or new_maturity_date < v_today
       or new_maturity_date > (v_today + interval '12 months')::date then
        raise exception 'the new cheque date must be between today and 12 months from today';
    end if;
    v_bank := coalesce(new_bank_id, r.bank_id);
    if not exists (select 1 from public.banks b where b.id = v_bank) then
        raise exception 'bank not found';
    end if;
    -- the old row leaves the duplicate index once replaced, so its own number is refused here
    if v_bank = r.bank_id and v_norm = r.cheque_no_norm then
        raise exception 'duplicate cheque: the new cheque has the same number as the old one';
    end if;

    v_from := r.status;
    perform set_config('app.rpc', 'on', true);
    if amount_paisa > 0 then
        if v_from = 'bounced' and not exists (
            select 1 from public.allowed_transitions t
            where t.from_status = 'bounced' and t.to_status = 'partial_cash' and t.role = v_role
        ) then
            raise exception 'transition bounced -> partial_cash is not allowed for role %', v_role;
        end if;
        insert into public.cash_receipts (cheque_id, amount_paisa, method, received_on, received_by, note)
        values (cheque_id, amount_paisa, method, received_on, v_uid, note)
        returning id into v_rid;
        update public.cheques c set status = 'partial_cash' where c.id = cheque_id;
        insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, receipt_id)
        values (cheque_id, v_from, 'partial_cash', v_uid, note, v_rid);
        v_from := 'partial_cash';
    end if;
    if not exists (
        select 1 from public.allowed_transitions t
        where t.from_status = v_from and t.to_status = 'replaced' and t.role = v_role
    ) then
        raise exception 'transition % -> replaced is not allowed for role %', v_from, v_role;
    end if;
    update public.cheques c set status = 'replaced' where c.id = cheque_id;
    perform set_config('app.rpc', 'off', true);
    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note)
    values (cheque_id, v_from, 'replaced', v_uid, note);

    v_status := case when r.agent_id is null then 'in_office' else 'with_agent' end;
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
            v_ref, r.party_id, v_bank, trim(new_cheque_no), v_norm, v_balance - amount_paisa,
            new_maturity_date, v_today, v_status, r.agent_id, r.id, note, v_uid
        )
        returning id into v_new_id;
    exception when unique_violation then
        raise exception 'duplicate cheque: same bank, cheque number and party already exists';
    end;

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note)
    values (v_new_id, null, v_status, v_uid, note);

    return v_ref;
end;
$$;

revoke all on function public.return_cheque(uuid, int, text) from public, anon;
grant execute on function public.return_cheque(uuid, int, text) to authenticated;
revoke all on function public.postpone_cheque(uuid, int, date, text) from public, anon;
grant execute on function public.postpone_cheque(uuid, int, date, text) to authenticated;
revoke all on function public.part_paid_new_cheque(uuid, int, bigint, text, date, text, date, uuid, text) from public, anon;
grant execute on function public.part_paid_new_cheque(uuid, int, bigint, text, date, text, date, uuid, text) to authenticated;

-- A closed or replaced cheque owes nothing (Full on a New cheque writes no receipt; a replaced balance lives on
-- the new cheque).
create or replace view public.cheque_balance
with (security_invoker = true) as
select
    c.id as cheque_id,
    c.amount_paisa,
    coalesce(sum(r.amount_paisa), 0)::bigint as received_paisa,
    (case when c.status in ('closed_full_cash', 'replaced') then 0
          else c.amount_paisa - coalesce(sum(r.amount_paisa), 0) end)::bigint as balance_paisa
from public.cheques as c
left join public.cash_receipts as r on r.cheque_id = c.id
group by c.id, c.amount_paisa, c.status;

commit;
