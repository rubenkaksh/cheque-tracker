-- Card P20 - RLS policies.
-- PROPOSED rule, pending owner Q4: admin reads/writes all (writes via RPCs);
-- agent reads only cheques where agent_id = auth.uid() and the related parties,
-- receipts and events; nobody writes cheques / cheque_events / cash_receipts
-- directly except the one insert the rls test requires (see below).
-- Spec: docs/audit/opus-review.md C.5.

-- anon gets nothing; authenticated gets only what is granted below.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
grant insert, update, delete on public.banks to authenticated;
-- Test-driven exception (rls.test.sql): an agent may insert a with_agent cheque for self.
grant insert on public.cheques to authenticated;

create policy profiles_select on public.profiles for select to authenticated
    using (id = auth.uid() or public.current_role_name() = 'admin');

create policy banks_select on public.banks for select to authenticated
    using (true);
create policy banks_admin_write on public.banks for all to authenticated
    using (public.current_role_name() = 'admin')
    with check (public.current_role_name() = 'admin');

create policy parties_select on public.parties for select to authenticated
    using (
        public.current_role_name() = 'admin'
        or exists (select 1 from public.cheques c
                   where c.party_id = parties.id and c.agent_id = auth.uid())
    );

create policy cheques_select on public.cheques for select to authenticated
    using (public.current_role_name() = 'admin' or agent_id = auth.uid());
-- Contradicts "nobody gets direct INSERT", but rls.test.sql requires it.
create policy cheques_agent_insert on public.cheques for insert to authenticated
    with check (
        public.current_role_name() = 'agent'
        and status = 'with_agent'
        and agent_id = auth.uid()
        and created_by = auth.uid()
    );

create policy receipts_select on public.cash_receipts for select to authenticated
    using (
        public.current_role_name() = 'admin'
        or exists (select 1 from public.cheques c
                   where c.id = cash_receipts.cheque_id and c.agent_id = auth.uid())
    );

create policy events_select on public.cheque_events for select to authenticated
    using (
        public.current_role_name() = 'admin'
        or exists (select 1 from public.cheques c
                   where c.id = cheque_events.cheque_id and c.agent_id = auth.uid())
    );

create policy transitions_select on public.allowed_transitions for select to authenticated
    using (true);
