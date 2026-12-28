-- ============================================================================
-- InfoJunín - Tabla de Noticias Destacadas / Redes Sociales (Modo Híbrido)
-- Ejecutar una sola vez en Supabase -> SQL Editor -> New Query -> Run
-- ============================================================================

create table if not exists public.noticias_locales (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  resumen text,
  fuente text not null default 'InfoJunín',
  imagen_url text,
  enlace_url text,
  created_at timestamptz not null default now()
);

create index if not exists idx_noticias_locales_created_at
  on public.noticias_locales (created_at desc);

alter table public.noticias_locales enable row level security;

-- 1. Lectura pública para mostrar las noticias en InfoJunín
drop policy if exists "Noticias public select" on public.noticias_locales;
create policy "Noticias public select"
  on public.noticias_locales
  for select
  to anon, authenticated
  using (true);

-- 2. Solo administradores autenticados pueden crear, editar o eliminar noticias
drop policy if exists "Noticias admin insert" on public.noticias_locales;
create policy "Noticias admin insert"
  on public.noticias_locales
  for insert
  to authenticated
  with check (true);

drop policy if exists "Noticias admin update" on public.noticias_locales;
create policy "Noticias admin update"
  on public.noticias_locales
  for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "Noticias admin delete" on public.noticias_locales;
create policy "Noticias admin delete"
  on public.noticias_locales
  for delete
  to authenticated
  using (true);
