-- Owner 2026-12-03: delete a party only while no cheque uses it (soft-deleted cheques count too).
-- parties has no delete grant, so this is an admin-only RPC. Banks need no migration (0005 grants delete).
-- NOT YET APPLIED to hosted. After applying, build the app with VITE_PARTY_DELETE=on to show the button.

create or replace function public.delete_party(party_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_used int;
begin
    -- active admins only; raises 'not authenticated' / 'admin only'
    perform public.require_active_admin();
    -- the row lock blocks a cheque being added for this party between the count and the delete
    perform 1 from public.parties p where p.id = party_id for update;
    if not found then
        raise exception 'party not found';
    end if;
    select count(*) into v_used from public.cheques c where c.party_id = party_id;
    if v_used > 0 then
        raise exception 'party cannot be deleted: % cheque(s) use it, deleted ones included', v_used;
    end if;
    delete from public.parties p where p.id = party_id;
end;
$$;

revoke all on function public.delete_party(uuid) from public, anon;
grant execute on function public.delete_party(uuid) to authenticated;
