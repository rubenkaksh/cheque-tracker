-- Card P18 - guards: status is RPC-only, cheque_events append-only,
-- version bump, allowed_transitions seed.
-- Spec: docs/audit/opus-review.md C.2 (last paragraph), C.3.
-- RPCs set the transaction-local setting app.rpc = 'on' around their status writes.

create or replace function public.guard_cheque_status()
returns trigger
language plpgsql
as $$
begin
    if new.status is distinct from old.status
       and coalesce(current_setting('app.rpc', true), '') <> 'on' then
        raise exception 'cheques.status can only be changed through transition_cheque or record_receipt';
    end if;
    return new;
end;
$$;

create trigger cheques_guard_status
    before update on public.cheques
    for each row execute function public.guard_cheque_status();

create or replace function public.bump_cheque_version()
returns trigger
language plpgsql
as $$
begin
    new.version := old.version + 1;
    new.updated_at := now();
    return new;
end;
$$;

create trigger cheques_bump_version
    before update on public.cheques
    for each row execute function public.bump_cheque_version();

create or replace function public.cheque_events_append_only()
returns trigger
language plpgsql
as $$
begin
    raise exception 'cheque_events is append-only';
end;
$$;

create trigger cheque_events_no_update_delete
    before update or delete on public.cheque_events
    for each row execute function public.cheque_events_append_only();

-- Direct UPDATE of cheques is not granted at all (RPCs are SECURITY DEFINER).
revoke update on public.cheques from authenticated;

-- Seed: same rows as app/src/data/transitions.ts (PROPOSED, owner Q1/Q2).
insert into public.allowed_transitions (from_status, to_status, role)
select f::public.cheque_status, t::public.cheque_status, 'admin'
from (values
    ('with_agent', 'in_office'), ('with_agent', 'paid_at_office'), ('with_agent', 'pdc_hold'),
    ('in_office', 'pdc_hold'), ('in_office', 'deposited'), ('in_office', 'with_agent'),
    ('in_office', 'paid_at_office'),
    ('pdc_hold', 'in_office'), ('pdc_hold', 'deposited'),
    ('paid_at_office', 'closed_full_cash'), ('paid_at_office', 'partial_cash'),
    ('deposited', 'cleared'), ('deposited', 'bounced'), ('deposited', 'enquiry'),
    ('enquiry', 'cleared'), ('enquiry', 'bounced'), ('enquiry', 'stale'),
    ('bounced', 'redeposit'), ('bounced', 'replaced'), ('bounced', 'partial_cash'),
    ('bounced', 'closed_full_cash'), ('bounced', 'bad_debt'),
    ('redeposit', 'cleared'), ('redeposit', 'bounced'),
    ('stale', 'replaced'), ('stale', 'redeposit'), ('stale', 'bad_debt'),
    ('partial_cash', 'closed_full_cash'), ('partial_cash', 'bad_debt'),
    ('bad_debt', 'party_flagged')
) as v (f, t);

-- Agent (own cheques) rows from C.3: receipt-driven moves only.
insert into public.allowed_transitions (from_status, to_status, role) values
    ('bounced', 'partial_cash', 'agent'),
    ('bounced', 'closed_full_cash', 'agent'),
    ('partial_cash', 'closed_full_cash', 'agent');
