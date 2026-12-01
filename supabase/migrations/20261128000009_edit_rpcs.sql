-- Card: admin edit RPCs (update_cheque, update_bank, update_party, set_profile_active).
-- All SECURITY DEFINER, search_path '', admin (active) only, execute granted to authenticated only.
-- Domain errors are plain `raise exception` (P0001), same style as transition_cheque.
-- Edit events reuse cheque_events: from_status = to_status = current status, the changed
-- fields go in the new nullable `payload` column as {"field": {"old": .., "new": ..}}.
-- Patch key note: the cheque "cheque date" is received_date and "notes" is note (real column names).

alter table public.cheque_events add column if not exists payload jsonb;

-- Internal helper: caller must be an active admin. Not callable from the API.
create or replace function public.require_active_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_uid uuid := auth.uid();
    p record;
begin
    if v_uid is null then
        raise exception 'not authenticated';
    end if;
    select pr.role, pr.active into p from public.profiles pr where pr.id = v_uid;
    if not found or p.role is distinct from 'admin' or p.active is distinct from true then
        raise exception 'admin only';
    end if;
    return v_uid;
end;
$$;

create or replace function public.update_cheque(
    cheque_id uuid,
    expected_version int,
    patch jsonb
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_uid uuid;
    v_today date := public.kathmandu_today();
    v_allowed text[] := array['cheque_no', 'amount_paisa', 'bank_id', 'party_id',
                              'received_date', 'maturity_date', 'agent_id', 'note'];
    v_key text;
    r public.cheques%rowtype;
    n public.cheques%rowtype;
    v_norm text;
    v_received bigint;
    v_changes jsonb := '{}'::jsonb;
begin
    v_uid := public.require_active_admin();
    if patch is null or jsonb_typeof(patch) <> 'object' then
        raise exception 'patch must be a JSON object';
    end if;
    for v_key in select k from jsonb_object_keys(patch) as k loop
        if not (v_key = any (v_allowed)) then
            raise exception 'field % cannot be edited', v_key;
        end if;
    end loop;

    select * into r from public.cheques c where c.id = cheque_id for update;
    if not found then
        raise exception 'cheque not found';
    end if;
    if r.version <> expected_version then
        raise exception 'stale version: cheque was changed by someone else (expected %, found %)',
            expected_version, r.version;
    end if;
    if r.status in ('cleared', 'closed_full_cash', 'replaced', 'party_flagged') then
        raise exception 'cheque in status % can no longer be edited', r.status;
    end if;

    n := r;
    if patch ? 'cheque_no' then
        n.cheque_no := trim(patch ->> 'cheque_no');
        n.cheque_no_norm := upper(regexp_replace(coalesce(n.cheque_no, ''), '[\s-]', '', 'g'));
        if n.cheque_no_norm !~ '^[A-Z0-9]{4,20}$' then
            raise exception 'invalid cheque_no: after removing spaces and dashes it must be 4-20 letters or digits';
        end if;
    end if;
    if patch ? 'amount_paisa' then
        n.amount_paisa := (patch ->> 'amount_paisa')::bigint;
        if n.amount_paisa is null or n.amount_paisa <= 0 then
            raise exception 'invalid amount: must be greater than 0';
        end if;
    end if;
    if patch ? 'bank_id' then
        n.bank_id := (patch ->> 'bank_id')::uuid;
        if n.bank_id is null or not exists (select 1 from public.banks b where b.id = n.bank_id) then
            raise exception 'bank not found';
        end if;
    end if;
    if patch ? 'party_id' then
        n.party_id := (patch ->> 'party_id')::uuid;
        if n.party_id is null or not exists (select 1 from public.parties p where p.id = n.party_id) then
            raise exception 'party not found';
        end if;
    end if;
    if patch ? 'received_date' then
        n.received_date := (patch ->> 'received_date')::date;
    end if;
    if patch ? 'maturity_date' then
        n.maturity_date := (patch ->> 'maturity_date')::date;
    end if;
    if patch ? 'agent_id' then
        n.agent_id := (patch ->> 'agent_id')::uuid;
        if n.agent_id is not null and not exists (
            select 1 from public.profiles pr
            where pr.id = n.agent_id and pr.role = 'agent' and pr.active = true
        ) then
            raise exception 'agent not found or not active';
        end if;
    end if;
    if patch ? 'note' then
        n.note := patch ->> 'note';
        if n.note is not null and char_length(n.note) > 500 then
            raise exception 'note must be at most 500 characters';
        end if;
    end if;

    if n.received_date is null or n.maturity_date is null then
        raise exception 'maturity_date and received_date are required';
    end if;
    if n.received_date <> r.received_date and n.received_date > v_today then
        raise exception 'received_date cannot be in the future';
    end if;
    if (n.received_date <> r.received_date or n.maturity_date <> r.maturity_date)
       and n.maturity_date > (n.received_date + interval '12 months')::date then
        raise exception 'maturity_date is more than 12 months after received_date';
    end if;
    if r.status = 'pdc_hold' and n.maturity_date <> r.maturity_date and n.maturity_date <= v_today then
        raise exception 'pdc_hold needs a maturity_date in the future';
    end if;
    if r.status = 'with_agent' and n.agent_id is null then
        raise exception 'agent_id is required when status is with_agent';
    end if;

    if n.amount_paisa <> r.amount_paisa then
        select coalesce(sum(x.amount_paisa), 0) into v_received
          from public.cash_receipts x where x.cheque_id = cheque_id;
        if n.amount_paisa < v_received then
            raise exception 'amount cannot be below the % paisa already received', v_received;
        end if;
    end if;

    if n.cheque_no_norm <> r.cheque_no_norm or n.bank_id <> r.bank_id or n.party_id <> r.party_id then
        if exists (
            select 1 from public.cheques c
            where c.id <> cheque_id and c.bank_id = n.bank_id
              and c.cheque_no_norm = n.cheque_no_norm and c.party_id = n.party_id
              and c.status <> 'replaced'
        ) then
            raise exception 'duplicate cheque: same bank, cheque number and party already exists';
        end if;
    end if;

    -- Changed fields only, old and new.
    if n.cheque_no is distinct from r.cheque_no then
        v_changes := v_changes || jsonb_build_object('cheque_no', jsonb_build_object('old', r.cheque_no, 'new', n.cheque_no));
    end if;
    if n.amount_paisa is distinct from r.amount_paisa then
        v_changes := v_changes || jsonb_build_object('amount_paisa', jsonb_build_object('old', r.amount_paisa, 'new', n.amount_paisa));
    end if;
    if n.bank_id is distinct from r.bank_id then
        v_changes := v_changes || jsonb_build_object('bank_id', jsonb_build_object('old', r.bank_id, 'new', n.bank_id));
    end if;
    if n.party_id is distinct from r.party_id then
        v_changes := v_changes || jsonb_build_object('party_id', jsonb_build_object('old', r.party_id, 'new', n.party_id));
    end if;
    if n.received_date is distinct from r.received_date then
        v_changes := v_changes || jsonb_build_object('received_date', jsonb_build_object('old', r.received_date, 'new', n.received_date));
    end if;
    if n.maturity_date is distinct from r.maturity_date then
        v_changes := v_changes || jsonb_build_object('maturity_date', jsonb_build_object('old', r.maturity_date, 'new', n.maturity_date));
    end if;
    if n.agent_id is distinct from r.agent_id then
        v_changes := v_changes || jsonb_build_object('agent_id', jsonb_build_object('old', r.agent_id, 'new', n.agent_id));
    end if;
    if n.note is distinct from r.note then
        v_changes := v_changes || jsonb_build_object('note', jsonb_build_object('old', r.note, 'new', n.note));
    end if;
    if v_changes = '{}'::jsonb then
        raise exception 'nothing to change';
    end if;

    perform set_config('app.rpc', 'on', true);
    begin
        update public.cheques c
           set cheque_no = n.cheque_no, cheque_no_norm = n.cheque_no_norm,
               amount_paisa = n.amount_paisa, bank_id = n.bank_id, party_id = n.party_id,
               received_date = n.received_date, maturity_date = n.maturity_date,
               agent_id = n.agent_id, note = n.note
         where c.id = cheque_id;
    exception when unique_violation then
        perform set_config('app.rpc', 'off', true);
        raise exception 'duplicate cheque: same bank, cheque number and party already exists';
    end;
    perform set_config('app.rpc', 'off', true);

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, payload)
    values (cheque_id, r.status, r.status, v_uid, 'edited', v_changes);

    return r.version + 1;
