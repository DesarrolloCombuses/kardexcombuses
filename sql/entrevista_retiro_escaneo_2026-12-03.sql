-- Permite adjuntar la entrevista FIRMADA EN PAPEL a la entrevista registrada.
--
-- Hace falta porque la entrevista presencial se sigue haciendo en papel con
-- firma de la persona y de quien la entrevista, y hasta ahora lo que quedaba
-- en Kardex eran las respuestas transcritas: el documento con las firmas se
-- guardaba en una carpeta aparte, o no se guardaba. El dia que alguien
-- discuta lo que dijo en su entrevista, lo que vale es el papel firmado.
--
-- El bucket es privado y se lee con URL firmada, como informes-disciplinarios:
-- una entrevista de retiro trae nombre propio y opiniones sobre jefes. La
-- politica usa los mismos guardianes que la tabla, para que no haya dos reglas
-- sobre el mismo dato -- ver o adjuntar el escaneo exige lo mismo que ver o
-- editar la entrevista.
--
-- Se guarda la RUTA, no la URL: las firmadas vencen, asi que una URL guardada
-- en la tabla seria un enlace muerto al dia siguiente.

begin;

alter table kardex_entrevista_retiro
  add column if not exists escaneo_path text,
  add column if not exists escaneo_subido_at timestamptz,
  add column if not exists escaneo_subido_por text;

comment on column kardex_entrevista_retiro.escaneo_path is
  'Ruta dentro del bucket entrevistas-retiro del documento firmado en papel. '
  'Se guarda la ruta y no la URL porque las URL firmadas vencen.';

insert into storage.buckets (id, name, public)
values ('entrevistas-retiro', 'entrevistas-retiro', false)
on conflict (id) do nothing;

drop policy if exists rw_entrevistas_retiro on storage.objects;

-- "to authenticated" es obligatorio: sin el, Postgres evalua esta politica
-- tambien para anon, que no puede ejecutar los guardianes (revocados en
-- entrevista_retiro_2026-12-02.sql), y TODA lectura o subida anonima de
-- Storage del proyecto falla con "permission denied for function
-- kardex_entrevista_retiro_puede_ver". Paso el 2026-12-03: la pagina de
-- ZCI, que comparte este Supabase, dejo de listar sus formularios.
create policy rw_entrevistas_retiro on storage.objects
  for all to authenticated using (
    bucket_id = 'entrevistas-retiro' and coalesce(kardex_entrevista_retiro_puede_ver(), false)
  ) with check (
    bucket_id = 'entrevistas-retiro' and coalesce(kardex_entrevista_retiro_puede_editar(), false)
  );

-- Guarda la ruta. Va por RPC y no por UPDATE directo para que la fila quede
-- con quien lo subio y cuando, sin que eso dependa de que el cliente se
-- acuerde de mandarlo.
create or replace function public.kardex_entrevista_retiro_escaneo_guardar(
  p_id uuid,
  p_path text
) returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_email text := nullif(btrim(lower(coalesce(auth.jwt() ->> 'email', ''))), '');
  v_limpio text := nullif(btrim(coalesce(p_path, '')), '');
begin
  if not kardex_entrevista_retiro_puede_editar() then
    raise exception 'Tu cuenta no tiene permiso para adjuntar el escaneo'
      using errcode = '42501';
  end if;

  if p_id is null then
    raise exception 'Falta la entrevista';
  end if;

  -- Que la ruta sea de este bucket y no traiga ".." ni empiece por "/": el
  -- cliente manda esta cadena y despues se usa para pedir una URL firmada.
  if v_limpio is not null
     and (v_limpio like '/%' or v_limpio like '%..%' or v_limpio !~ '^[A-Za-z0-9._/-]+$') then
    raise exception 'Ruta de escaneo invalida';
  end if;

  update kardex_entrevista_retiro
     set escaneo_path = v_limpio,
         escaneo_subido_at = case when v_limpio is null then null else now() end,
         escaneo_subido_por = case when v_limpio is null then null else v_email end
   where id = p_id;

  if not found then
    raise exception 'No existe esa entrevista';
  end if;
end;
$function$;

revoke all on function public.kardex_entrevista_retiro_escaneo_guardar(uuid, text) from public, anon;
grant execute on function public.kardex_entrevista_retiro_escaneo_guardar(uuid, text) to authenticated;

commit;
