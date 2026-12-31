# Cadre qualité, validation et preuves de confiance

**Statut :** cadre de gouvernance intégré dans `main` par la PR #79 le 30/12/2026  
**Portée :** toutes les missions, tous les modules et toutes les versions de NextTransit  
**Référence d'exécution :** `CLAUDE.md`, `docs/agents.md`, `pnpm verify`

## 1. Objet et principe

NextTransit ne doit pas seulement livrer des fonctionnalités qui semblent fonctionner. Le projet doit pouvoir démontrer, pour chaque capacité importante, **ce qui a été vérifié, sur quelle version, dans quelles conditions, avec quel résultat et quelles limites**.

Un test est d'abord un contrôle d'ingénierie. Il ne devient un argument commercial qu'après qualification de sa portée et constitution d'une preuve vérifiable. Un test vert ne vaut ni certification, ni audit externe, ni garantie absolue, ni preuve de comportement en production.

La règle directrice est :

> **Pas de capacité annoncée sans preuve correspondante ; pas de preuve sans périmètre, version et limites.**

Ce cadre complète la définition de terminé de `CLAUDE.md` et le circuit de livraison de `docs/agents.md`. Il ne remplace ni le document maître, ni les décisions métier d'Akram, ni les validations techniques et de sécurité de Redha.

## 2. Les niveaux de preuve

Chaque résultat doit être classé. Le niveau décrit la nature de la preuve, pas une note globale de qualité.

| Niveau | Nature | Exemple | Ce que l'on peut dire |
|---|---|---|---|
| P0 — Assertion | Vérification statique ou assertion locale | TypeScript, lint, règle de schéma | Le code respecte le contrôle précis exécuté. |
| P1 — Test automatisé | Test unitaire déterministe | Calcul, contrat, validation d'entrée | Le scénario testé produit le résultat attendu. |
| P2 — Intégration | Plusieurs composants réels reliés | API + worker + PostgreSQL/Testcontainers | Le parcours intégré passe dans l'environnement décrit. |
| P3 — Contrôle indépendant | Relecture et tentative de réfutation par une personne/agent distinct de l'auteur ; CI sur le commit exact ; essai navigateur quand pertinent | Revue de sécurité, CI, trois langues et mobile | Les contrôles indépendants listés ont réussi sur cette version. |
| P4 — Observation opérationnelle | Données d'exploitation autorisées, suivies dans la durée, avec méthode documentée | Calibration de prévisions sur des historiques réels autorisés | Le comportement observé est décrit sur la population et la période indiquées. |

Un niveau supérieur ne rend pas les niveaux inférieurs inutiles. Un résultat P4 doit toujours conserver ses tests automatisés et son historique de version.

## 3. Familles de validation

Chaque mission sélectionne les familles pertinentes et justifie celles qui ne s'appliquent pas.

| Famille | Risque couvert | Preuves attendues selon le périmètre |
|---|---|---|
| Fonctionnelle | Mauvais résultat métier ou parcours incomplet | Cas nominal, limites, erreurs, données absentes, corrections et non-régression |
| Données et intégrité | Perte, doublon, incohérence ou attribution erronée | Contraintes SQL, transactions, idempotence, chronologie, reprise et conservation |
| Isolation et autorisation | Accès hors périmètre ou privilège excessif | Tests avec plusieurs tenants, rôles, sites et SQL direct ; RLS réelle si la base est concernée |
| Sécurité et confidentialité | Fuite, entrée hostile, secret exposé ou traitement non autorisé | Refus explicites, absence de secrets dans journaux/erreurs, minimisation, carnet et règles applicables |
| Résilience | Une panne interrompt tout le traitement ou perd des données | Panne injectée, reprise, traitement des autres clients, erreur finale visible et absence de perte |
| Calcul et décision | Formule fausse, seuil injustifié, confiance exagérée | Calcul de référence indépendant, sensibilité, cas limites, données insuffisantes, incertitude et version de formule |
| Performance et capacité | Dégradation sous charge ou volume | Volume, concurrence, matériel, durée, seuil accepté et résultats mesurés |
| Interface et accessibilité | Parcours incomplet ou écran inutilisable | Parcours navigateur, erreurs, langues fr/ar/en, clavier et largeur 390 px quand l'écran est touché |
| Exploitation et livraison | Version différente de celle annoncée ou procédure inexécutable | Build, typecheck, lint, `pnpm verify`, CI du commit exact, migrations et procédure de retour/arrêt applicable |

