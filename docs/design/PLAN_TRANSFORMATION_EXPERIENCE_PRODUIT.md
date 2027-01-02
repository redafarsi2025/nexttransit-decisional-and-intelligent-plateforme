# Plan de transformation de l'expérience produit — NextTransit

| Champ | Valeur |
|---|---|
| Date | 02/01/2027 |
| Dépôt de référence | `redafarsi2025/nexttransit-decisional-and-intelligent-plateforme` |
| Base de rédaction | `main` — commit `04ace76f851b4d3bec7b26de19b12c9afcd07255` |
| Statut | Plan de travail — audit statique P0 consigné ; validation navigateur restante ; aucun code modifié |
| Portée | Expérience utilisateur, architecture de l'information, design system et présentation des écrans existants |
| Hors portée à ce stade | Modification du code, nouvelle API, migration de base, nouvelle permission, nouvelle mission numérotée, déploiement VPS |

## 1. Intention produit

NextTransit doit être perçu et utilisé comme un **Enterprise Control & Decision Operating System**, et non comme un ERP traditionnel auquel on aurait ajouté quelques graphiques ou un chatbot.

L'expérience doit permettre à un dirigeant, un responsable opérationnel ou un analyste de comprendre une situation, d'en examiner les preuves, de comparer les options, d'autoriser une action selon ses droits, puis d'en suivre le résultat.

La différenciation doit venir de la hiérarchie de l'information, de la qualité des visualisations, de la continuité du parcours de décision et de la rigueur des données — pas d'effets décoratifs ou d'une accumulation de cartes KPI.

### Orientations déjà exprimées par le porteur

- Une identité visuelle distinctive, professionnelle et de niveau international.
- Une **navigation principale horizontale** conservée comme principe d'architecture.
- Un espace de travail central large, qui privilégie l'information utile.
- Un centre de commandement exécutif comme première expression visuelle de cette ambition.
- Une plateforme commune aux activités transport, logistique, BTPH et aux autres domaines, sans forks sectoriels.
- Une expérience cohérente en français, arabe et anglais, y compris en RTL.

### Décisions de design qui restent à confirmer

La maquette exploratoire présentée dans la conversation utilisait un thème sombre. Elle ne constitue pas à elle seule une décision de remplacement des règles déjà fusionnées. La fiche 3.46 approuvée prévoit actuellement des cartes sobres à fond blanc et exclut explicitement le mode sombre. Avant tout code, il faudra donc présenter et comparer les directions **sombre premium** et **claire premium**, puis obtenir le choix du porteur et, si nécessaire, faire évoluer formellement la fiche 3.46.

## 2. État du produit à respecter

Le présent document est un plan transversal d'expérience. Il **ne remplace pas** le plan maître, le tableau des 51 missions, les fiches de mission ou les critères de validation.

Éléments constatés dans `main` au commit de référence :

- Les missions 3.46 à 3.49 sont fusionnées, mais plusieurs contrôles navigateur FR/AR/EN, responsive, RTL et relectures indépendantes restent à consigner.
- La 3.46 définit déjà sept espaces : **Pilotage, Signaux, Décisions, Actions, Résultats, Registre, Données et réglages**. Le filtrage du menu dépend des permissions effectives fournies par `GET /me`; les routes et contrôles serveur doivent être conservés.
- La 3.47 porte le parcours de décision et le dossier ; la 3.48, les signaux ; la 3.49, le pilotage.
- La carte des sites (3.40) et les positions GPS (3.44) existent dans le périmètre fusionné, mais leurs validations restantes ne doivent pas être présentées comme acquises.
- La qualification Valhalla 3.39 reste **en attente de décision**. Aucune distance routière calculée par Valhalla ne doit être présentée comme capacité qualifiée avant la clôture de ses critères.
- La mission 3.45 reste inscrite dans l'ordre approuvé et requise pour le pilote. Sa mise en pause dans les échanges ne vaut ni suppression ni réordonnancement officiel.

