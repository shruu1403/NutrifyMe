-- ============================================================================
-- NutrifyMe — initial schema (PRD Section 7)
--
-- HOW TO RUN: paste this whole file into the Supabase Dashboard -> SQL Editor
-- and run it once. It is idempotent: every statement is guarded, so re-running
-- it will not duplicate tables, policies or triggers.
-- ============================================================================

begin;

create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. TABLES
-- ============================================================================

-- NOTE: the signup trigger (handle_new_user) inserts a skeleton row with only
-- id/name/onboarding_done, so the profile detail columns are deliberately
-- NULLABLE. The onboarding wizard (Zod schema in lib/validators/onboarding.ts)
-- requires all of them before a profile can be saved.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text,
  age int check (age between 14 and 80),
  gender text check (gender in ('male','female','other')),
  height_cm numeric,
  weight_kg numeric,
  goal text check (goal in ('lose_weight','gain_muscle','maintain')),
  activity_level text check (activity_level in ('sedentary','light','moderate','active')),
  diet_type text check (diet_type in ('veg','non_veg','eggetarian','vegan','jain')),
  region text,
  meals_per_day int not null default 4 check (meals_per_day between 3 and 5),
  allergies text[] default '{}',
  disliked_foods text[] default '{}',
  budget text default 'medium' check (budget in ('low','medium','high')),
  meal_times jsonb default '{"breakfast":"08:00","snack_am":"11:00","lunch":"13:30","snack_pm":"17:00","dinner":"20:30"}',
  confirmed_conditions text[] default '{}',
  target_calories int, target_protein_g int, target_carbs_g int,
  target_fat_g int, target_fibre_g int,
  onboarding_done boolean default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.foods (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  aliases text[] default '{}',
  category text,                 -- cereal, dal, vegetable, dairy, snack, sweet, beverage...
  diet_tags text[] default '{}', -- e.g. {veg,jain,vegan}
  region_tags text[] default '{}',
  serving_unit text not null,    -- 'roti','katori','glass','piece','plate'
  serving_grams numeric,
  calories numeric not null,     -- per ONE serving_unit
  protein_g numeric not null,
  carbs_g numeric not null,
  fat_g numeric not null,
  fibre_g numeric default 0,
  source text default 'IFCT-2017 approx'
);

create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  week_start date not null,
  created_at timestamptz default now()
);

create table if not exists public.plan_meals (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.plans(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  plan_date date not null,
  slot text not null,            -- breakfast, snack_am, lunch, snack_pm, dinner
  meal_time time,
  position int default 0,
  note text,
  status text default 'planned' check (status in ('planned','eaten','skipped')),
  items jsonb not null           -- [{food_id, name, quantity, unit, calories, protein_g, carbs_g, fat_g, fibre_g}]
);

create table if not exists public.food_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  logged_at timestamptz not null default now(),
  log_date date not null,
  slot text not null,
  source text not null check (source in ('photo','text','manual')),
  photo_path text,
  items jsonb not null,          -- same item shape + confidence
  total_calories numeric, total_protein_g numeric,
  total_carbs_g numeric, total_fat_g numeric, total_fibre_g numeric
);

create table if not exists public.daily_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  report_date date not null,
  scope text not null check (scope in ('day','week')),
  score int,
  facts jsonb,
  content jsonb,
  created_at timestamptz default now(),
  unique (user_id, report_date, scope)
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  created_at timestamptz default now()
);

-- ============================================================================
-- 1b. UPGRADE PATH
-- If the earlier version of this file was already applied (profile detail
-- columns NOT NULL), relax them so the signup trigger's skeleton row works.
-- These are no-ops on a fresh database and when the columns are already
-- nullable, so the whole file stays safe to re-run.
-- ============================================================================

alter table public.profiles alter column name drop not null;
alter table public.profiles alter column age drop not null;
alter table public.profiles alter column gender drop not null;
alter table public.profiles alter column height_cm drop not null;
alter table public.profiles alter column weight_kg drop not null;
alter table public.profiles alter column goal drop not null;
alter table public.profiles alter column activity_level drop not null;
alter table public.profiles alter column diet_type drop not null;
alter table public.profiles alter column region drop not null;

