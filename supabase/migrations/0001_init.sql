-- Basil & Brass RSVP: durable state. All times UTC (timestamptz).
create extension if not exists pgcrypto;

create table events (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,            -- sha256 of the private capability in the URL
  submission_key text unique,                 -- client nonce: same submission never double-invites
  mode text not null default 'live' check (mode in ('live','sample')),
  event_code text not null,
  event_name text not null,
  capacity int not null,
  host_email text not null,
  gap_minutes int not null,
  window_minutes int not null,
  uploaded_at timestamptz not null default now(),
  first_sent_at timestamptz,
  closes_at timestamptz,
  closed_at timestamptz,
  status text not null default 'open' check (status in ('open','closed')),
  lease_until timestamptz,                    -- per-event serialisation of state changes
  report jsonb,                               -- immutable closing snapshot
  created_at timestamptz not null default now()
);

create table guests (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  position int not null,
  guest_code text not null,
  name text not null,
  email text not null,
  vip boolean not null,
  reply_alias text not null unique,           -- opaque per-guest Reply-To local part
  state text not null default 'pending'
    check (state in ('pending','clarifying','accepted','declined')),
  reason text,                                -- internal: declined | opt_out | unclear | parse_failed
  party_size int,
  diets jsonb not null default '[]',
  no_requirements boolean,
  suppressed boolean not null default false,
  first_accept_at timestamptz,
  last_reply_at timestamptz,
  clarify_sent boolean not null default false,
  allocation text check (allocation in ('seated','waitlisted')),
  notified text,                              -- last allocation outcome told to the guest
  unique (event_id, position),
  unique (event_id, guest_code)
);

create table jobs (
  id bigint generated always as identity primary key,
  event_id uuid references events(id) on delete cascade,
  guest_id uuid references guests(id) on delete cascade,
  kind text not null,                         -- invite|reminder|clarify|waitlist|seat|close|final|escalation|validation
  business_key text not null unique,
  due_at timestamptz not null default now(),
  status text not null default 'pending'
    check (status in ('pending','claimed','accepted','delivered','bounced','failed','skipped','simulated','done')),
  attempts int not null default 0,
  claimed_until timestamptz,
  to_email text,
  subject text,
  body text,
  provider_id text,
  sent_at timestamptz,
  lag_ms int,
  last_error text,
  created_at timestamptz not null default now()
);
create index jobs_due on jobs (status, due_at);
create index jobs_provider on jobs (provider_id);
create index jobs_event on jobs (event_id);

create table inbound (
  id bigint generated always as identity primary key,
  resend_email_id text not null unique,       -- webhook redelivery is a no-op
  event_id uuid references events(id) on delete cascade,
  guest_id uuid references guests(id) on delete cascade,
  received_at timestamptz not null default now(),
  from_email text,
  status text not null default 'pending'
    check (status in ('pending','processed','ignored','late','failed','needs_review')),
  attempts int not null default 0,
  authored_text text,
  parsed jsonb,
  note text
);
create index inbound_pending on inbound (status, received_at);

create table decisions (                      -- seat-level explanation / audit trail
  id bigint generated always as identity primary key,
  event_id uuid not null references events(id) on delete cascade,
  guest_id uuid references guests(id) on delete cascade,
  at timestamptz not null default now(),
  rule text not null,
  detail jsonb not null default '{}'
);

create index decisions_event on decisions (event_id);

-- No anon access: the app uses the server-side secret key only.
alter table events enable row level security;
alter table guests enable row level security;
alter table jobs enable row level security;
alter table inbound enable row level security;
alter table decisions enable row level security;

-- Claim one event's work under a lease; returns true if this caller owns it.
create or replace function take_event_lease(p_event uuid, p_seconds int default 60)
returns boolean language sql set search_path = public as $$
  with u as (
    update events set lease_until = now() + make_interval(secs => p_seconds)
    where id = p_event and (lease_until is null or lease_until < now())
    returning 1)
  select exists (select 1 from u);
$$;

create or replace function release_event_lease(p_event uuid)
returns void language sql set search_path = public as $$ update events set lease_until = null where id = p_event; $$;

-- Events that have due jobs or unprocessed replies.
create or replace function events_with_work()
returns setof uuid language sql set search_path = public as $$
  select distinct event_id from jobs
   where event_id is not null
     and ((status = 'pending' and due_at <= now()) or (status = 'claimed' and claimed_until < now()))
  union
  select distinct event_id from inbound where event_id is not null and status in ('pending','failed');
$$;

-- Worker auth: the bearer secret lives only in Vault.
create or replace function check_worker_token(p_token text)
returns boolean language sql security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'worker_secret' and decrypted_secret = p_token);
$$;
revoke all on function check_worker_token(text) from public, anon, authenticated;
revoke all on function take_event_lease(uuid,int) from public, anon, authenticated;
revoke all on function release_event_lease(uuid) from public, anon, authenticated;
revoke all on function events_with_work() from public, anon, authenticated;
