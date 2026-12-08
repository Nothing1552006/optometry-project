-- supabase/schema.sql
-- Run once in the Supabase SQL Editor on a FRESH project (region: Mumbai).
--
-- PRIVACY MODEL
-- - participants holds a code (P0001) and non-identifying details only.
-- - Names, date of birth and guardian contact live in participant_identity,
--   which only researchers can read or write.
-- - Children can add their own sessions and trials but cannot delete them.
--   Only researchers write clinical measurements.
-- - is_test defaults to TRUE everywhere. The app must send false only after
--   ethics approval (PILOT_MODE in src/config.ts).

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------
create table public.user_roles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       text not null check (role in ('participant', 'researcher')),
  created_at timestamptz not null default now()
);

-- Every new account starts as a participant. Researchers are promoted by hand
-- (see the end of this file), never from the app.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_roles (user_id, role) values (new.id, 'participant');
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.is_researcher()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = 'researcher'
  );
$$;

-- ---------------------------------------------------------------------------
-- Participants (no names, no date of birth)
-- ---------------------------------------------------------------------------
create sequence public.participant_code_seq start 1;

create table public.participants (
  id                   uuid primary key default gen_random_uuid(),
  auth_user_id         uuid not null unique references auth.users (id) on delete cascade,
  participant_code     text not null unique
    default ('P' || lpad(nextval('public.participant_code_seq')::text, 4, '0')),
  age_years            smallint check (age_years between 3 and 25),
  sex                  text check (sex in ('female', 'male', 'other', 'not_stated')),
  refractive_error     text,
  prescription         text,
  previous_myopia_history text,
  consent_version      text,
  consent_given_at     timestamptz,
  is_test              boolean not null default true,
  created_at           timestamptz not null default now()
);

