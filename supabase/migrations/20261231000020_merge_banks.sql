-- Admin-only, atomic bank consolidation. Deleted cheques remain otherwise frozen.
create or replace function public.guard_deleted_cheque()
returns trigger language plpgsql set search_path = '' as $$
begin
    if old.deleted_at is not null then
        if coalesce(current_setting('app.bank_merge', true), '') <> 'on'
           or (to_jsonb(new) - array['bank_id','version','updated_at'])
              is distinct from (to_jsonb(old) - array['bank_id','version','updated_at']) then
            raise exception 'cheque not found';
        end if;
    end if;
    return new;
end;
$$;

create function public.merge_banks(source_id uuid, target_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
    r public.cheques%rowtype;
    moved integer := 0;
    conflicts text;
begin
    perform public.require_active_admin();
    if source_id = target_id then raise exception 'Choose a different bank'; end if;
    perform 1 from public.banks b where b.id in (source_id, target_id) order by b.id for update;
    if not exists (select 1 from public.banks b where b.id = source_id and b.active)
       or not exists (select 1 from public.banks b where b.id = target_id and b.active) then
        raise exception 'Both banks must be active';
    end if;
    perform 1 from public.cheques c where c.bank_id in (source_id, target_id) order by c.id for update;
    select string_agg(distinct a.cheque_no_norm, ', ' order by a.cheque_no_norm) into conflicts
      from public.cheques a join public.cheques b
        on a.party_id = b.party_id and a.cheque_no_norm = b.cheque_no_norm
     where a.bank_id = source_id and b.bank_id = target_id;
    if conflicts is not null then raise exception 'Conflicting cheques: %', conflicts; end if;
    perform set_config('app.bank_merge', 'on', true);
    for r in select * from public.cheques c where c.bank_id = source_id order by c.id loop
        update public.cheques set bank_id = target_id where id = r.id;
        insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note, payload)
        values (r.id, r.status, r.status, auth.uid(), 'bank merged',
                jsonb_build_object('bank_id', jsonb_build_object('old', source_id, 'new', target_id)));
        moved := moved + 1;
    end loop;
    perform set_config('app.bank_merge', 'off', true);
    update public.banks set active = false where id = source_id;
    return moved;
end;
$$;
revoke all on function public.merge_banks(uuid, uuid) from public, anon;
grant execute on function public.merge_banks(uuid, uuid) to authenticated;

create function public.preview_bank_merge(source_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
begin
    perform public.require_active_admin();
    return (select count(*)::integer from public.cheques c where c.bank_id = source_id);
end;
$$;
revoke all on function public.preview_bank_merge(uuid) from public, anon;
grant execute on function public.preview_bank_merge(uuid) to authenticated;
