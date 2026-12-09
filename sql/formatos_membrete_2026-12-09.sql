-- ---------------------------------------------------------------------------
-- La hoja membrete de la citacion a descargos
--
-- La citacion a descargos se arma montando el cuerpo del documento DENTRO de
-- Hoja_Membrete.docx, que es el formato aprobado por Gestion Humana (trae el
-- logo, la marca de agua y la franja azul con el sello de Vigilado
-- SuperTransporte). Eso lo hace la Edge Function kardex-citacion-docx.
--
-- El archivo NO va en el repositorio: el repositorio es publico y esta es la
-- hoja con la que se firman los documentos oficiales de la empresa. Vive en
-- este bucket privado y se sube una sola vez con:
--
--   supabase storage cp --experimental "<ruta>/Hoja_Membrete.docx" \
--     ss:///formatos/citacion/Hoja_Membrete.docx --linked
--
-- Se puede LEER, no escribir: la funcion lo descarga con el token de quien
-- pide la citacion, nunca con la service_role key, asi que no alcanza nada
-- que esa cuenta no pueda leer por si misma. Reemplazar el membrete es un
-- cambio de formato aprobado, y se hace con el CLI a proposito, no desde la
-- aplicacion.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('formatos', 'formatos', false)
on conflict (id) do nothing;

drop policy if exists "permiso_lectura_formatos" on storage.objects;
create policy "permiso_lectura_formatos" on storage.objects
  for select
  to authenticated
  using (bucket_id = 'formatos' and (
    kardex_es_gestion_humana()
    or kardex_tiene_permiso('procesos-disciplinarios', 'ver')
    or kardex_tiene_permiso('procesos-disciplinarios', 'agregar')
  ));

-- ---------------------------------------------------------------------------
-- Para comprobar:
--   select id, public from storage.buckets where id = 'formatos';
--   select name from storage.objects where bucket_id = 'formatos';
--     -> citacion/Hoja_Membrete.docx
-- ---------------------------------------------------------------------------
