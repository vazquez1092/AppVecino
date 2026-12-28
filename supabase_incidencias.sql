-- ============================================================================
-- InfoJunín - Tabla de Incidencias Ciudadanas Anónimas
-- Ejecutar una sola vez en Supabase -> SQL Editor -> New Query -> Run
-- ============================================================================

create table if not exists public.incidencias (
  id uuid primary key default gen_random_uuid(),
  codigo text not null,
  categoria text not null default 'General',
  descripcion text not null,
  foto_url text not null,
  direccion text,
  lat double precision,
  lon double precision,
  estado text not null default 'Pendiente',
  created_at timestamptz not null default now()
);

-- Índices para consultas rápidas desde el panel de administración
create index if not exists idx_incidencias_created_at on public.incidencias (created_at desc);
create index if not exists idx_incidencias_estado on public.incidencias (estado);

-- Habilitar Row Level Security (RLS)
alter table public.incidencias enable row level security;

-- 1. Cualquier vecino (anónimo) puede ENVIAR una incidencia nueva
drop policy if exists "Incidencias public insert" on public.incidencias;
create policy "Incidencias public insert"
  on public.incidencias
  for insert
  to anon, authenticated
  with check (true);

-- 2. Solo administradores autenticados pueden VER, ACTUALIZAR o ELIMINAR incidencias
drop policy if exists "Incidencias admin select" on public.incidencias;
create policy "Incidencias admin select"
  on public.incidencias
  for select
  to authenticated
  using (true);

drop policy if exists "Incidencias admin update" on public.incidencias;
create policy "Incidencias admin update"
  on public.incidencias
  for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "Incidencias admin delete" on public.incidencias;
create policy "Incidencias admin delete"
  on public.incidencias
  for delete
  to authenticated
  using (true);
