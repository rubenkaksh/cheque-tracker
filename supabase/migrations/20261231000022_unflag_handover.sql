-- Unflag the party and hand this cheque to an active agent in one transaction.
begin;
create or replace function public.unflag_handover(
    cheque_id uuid, expected_version int, agent_id uuid, reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_uid uuid;
    r public.cheques%rowtype;
    v_version int;
begin
    v_uid := public.require_active_admin();
    if reason is null or btrim(reason) = '' then raise exception 'a reason is required'; end if;
    if agent_id is null then raise exception 'an agent is required'; end if;
    if not exists (
        select 1 from public.profiles p where p.id = agent_id
    ) then raise exception 'agent not found'; end if;
    if not exists (
        select 1 from public.profiles p where p.id = agent_id and p.role = 'agent' and p.active = true
    ) then raise exception 'not active'; end if;
    select * into r from public.cheques c where c.id = cheque_id and c.deleted_at is null for update;
    if not found then raise exception 'cheque not found'; end if;
    if r.version <> expected_version then raise exception 'stale version: cheque was changed by someone else'; end if;
    if r.status <> 'party_flagged' then raise exception 'only a flagged cheque can be unflagged'; end if;
    v_version := public.admin_reset_status(cheque_id, expected_version, 'in_office', 'Unflag party and hand over: ' || btrim(reason));
    update public.parties p set is_flagged = false, flag_reason = null, flagged_at = null, flagged_by = null
      where p.id = r.party_id;
    if r.agent_id is distinct from agent_id then
        v_version := public.update_cheque(cheque_id, v_version, jsonb_build_object('agent_id', agent_id));
    end if;
    perform public.transition_cheque(cheque_id, 'with_agent', v_version, btrim(reason));
end;
$$;
revoke all on function public.unflag_handover(uuid, int, uuid, text) from public, anon;
grant execute on function public.unflag_handover(uuid, int, uuid, text) to authenticated;
commit;
