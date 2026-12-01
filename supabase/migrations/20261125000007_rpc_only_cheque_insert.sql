-- Close owner Q4 gap: every cheque is created through create_cheque (SECURITY DEFINER),
-- which already lets role agent create only with_agent for self (agent_id forced to auth.uid()),
-- validates, runs the duplicate checks, assigns ref_code and writes the event row.
-- So the direct INSERT path on cheques (policy + table grant) is removed for all roles.
drop policy if exists cheques_agent_insert on public.cheques;
revoke insert on public.cheques from authenticated;
