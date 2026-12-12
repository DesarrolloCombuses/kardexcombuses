-- =====================================================================
-- Videos del manual (modulo Ayuda)
--
-- Por que existe esto
--
-- La Ayuda del ERP esta escrita, y la escritura sirve para buscar: nadie
-- rebobina un video para recordar si el boton se llamaba "Entrada" o
-- "Agregar prenda". Pero hay procesos que no se entienden leyendo -- la
-- firma con el dedo, el paso a paso de la entrega, el link que la persona
-- abre en su celular -- y para esos un video de dos minutos ahorra media
-- hora de explicacion repetida.
--
-- Entonces el manual escrito se queda, y cada tema puede tener ADEMAS su
-- video. Esta tabla guarda la correspondencia "tema del manual -> link del
-- video", para que el link se pegue UNA vez y lo vea toda la empresa. Antes
-- de esto, el video vivia en el WhatsApp de quien lo grabo.
--
-- Lo que esta tabla NO hace
--
-- No guarda el video. Guarda su direccion. El video se sube a YouTube (en
-- "no listado", que no sale en busquedas pero se abre con el link) o a
-- Google Drive, que es donde la empresa ya tiene cuenta. Un video de dos
-- minutos pesa entre 20 y 60 MB: meterlo en Storage de Supabase se come la
-- cuota y lo sirve mas lento que YouTube, que ademas ajusta la calidad al
-- internet del celular.
--
-- Quien puede pegar un link
--
-- Solo los administradores del ERP (kardex_is_authorized). Verlo, cualquiera
-- que entre con cuenta. Se escribe solo por funcion: la tabla no tiene
-- politica de insert, update ni delete, asi que no hay forma de escribirla
-- desde el navegador aunque alguien se invente la llamada.
--
-- Por que el front decide si lo embebe
--
-- La tabla acepta cualquier direccion https, pero el ERP solo mete en un
-- iframe los videos de YouTube, Vimeo y Google Drive. Cualquier otra
-- direccion se muestra como un boton que abre una pestana nueva. Embeber
-- una pagina cualquiera dentro del ERP es prestarle la pantalla a un
-- tercero, y un manual no necesita eso.
-- =====================================================================

create table if not exists kardex_ayuda_videos (
  -- El id del bloque del manual al que acompana (ej. 'ayuda-entrada').
  -- Si un dia se renombra un bloque, su fila queda huerfana y el video
  -- simplemente no se muestra -- preferible a borrarlo por descuido.
  tema text primary key,
  url text not null,
  titulo text,
  -- Cuanto dura, en minutos, para que la gente sepa si alcanza a verlo
  -- antes de la reunion. Opcional: si nadie lo llena, no se muestra.
  minutos numeric(4,1),
  actualizado_por_email text,
  actualizado_at timestamptz not null default now(),
  constraint kardex_ayuda_videos_tema_formato
    check (tema ~ '^ayuda-[a-z0-9-]{2,60}$'),
  constraint kardex_ayuda_videos_url_https
    check (url ~* '^https://' and length(url) between 12 and 500),
  constraint kardex_ayuda_videos_titulo_tamano
    check (titulo is null or length(titulo) <= 160),
  constraint kardex_ayuda_videos_minutos_rango
    check (minutos is null or (minutos > 0 and minutos <= 180))
);

comment on table kardex_ayuda_videos is
  'Link del video de cada tema del manual (modulo Ayuda). Guarda la direccion, no el video.';

alter table kardex_ayuda_videos enable row level security;

drop policy if exists kardex_ayuda_videos_select on kardex_ayuda_videos;
create policy kardex_ayuda_videos_select on kardex_ayuda_videos
  for select to authenticated using (true);

-- Sin policy de insert/update/delete a proposito: se escribe solo por las
-- funciones de abajo, que comprueban que quien llama sea administrador.

-- Y la llave publica no tiene por que tocar la tabla. Sin esto la peticion
-- pasa y RLS la deja sin filas, que en la practica es lo mismo pero se
-- parece demasiado a "la tabla esta vacia": asi responde 42501 y se nota.
-- Hay que nombrar a anon aparte de public: todo nace con permiso para
-- public y anon lo hereda.
revoke all on table kardex_ayuda_videos from public, anon;
grant select on table kardex_ayuda_videos to authenticated;

-- ---------------------------------------------------------------------
-- Leer: cualquiera que entre al ERP con cuenta
-- ---------------------------------------------------------------------
create or replace function kardex_ayuda_videos()
returns table (tema text, url text, titulo text, minutos numeric, actualizado_at timestamptz)
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select v.tema, v.url, v.titulo, v.minutos, v.actualizado_at
  from kardex_ayuda_videos v
  order by v.tema;
$$;

revoke all on function kardex_ayuda_videos() from public, anon;
grant execute on function kardex_ayuda_videos() to authenticated;

-- ---------------------------------------------------------------------
-- Pegar o cambiar el link: solo administradores
-- ---------------------------------------------------------------------
create or replace function kardex_ayuda_video_guardar(
  p_tema text,
  p_url text,
  p_titulo text default null,
  p_minutos numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_url text := btrim(coalesce(p_url, ''));
  v_tema text := btrim(lower(coalesce(p_tema, '')));
begin
  if not kardex_is_authorized() then
    raise exception 'Solo un administrador del ERP puede pegar el link de un video.'
      using errcode = '42501';
  end if;

  if v_tema !~ '^ayuda-[a-z0-9-]{2,60}$' then
    raise exception 'El tema del manual no es valido.' using errcode = '22023';
  end if;

  if v_url !~* '^https://' or length(v_url) < 12 or length(v_url) > 500 then
    raise exception 'El link tiene que empezar por https:// y medir menos de 500 caracteres.'
      using errcode = '22023';
  end if;

  insert into kardex_ayuda_videos (tema, url, titulo, minutos, actualizado_por_email, actualizado_at)
  values (v_tema, v_url, nullif(btrim(coalesce(p_titulo, '')), ''), p_minutos, v_email, now())
  on conflict (tema) do update
    set url = excluded.url,
        titulo = excluded.titulo,
        minutos = excluded.minutos,
        actualizado_por_email = excluded.actualizado_por_email,
        actualizado_at = now();

  return jsonb_build_object('ok', true, 'tema', v_tema);
end;
$$;

revoke all on function kardex_ayuda_video_guardar(text, text, text, numeric) from public, anon;
grant execute on function kardex_ayuda_video_guardar(text, text, text, numeric) to authenticated;

-- ---------------------------------------------------------------------
-- Quitar el link: solo administradores
-- ---------------------------------------------------------------------
create or replace function kardex_ayuda_video_borrar(p_tema text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tema text := btrim(lower(coalesce(p_tema, '')));
begin
  if not kardex_is_authorized() then
    raise exception 'Solo un administrador del ERP puede quitar el link de un video.'
      using errcode = '42501';
  end if;

  delete from kardex_ayuda_videos where tema = v_tema;
  return jsonb_build_object('ok', true, 'tema', v_tema);
end;
$$;

revoke all on function kardex_ayuda_video_borrar(text) from public, anon;
grant execute on function kardex_ayuda_video_borrar(text) to authenticated;
