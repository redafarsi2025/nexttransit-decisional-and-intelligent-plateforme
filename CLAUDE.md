# NextTransit Decision Intelligence — instructions de travail du nouveau dépôt

Réponds toujours en français.

## Référence
- `docs/reference/NEXTTRANSIT_DOCUMENT_REFERENCE_MAITRE_v1.0_12.2027.md` est la seule référence. En cas d'écart avec ce fichier ou avec le code, elle fait foi.
- Suivi du cadrage et plan : `docs/gate-0/`. Agents : `docs/agents.md`. Décisions : `docs/adr/`.
- Cadre qualité, validation et preuves de confiance : `docs/quality/QUALITY_VALIDATION_TRUST_FRAMEWORK.md`. Toute mission importante fournit les preuves, les limites et la conclusion autorisée selon ce cadre.
- L'ancien dépôt sert seulement aux fiches de reprise et à la démonstration. Ne copie aucun de ses fichiers hors de ce que les fiches autorisent.

## Nom
Produit : « NextTransit Decision Intelligence », abrégé en « NextTransit ». Ne pas utiliser « DocteurFlotte » dans le code, les écrans ou les documents, sauf pour citer l'ancien dépôt.

## Objectif
Une plateforme SaaS d'intelligence opérationnelle et décisionnelle, avec ou sans télématique. Algérie d'abord : transport, logistique et BTPH, sur un seul parcours commun.

## Premier lot
- Compris : comptes et droits, isolation, actifs et import, compteurs, préventif, anomalies, ordres de travail, saisie terrain hors ligne, six règles CAE, dossiers de décision, indicateurs du §16.3, trois langues, trois packs sectoriels, et les fonctions de l'étape 3 du plan (`docs/gate-0/PLAN_DE_DEVELOPPEMENT.md`) : jours d'arrêt, dépenses, gasoil, pneus, passeport, et l'aide à la décision pour toute l'entreprise (clients, contrats et chantiers, opérations, achats, stocks, budget, trésorerie, obligations). Carte et positions GPS (3.40, 3.44, 3.39), avancées par le porteur le 28/12/2026 ; positions fictives seulement. Rôles réglés par chaque client (3.45), avant le premier client réel.
- Exclu : positions GPS d'un vrai client avant les formalités ANPDP, zones, vitesse et suivi des conducteurs, versions complètes des modules contrôle de gestion, stocks et opérations (limites dans le plan), écritures comptables, audit, calcul fiscal, paie, ressources humaines, créateur libre de tableaux de bord, connecteur Power BI, modèles physiques, agents IA dans le produit.

## Règles de données
- Aucune donnée, aucun chiffre ni témoignage inventé. Une donnée absente n'est jamais zéro.
- Les valeurs HYPOTHÈSE gardent leur marque à l'écran, dans les rapports et dans les exports.
- Isolation stricte : RLS forcée, contexte posé par transaction, identité du client jamais lue dans la requête.
- Montants en décimales exactes avec devise. Dates en UTC, affichées dans le fuseau du client.
- Aucun texte d'interface en dur : clés en français, arabe et anglais.

## Travail à plusieurs agents
- Un agent, un module, une branche, une copie de travail. N'écris jamais dans le module d'un autre.
- Les contrats de `packages/contracts` et les migrations communes ne changent qu'avec l'accord de Redha.
- L'agent qui contrôle n'est jamais celui qui a écrit.
- Écris le test avant ou avec le code. Ne désactive jamais un test pour faire passer une version.
- Règle métier floue : arrête-toi et pose la question à Akram. Question technique ou de sécurité : à Redha.

## Définition de terminé
`pnpm verify` réussit (types, tests, isolation, frontières, traductions, secrets), le parcours concerné est essayé dans le navigateur, le contrôle indépendant et la CI portent sur le commit exact, et le compte rendu contient le dossier de preuves (niveau, environnement, données, commandes, résultats, dénominateur, limites et contrôles non exécutés) selon `docs/quality/QUALITY_VALIDATION_TRUST_FRAMEWORK.md`. Une capture d'écran ne suffit pas.

## Accords obligatoires
- Aucune fusion dans `main`, aucun déploiement et aucune suppression sans accord écrit.
- Aucun téléchargement lourd sans accord. Le disque C est presque plein : stocker sur E.
- Aucun secret dans le dépôt. Aucune donnée de client réel avant la fin des formalités ANPDP (§29.9).
