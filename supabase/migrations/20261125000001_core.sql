-- Card P16 - core schema: cheque_status enum, profiles, banks, parties,
-- RLS enabled (no policies yet, see P19), current_role_name().
-- Spec: docs/audit/opus-review.md section C.2.
-- Cheques, cheque_events and cash_receipts come in P17.

create type public.cheque_status as enum (
    'with_agent', 'paid_at_office', 'in_office', 'pdc_hold', 'deposited',
    'cleared', 'bounced', 'enquiry', 'stale', 'closed_full_cash',
    'partial_cash', 'replaced', 'redeposit', 'bad_debt', 'party_flagged'
);

create table public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    full_name text not null,
    role text check (role in ('admin', 'agent')),
    active boolean default true,
    created_at timestamptz not null default now()
);

create table public.banks (
    id uuid primary key default gen_random_uuid(),
    name text unique not null,
    kind text check (kind in ('bank', 'saccos')),
    active boolean not null default true
);

create table public.parties (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    name_norm text generated always as (
        lower(regexp_replace(trim(name), '\s+', ' ', 'g'))
    ) stored unique,
    phone text,
    address text,
    is_flagged boolean not null default false,
    flag_reason text,
    flagged_at timestamptz,
    flagged_by uuid references public.profiles (id)
);

alter table public.profiles enable row level security;
alter table public.banks enable row level security;
alter table public.parties enable row level security;

create or replace function public.current_role_name()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select p.role from public.profiles as p where p.id = auth.uid();
$$;
