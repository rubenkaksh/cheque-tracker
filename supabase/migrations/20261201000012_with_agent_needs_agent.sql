-- Owner 2026-12-01: "need to move to with agent only after assigned to an agent".
-- transition_cheque moved cheques to with_agent with agent_id null (hosted had one).
-- Guard every write path at the table: a cheque may enter with_agent, or stay there,
-- only with an agent named. Rows already stuck (with_agent, no agent) can still be
-- edited and given an agent; they cannot be moved into that state again.

create or replace function public.guard_with_agent_needs_agent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.status = 'with_agent' and new.agent_id is null
       and (tg_op = 'INSERT' or old.status is distinct from 'with_agent' or old.agent_id is not null) then
        raise exception 'assign an agent before moving the cheque to with_agent';
    end if;
    return new;
end;
$$;

create trigger cheques_with_agent_needs_agent
before insert or update on public.cheques
for each row execute function public.guard_with_agent_needs_agent();
