-- Card P17 - cheques, cheque_events, cash_receipts, allowed_transitions,
-- view cheque_balance. RLS enabled with NO policies (P19 adds them).
-- Spec: docs/audit/opus-review.md section C.2 and C.7 (hard-block index).
-- cheque_events append-only trigger belongs to P18 (0003_guards.sql).

create table public.cheques (
    id uuid primary key default gen_random_uuid(),
    ref_code text unique,
    party_id uuid not null references public.parties (id),
    bank_id uuid not null references public.banks (id),
    cheque_no text not null,
    cheque_no_norm text not null,
    amount_paisa bigint not null check (amount_paisa > 0),
    maturity_date date not null,
    received_date date not null,
    status public.cheque_status not null,
    agent_id uuid references public.profiles (id),
    replaces_cheque_id uuid references public.cheques (id),
    deposited_at date,
    next_action_date date,
    note text check (length(note) <= 500),
    created_by uuid not null references public.profiles (id),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    version int not null default 1
);

create table public.cash_receipts (
    id uuid primary key default gen_random_uuid(),
    cheque_id uuid not null references public.cheques (id),
    amount_paisa bigint not null check (amount_paisa > 0),
    method text not null check (method in ('cash', 'bank_transfer')),
    received_on date not null,
    received_by uuid not null references public.profiles (id),
    note text
);

create table public.cheque_events (
    id bigserial primary key,
    cheque_id uuid not null references public.cheques (id),
    from_status public.cheque_status,
    to_status public.cheque_status not null,
    actor_id uuid references public.profiles (id),
    at timestamptz not null default now(),
    note text,
    receipt_id uuid references public.cash_receipts (id)
);

create table public.allowed_transitions (
    from_status public.cheque_status not null,
    to_status public.cheque_status not null,
    role text not null check (role in ('admin', 'agent')),
    primary key (from_status, to_status, role)
);

alter table public.cheques enable row level security;
alter table public.cash_receipts enable row level security;
alter table public.cheque_events enable row level security;
alter table public.allowed_transitions enable row level security;

revoke update, delete on public.cheque_events from authenticated;

create view public.cheque_balance
with (security_invoker = true) as
select
    c.id as cheque_id,
    c.amount_paisa,
    coalesce(sum(r.amount_paisa), 0)::bigint as received_paisa,
    (c.amount_paisa - coalesce(sum(r.amount_paisa), 0))::bigint as balance_paisa
from public.cheques as c
left join public.cash_receipts as r on r.cheque_id = c.id
group by c.id, c.amount_paisa;

create index cheques_status_idx on public.cheques (status);
create index cheques_maturity_date_idx on public.cheques (maturity_date);
create index cheques_agent_id_idx on public.cheques (agent_id);
create index cheque_events_cheque_id_idx on public.cheque_events (cheque_id);

-- C.7 hard block: same bank, cheque number and party, unless the old row is 'replaced'.
create unique index cheques_hard_block_uq
    on public.cheques (bank_id, cheque_no_norm, party_id)
    where status <> 'replaced';
