-- Admin unflag and handover, migration 0022.
begin;
select plan(8);
insert into auth.users (id, aud, role, email) values
 ('ad000000-0000-0000-0000-000000000091','authenticated','authenticated','handover-admin@test.invalid'),
 ('ad000000-0000-0000-0000-000000000092','authenticated','authenticated','handover-agent@test.invalid'),
 ('ad000000-0000-0000-0000-000000000093','authenticated','authenticated','handover-inactive@test.invalid');
insert into public.profiles (id,full_name,role,active) values
 ('ad000000-0000-0000-0000-000000000091','Handover Admin','admin',true),
 ('ad000000-0000-0000-0000-000000000092','Handover Agent','agent',true),
 ('ad000000-0000-0000-0000-000000000093','Inactive Agent','agent',false);
insert into public.banks (id,name,kind) values
 ('bd000000-0000-0000-0000-000000000091','Handover Bank','bank');
insert into public.parties (id,name,is_flagged) values
 ('cd000000-0000-0000-0000-000000000091','Handover Party',true);
insert into public.cheques
 (id,ref_code,party_id,bank_id,cheque_no,cheque_no_norm,amount_paisa,maturity_date,received_date,status,agent_id,created_by)
 values ('ed000000-0000-0000-0000-000000000091','HANDOVER-91',
 'cd000000-0000-0000-0000-000000000091','bd000000-0000-0000-0000-000000000091',
 'HND91','HND91',10000,current_date,current_date,'party_flagged',
 'ad000000-0000-0000-0000-000000000092','ad000000-0000-0000-0000-000000000091');
create temp table original_version as select version from public.cheques
 where id='ed000000-0000-0000-0000-000000000091';
grant select on original_version to authenticated;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"ad000000-0000-0000-0000-000000000092","role":"authenticated"}',true);
select throws_ok($$select public.unflag_handover('ed000000-0000-0000-0000-000000000091', (select version from original_version), 'ad000000-0000-0000-0000-000000000092','reason')$$, 'admin only', 'agent cannot unflag');
select set_config('request.jwt.claims','{"sub":"ad000000-0000-0000-0000-000000000091","role":"authenticated"}',true);
select throws_ok($$select public.unflag_handover('ed000000-0000-0000-0000-000000000091', (select version from original_version), 'ad000000-0000-0000-0000-000000000093','reason')$$, 'not active', 'inactive agent refused');
select throws_ok($$select public.unflag_handover('ed000000-0000-0000-0000-000000000091', -1, 'ad000000-0000-0000-0000-000000000092','reason')$$, 'P0001', NULL, 'stale version refused');
select lives_ok($$select public.unflag_handover('ed000000-0000-0000-0000-000000000091', (select version from original_version), 'ad000000-0000-0000-0000-000000000092','reason')$$, 'existing agent can receive cheque');
reset role;
select is((select status::text from public.cheques where id='ed000000-0000-0000-0000-000000000091'), 'with_agent', 'cheque handed over');
select is((select is_flagged from public.parties where id='cd000000-0000-0000-0000-000000000091'), false, 'party unflagged');
select is((select agent_id::text from public.cheques where id='ed000000-0000-0000-0000-000000000091'), 'ad000000-0000-0000-0000-000000000092', 'agent preserved');
select ok(exists(select 1 from public.cheque_events where cheque_id='ed000000-0000-0000-0000-000000000091' and note like 'admin_reset:%'), 'reset history recorded');
select * from finish();
rollback;