end;
$$;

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
        if v_key not in ('name', 'kind', 'active') then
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
    update public.banks b set name = n.name, kind = n.kind, active = n.active where b.id = bank_id;
end;
$$;

create or replace function public.update_party(party_id uuid, patch jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_key text;
    r public.parties%rowtype;
    v_name text;
    v_norm text;
    v_phone text;
    v_address text;
begin
    perform public.require_active_admin();
    if patch is null or jsonb_typeof(patch) <> 'object' then
        raise exception 'patch must be a JSON object';
    end if;
    for v_key in select k from jsonb_object_keys(patch) as k loop
        if v_key not in ('name', 'phone', 'address') then
            raise exception 'field % cannot be edited', v_key;
        end if;
    end loop;
    select * into r from public.parties p where p.id = party_id for update;
    if not found then
        raise exception 'party not found';
    end if;
    v_name := r.name;
    v_phone := r.phone;
    v_address := r.address;
    if patch ? 'name' then
        v_name := trim(patch ->> 'name');
        if v_name is null or char_length(v_name) < 2 or char_length(v_name) > 120 then
            raise exception 'party name must be 2-120 characters';
        end if;
        -- Same normalisation as parties.name_norm.
        v_norm := lower(regexp_replace(trim(v_name), '\s+', ' ', 'g'));
        if exists (select 1 from public.parties p where p.id <> party_id and p.name_norm = v_norm) then
            raise exception 'duplicate party: "%" already exists (names are compared ignoring case and extra spaces)', v_name;
        end if;
    end if;
    if patch ? 'phone' then
        v_phone := nullif(trim(patch ->> 'phone'), '');
    end if;
    if patch ? 'address' then
        v_address := nullif(trim(patch ->> 'address'), '');
    end if;
    update public.parties p set name = v_name, phone = v_phone, address = v_address where p.id = party_id;
end;
$$;

create or replace function public.set_profile_active(profile_id uuid, active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_uid uuid;
begin
    v_uid := public.require_active_admin();
    if active is null then
        raise exception 'active must be true or false';
    end if;
    if profile_id = v_uid and not active then
        raise exception 'you cannot deactivate yourself';
    end if;
    update public.profiles p set active = set_profile_active.active where p.id = profile_id;
    if not found then
        raise exception 'profile not found';
    end if;
end;
$$;

revoke all on function public.require_active_admin() from public, anon, authenticated;
revoke all on function public.update_cheque(uuid, int, jsonb) from public, anon;
revoke all on function public.update_bank(uuid, jsonb) from public, anon;
revoke all on function public.update_party(uuid, jsonb) from public, anon;
revoke all on function public.set_profile_active(uuid, boolean) from public, anon;
grant execute on function public.update_cheque(uuid, int, jsonb) to authenticated;
grant execute on function public.update_bank(uuid, jsonb) to authenticated;
grant execute on function public.update_party(uuid, jsonb) to authenticated;
grant execute on function public.set_profile_active(uuid, boolean) to authenticated;
