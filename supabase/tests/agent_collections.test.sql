begin;
select plan(9);
insert into auth.users (id, aud, role, email) values
 ('ad000000-0000-0000-0000-000000000020','authenticated','authenticated','collection-admin@test.invalid'),
 ('a0000000-0000-0000-0000-000000000020','authenticated','authenticated','collection-agent@test.invalid'),
 ('a0000000-0000-0000-0000-000000000021','authenticated','authenticated','collection-other@test.invalid');
insert into public.profiles(id, full_name, role, active) values
 ('ad000000-0000-0000-0000-000000000020','Collection Admin','admin',true),
 ('a0000000-0000-0000-0000-000000000020','Collection Agent','agent',true),
 ('a0000000-0000-0000-0000-000000000021','Other Agent','agent',true);
insert into public.banks(id,name,kind) values ('d0000000-0000-0000-0000-000000000020','Collection Bank','bank');
insert into public.parties(id,name) values ('c0000000-0000-0000-0000-000000000020','Collection Party');
insert into public.cheques(id,ref_code,party_id,bank_id,cheque_no,cheque_no_norm,amount_paisa,
 maturity_date,received_date,status,agent_id,created_by) values
 ('e0000000-0000-0000-0000-000000000020','CHQ-COLL-20','c0000000-0000-0000-0000-000000000020',
 'd0000000-0000-0000-0000-000000000020','COLL20','COLL20',100000,current_date,current_date,'with_agent',
 'a0000000-0000-0000-0000-000000000020','ad000000-0000-0000-0000-000000000020');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"ad000000-0000-0000-0000-000000000020","role":"authenticated"}',true);
select lives_ok($$select public.update_agent_name('a0000000-0000-0000-0000-000000000020',' Renamed Agent ')$$,'admin renames agent');
select is((select full_name from public.profiles where id='a0000000-0000-0000-0000-000000000020'),'Renamed Agent','name trimmed');
select throws_ok($$select public.update_agent_name('a0000000-0000-0000-0000-000000000020',' ')$$,'P0001',null,'blank name rejected');
select lives_ok($$select public.record_receipt_for_agent('e0000000-0000-0000-0000-000000000020',10000,'cash',current_date,null,'a0000000-0000-0000-0000-000000000020')$$,'admin records for agent');
select is((select collected_by::text from public.cash_receipts where cheque_id='e0000000-0000-0000-0000-000000000020'),'a0000000-0000-0000-0000-000000000020','collector stored separately');
select set_config('request.jwt.claims','{"sub":"a0000000-0000-0000-0000-000000000020","role":"authenticated"}',true);
select throws_ok($$select public.update_agent_name('a0000000-0000-0000-0000-000000000020','Other Name')$$,'P0001','admin only','agent cannot rename');
select throws_ok($$select public.record_receipt_for_agent('e0000000-0000-0000-0000-000000000020',100,'cash',current_date,null,'a0000000-0000-0000-0000-000000000021')$$,'P0001','agents may only collect for themselves','agent cannot impersonate');
select lives_ok($$select public.record_receipt_for_agent('e0000000-0000-0000-0000-000000000020',100,'cash',current_date)$$,'agent records own collection');
select is((select count(*)::int from public.cash_receipts where collected_by='a0000000-0000-0000-0000-000000000020'),2,'own receipts attributed');
select * from finish();
rollback;