Références faisant autorité :
- `docs/gate-0/PLAN_DE_DEVELOPPEMENT.md`
- `docs/gate-0/10-tableau-des-missions.md`
- `docs/HANDOFF.md`
- `docs/design/AUDIT_INTERFACE_EXISTANTE_P0_20270102.md` — constat statique des routes, composants, navigation, langues et limites
- `docs/missions/3.46-cadre-et-menu.md`
- `docs/missions/3.47-decisions-et-dossier.md`
- `docs/missions/3.48-signaux.md`
- `docs/missions/3.49-pilotage.md`

## 3. Principes d'expérience non négociables

1. **Décision avant décoration.** Chaque écran hiérarchise les informations selon la tâche réelle de la personne.
2. **Navigation horizontale stable.** La barre principale reprend les sept espaces approuvés de la 3.46. Les pages secondaires apparaissent dans une navigation contextuelle sans transformer le bandeau en catalogue.
3. **Contexte visible.** Organisation, domaine, période, périmètre et fraîcheur des données doivent être compréhensibles sans ambiguïté.
4. **Preuve avant affirmation.** Une recommandation indique ses données sources, leur date, leurs limites et les éléments manquants.
5. **Inconnu n'est pas zéro.** Une donnée absente, périmée ou non vérifiée ne devient jamais une valeur calculée, un état rassurant ou un indicateur implicite.
6. **Deux confiances distinctes.** La confiance des preuves et la confiance dans la décision ne sont pas fusionnées en un pourcentage décoratif.
7. **Droits effectifs partout.** Le menu, les tableaux, les graphiques, les exports et les liens profonds respectent les permissions côté serveur ; masquer un bouton ne remplace jamais une autorisation serveur.
8. **Pas de fausse activité en direct.** Un statut « temps réel » ou « en direct » exige une source, un horodatage et une règle de fraîcheur vérifiables.
9. **Multi-activité sans duplication.** Transport, logistique, BTPH et autres domaines partagent le même système ; les différences viennent des packs et du contexte, pas de copies d'écrans par secteur.
10. **Trois langues réelles.** Les libellés, formats, unités, densités et sens de lecture sont testés en français, arabe et anglais.

## 4. Architecture cible de l'interface

### 4.1 Bandeau horizontal principal

Disposition de référence à étudier sur grand écran :

- À gauche : marque NextTransit et accès à l'espace courant.
- Au centre : les sept espaces de navigation définis par la 3.46.
- À droite : recherche globale si elle est déjà disponible et autorisée, notifications existantes, langue et compte.
- Sous le bandeau : titre de page, fil de contexte et navigation secondaire propre à l'espace.

Les noms exacts, l'ordre et les permissions des sept espaces restent ceux de la 3.46 tant qu'une évolution n'est pas approuvée. Aucun lien ne doit être créé vers une page non disponible ou non autorisée.

Sur mobile, le bandeau se transforme en navigation compacte et accessible ; l'accès aux sept espaces et aux sous-pages doit rester explicite. Le comportement mobile sera conçu et testé, pas simplement obtenu par masquage CSS.

### 4.2 Centre de commandement — expression de la page Pilotage

Le premier écran à concevoir est une évolution de l'espace **Pilotage / mission 3.49**, et non la création immédiate d'un nouveau module ou d'une nouvelle source de données.

Composition à prototyper :

1. **En-tête de situation** — organisation, domaine, période, dernière actualisation et état de disponibilité des sources.
2. **Synthèse opérationnelle** — un petit nombre d'indicateurs déjà disponibles et autorisés ; chaque indicateur ouvre exactement le détail qui le justifie.
3. **Priorités et signaux** — événements à examiner, avec gravité, ancienneté, responsable et lien vers leur dossier.
4. **Décisions en attente** — nombre vérifié, échéance connue si elle existe, niveau d'autorisation requis et accès au dossier.
5. **Vue spatiale ou opérationnelle** — carte uniquement lorsque les données de la 3.40/3.44 sont disponibles et autorisées ; distinguer dernière position connue, donnée ancienne, absence de position et site déclaré.
6. **Tendances et résultats** — séries temporelles fondées sur des données enregistrées et une période explicitement affichée.
7. **Activité récente** — événements datés et traçables, sans exposer de données personnelles à un rôle non autorisé.

