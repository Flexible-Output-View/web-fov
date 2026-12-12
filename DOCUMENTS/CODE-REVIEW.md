# Revue de code

> Issue associée : endpoint `/api/health` et préparation d'un cas réel de revue
> (branche `248-revue-code-health-endpoint` → cible `dev`).

## Contexte

Sur les 162 PR mergées depuis septembre 2026, 160 ont été approuvées et **aucune
n'a reçu de « Request changes »** ; la plupart des approbations se résument à
« OK » ou « lgtm ». Conséquence : aucun cas réel de refus argumenté ni de
changements demandés à un externe, et aucune trace du raisonnement derrière
les approbations. Cette page définit comment reviewer à partir de maintenant,
avec les deux cas traités sur un exemple réel (voir plus bas).

## Approuver, demander des changements, ou refuser

| Décision | Quand | Effet |
|----------|-------|-------|
| **Approve** | Le diff a été relu, les tests/CI vérifiés, aucun bloquant. | La PR peut être mergée (après CI verte). |
| **Request changes** | L'idée est bonne mais le code a des problèmes corrigeables (bug, sécurité, test manquant, incohérence). | La PR reste ouverte ; l'auteur corrige, le relecteur revérifie point par point. |
| **Refus argumenté** (fermer sans merger) | La PR va dans la mauvaise direction : doublon, hors périmètre, casse une convention établie, ou le besoin est déjà couvert. | PR fermée avec une justification écrite liée au code/projet — jamais un simple « non ». |

Règles valables dans tous les cas :

- Un même compte ne peut pas approuver (ni refuser) **sa propre** PR : la revue
  vient d'une autre personne, interne ou externe.
- Tout bloquant doit citer le **fichier:ligne** concerné, expliquer **pourquoi**
  c'est un problème (impact concret, pas un goût personnel), et proposer une
  **correction attendue** suffisamment précise pour être appliquée sans aller-retour.
- Distinguer **bloquant / majeur / mineur** : un mineur seul ne justifie pas un
  « Request changes ».
- « OK » / « lgtm » seuls ne sont pas une revue : une approbation dit ce qui a
  été vérifié (tests relancés, points précédents résolus, CI).

## Checklist du relecteur

1. **Comportement** : le code fait-il ce que la description de PR annonce ?
   Chemins d'erreur testés, pas seulement le cas nominal ?
2. **Tests** : nouveaux tests pour le nouveau comportement, exécutés en local
   ou par la CI ? (`npm test` backend / Angular selon le périmètre)
3. **Sécurité** : aucune donnée interne renvoyée au client en erreur (même
   convention que le handler global dans `backend/src/index.js` : message
   générique en 5xx, détail dans les logs serveur), entrées validées.
4. **Cohérence** : suit les conventions du fichier et du projet (montage des
   routes dans `backend/src/routes/index.js`, style ESLint, préfixes de commit
   `ADD:`/`FIX:`/`DOCS:`… vérifiés par `.github/scripts/FOV/commit_lint.sh`),
   et la PR est bien branchée sur `dev` (template `.github/pull_request_template.md`).
5. **Infra/usage réel** : le changement est-il effectivement utilisé
   (ex. un nouvel endpoint doit être consommé par le healthcheck Docker,
   `docker-compose.yml`) et borné dans le temps (timeout < timeout du probe) ?
6. **Documentation** : tableau API du `readme.md`, `swagger.js`, doc impactée
   mis à jour dans la même PR.

## Cas n° 1 — Changements demandés argumentés (exemple réel)

PR « `GET /api/health` » (v1, commit `ADD: GET /api/health endpoint checking
select 1 on database`). L'idée était approuvée d'emblée ; la revue a demandé
des changements sur trois points bloquants, chacun avec `fichier:ligne`,
impact et correction attendue :

1. **Pas de timeout DB** — `backend/src/routes/health.js` : `SELECT 1` sans borne
   peut dépasser le `timeout: 5s` du healthcheck Docker : le probe serait tué
   au lieu de recevoir un `503` propre, l'endpoint manquerait son rôle.
   *Attendu : timeout de 2 s + test « DB muette → 503 ».*
2. **Fuite d'erreur** — `health.js` renvoyait `error: err.message` (message
   Postgres brut) au client, contrairement au handler global de
   `backend/src/index.js` (message générique en 5xx).
   *Attendu : corps générique `{ok: false, db: 'down'}`, détail en log serveur.*
3. **Endpoint jamais utilisé** — le healthcheck de `docker-compose.yml` tapait
   toujours `/api` et acceptait tout statut `< 500` : une panne DB restait
   « healthy ». *Attendu : probe sur `/api/health`, `200` uniquement.*

Plus un point majeur (aucun test du chemin `503`) et deux mineurs
(`uptime: Date.now()` trompeur ; doc API/swagger absente). Verdict :
**Request changes**, avec décision explicite que l'idée est gardée et que
l'approbation suivra la correction. C'est ce qui distingue un refus
argumenté d'un blocage sec : on dit quoi changer, pourquoi, et à quelle
condition on approuvera.

## Cas n° 2 — Approbation détaillée après correction

Après le commit de correction, le relecteur a revérifié **chaque point nommé**
(timeout borné et testé, `503` générique sans fuite vérifiée par assertion,
healthcheck repointé sur `/api/health`, documentation/swagger à jour),
relancé `npm test -- src/__tests__/health.test.js src/__tests__/index.test.js`,
re-lu le diff complet (aucun changement hors périmètre) et constaté la CI verte.
L'approbation postée liste ces vérifications point par point — au lieu d'un
« lgtm » — puis donne le verdict **Approve** et autorise le merge sur `dev`.
Les conversations inline sont résolues au fil de la correction.

## Modèles prêts à copier

### Demander des changements

```
## Revue — changements demandés

L'idée est bonne et le besoin est réel, mais je ne peux pas approuver en l'état :

- 🔴 [bloquant] `fichier:lignes` — [problème observable et impact concret].
  Correction attendue : […]
- 🟠 [majeur] …
- 🟡 [mineur] …

Ce qui est bon : […]

Verdict : Request changes. Prêt à approuver après correction des bloquants,
je revérifierai point par point.
```

### Approuver après correction

```
## Revue — approbation après correction

J'ai revérifié chaque point de la revue précédente dans <commit> :

- [x] [point 1] — comment c'est résolu, et le test qui le prouve
- [x] [point 2] — idem

Vérifications indépendantes : tests relancés en local (commande + résultat),
diff relu, CI verte.

**Approve** — OK pour merger sur `dev`.
```

### Refuser (fermer sans merger)

```
Merci pour la PR. Je la ferme sans merger, pour une raison précise :
[doublon de #… / déjà couvert par … / incompatible avec la convention …,
avec le lien vers le code ou la doc concernés].
Si le besoin évolue vers […], une nouvelle PR adaptée sera la bienvenue.
```

## Références

- Template PR : `.github/pull_request_template.md` (cible `dev` obligatoire)
- Préfixes de commit : `.github/scripts/FOV/commit_lint.sh`
- Commentaires de contribution : https://flexible-output-view.github.io/documentation-fov/contributing.html
