-- ============================================================================
-- NutrifyMe — user_foods (personal food list)
--
-- HOW TO RUN: paste this whole file into the Supabase Dashboard -> SQL Editor
-- (it is safe to re-run).
--
-- Personal foods are dishes the user eats that are missing from the shared
-- `foods` table ("fruit salad", a home recipe, a regional dish...). The FIRST
-- time an unmatched item is detected, the user can confirm "save to my foods"
-- and the AI's per-serving nutrient estimate is stored HERE — with the user's
-- explicit consent, which is why trusting the estimate is acceptable (PRD
-- rule that nutrients come from the table still holds: every log recomputes
-- from this table's row afterwards). From then on the matcher resolves that
-- dish automatically for THIS user only.
-- ============================================================================

create table if not exists public.user_foods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  aliases text[] default '{}',
  serving_unit text not null default 'serving',
  serving_grams numeric,
  -- per ONE serving_unit, same convention as public.foods
  calories numeric not null check (calories >= 0 and calories <= 3000),
  protein_g numeric not null default 0 check (protein_g >= 0 and protein_g <= 500),
  carbs_g numeric not null default 0 check (carbs_g >= 0 and carbs_g <= 500),
  fat_g numeric not null default 0 check (fat_g >= 0 and fat_g <= 300),
  fibre_g numeric default 0 check (fibre_g >= 0 and fibre_g <= 200),
  created_at timestamptz default now(),
  unique (user_id, name)
);

create index if not exists user_foods_user_idx on public.user_foods (user_id);

alter table public.user_foods enable row level security;

-- ---- user_foods: the user's own rows only, full CRUD ----

drop policy if exists "user_foods_select_own" on public.user_foods;
create policy "user_foods_select_own" on public.user_foods
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "user_foods_insert_own" on public.user_foods;
create policy "user_foods_insert_own" on public.user_foods
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "user_foods_update_own" on public.user_foods;
create policy "user_foods_update_own" on public.user_foods
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "user_foods_delete_own" on public.user_foods;
create policy "user_foods_delete_own" on public.user_foods
  for delete to authenticated
  using (user_id = auth.uid());
