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
