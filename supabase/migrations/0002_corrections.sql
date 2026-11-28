-- Host feedback loop: every correction is audited; closed events record feedback only.
create table corrections (
  id bigint generated always as identity primary key,
  event_id uuid not null references events(id) on delete cascade,
  guest_id uuid not null references guests(id) on delete cascade,
  at timestamptz not null default now(),
  actor text not null,
  reason text not null,
  parser_version text not null,
  original jsonb not null,        -- what the parser extracted, plus the reply excerpt
  corrected jsonb not null,       -- what the host says it should have been
  before jsonb not null,          -- report lines/total before
  after jsonb not null,           -- report lines/total after (preview for closed events)
  outcome text not null check (outcome in ('applied','recorded')),
  replay_case jsonb not null      -- de-identified { reply, context, expected } for the regression suite
);
create index corrections_event on corrections (event_id);
alter table corrections enable row level security;