Tout chiffre du prototype devra être rattaché à une source réelle du produit ou clairement marqué comme donnée de scénario fictif. Les indicateurs de valeur préservée, ROI, risque ou prédiction ne seront pas affichés tant que leur formule, leurs entrées, leur période et leurs preuves ne sont pas disponibles et validés.

### 4.3 Parcours de décision cohérent

Les écrans existants devront exprimer une même chaîne :

**Signal → dossier → preuves et faits → options → décision humaine → action → résultat → revue.**

- La page Signaux ne doit pas devenir une simple liste colorée : elle explique le fait, sa source, son ancienneté et ce qui reste inconnu.
- Le dossier de Décision expose les preuves, les options, les coûts connus et inconnus, les responsabilités et l'état de validation.
- L'action reste soumise aux permissions et aux séparations de fonctions déjà prévues.
- Le résultat distingue réalisé, évité, estimé, non confirmé et non mesurable selon les données réellement disponibles.

## 5. Direction artistique à produire

Le travail de design doit éviter les modèles visuels SaaS générés en série : grille uniforme de KPI, dégradés omniprésents, icônes décoratives, graphiques sans question métier et assistant conversationnel placé artificiellement sur chaque page.

La direction recherchée :

- Typographie éditoriale nette, avec une hiérarchie forte entre situation, décision, preuve et détail.
- Grille d'alignement cohérente et espaces généreux, sans sacrifier la densité d'information nécessaire aux professionnels.
- Couleurs limitées et sémantiques : identité de marque, navigation, statut et gravité ne doivent pas se confondre.
- Cartographie, séries temporelles, chronologies et relations présentées comme des outils d'analyse, jamais comme des illustrations.
- États de chargement, vide, erreur, refus d'accès, donnée ancienne et donnée inconnue conçus comme des états de première classe.
- Animations limitées aux transitions utiles, avec respect de la préférence de réduction des mouvements.
- Composants adaptés aux tables complexes, aux dossiers de décision et aux écrans de supervision ; pas uniquement des « cards ».

Le premier livrable visuel comprendra deux variantes comparables — **sombre premium** et **claire premium** — sur le même écran, les mêmes données et le même parcours. Cette comparaison résout explicitement le conflit entre la maquette exploratoire et la fiche 3.46 actuelle.

## 6. Plan de réalisation par phases

| Phase | Travail | Livrable attendu | Porte de sortie |
|---|---|---|---|
| **P0 — Audit de l'existant** | Audit statique des routes, composants, styles, permissions, traductions et tests, puis contrôles navigateur sur le VPS officiel en FR/AR/EN, RTL et responsive. | Audit statique `AUDIT_INTERFACE_EXISTANTE_P0_20270102.md` ; captures navigateur et liste d'écarts à compléter. | Audit statique consigné ; parcours navigateur réellement rejoués ; validations restantes des 3.46 à 3.49 identifiées. |
| **P1 — Direction artistique** | Concevoir les deux variantes clair/sombre du bandeau horizontal et du centre de commandement ; comparer lisibilité, densité, identité et accessibilité. | Maquette haute fidélité desktop et mobile en FR ; déclinaisons AR/RTL et EN ; décision de direction. | Validation explicite du porteur, dont le choix de thème et les écarts éventuels à la 3.46. |
| **P2 — Design system** | Définir les tokens de couleur, typographie, grille, espacements, bordures, états, focus, graphiques, tables, cartes, filtres et navigation. | Spécification des tokens et bibliothèque de composants documentée, sans dépendance ajoutée par défaut. | Revue visuelle, responsive, clavier, contraste et RTL. |
| **P3 — Pilote visuel Pilotage** | Recomposer l'écran existant de la 3.49 en centre de commandement, en conservant ses routes, données, contrats et permissions. | Prototype puis écran pilote fondé sur les sources déjà livrées. | Chaque nombre ouvre son détail exact ; aucun indicateur inventé ; tests de droits et de données. |
| **P4 — Continuité Signaux / Décisions** | Aligner les écrans 3.48 et 3.47 sur les mêmes règles de hiérarchie, preuves, états, navigation et interactions. | Parcours visuel cohérent du signal au résultat, sans réécriture du moteur métier. | Parcours bout en bout vérifié avec les mêmes dossiers et les mêmes permissions. |
| **P5 — Extension maîtrisée** | Appliquer les composants approuvés aux autres pages existantes, puis aux futures pages selon leurs missions et dépendances. | Catalogue d'écrans migrés avec traçabilité par route et par mission. | Aucun écran ou module livré hors de son ordre et de ses critères approuvés. |
| **P6 — Validation et livraison** | Tests navigateur, langues, RTL, responsive, accessibilité, permissions et revue indépendante ; préparation d'un déploiement contrôlé. | Rapport de validation, captures de référence et procédure de retour arrière. | Contrôles requis réussis et accord distinct avant déploiement sur le VPS unique. |

