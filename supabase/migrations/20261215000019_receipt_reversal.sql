-- Correct a wrong payment (design docs/design/partial-payments.md section 4, approved 2026-12-04).
-- Payments are never edited or deleted: a correction is a negative "reversal" row pointing at the wrong one,
-- so every existing sum (cheque_balance, record_receipt, replace, edit) nets it without change.
begin;

alter table public.cash_receipts
    add column reverses_id uuid unique references public.cash_receipts (id),
    add column created_at timestamptz not null default now();

alter table public.cash_receipts drop constraint cash_receipts_amount_paisa_check;
alter table public.cash_receipts add constraint cash_receipts_amount_paisa_check
    check ((reverses_id is null and amount_paisa > 0) or (reverses_id is not null and amount_paisa < 0));

create or replace function public.reverse_receipt(
    receipt_id uuid,
    expected_version int,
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
    x public.cash_receipts%rowtype;
    r public.cheques%rowtype;
    v_net bigint;
    v_target public.cheque_status;
    v_rid uuid;
    v_version int;
begin
    v_uid := public.require_active_admin();
    if reason is null or btrim(reason) = '' then
        raise exception 'a reason is required';
    end if;
    select * into x from public.cash_receipts cr where cr.id = receipt_id;
    if not found then
        raise exception 'payment not found';
    end if;
    select * into r from public.cheques c where c.id = x.cheque_id and c.deleted_at is null for update;
    if not found then
        raise exception 'cheque not found';
    end if;
    if r.version <> expected_version then
        raise exception 'stale version: cheque was changed by someone else (expected %, found %)',
            expected_version, r.version;
    end if;
    if x.reverses_id is not null then
        raise exception 'a correction cannot be reversed';
    end if;
    if exists (select 1 from public.cash_receipts cr where cr.reverses_id = x.id) then
        raise exception 'this payment is already reversed';
    end if;
    -- the new cheque's amount was worked out from this payment: the new cheque is the one to edit
    if r.status = 'replaced' then
        raise exception 'payments on a replaced cheque cannot be reversed; edit the new cheque instead';
    end if;

    select coalesce(sum(cr.amount_paisa), 0) - x.amount_paisa into v_net
      from public.cash_receipts cr where cr.cheque_id = r.id;

    v_target := r.status;
    if r.status in ('partial_cash', 'closed_full_cash') then
        if v_net > 0 then
            v_target := 'partial_cash';
        else
            -- back to where the cheque stood before money was first taken
            select e.from_status into v_target
              from public.cheque_events e
             where e.cheque_id = r.id and e.receipt_id is not null
               and coalesce(e.payload ->> 'kind', '') <> 'receipt_reversed'
               and e.from_status not in ('partial_cash', 'closed_full_cash')
             order by e.id desc
             limit 1;
            v_target := coalesce(v_target, 'bounced');
            if v_target = 'with_agent' and r.agent_id is null then
                v_target := 'bounced';
            end if;
        end if;
    end if;

    insert into public.cash_receipts (cheque_id, amount_paisa, method, received_on, received_by, note, reverses_id)
    values (r.id, -x.amount_paisa, x.method, public.kathmandu_today(), v_uid, btrim(reason), x.id)
    returning id into v_rid;

    -- always update, so the version moves even when the status stays
    perform set_config('app.rpc', 'on', true);
    update public.cheques c set status = v_target where c.id = r.id returning c.version into v_version;
    perform set_config('app.rpc', 'off', true);

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, receipt_id, payload)
    values (r.id, r.status, v_target, v_uid, btrim(reason), v_rid, jsonb_build_object('kind', 'receipt_reversed'));

    return v_version;
end;
$$;

revoke all on function public.reverse_receipt(uuid, int, text) from public, anon;
grant execute on function public.reverse_receipt(uuid, int, text) to authenticated;

-- A cheque that holds money cannot be deleted: its payments would drop out of every total.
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
    if (select coalesce(sum(cr.amount_paisa), 0) from public.cash_receipts cr where cr.cheque_id = r.id) > 0 then
        raise exception 'this cheque has payments; reverse them before deleting it';
    end if;

    update public.cheques c
       set deleted_at = now(), deleted_by = v_uid
     where c.id = cheque_id;

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, payload)
    values (cheque_id, r.status, r.status, v_uid, 'deleted',
            jsonb_build_object('deleted', jsonb_build_object('old', false, 'new', true)));
end;
$$;

commit;