Ne pas déclarer « testé » une famille simplement parce qu'une autre famille est verte.

## 4. Dossier de preuve obligatoire par mission importante

La fiche et le compte rendu de mission doivent comporter une section **Preuves de validation**. Elle contient au minimum :

1. **Objet et risque :** capacité, exigence, règle métier ou menace contrôlée.
2. **Référence du code :** dépôt, branche, commit SHA exact et version de formule/contrat si applicable.
3. **Environnement :** OS, versions pertinentes, services réels ou simulés, configuration déterminante.
4. **Données :** réelles autorisées, anonymisées, synthétiques ou fixtures ; origine et hypothèses. Ne jamais joindre de secret ni de donnée personnelle non autorisée.
5. **Contrôle :** chemin des tests, identifiants/scénarios, commande exacte et prérequis.
6. **Résultat :** passés, échoués, ignorés, non exécutés ; dénominateur ; durée ; seuil attendu et mesure observée.
7. **Reproductibilité :** graine aléatoire, version d'outil, horloge, configuration et procédure de relance quand elles influencent le résultat.
8. **Indépendance :** auteur, relecteur distinct, CI et contrôles non réalisés.
9. **Limites et risques résiduels :** ce qui n'a pas été testé, conditions qui invalident la conclusion, questions ouvertes.
10. **Conclusion autorisée :** formulation technique exacte et formulation commerciale prudente, si elle est justifiée.

### Modèle court à copier dans le compte rendu

```text
Preuves de validation
- Capacité / risque :
- Commit testé :
- Environnement :
- Données : réelles autorisées / anonymisées / synthétiques / fixtures
- Contrôles et commandes :
- Résultats : réussis / échoués / ignorés / non exécutés
- Dénominateur et seuil attendu :
- Reproductibilité : graine, versions, configuration
- Relecture indépendante :
- CI sur le commit exact :
- Limites et risques résiduels :
- Conclusion technique :
- Formulation commerciale autorisée :
```

Les logs complets restent dans l'outil de CI ou l'espace de preuve adapté. Le dépôt ne contient que des résumés utiles et non sensibles, des références immuables et, si nécessaire, des rapports expurgés.

## 5. Exigences particulières pour les calculs, modèles et prévisions

Une prévision ne doit jamais être réduite à un chiffre ponctuel si le modèle produit une incertitude. Le dossier explique :

- la grandeur estimée, son unité, sa population et son horizon ;
- les données d'entrée, leur qualité, les exclusions et les valeurs manquantes ;
- les hypothèses du modèle et les paramètres fournis par le client ou son pack ;
- la méthode de calcul, la version de formule et le calcul de référence indépendant ;
- la définition exacte de la confiance et la méthode de mesure de sa couverture ;
- les scénarios où la projection est suspendue ou rendue indisponible ;
- les écarts entre simulation et observation réelle.

### Simulation statistique : exemple de la tendance d'usure

Le test `packages/calculation-engine/src/wear-trend.test.ts` « sur 4 000 pièces simulées à l'usure peu dispersée » constitue une preuve automatisée reproductible de P1 pour le scénario qu'il génère.

Le test utilise une graine fixe, entre 3 et 7 mesures par série, une vitesse d'usure tirée entre 0,05 et 0,10, un bruit instrumental et, pour une moitié des séries, un bruit gaussien supplémentaire. Il ne retient dans le taux de couverture que les simulations dont la projection est exploitable. Il exige au moins 2 501 projections et que la fourchette contienne la vérité simulée dans au moins 90 % de ces projections.

**Interprétation correcte :** le test vérifie que, sur cette population simulée et sous ces hypothèses, la fourchette atteint le seuil de couverture fixé par le test.

**Ce que cela ne prouve pas :** une couverture de 90 % sur des pneus réels, sur toutes les marques, toutes les conditions de route, tous les styles de conduite ou toutes les pièces. Une graine fixe rend le test reproductible, mais ne remplace pas plusieurs graines, des jeux hors échantillon et une validation sur des données réelles licites.

