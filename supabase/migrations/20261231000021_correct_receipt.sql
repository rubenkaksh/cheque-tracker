-- A correction is one transaction. Any rejected replacement rolls back the reversal.
begin;

create or replace function public.correct_receipt(
    receipt_id uuid, expected_version int, amount_paisa bigint, reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_variable
declare
    original public.cash_receipts%rowtype;
begin
    perform public.require_active_admin();
    select * into original from public.cash_receipts cr where cr.id = receipt_id;
    if not found then
        raise exception 'payment not found';
    end if;
    perform public.reverse_receipt(receipt_id, expected_version, reason);
    return public.record_receipt(
        original.cheque_id, amount_paisa, original.method,
        original.received_on, btrim(reason), null
    );
end;
$$;

revoke all on function public.correct_receipt(uuid, int, bigint, text) from public, anon;
grant execute on function public.correct_receipt(uuid, int, bigint, text) to authenticated;

commit;
