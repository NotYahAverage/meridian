-- Run once in Supabase's SQL editor. Row level security with no policies: only the secret key can read it.
create table if not exists meridian_store (key text primary key, value text not null);
alter table meridian_store enable row level security;