-- ============================================================================
-- 2. INDEXES (as specified in PRD Section 7)
-- ============================================================================

create index if not exists foods_name_idx on public.foods using gin (to_tsvector('simple', name));
create index if not exists plan_meals_user_date on public.plan_meals (user_id, plan_date);
create index if not exists food_logs_user_date on public.food_logs (user_id, log_date);

-- ============================================================================
-- 3. FUNCTIONS AND TRIGGERS
-- ============================================================================

-- Keep profiles.updated_at current on every update.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Create a skeleton profile row automatically when a user signs up
-- (email/password or Google). SECURITY DEFINER so it bypasses RLS during the
-- auth insert, which runs as the supabase_auth_admin role.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, name, onboarding_done)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', ''),
      split_part(coalesce(new.email, ''), '@', 1),
      'New user'
    ),
    false
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================================
-- 4. ROW LEVEL SECURITY
-- ============================================================================

alter table public.profiles      enable row level security;
alter table public.foods         enable row level security;
alter table public.plans         enable row level security;
alter table public.plan_meals    enable row level security;
alter table public.food_logs     enable row level security;
alter table public.daily_reports enable row level security;
alter table public.chat_messages enable row level security;

-- ---- profiles: the row IS the user, so the key is id = auth.uid() ----

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using (id = auth.uid());

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own" on public.profiles
  for delete to authenticated
  using (id = auth.uid());

-- ---- foods: readable by all authenticated users; no write policies for
-- anon/authenticated, so only the service role (bypasses RLS) can write ----

drop policy if exists "foods_select_authenticated" on public.foods;
create policy "foods_select_authenticated" on public.foods
  for select to authenticated
  using (true);

-- ---- user-owned tables: every operation requires user_id = auth.uid() ----

drop policy if exists "plans_select_own" on public.plans;
create policy "plans_select_own" on public.plans
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "plans_insert_own" on public.plans;
create policy "plans_insert_own" on public.plans
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "plans_update_own" on public.plans;
create policy "plans_update_own" on public.plans
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "plans_delete_own" on public.plans;
create policy "plans_delete_own" on public.plans
  for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "plan_meals_select_own" on public.plan_meals;
create policy "plan_meals_select_own" on public.plan_meals
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "plan_meals_insert_own" on public.plan_meals;
create policy "plan_meals_insert_own" on public.plan_meals
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "plan_meals_update_own" on public.plan_meals;
create policy "plan_meals_update_own" on public.plan_meals
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "plan_meals_delete_own" on public.plan_meals;
create policy "plan_meals_delete_own" on public.plan_meals
  for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "food_logs_select_own" on public.food_logs;
create policy "food_logs_select_own" on public.food_logs
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "food_logs_insert_own" on public.food_logs;
create policy "food_logs_insert_own" on public.food_logs
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "food_logs_update_own" on public.food_logs;
create policy "food_logs_update_own" on public.food_logs
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "food_logs_delete_own" on public.food_logs;
create policy "food_logs_delete_own" on public.food_logs
  for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "daily_reports_select_own" on public.daily_reports;
create policy "daily_reports_select_own" on public.daily_reports
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "daily_reports_insert_own" on public.daily_reports;
create policy "daily_reports_insert_own" on public.daily_reports
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "daily_reports_update_own" on public.daily_reports;
create policy "daily_reports_update_own" on public.daily_reports
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "daily_reports_delete_own" on public.daily_reports;
create policy "daily_reports_delete_own" on public.daily_reports
  for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "chat_messages_select_own" on public.chat_messages;
create policy "chat_messages_select_own" on public.chat_messages
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "chat_messages_insert_own" on public.chat_messages;
create policy "chat_messages_insert_own" on public.chat_messages
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "chat_messages_update_own" on public.chat_messages;
create policy "chat_messages_update_own" on public.chat_messages
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "chat_messages_delete_own" on public.chat_messages;
create policy "chat_messages_delete_own" on public.chat_messages
  for delete to authenticated
  using (user_id = auth.uid());

commit;
