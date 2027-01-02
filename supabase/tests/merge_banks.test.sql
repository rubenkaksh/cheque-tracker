begin;
select plan(8);
insert into auth.users (id, aud, role, email) values
 ('ad000000-0000-0000-0000-000000000081','authenticated','authenticated','merge-admin@test.invalid'),
 ('ad000000-0000-0000-0000-000000000082','authenticated','authenticated','merge-agent@test.invalid');
insert into public.profiles (id,full_name,role,active) values
 ('ad000000-0000-0000-0000-000000000081','Merge Admin','admin',true),
 ('ad000000-0000-0000-0000-000000000082','Merge Agent','agent',true);
insert into public.banks (id,name,kind) values
 ('bd000000-0000-0000-0000-000000000081','Merge Source','bank'),
 ('bd000000-0000-0000-0000-000000000082','Merge Target','bank'),
 ('bd000000-0000-0000-0000-000000000083','Merge Conflict','bank');
insert into public.parties (id,name) values ('cd000000-0000-0000-0000-000000000081','Merge Party');
insert into public.cheques (id,ref_code,party_id,bank_id,cheque_no,cheque_no_norm,amount_paisa,maturity_date,received_date,status,created_by) values
 ('ed000000-0000-0000-0000-000000000081','MERGE-81','cd000000-0000-0000-0000-000000000081','bd000000-0000-0000-0000-000000000081','81','81',10000,current_date,current_date,'in_office','ad000000-0000-0000-0000-000000000081'),
 ('ed000000-0000-0000-0000-000000000082','MERGE-82','cd000000-0000-0000-0000-000000000081','bd000000-0000-0000-0000-000000000081','82','82',10000,current_date,current_date,'in_office','ad000000-0000-0000-0000-000000000081'),
 ('ed000000-0000-0000-0000-000000000083','MERGE-83','cd000000-0000-0000-0000-000000000081','bd000000-0000-0000-0000-000000000083','81','81',10000,current_date,current_date,'in_office','ad000000-0000-0000-0000-000000000081');
update public.cheques set deleted_at = now() where id = 'ed000000-0000-0000-0000-000000000082';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"ad000000-0000-0000-0000-000000000082","role":"authenticated"}',true);
select throws_ok($$select public.merge_banks('bd000000-0000-0000-0000-000000000081','bd000000-0000-0000-0000-000000000082')$$, 'admin only','agent refused');
select set_config('request.jwt.claims','{"sub":"ad000000-0000-0000-0000-000000000081","role":"authenticated"}',true);
select is(public.preview_bank_merge('bd000000-0000-0000-0000-000000000081'),2,'count includes deleted');
select throws_ok($$select public.merge_banks('bd000000-0000-0000-0000-000000000081','bd000000-0000-0000-0000-000000000083')$$,'Conflicting cheques: 81','collision refused');
reset role;
select is((select bank_id::text from public.cheques where id='ed000000-0000-0000-0000-000000000081'),'bd000000-0000-0000-0000-000000000081','collision leaves source unchanged');
set local role authenticated;
select is(public.merge_banks('bd000000-0000-0000-0000-000000000081','bd000000-0000-0000-0000-000000000082'),2,'moves both rows');
reset role;
select is((select bank_id::text from public.cheques where id='ed000000-0000-0000-0000-000000000082'),'bd000000-0000-0000-0000-000000000082','deleted cheque moved');
select is((select count(*)::int from public.cheque_events where cheque_id in ('ed000000-0000-0000-0000-000000000081','ed000000-0000-0000-0000-000000000082') and note='bank merged'),2,'both moves audited');
select is((select active from public.banks where id='bd000000-0000-0000-0000-000000000081'),false,'source deactivated');
select * from finish();
rollback;
