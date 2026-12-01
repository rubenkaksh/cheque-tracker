-- 0010 - gaps from the owner's hand-drawn flow diagram (cross-check, 2026-11-27).
-- Gap 1: "Follow up - Remarks": add_remark RPC, a remark/follow-up log without a status change.
-- Gap 3: "Handed to agent": with_agent -> deposited (admin), so a matured cheque held by an
--        agent can be marked deposited without a detour through in_office.
-- Gap 5: "Withdraw": the agent takes a matured cheque they hold to the bank/SACCOS and withdraws
--        the money. Agent rows (own cheques only, enforced in transition_cheque):
--        with_agent -> deposited, deposited -> cleared, deposited -> bounced. A bounce sets
--        next_action_date = today + 7 (0008), the agent follows up and logs it with add_remark,
--        and can already record receipts on a bounced cheque. Judgment call: the agent, not the
--        admin, confirms clear/bounce; every move is an event row with the actor.
-- Gap 2 (Hold vs Agents on bounced) needs no SQL: update_cheque (0009) already lets the admin
--        set agent_id on a bounced cheque. Hold = bounced with no agent, Agents = bounced with one.
-- Gap 4 (matured badge) is UI only.
-- Local-first: do not apply to the hosted project without owner sign-off.

insert into public.allowed_transitions (from_status, to_status, role)
values ('with_agent', 'deposited', 'admin'),
       ('with_agent', 'deposited', 'agent'),
       ('deposited', 'cleared', 'agent'),
       ('deposited', 'bounced', 'agent')
on conflict do nothing;

-- add_remark: admin (any cheque) or agent (own cheques only). Writes a cheque_events row with
-- from_status = to_status = current status and payload {"kind":"remark","next_action_date":..}
-- (same convention as update_cheque edit events). If next_action_date is given it also sets
-- cheques.next_action_date (which bumps cheques.version; a plain remark does not).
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
        if r.status in ('cleared', 'closed_full_cash', 'replaced', 'party_flagged') then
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

revoke all on function public.add_remark(uuid, text, date) from public, anon;
grant execute on function public.add_remark(uuid, text, date) to authenticated;
