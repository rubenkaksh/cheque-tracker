-- T365: admin-only audited reset of a cheque to any status (undo a wrong move).
-- Principle 1 exception (PRODUCT.md): status is otherwise RPC-only with a fixed transition table.
-- Money states (partial_cash, closed_full_cash) and replaced are refused as target AND as source, and any cheque with cash receipts: they are tied to receipts / replacements.
-- party_flagged is refused as a target (it would leave an unflagged party). Leaving party_flagged does NOT unflag the party (parties.is_flagged is untouched); the UI says so.
-- NOT YET APPLIED to hosted; UNVERIFIED locally (Docker was down when written): run `supabase test db`.

create or replace function public.admin_reset_status(
    cheque_id uuid,
    expected_version int,
    new_status public.cheque_status,
    reason text
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    v_uid uuid;
    r public.cheques%rowtype;
begin
    -- active admins only (a deactivated admin must not reset); raises 'not authenticated' / 'admin only'
    v_uid := public.require_active_admin();
    if reason is null or btrim(reason) = '' then
        raise exception 'a reason is required to reset a status';
    end if;
    if new_status in ('partial_cash', 'closed_full_cash', 'replaced') then
        raise exception 'cannot reset to %: it is tied to cash receipts or a replacement', new_status;
    end if;
    -- party_flagged also sets parties.is_flagged; a bare status reset would leave an unflagged party
    if new_status = 'party_flagged' then
        raise exception 'cannot reset to party_flagged: flag the party instead';
    end if;

    select * into r from public.cheques c where c.id = cheque_id for update;
    if not found or r.deleted_at is not null then
        raise exception 'cheque not found';
    end if;
    if r.version <> expected_version then
        raise exception 'stale version: cheque was changed by someone else (expected %, found %)',
            expected_version, r.version;
    end if;
    -- money / replacement states are tied to receipts or a second cheque: undoing them here would double-count
    if r.status in ('partial_cash', 'closed_full_cash', 'replaced')
       or exists (select 1 from public.cash_receipts cr where cr.cheque_id = r.id) then
        raise exception 'cannot reset a cheque that has cash receipts or was replaced';
    end if;
    if r.status = new_status then
        raise exception 'cheque is already %', new_status;
    end if;

    perform set_config('app.rpc', 'on', true);
    update public.cheques c set status = new_status where c.id = cheque_id;
    perform set_config('app.rpc', 'off', true);

    insert into public.cheque_events (cheque_id, from_status, to_status, actor_id, note)
    values (cheque_id, r.status, new_status, v_uid, 'admin_reset: ' || btrim(reason));

    -- the bump_cheque_version trigger raised version by one
    return r.version + 1;
end;
$$;

revoke all on function public.admin_reset_status(uuid, int, public.cheque_status, text) from public, anon;
grant execute on function public.admin_reset_status(uuid, int, public.cheque_status, text) to authenticated;