## 7. Critères d'acceptation transversaux

Aucun écran n'est accepté sur sa seule apparence.

- **Navigation :** les sept espaces de la 3.46 sont accessibles selon les droits ; aucune route existante n'est perdue ; aucun lien ne conduit à un refus inattendu.
- **Données :** chaque indicateur affiche sa période et sa provenance ; le nombre correspond à sa liste ; les inconnues et données anciennes sont explicites.
- **Décision :** un dossier permet de retrouver les faits, preuves, options, décision, action et résultat selon le périmètre réellement livré.
- **Permissions :** aucune information masquée dans l'interface ne reste récupérable par une route, une réponse, un export ou un lien profond non autorisé.
- **Langues et direction :** parcours vérifiés en français, arabe (RTL réel) et anglais, avec formats et unités appropriés.
- **Responsive :** contrôles au minimum à 390 px, 768 px, 1360 px et 1920 px ; aucune perte d'action ni de contenu essentiel.
- **Accessibilité :** navigation clavier, focus visible, noms accessibles, contrastes vérifiés, états non transmis par la couleur seule et réduction des animations respectée.
- **Qualité :** `pnpm verify` réussi, captures navigateur conservées, relecture indépendante et anomalies documentées.
- **VPS :** aucune validation sur un second VPS ; toute mise en production utilise le VPS officiel, un commit identifié, une sauvegarde et un retour arrière préparé.

Les seuils précis de contraste et la méthode de contrôle d'accessibilité seront inscrits dans la checklist de validation avant l'implémentation ; ils ne seront pas déclarés conformes sans mesure.

## 8. Règles d'exécution et de gouvernance

- Cette initiative commence par la documentation, l'audit et la maquette. **Aucun code n'est modifié dans cette PR.**
- Ne pas créer de mission numérotée, déplacer une mission, modifier les dépendances ou remplacer silencieusement les critères existants.
- L'ordre officiel de l'étape 3 demeure celui de `PLAN_DE_DEVELOPPEMENT.md` et du tableau 10. Au commit de référence, la qualification 3.39 reste non conclue ; la 3.45 reste une mission prévue avant le pilote. Toute modification de cet ordre requiert une décision explicite et une mise à jour formelle des documents maîtres.
- Les validations déjà ouvertes des 3.46 à 3.49 restent à produire même si une nouvelle direction visuelle est retenue.
- Aucun changement de backend, d'API, de base, de politique de permission, de télématique, de moteur de décision ou de fournisseur externe sans besoin démontré, fiche et accord requis.
- Les données synthétiques restent identifiées comme telles. Elles ne prouvent ni une performance terrain, ni une économie, ni une activité en direct.
- La fusion dans `main` et le déploiement sur le VPS exigent chacun un accord distinct du porteur.

## 9. Prochaine action documentaire

Après revue de cette proposition :

1. compléter P0 avec les captures et contrôles navigateur sur le VPS officiel ; l'audit statique est consigné dans `docs/design/AUDIT_INTERFACE_EXISTANTE_P0_20270102.md` ;
2. préparer la comparaison visuelle P1 sur le même écran et les mêmes données ;
3. faire valider le thème, les libellés définitifs et les écarts éventuels à la 3.46 ;
4. seulement ensuite, préparer une fiche de réalisation bornée pour le pilote visuel de la 3.49, sans modifier l'ordre des missions sans accord.

**État actuel au 02/01/2027 :** plan et audit statique consignés dans une branche documentaire ; les contrôles navigateur restent à effectuer. Pas de modification du code, pas de fusion de cette branche, pas de déploiement et pas de validation d'une nouvelle interface.
