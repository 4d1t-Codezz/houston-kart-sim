-- Houston Kart Sim: online backend (run once in your Supabase project's SQL editor).
-- Stores every lap posted by players; the leaderboard view keeps each player's best lap per class.
create table if not exists public.laps (
  id bigint generated always as identity primary key,
  player text not null check (char_length(player) between 4 and 16),
  name text not null check (char_length(name) between 1 and 16),
  kart_class text not null check (kart_class in ('adult', 'junior', 'drift', 'super')),
  lap_ms integer not null check (lap_ms between 20000 and 180000),
  track text not null check (char_length(track) between 1 and 40),
  created_at timestamptz not null default now()
);
create index if not exists laps_board on public.laps (track, kart_class, lap_ms);
alter table public.laps enable row level security;
drop policy if exists "anyone can read laps" on public.laps;
create policy "anyone can read laps" on public.laps for select to anon using (true);
drop policy if exists "anyone can post a lap" on public.laps;
create policy "anyone can post a lap" on public.laps for insert to anon with check (true);
grant select, insert on public.laps to anon;

create or replace view public.leaderboard with (security_invoker = on) as
  select distinct on (track, kart_class, player) track, kart_class, player, name, lap_ms, created_at
  from public.laps
  order by track, kart_class, player, lap_ms asc, created_at asc;
grant select on public.leaderboard to anon;
-- Live races use Supabase Realtime broadcast/presence channels; no tables are needed for those.

-- Shared track records (v1.6.2): the fastest lap per track direction and kart class, with its sector times and
-- its path (x, y, heading, distance at 30 Hz) so everyone's ghost and sector deltas use the same record lap.
-- A new row is only accepted if it beats the current record, and the path length has to match the lap time.
create table if not exists public.record_laps (
  id bigint generated always as identity primary key,
  player text not null check (char_length(player) between 4 and 16),
  name text not null check (char_length(name) between 1 and 16),
  track text not null check (track ~ '^houston-v[0-9]+r?$'),
  kart_class text not null check (kart_class in ('adult', 'junior', 'drift', 'super')),
  lap_ms integer not null check (lap_ms between 20000 and 180000),
  sec jsonb not null check (jsonb_typeof(sec) = 'array' and jsonb_array_length(sec) = 3),
  path jsonb not null check (jsonb_typeof(path) = 'array' and jsonb_array_length(path) between lap_ms * 0.115 and lap_ms * 0.125),
  created_at timestamptz not null default now()
);
create index if not exists record_laps_best on public.record_laps (track, kart_class, lap_ms);
alter table public.record_laps enable row level security;
drop policy if exists "anyone can read records" on public.record_laps;
create policy "anyone can read records" on public.record_laps for select to anon using (true);
drop policy if exists "only a faster lap can be added" on public.record_laps;
create policy "only a faster lap can be added" on public.record_laps for insert to anon with check (
  lap_ms < coalesce((select min(r.lap_ms) from public.record_laps r
                     where r.track = record_laps.track and r.kart_class = record_laps.kart_class), 2147483647));
grant select, insert on public.record_laps to anon;

-- v1.7.0 (new grip physics, so fresh leaderboards and records under track id houston-v17): allow any track version.
alter table public.record_laps drop constraint if exists record_laps_track_check;
alter table public.record_laps add constraint record_laps_track_check check (track ~ '^houston-v[0-9]+r?$');

-- v1.14.0: the Super kart class. Run once on an existing project (new projects get it from the tables above).
alter table public.laps drop constraint if exists laps_kart_class_check;
alter table public.laps add constraint laps_kart_class_check check (kart_class in ('adult', 'junior', 'drift', 'super'));
alter table public.record_laps drop constraint if exists record_laps_kart_class_check;
alter table public.record_laps add constraint record_laps_kart_class_check check (kart_class in ('adult', 'junior', 'drift', 'super'));
