-- Per-bank colour (2026-11-29). Each bank/SACCOS carries a colour that tints only its name on the
-- cheque card. A new bank gets the least-used palette colour automatically; admins change it through
-- update_bank. The palette must match app/src/lib/bankColors.ts (BANK_PALETTE).
-- RLS: no new policy needed. banks_select (using true) already exposes every column to authenticated
-- readers; direct writes stay admin-only through banks_admin_write; update_bank is admin-only.

create or replace function public.bank_palette()
returns text[]
language sql
immutable
set search_path = ''
as $$
    select array[
        '#174d3c', '#1f5f8b', '#8a3b2e', '#6b3fa0', '#8a5a00', '#0f6a6a',
        '#a3325c', '#3f5a1c', '#454c9a', '#7a4a2a', '#8b2f7a', '#9c4400'
    ];
$$;

alter table public.banks
    add column color text check (color ~ '^#[0-9a-f]{6}$');

-- Least-used palette colour; ties go to palette order.
create or replace function public.next_bank_color()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select p.c
    from unnest(public.bank_palette()) with ordinality as p (c, i)
    left join public.banks b on b.color = p.c
    group by p.c, p.i
    order by count(b.id), p.i
    limit 1;
$$;

create or replace function public.banks_default_color()
returns trigger
language plpgsql
-- definer: admins insert banks directly (banks_admin_write); they have no execute on next_bank_color.
security definer
set search_path = ''
as $$
begin
    if new.color is null then
        new.color := public.next_bank_color();
    end if;
    return new;
end;
$$;

create trigger banks_default_color
    before insert on public.banks
    for each row execute function public.banks_default_color();

-- Backfill existing banks in name order so colours spread across the palette.
do $$
declare
    r record;
begin
    for r in select id from public.banks where color is null order by name loop
        update public.banks set color = public.next_bank_color() where id = r.id;
    end loop;
end;
$$;

alter table public.banks alter column color set not null;

-- update_bank: same as 20261128000009 plus the 'color' key.
create or replace function public.update_bank(bank_id uuid, patch jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_key text;
    r public.banks%rowtype;
    n public.banks%rowtype;
begin
    perform public.require_active_admin();
    if patch is null or jsonb_typeof(patch) <> 'object' then
        raise exception 'patch must be a JSON object';
    end if;
    for v_key in select k from jsonb_object_keys(patch) as k loop
        if v_key not in ('name', 'kind', 'active', 'color') then
            raise exception 'field % cannot be edited', v_key;
        end if;
    end loop;
    select * into r from public.banks b where b.id = bank_id for update;
    if not found then
        raise exception 'bank not found';
    end if;
    n := r;
    if patch ? 'name' then
        n.name := trim(patch ->> 'name');
        if n.name is null or char_length(n.name) < 2 or char_length(n.name) > 120 then
            raise exception 'bank name must be 2-120 characters';
        end if;
        if exists (
            select 1 from public.banks b
            where b.id <> bank_id and lower(trim(b.name)) = lower(n.name)
        ) then
            raise exception 'duplicate bank: "%" already exists', n.name;
        end if;
    end if;
    if patch ? 'kind' then
        n.kind := patch ->> 'kind';
        if n.kind is null or n.kind not in ('bank', 'saccos') then
            raise exception 'kind must be bank or saccos';
        end if;
    end if;
    if patch ? 'active' then
        n.active := (patch ->> 'active')::boolean;
        if n.active is null then
            raise exception 'active must be true or false';
        end if;
    end if;
    if patch ? 'color' then
        n.color := lower(patch ->> 'color');
        if n.color is null or n.color !~ '^#[0-9a-f]{6}$' then
            raise exception 'color must be a #rrggbb hex colour';
        end if;
    end if;
    update public.banks b
    set name = n.name, kind = n.kind, active = n.active, color = n.color
    where b.id = bank_id;
end;
$$;

revoke all on function public.next_bank_color() from public, anon, authenticated;
revoke all on function public.update_bank(uuid, jsonb) from public, anon;
grant execute on function public.update_bank(uuid, jsonb) to authenticated;
