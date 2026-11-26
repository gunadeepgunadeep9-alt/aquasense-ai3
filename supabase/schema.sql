-- AquaSense AI — Water Quality Records Schema & RLS Policies
-- Run this in your existing Supabase SQL Editor ONLY if the table does not exist
-- or if Row Level Security policies are blocking CRUD operations.

create extension if not exists pgcrypto;

create table if not exists public.water_quality_records (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  location text not null,
  ph double precision not null check (ph >= 0 and ph <= 14),
  turbidity double precision not null check (turbidity >= 0),
  temperature double precision not null check (temperature >= -20 and temperature <= 100),
  tds integer not null check (tds >= 0),
  wqi integer not null check (wqi >= 0 and wqi <= 100),
  status text not null default 'Normal' check (status in ('Normal', 'Warning', 'Critical')),
  notes text,
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_water_quality_records_recorded_at
  on public.water_quality_records (recorded_at desc);

create index if not exists idx_water_quality_records_device_id
  on public.water_quality_records (device_id);

create or replace function public.set_water_quality_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_water_quality_records_updated_at on public.water_quality_records;

create trigger trg_water_quality_records_updated_at
before update on public.water_quality_records
for each row
execute function public.set_water_quality_updated_at();

-- Enable Row Level Security
alter table public.water_quality_records enable row level security;

-- Drop conflicting policies if re-running
drop policy if exists "Allow read water quality records" on public.water_quality_records;
drop policy if exists "Allow insert water quality records" on public.water_quality_records;
drop policy if exists "Allow update water quality records" on public.water_quality_records;
drop policy if exists "Allow delete water quality records" on public.water_quality_records;

-- Explicit CRUD policies for anon and authenticated clients
create policy "Allow read water quality records"
  on public.water_quality_records
  for select
  to anon, authenticated
  using (true);

create policy "Allow insert water quality records"
  on public.water_quality_records
  for insert
  to anon, authenticated
  with check (true);

create policy "Allow update water quality records"
  on public.water_quality_records
  for update
  to anon, authenticated
  using (true)
  with check (true);

create policy "Allow delete water quality records"
  on public.water_quality_records
  for delete
  to anon, authenticated
  using (true);
