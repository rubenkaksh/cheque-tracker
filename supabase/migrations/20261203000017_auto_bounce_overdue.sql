-- Auto-bounce overdue cheques (owner decision 2026-12-03, replaces "let user move statuses" from the same day).
--   with_agent, paid_at_office, in_office -> bounced, from the day after maturity_date (Nepal time).
--   deposited and redeposit are NOT moved: they are already at the bank.
-- The move is saved, with one cheque_events row per cheque (actor_id null = System, note 'auto: overdue'),
-- and gets a follow-up date today+7 if it has none, as every move to bounced does. agent_id is kept.
-- Runs once at the end of this migration (cheques already overdue flip now), then nightly via pg_cron.

create or replace function public.auto_bounce_overdue()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_today date := public.kathmandu_today();
    v_count int;
begin
    perform set_config('app.rpc', 'on', true);
    -- One statement, so a cheque cannot be moved without its event. FOR UPDATE: a cheque somebody is
    -- moving at the same moment is re-checked after their change, so from_status is never stale.
    with due as (
        select c.id, c.status
          from public.cheques c
         where c.deleted_at is null
           and c.status in ('with_agent', 'paid_at_office', 'in_office')
           and c.maturity_date < v_today
           for update
    ), moved as (
        update public.cheques c
           set status = 'bounced',
               next_action_date = coalesce(c.next_action_date, v_today + 7)
          from due
         where c.id = due.id
     returning c.id as cheque_id, due.status as old_status
    )
    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note)
    select m.cheque_id, m.old_status, 'bounced', null, 'auto: overdue'
      from moved m;
    get diagnostics v_count = row_count;
    perform set_config('app.rpc', 'off', true);
    return v_count;
end;
$$;

-- System job only: no app user may call it.
revoke all on function public.auto_bounce_overdue() from public, anon, authenticated;

-- pg_cron runs in UTC. 18:20 UTC = 00:05 in Nepal (UTC+5:45). Scheduling the same job name again updates it.
create extension if not exists pg_cron;
select cron.schedule('auto-bounce-overdue', '20 18 * * *', 'select public.auto_bounce_overdue()');

select public.auto_bounce_overdue();
