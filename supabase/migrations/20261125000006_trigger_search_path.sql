-- Pin search_path on trigger functions (Supabase advisor 0011).
alter function public.guard_cheque_status() set search_path = public, pg_temp;
alter function public.bump_cheque_version() set search_path = public, pg_temp;
alter function public.cheque_events_append_only() set search_path = public, pg_temp;
