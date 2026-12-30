create table if not exists public.profiles (
  id          text primary key,
  name        text,
  created_at  timestamptz not null default now()
);

create table if not exists public.events (
  id               uuid primary key,
  profile_id       text not null references public.profiles (id),
  device_id        text not null,
  session_id       text not null,
  seq              bigint not null,
  ts               timestamptz not null,
  received_at      timestamptz not null default now(),
  app_version      text,
  content_version  text,
  type             text not null,
  payload          jsonb not null default '{}'::jsonb
);

create index if not exists events_profile_ts_idx on public.events (profile_id, ts);
create index if not exists events_type_idx on public.events (type);

alter table public.profiles enable row level security;
alter table public.events enable row level security;
revoke all on public.profiles from anon, authenticated;
revoke all on public.events from anon, authenticated;

create or replace function public.log_events(p_profile text, p_events jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if not exists (select 1 from public.profiles where id = p_profile) then
    raise exception 'unknown profile' using errcode = '22023';
  end if;
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events) > 500 then
    raise exception 'p_events must be an array of at most 500 items' using errcode = '22023';
  end if;

  insert into public.events
    (id, profile_id, device_id, session_id, seq, ts, app_version, content_version, type, payload)
  select
    (e ->> 'id')::uuid,
    p_profile,
    e ->> 'device_id',
    e ->> 'session_id',
    (e ->> 'seq')::bigint,
    (e ->> 'ts')::timestamptz,
    e ->> 'app_version',
    e ->> 'content_version',
    e ->> 'type',
    case when jsonb_typeof(e -> 'payload') = 'object' then e -> 'payload' else '{}'::jsonb end
  from jsonb_array_elements(p_events) as e
  on conflict (id) do nothing;

  get diagnostics n = row_count;
  return n;
end;
$$;

create or replace function public.get_events(p_profile text, p_limit integer default 1000, p_offset integer default 0)
returns setof public.events
language sql
stable
security definer
set search_path = ''
as $$
  select *
  from public.events
  where profile_id = p_profile
  order by ts, seq, id
  limit least(greatest(coalesce(p_limit, 1000), 1), 1000)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.log_events(text, jsonb) from public;
revoke all on function public.get_events(text, integer, integer) from public;
revoke all on function public.log_events(text, jsonb) from authenticated;
revoke all on function public.get_events(text, integer, integer) from authenticated;
grant execute on function public.log_events(text, jsonb) to anon;
grant execute on function public.get_events(text, integer, integer) to anon;

create schema if not exists analytics;

create or replace view analytics.sessions with (security_invoker = true) as
select
  profile_id,
  device_id,
  session_id,
  min(ts) as started_at,
  max(ts) as ended_at,
  round((extract(epoch from max(ts) - min(ts)) / 60.0)::numeric, 1) as minutes,
  count(*) filter (where type = 'level_complete') as levels_done,
  count(*) filter (where type = 'word_found') as words_found,
  count(*) filter (where type = 'hint_used') as hints,
  count(*) filter (where type = 'attempt_wrong') as wrong_attempts,
  count(*) filter (where type = 'error') as errors,
  max(app_version) as app_version,
  max(content_version) as content_version,
  coalesce(sum((payload ->> 'amount')::integer) filter (where type = 'bonus_earned'), 0) as bonus_earned
from public.events
group by profile_id, device_id, session_id;

create or replace view analytics.daily with (security_invoker = true) as
select
  profile_id,
  (started_at at time zone 'Europe/Kyiv')::date as day,
  count(*) as sessions,
  sum(minutes) as minutes,
  sum(levels_done) as levels_done,
  sum(words_found) as words_found,
  sum(hints) as hints,
  sum(wrong_attempts) as wrong_attempts,
  sum(errors) as errors,
  sum(bonus_earned) as bonus_earned
from analytics.sessions
group by profile_id, (started_at at time zone 'Europe/Kyiv')::date;

create or replace view analytics.levels with (security_invoker = true) as
select
  profile_id,
  ts,
  payload ->> 'activity' as activity,
  payload ->> 'pack' as pack,
  payload ->> 'level' as level,
  round((payload ->> 'duration_ms')::numeric / 1000) as seconds,
  (payload ->> 'hints')::integer as hints,
  (payload ->> 'wrong')::integer as wrong,
  (payload ->> 'moves')::integer as moves,
  (payload ->> 'misses')::integer as misses
from public.events
where type = 'level_complete';

create or replace view analytics.mistakes with (security_invoker = true) as
select
  profile_id,
  ts,
  payload ->> 'pack' as pack,
  payload ->> 'level' as level,
  payload ->> 'target' as target,
  payload ->> 'entered' as entered
from public.events
where type = 'attempt_wrong';

create or replace view analytics.bonus with (security_invoker = true) as
select
  profile_id,
  ts,
  case when type = 'bonus_spent' then -1 else 1 end * (payload ->> 'amount')::integer as amount,
  payload ->> 'reason' as reason,
  payload ->> 'word' as word,
  payload ->> 'activity' as activity,
  payload ->> 'level' as level
from public.events
where type in ('bonus_earned', 'bonus_spent');

create or replace view analytics.bonus_balance with (security_invoker = true) as
select
  profile_id,
  coalesce(sum(amount) filter (where amount > 0), 0) as earned,
  coalesce(-sum(amount) filter (where amount < 0), 0) as spent,
  coalesce(sum(amount), 0) as balance
from analytics.bonus
group by profile_id;

insert into public.profiles (id, name)
values ('mama-idrfdeae70', 'Mama')
on conflict (id) do nothing;
