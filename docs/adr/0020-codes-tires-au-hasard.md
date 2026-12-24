# 0020 — Codes d'invitation tirés au hasard, masqués, limités par appelant

## Contexte

Relevé le 24/12/2026, reproduit sur les migrations 0001 à 0011 :

- tout foyer naissait avec les codes `BONUS` et `PARENT`, « régénérables
  ensuite » ; rien ne les renouvelait avant l'envoi. `foyer_par_code('BONUS')`
  rendait le foyer à un anonyme, `foyer_rejoindre_coparent('PARENT')` en
  faisait entrer un inconnu ;
- les colonnes `code_*` étant uniques, le deuxième foyer qui gardait ces codes
  ne pouvait pas se synchroniser ;
- le code enfant rendait tout le foyer, code co-parent en clair compris ;
- la limite d'essais comptait par code : en changer à chaque essai la
  contournait. L'ADR 0016 disait l'adresse inconnue du SQL ; PostgREST la
  donne dans `request.headers`.

## Décision

1. **Codes tirés à la création**, foyer de démonstration compris.
2. **La base n'honore plus `BONUS` ni `PARENT`**, même pour un foyer qui les
   porte. Elle ne modifie aucun foyer : l'application du parent connecté tire
   de nouveaux codes avant d'envoyer, et une bannière les lui montre jusqu'à ce
   qu'il l'ait lue.
3. **Le code enfant rend `***` à la place des autres codes.** Le code co-parent
   rend tout : il donne déjà le droit de tout lire avec un compte. Une copie
   masquée se complète avec une autre copie du même foyer ; elle n'est jamais
   envoyée, et un déclencheur garde les codes en place si une version ancienne
   de l'application l'envoyait.
4. **Trente échecs par minute et par appelant**, sur les deux RPC. L'adresse
   vient de `cf-connecting-ip`, que Cloudflare écrit lui-même ; elle n'est
   gardée qu'en empreinte, et effacée à l'essai suivant passé cinq minutes.
5. **L'appareil de l'enfant dit une fois** que son code ne marche plus.

## Conséquences

**Désagréables.** Les appareils entrés avec `BONUS` ou `PARENT` ne relisent plus
le foyer tant que le parent ne leur a pas redonné un code. Un appareil d'enfant
qui avait déjà reçu le code co-parent le garde : seul « Nouveau code co-parent »
le périme. Des essais répartis sur beaucoup d'adresses ne sont pas freinés ; à
six caractères sur trente-deux, un milliard de codes, c'est le tirage qui
protège.

**L'empreinte du PIN reste dans le résultat.** L'appareil de l'enfant vérifie
le PIN lui-même (ADR 0018) et laisse entrer sans empreinte : la retirer
ouvrirait les profils. Quatre chiffres se retrouvent par essais ; le PIN sépare
des frères et sœurs, il ne protège pas d'un inconnu.

## Écarté

- **Renouveler les codes par la migration** : ils auraient changé sans que
  personne le sache.
- **Refuser l'envoi d'un foyer aux codes communs** : une version ancienne de
  l'application cesserait de se synchroniser, sans rien fermer de plus.
- **Une limite globale** : un seul curieux fermerait la porte à toutes les
  familles.