create function public.my_participant_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.participants where auth_user_id = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- Identity (researcher only)
-- ---------------------------------------------------------------------------
create table public.participant_identity (
  participant_id   uuid primary key references public.participants (id) on delete cascade,
  full_name        text,
  date_of_birth    date,
  guardian_name    text,
  guardian_contact text,
  created_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Sessions
-- ---------------------------------------------------------------------------
create table public.sessions (
  id                   uuid primary key default gen_random_uuid(),
  participant_id       uuid not null references public.participants (id) on delete cascade,
  session_number       integer not null check (session_number >= 0),
  training_type        text not null check (training_type in ('diagnostic', 'training1', 'training2')),
  -- NEW: which part of the study this session belongs to, so the Day 0
  -- diagnostic and the Day 14 post-training diagnostic can be compared.
  phase                text not null check (phase in ('baseline', 'training', 'post_training')),
  -- NEW: which eye was tested.
  eye                  text not null check (eye in ('OD', 'OS', 'binocular')),
  started_at           timestamptz not null default now(),
  ended_at             timestamptz,
  start_level          smallint,
  end_level            smallint,
  stop_reason          text,
  answer_task          text check (answer_task in ('position', 'orientation')),
  -- Calibration and display in use for this session.
  screen_width_cm      numeric,
  screen_width_px      numeric,
  viewing_distance_cm  numeric,
  refresh_hz           numeric,
  device_pixel_ratio   numeric,
  app_version          text,
  config_snapshot      jsonb,
  is_test              boolean not null default true,
  unique (participant_id, session_number)
);

-- ---------------------------------------------------------------------------
-- Trials (one row per answer)
-- ---------------------------------------------------------------------------
create table public.trials (
  id                    bigint generated always as identity primary key,
  session_id            uuid not null references public.sessions (id) on delete cascade,
  participant_id        uuid not null references public.participants (id) on delete cascade,
  trial_index           integer not null check (trial_index >= 0),
  -- NEW: warm-up trials are stored but excluded from accuracy and threshold.
  is_practice           boolean not null default false,
  trial_time            timestamptz not null default now(),
  training_type         text not null check (training_type in ('diagnostic', 'training1', 'training2')),
  level                 smallint not null check (level >= 1),
  spatial_frequency_cpd numeric not null,
  contrast              numeric not null check (contrast between 0 and 1),
  orientation_deg       numeric not null,
  eccentricity_x_deg    numeric not null default 0,
  eccentricity_y_deg    numeric not null default 0,
  size_deg              numeric not null,
  requested_duration_ms numeric not null,
  measured_duration_ms  numeric,
  shown                 text not null,   -- what was presented (position name or orientation)
  response              text,            -- what the child answered
  correct               boolean,
  response_time_ms      numeric check (response_time_ms >= 0),
  warnings              text[] not null default '{}',
  is_test               boolean not null default true,
  unique (session_id, trial_index)
);

create index trials_participant_idx on public.trials (participant_id);
create index trials_session_idx on public.trials (session_id);
create index sessions_participant_idx on public.sessions (participant_id);

-- ---------------------------------------------------------------------------
-- Clinical visits (Day 0, 14, 30, 60; researcher enters these)
-- ---------------------------------------------------------------------------
create table public.clinical_visits (
  id                 uuid primary key default gen_random_uuid(),
  participant_id     uuid not null references public.participants (id) on delete cascade,
  visit_day          smallint not null check (visit_day >= 0),
  visit_date         date not null,
  axial_length_od_mm numeric check (axial_length_od_mm between 15 and 40),
  axial_length_os_mm numeric check (axial_length_os_mm between 15 and 40),
  se_od_d            numeric check (se_od_d between -30 and 30),  -- cycloplegic spherical equivalent
  se_os_d            numeric check (se_os_d between -30 and 30),
  notes              text,
  entered_by         uuid default auth.uid() references auth.users (id),
  is_test            boolean not null default true,
  created_at         timestamptz not null default now(),
  unique (participant_id, visit_day)
);

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.user_roles           enable row level security;
alter table public.participants         enable row level security;
alter table public.participant_identity enable row level security;
alter table public.sessions             enable row level security;
alter table public.trials               enable row level security;
alter table public.clinical_visits      enable row level security;

-- Nothing here is for logged-out visitors.
revoke all on public.user_roles, public.participants, public.participant_identity,
  public.sessions, public.trials, public.clinical_visits from anon;
grant usage on sequence public.participant_code_seq to authenticated;

-- user_roles: read your own role. Nobody changes roles from the app.
create policy roles_select on public.user_roles
  for select to authenticated
  using (user_id = auth.uid() or public.is_researcher());

-- participants
create policy participants_select on public.participants
  for select to authenticated
  using (auth_user_id = auth.uid() or public.is_researcher());

create policy participants_insert_own on public.participants
  for insert to authenticated
  with check (auth_user_id = auth.uid() and consent_given_at is not null);

create policy participants_researcher_all on public.participants
  for all to authenticated
  using (public.is_researcher())
  with check (public.is_researcher());

-- participant_identity: researcher only
create policy identity_researcher_all on public.participant_identity
  for all to authenticated
  using (public.is_researcher())
  with check (public.is_researcher());

-- sessions: a child may create and finish their own, but only after consent
create policy sessions_select on public.sessions
  for select to authenticated
  using (participant_id = public.my_participant_id() or public.is_researcher());

create policy sessions_insert_own on public.sessions
  for insert to authenticated
  with check (
    participant_id = public.my_participant_id()
    and exists (
      select 1 from public.participants p
      where p.id = participant_id and p.consent_given_at is not null
    )
  );

create policy sessions_update_own on public.sessions
  for update to authenticated
  using (participant_id = public.my_participant_id())
  with check (participant_id = public.my_participant_id());

create policy sessions_researcher_all on public.sessions
  for all to authenticated
  using (public.is_researcher())
  with check (public.is_researcher());

-- trials: a child may add rows to their own sessions, never edit or delete
create policy trials_select on public.trials
  for select to authenticated
  using (participant_id = public.my_participant_id() or public.is_researcher());

create policy trials_insert_own on public.trials
  for insert to authenticated
  with check (
    participant_id = public.my_participant_id()
    and exists (
      select 1 from public.sessions s
      where s.id = session_id and s.participant_id = public.my_participant_id()
    )
  );

create policy trials_researcher_all on public.trials
  for all to authenticated
  using (public.is_researcher())
  with check (public.is_researcher());

-- clinical_visits: a child may read their own, only researchers write
create policy visits_select on public.clinical_visits
  for select to authenticated
  using (participant_id = public.my_participant_id() or public.is_researcher());

create policy visits_researcher_all on public.clinical_visits
  for all to authenticated
  using (public.is_researcher())
  with check (public.is_researcher());

-- ---------------------------------------------------------------------------
-- AFTER you create your own account in the app, make yourself a researcher
-- (run separately, with your real email):
--
--   update public.user_roles
--   set role = 'researcher'
--   where user_id = (select id from auth.users where email = 'you@example.com');
-- ---------------------------------------------------------------------------