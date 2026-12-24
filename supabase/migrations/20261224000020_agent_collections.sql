-- Attribute new collections explicitly. Historical received_by identifies the recorder only.
alter table public.cash_receipts add column collected_by uuid references public.profiles(id);

create or replace function public.record_receipt_for_agent(
    cheque_id uuid, amount_paisa bigint, method text, received_on date,
    note text default null, collector_id uuid default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_uid uuid := auth.uid();
    v_role text;
    v_collector uuid := collector_id;
    v_receipt uuid;
begin
    select p.role into v_role from public.profiles p where p.id = v_uid and p.active = true;
    if v_uid is null or v_role is null then raise exception 'not authenticated'; end if;
    if v_role = 'agent' then
        if v_collector is not null and v_collector <> v_uid then raise exception 'agents may only collect for themselves'; end if;
        v_collector := v_uid;
    elsif v_role <> 'admin' then
        raise exception 'not authorized';
    end if;
    if v_collector is not null and not exists (
        select 1 from public.profiles p where p.id = v_collector and p.role = 'agent' and p.active = true
    ) then raise exception 'active agent not found'; end if;
    v_receipt := public.record_receipt(cheque_id, amount_paisa, method, received_on, note, null);
    update public.cash_receipts r set collected_by = v_collector where r.id = v_receipt;
    return v_receipt;
end;
$$;

create or replace function public.update_agent_name(profile_id uuid, full_name text)
returns void language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_variable
begin
    perform public.require_active_admin();
    if full_name is null or char_length(btrim(full_name)) < 2 or char_length(btrim(full_name)) > 120 then
        raise exception 'Name must be between 2 and 120 characters';
    end if;
    update public.profiles p set full_name = btrim(update_agent_name.full_name)
    where p.id = profile_id and p.role = 'agent';
    if not found then raise exception 'agent not found'; end if;
end;
$$;

revoke all on function public.record_receipt_for_agent(uuid,bigint,text,date,text,uuid) from public, anon;
revoke all on function public.update_agent_name(uuid,text) from public, anon;
grant execute on function public.record_receipt_for_agent(uuid,bigint,text,date,text,uuid) to authenticated;
grant execute on function public.update_agent_name(uuid,text) to authenticated;
