-- Codes d'invitation (ADR 0020) — pgTAP. Lancement : `supabase test db`.
--
-- Ce que ces tests prouvent, et qu'une relecture ne prouve pas :
--   1. les codes communs à tous les foyers (`BONUS`, `PARENT`) n'ouvrent plus
--      rien, même pour un foyer qui les porte encore ;
--   2. qui n'a que le code enfant n'apprend pas le code co-parent ;
--   3. la limite d'essais suit l'APPELANT : changer de code à chaque essai ne
--      la contourne plus ;
--   4. un appareil qui n'a reçu que des codes masqués ne les écrase pas.

create extension if not exists pgtap with schema extensions;

set search_path to public, extensions;

begin;

select plan(16);

-- ── Décor ─────────────────────────────────────────────────────────────────
-- Alice garde les codes communs, Carole a des codes tirés au hasard.

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'alice@exemple.test'),
  ('22222222-2222-2222-2222-222222222222', 'bob@exemple.test'),
  ('33333333-3333-3333-3333-333333333333', 'carole@exemple.test');

insert into foyer_snapshots (id, owner_id, code_enfant, code_coparent, payload)
values
  (
    'foyer_alice',
    '11111111-1111-1111-1111-111111111111',
    encode(digest('BONUS', 'sha256'), 'hex'),
    encode(digest('PARENT', 'sha256'), 'hex'),
    '{"id":"foyer_alice","codeEnfant":"BONUS","codeCoparent":"PARENT","codeLecture":""}'
  ),
  (
    'foyer_carole',
    '33333333-3333-3333-3333-333333333333',
    encode(digest('K7M4QX', 'sha256'), 'hex'),
    encode(digest('W9RT2H', 'sha256'), 'hex'),
    '{"id":"foyer_carole","codeEnfant":"K7M4QX","codeCoparent":"W9RT2H","codeLecture":"LECT22","membres":[{"id":"m1","pinHash":"abc"}]}'
  );

-- ── 1. Les codes communs n'ouvrent plus rien ──────────────────────────────

set local request.headers = '{"cf-connecting-ip":"203.0.113.1"}';
set local role anon;

select is(foyer_par_code('BONUS'), null, 'BONUS ne rend aucun foyer');
select is(foyer_par_code(' parent '), null, 'PARENT ne rend aucun foyer, quelle que soit la casse');

set local role authenticated;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';

select is(foyer_rejoindre_coparent('PARENT'), null, 'PARENT ne fait entrer personne comme co-parent');

reset role;
select is(
  (select co_owner_ids from foyer_snapshots where id = 'foyer_alice'),
  '{}'::uuid[],
  'et Bob n''est pas ajouté aux co-parents d''Alice'
);

-- ── 2. Le code enfant ne révèle pas les autres codes ──────────────────────

set local role anon;

select is(foyer_par_code('k7m4qx') ->> 'id', 'foyer_carole', 'un code tiré au hasard ouvre toujours son foyer');
select is(foyer_par_code('K7M4QX') ->> 'codeEnfant', 'K7M4QX', 'le code enfant saisi est rendu tel quel');
select is(foyer_par_code('K7M4QX') ->> 'codeCoparent', '***', 'le code co-parent est masqué');
select is(foyer_par_code('K7M4QX') ->> 'codeLecture', '***', 'le code de lecture aussi');

-- L'appareil de l'enfant vérifie le PIN lui-même, hors ligne compris
-- (ADR 0018) : sans l'empreinte, il laisserait entrer sans PIN.
select is(
  foyer_par_code('K7M4QX') #>> '{membres,0,pinHash}', 'abc',
  'l''empreinte du PIN reste : l''appareil en a besoin pour le demander'
);

select is(foyer_par_code('W9RT2H') ->> 'codeEnfant', 'K7M4QX', 'le code co-parent rend le foyer entier');

-- ── 3. Un masque ne remplace jamais un code ───────────────────────────────

set local role authenticated;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';

update foyer_snapshots
set
  code_coparent = encode(digest('***', 'sha256'), 'hex'),
  payload = payload || '{"nom":"Renommé","codeCoparent":"***","codeLecture":"***"}'
where id = 'foyer_carole';

reset role;
select is(
  (select payload - 'membres' from foyer_snapshots where id = 'foyer_carole'),
  '{"id":"foyer_carole","nom":"Renommé","codeEnfant":"K7M4QX","codeCoparent":"W9RT2H","codeLecture":"LECT22"}'::jsonb,
  'le masque est remplacé par le code en place, le reste est écrit'
);
select is(
  (select code_coparent from foyer_snapshots where id = 'foyer_carole'),
  encode(digest('W9RT2H', 'sha256'), 'hex'),
  'et l''empreinte en colonne suit'
);

-- ── 4. La limite suit l'appelant, pas le code ─────────────────────────────

set local request.headers = '{"cf-connecting-ip":"203.0.113.9","x-forwarded-for":"198.51.100.1"}';
set local role anon;

select is(
  (select count(foyer_par_code('FAUX' || n))::int from generate_series(1, 30) n),
  0,
  'trente codes faux, tous différents, sont essayés'
);

-- L'adresse que l'appelant déclare lui-même change : elle ne compte pas.
set local request.headers = '{"cf-connecting-ip":"203.0.113.9","x-forwarded-for":"198.51.100.2"}';
select throws_ok(
  $$ select foyer_par_code('FAUX31') $$, 'P0001', 'rate-limit',
  'le trente et unième est refusé, bien que son code soit neuf'
);

set local request.headers = '{"cf-connecting-ip":"203.0.113.10"}';
select is(
  foyer_par_code('K7M4QX') ->> 'id', 'foyer_carole',
  'un autre appelant n''est pas gêné'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
set local request.headers = '{"cf-connecting-ip":"203.0.113.9"}';
select throws_ok(
  $$ select foyer_rejoindre_coparent('FAUX32') $$, 'P0001', 'rate-limit',
  'la limite vaut aussi pour rejoindre comme co-parent'
);

reset role;
select * from finish();

rollback;
