begin;
select cron.alter_job(jobid, active := false)
from cron.job where jobname = 'bluru-order-recovery';
alter table public.orders disable trigger orders_enqueue_initial_dispatch;
commit;
