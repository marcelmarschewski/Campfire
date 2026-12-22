-- Run this whole file once in Supabase -> SQL Editor.

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  username text unique not null check (username ~ '^[a-z0-9_]{3,20}$')
);

create table public.servers (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.profiles,
  name text not null check (char_length(name) between 1 and 40),
  invite text unique not null default substr(replace(gen_random_uuid()::text,'-',''),1,16),
  code text not null default '' check (char_length(code) <= 100000),
  theme jsonb not null default '{}'
);

create table public.members (
  server_id uuid references public.servers on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  primary key (server_id, user_id)
);

create table public.channels (
  id uuid primary key default gen_random_uuid(),
  server_id uuid references public.servers on delete cascade,
  kind text not null check (kind in ('text','voice','dm')),
  name text not null default '' check (char_length(name) <= 30),
  dm_key text unique
);

create table public.dm_members (
  channel_id uuid references public.channels on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  primary key (channel_id, user_id)
);

create table public.messages (
  id bigint generated always as identity primary key,
  channel_id uuid not null references public.channels on delete cascade,
  author uuid not null default auth.uid() references public.profiles,
  body text not null default '' check (char_length(body) <= 4000),
  media_path text,
  media_kind text check (media_kind in ('image','audio')),
  created_at timestamptz not null default now(),
  check (media_path is null or media_path like channel_id::text || '/%'),
  check (body <> '' or media_path is not null)
);
create index on public.messages (channel_id, id);

-- make a profile when someone signs up
create function public.new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, username) values (new.id, lower(new.raw_user_meta_data->>'username'));
  return new;
end $$;
create trigger on_signup after insert on auth.users for each row execute function public.new_user();

-- who is allowed to see what
create function public.is_member(s uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists(select 1 from members where server_id = s and user_id = auth.uid()) $$;

create function public.can_access(c uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from channels ch where ch.id = c and (
    (ch.server_id is not null and is_member(ch.server_id)) or
    exists(select 1 from dm_members d where d.channel_id = ch.id and d.user_id = auth.uid())))
$$;

create function public.create_server(server_name text) returns uuid language plpgsql security definer set search_path = public as $$
declare s uuid;
begin
  if auth.uid() is null then raise exception 'log in first'; end if;
  insert into servers (owner, name) values (auth.uid(), server_name) returning id into s;
  insert into members values (s, auth.uid());
  insert into channels (server_id, kind, name) values (s,'text','general'), (s,'voice','around the fire');
  return s;
end $$;

create function public.join_server(code_in text) returns uuid language plpgsql security definer set search_path = public as $$
declare s uuid;
begin
  if auth.uid() is null then raise exception 'log in first'; end if;
  select id into s from servers where invite = trim(code_in);
  if s is null then raise exception 'that invite code does not exist'; end if;
  insert into members values (s, auth.uid()) on conflict do nothing;
  return s;
end $$;

create function public.open_dm(other_name text) returns uuid language plpgsql security definer set search_path = public as $$
declare other uuid; k text; c uuid;
begin
  if auth.uid() is null then raise exception 'log in first'; end if;
  select id into other from profiles where username = lower(trim(other_name));
  if other is null or other = auth.uid() then raise exception 'no one else has that username'; end if;
  k := least(auth.uid()::text, other::text) || ':' || greatest(auth.uid()::text, other::text);
  insert into channels (kind, dm_key) values ('dm', k) on conflict (dm_key) do nothing;
  select id into c from channels where dm_key = k;
  insert into dm_members values (c, auth.uid()), (c, other) on conflict do nothing;
  return c;
end $$;

alter table public.profiles enable row level security;
alter table public.servers enable row level security;
alter table public.members enable row level security;
alter table public.channels enable row level security;
alter table public.dm_members enable row level security;
alter table public.messages enable row level security;

create policy p_read on public.profiles for select to authenticated using (true);
create policy s_read on public.servers for select to authenticated using (public.is_member(id));
create policy s_edit on public.servers for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
revoke update on public.servers from authenticated, anon;
grant update (name, code, theme) on public.servers to authenticated;
create policy m_read on public.members for select to authenticated using (public.is_member(server_id));
create policy m_leave on public.members for delete to authenticated using (user_id = auth.uid());
create policy c_read on public.channels for select to authenticated using (public.can_access(id));
create policy c_add on public.channels for insert to authenticated with check (
  kind in ('text','voice') and dm_key is null and
  exists(select 1 from public.servers s where s.id = server_id and s.owner = auth.uid()));
create policy d_read on public.dm_members for select to authenticated using (public.can_access(channel_id));
create policy msg_read on public.messages for select to authenticated using (public.can_access(channel_id));
create policy msg_send on public.messages for insert to authenticated with check (author = auth.uid() and public.can_access(channel_id));
create policy msg_delete on public.messages for delete to authenticated using (author = auth.uid());

-- live messages
alter publication supabase_realtime add table public.messages;

-- private storage for pictures + voice messages (10 MB max)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media','media', false, 10485760,
  array['image/png','image/jpeg','image/gif','image/webp','audio/webm','audio/mp4','audio/ogg']);
create policy media_read on storage.objects for select to authenticated
  using (bucket_id = 'media' and public.can_access(((storage.foldername(name))[1])::uuid));
create policy media_add on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.can_access(((storage.foldername(name))[1])::uuid));

-- only people in a channel can join its call
create function public.can_call(topic text) returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if topic !~ '^call:[0-9a-f-]{36}$' then return false; end if;
  return can_access(substr(topic, 6)::uuid);
end $$;
create policy call_read on realtime.messages for select to authenticated using (public.can_call(realtime.topic()));
create policy call_send on realtime.messages for insert to authenticated with check (public.can_call(realtime.topic()));
