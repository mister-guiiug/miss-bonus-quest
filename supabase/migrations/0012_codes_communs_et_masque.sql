-- Codes d'invitation : fermer les codes communs, masquer, limiter (ADR 0020).
--
-- POURQUOI. Jusqu'au 24/12/2026, tout foyer naissait avec les mêmes codes,
-- `BONUS` (enfant) et `PARENT` (co-parent), et rien ne les renouvelait avant
-- l'envoi. Qui connaissait l'application lisait donc sans compte le foyer
-- synchronisé qui les portait, et `PARENT` suffisait à en devenir co-parent.
--
-- AUCUNE LIGNE N'EST MODIFIÉE ICI. La base cesse d'honorer ces codes, ce qui
-- ferme l'accès tout de suite ; c'est l'application du parent qui en tire de
-- nouveaux et les lui montre. Un code changé d'ici serait changé sans que
-- personne le sache.

alter table foyer_code_attempts
  add column if not exists appelant text,
  add column if not exists echec boolean not null default false;

-- La table porte désormais une empreinte d'adresse IP. La RLS sans politique
-- (0009) la fermait déjà ; second verrou, comme en 0003.
revoke all on table foyer_code_attempts from anon, authenticated;

-- ── Les codes que personne ne doit pouvoir utiliser ───────────────────────
-- `***` est le masque rendu plus bas : ce n'est jamais un code.
create or replace function foyer_code_refuse(p_code text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_code in ('BONUS', 'PARENT', '***')
$$;

-- ── Qui essaie ────────────────────────────────────────────────────────────
-- `cf-connecting-ip` d'abord : Cloudflare l'écrit lui-même, alors que la tête
-- de `x-forwarded-for` est ce que l'appelant déclare. Le repli sert à une pile
-- sans Cloudflare. Sans aucun des deux, on ne sait pas qui appelle : rendre
-- NULL (aucune limite) plutôt que ranger tout le monde dans le même panier,
-- où un seul curieux fermerait la porte à toutes les familles.
create or replace function foyer_appelant()
returns text
language sql
stable
set search_path = public, extensions
as $$
  select encode(digest(ip, 'sha256'), 'hex')
  from (
    select coalesce(
      nullif(trim(h ->> 'cf-connecting-ip'), ''),
      nullif(trim(split_part(h ->> 'x-forwarded-for', ',', 1)), '')
    ) as ip
    from (
      select nullif(current_setting('request.headers', true), '')::jsonb as h
    ) entetes
  ) adresse
  where ip is not null
$$;

-- ── Trente échecs par minute et par appelant ──────────────────────────────
-- Seuls les ÉCHECS comptent : les appareils d'enfant relisent le foyer toutes
-- les 45 s avec un bon code, plusieurs derrière la même adresse.
create or replace function foyer_verifier_essais()
returns void
language plpgsql
set search_path = public
as $$
declare
  qui text := foyer_appelant();
begin
  delete from foyer_code_attempts
  where attempted_at < now() - interval '5 minutes';

  if qui is not null and (
    select count(*)
    from foyer_code_attempts
    where appelant = qui
      and echec
      and attempted_at > now() - interval '1 minute'
  ) >= 30 then
    raise exception 'rate-limit' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function foyer_noter_echec(p_hash text)
returns void
language sql
set search_path = public
as $$
  insert into foyer_code_attempts (code_hash, appelant, echec)
  values (p_hash, foyer_appelant(), true)
$$;

-- Outils internes : seules les deux RPC ci-dessous, qui s'exécutent sous leur
-- propriétaire, les appellent.
revoke all on function foyer_code_refuse(text) from public, anon, authenticated;
revoke all on function foyer_appelant() from public, anon, authenticated;
revoke all on function foyer_verifier_essais() from public, anon, authenticated;
revoke all on function foyer_noter_echec(text) from public, anon, authenticated;

-- ── Lire un foyer par code, sans session ──────────────────────────────────
-- Le code co-parent rend tout, comme avant. Le code enfant rend le foyer sans
-- les autres codes : il n'a pas à en donner un plus fort que lui.
--
-- L'empreinte du PIN reste dans le résultat. L'appareil de l'enfant vérifie le
-- PIN lui-même, hors ligne compris (ADR 0018), et laisse entrer quand il n'y a
-- pas d'empreinte : la retirer ouvrirait les profils qu'elle protège.
create or replace function foyer_par_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  snap foyer_snapshots%rowtype;
  code text := upper(trim(p_code));
  h text;
begin
  if code is null or code = '' then
    return null;
  end if;

  perform foyer_verifier_essais();
  h := encode(digest(code, 'sha256'), 'hex');

  if not foyer_code_refuse(code) then
    select * into snap
    from foyer_snapshots
    where code_enfant = h or code_coparent = h
    limit 1;
  end if;

  if snap.id is null then
    perform foyer_noter_echec(h);
    return null;
  end if;

  if snap.code_coparent = h then
    return snap.payload;
  end if;

  return snap.payload
    || '{"codeCoparent": "***"}'::jsonb
    || case
         when coalesce(snap.payload ->> 'codeLecture', '') = '' then '{}'::jsonb
         else '{"codeLecture": "***"}'::jsonb
       end;
end;
$$;

revoke all on function foyer_par_code(text) from public;
grant execute on function foyer_par_code(text) to anon, authenticated;

-- ── Rejoindre comme co-parent, avec un compte ─────────────────────────────
create or replace function foyer_rejoindre_coparent(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  snap foyer_snapshots%rowtype;
  code text := upper(trim(p_code));
  h text;
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'auth-required' using errcode = 'P0001';
  end if;
  if code is null or code = '' then
    return null;
  end if;

  perform foyer_verifier_essais();
  h := encode(digest(code, 'sha256'), 'hex');

  if not foyer_code_refuse(code) then
    select * into snap
    from foyer_snapshots
    where code_coparent = h
    limit 1;
  end if;

  if snap.id is null then
    perform foyer_noter_echec(h);
    return null;
  end if;

  if snap.owner_id <> uid and not (uid = any (snap.co_owner_ids)) then
    update foyer_snapshots
    set co_owner_ids = array_append(co_owner_ids, uid)
    where id = snap.id
      and not (uid = any (co_owner_ids));
  end if;

  return snap.payload;
end;
$$;

revoke all on function foyer_rejoindre_coparent(text) from public, anon;
grant execute on function foyer_rejoindre_coparent(text) to authenticated;

-- ── Un masque ne remplace jamais un code ──────────────────────────────────
-- Un parent peut ouvrir son compte sur la tablette de l'enfant, qui n'a reçu
-- que des masques, et choisir « Garder cet appareil ». L'application complète
-- les codes avant d'envoyer ; une version plus ancienne, encore dans le cache
-- d'un appareil, ne le fait pas. La base garde alors les codes en place.
create or replace function foyer_garder_codes()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.payload ->> 'codeEnfant' = '***' then
    new.payload := new.payload
      || jsonb_build_object('codeEnfant', old.payload -> 'codeEnfant');
    new.code_enfant := old.code_enfant;
  end if;
  if new.payload ->> 'codeCoparent' = '***' then
    new.payload := new.payload
      || jsonb_build_object('codeCoparent', old.payload -> 'codeCoparent');
    new.code_coparent := old.code_coparent;
  end if;
  if new.payload ->> 'codeLecture' = '***' then
    new.payload := new.payload
      || jsonb_build_object(
           'codeLecture', coalesce(old.payload -> 'codeLecture', '""'::jsonb)
         );
  end if;
  return new;
end;
$$;

drop trigger if exists foyer_garder_codes on foyer_snapshots;
create trigger foyer_garder_codes
  before update on foyer_snapshots
  for each row execute function foyer_garder_codes();