Pour revendiquer une calibration en exploitation, il faut un protocole distinct : population et période définies, volume suffisant, séparation apprentissage/validation si elle s'applique, couverture observée et intervalle d'incertitude sur cette couverture, analyse par sous-population et suivi de dérive. Ne jamais présenter la confiance paramétrée du modèle comme une garantie universelle.

## 6. Règles de passage et états

Les états suivants s'appliquent à chaque capacité importante :

- **À concevoir :** critères et preuves attendues non définis.
- **En validation :** code présent, contrôles en cours ou échecs non résolus.
- **Validé localement :** commandes et résultats réussis sur l'environnement décrit, sans prétendre à la CI ou à une revue indépendante.
- **Validé CI :** contrôles requis réussis sur le commit exact par GitHub Actions.
- **Revu indépendamment :** le contrôleur distinct a rendu son résultat et les points bloquants sont corrigés.
- **Observé en exploitation :** résultats mesurés dans un environnement opérationnel autorisé et selon un protocole documenté.
- **Suspendu / à revalider :** changement de code, de données, de formule, de configuration, de dépendance, de périmètre ou anomalie qui invalide la preuve précédente.

La mission n'est pas terminée tant que les critères de `CLAUDE.md` et `docs/agents.md` ne sont pas satisfaits : `pnpm verify`, parcours navigateur concerné, contrôle indépendant, CI sur le commit exact et compte rendu des limites. Les contrôles de sécurité, d'isolation et de migration ne peuvent pas être remplacés par un score global.

Toute modification susceptible de changer le résultat d'un calcul doit augmenter sa version de formule selon les règles du registre concerné et relancer les validations pertinentes.

## 7. Transformer une preuve en argument commercial

La communication doit rester proportionnée au niveau de preuve.

| Preuve disponible | Formulation recevable | Formulation interdite |
|---|---|---|
| Test unitaire | « Le scénario X est couvert par un test automatisé. » | « La fonctionnalité est garantie dans tous les cas. » |
| Isolation testée sur plusieurs tenants de test | « L'isolation a été vérifiée sur les scénarios multi-clients décrits. » | « Aucune fuite de données n'est possible. » |
| Bascule testée sur panne simulée | « Le secours a été vérifié dans les scénarios de panne simulés. » | « Disponibilité garantie » ou « zéro interruption ». |
| Simulation de prévision | « La méthode a passé une simulation définie, reproductible, avec les résultats publiés. » | « 90 % de précision sur le terrain » sans données terrain. |
| CI verte | « La suite de contrôles du commit X a réussi dans GitHub Actions. » | « Le produit est certifié » ou « sans défaut ». |
| Observation en exploitation | Décrire population, période, volume, méthode, taux observé et limites | Généraliser à des clients, secteurs ou conditions non observés. |

Avant toute publication externe, faire relire l'affirmation par le responsable technique et vérifier que le dossier cité correspond à la version commercialisée. Une preuve interne n'est pas une certification tierce. Toute référence à une loi, à une norme ou à une conformité doit être vérifiée séparément et validée par la personne compétente.

## 8. Registre et conservation

Chaque preuve importante reçoit un identifiant stable, par exemple `NT-QV-3.44-001`, et un emplacement de référence dans le compte rendu de mission. Le registre de preuve doit indiquer : identifiant, mission, capacité, niveau, commit, date, résultat, relecteur et état.

- Garder les résultats utiles sans copier les secrets, tokens, adresses privées, données personnelles ou exports de client.
- Préférer les liens vers un run CI immuable, un commit, un test et un rapport expurgé.
- Une preuve n'est pas transférable à un autre commit sans vérifier l'impact du changement.
- Une preuve de données synthétiques reste explicitement étiquetée **SIMULATION**.
- Les durées de conservation et les accès aux dossiers de preuve suivent la politique documentaire et les obligations applicables ; ce cadre ne crée pas de durée légale nouvelle.

## 9. Règle finale

**Développer → tester → faire contrôler → conserver la preuve → qualifier la conclusion → communiquer sans exagération.**

La qualité de NextTransit se démontre par des résultats circonscrits, reproductibles et vérifiables — pas par le nombre de tests verts ni par des promesses absolues.
