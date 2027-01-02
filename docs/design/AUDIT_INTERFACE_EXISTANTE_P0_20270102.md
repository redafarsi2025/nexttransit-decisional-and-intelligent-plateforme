# Audit de l'interface existante — P0

| Champ | Valeur |
|---|---|
| Date | 02/01/2027 |
| Référence auditée | `main` — commit `04ace76f851b4d3bec7b26de19b12c9afcd07255` |
| Méthode | Lecture statique du tree Git, routes Next.js, composants, CSS, catalogues i18n, contrats et tests |
| État | Audit de code effectué ; validation visuelle navigateur et VPS encore ouverte |
| Portée | Interface authentifiée, navigation et écrans liés aux missions 3.46 à 3.49 |
| Modification applicative | Aucune |

## 1. Résumé exécutif

NextTransit possède déjà une fondation d'expérience qui correspond à plusieurs décisions du porteur : **navigation horizontale**, sept espaces de travail, filtrage du menu à partir des permissions effectives, composants communs, français/arabe/anglais et prise en charge RTL.

La refonte ne doit donc pas repartir d'une maquette générique ni remplacer l'architecture existante. Elle doit améliorer et unifier ce qui existe, en particulier l'écran Pilotage (3.49), tout en conservant les règles métier et les contrats actuels.

Les constats les plus importants :

1. Le menu horizontal existe déjà. Il est construit autour des sept espaces approuvés par la 3.46.
2. Le centre de Pilotage actuel est personnalisé par les permissions et les actions attendues de la personne. Ce n'est pas un tableau de bord exécutif universel rempli de KPI.
3. La carte dispose d'une page dédiée `/map`, mais le composant de l'accueil `home.tsx` ne l'intègre pas dans le parcours actuel.
4. La barre partagée actuelle expose la marque, la navigation et le compte. Aucune recherche globale ni cloche de notifications n'est présente dans ces composants.
5. La feuille de style est actuellement en mode clair uniquement. Le mode sombre reste une décision de design à soumettre, et non une fonctionnalité existante.
6. Les missions 3.46 à 3.49 sont fusionnées, mais leurs contrôles navigateur et leurs relectures indépendantes restent à produire/consigner.

**Limite de cet audit :** les fichiers ont été lus dans GitHub. Aucun parcours navigateur n'a été rejoué et aucun accès au navigateur de production n'a été effectué pour cet audit. Il ne certifie donc ni l'apparence réelle au VPS, ni la conformité visuelle, ni les résultats des tests.

## 2. Inventaire des routes et composants

Le tree du commit audité contient **53 fichiers `page.tsx` sous `apps/web/src/app/[locale]`**. Ce total comprend des pages dynamiques, des pages auxiliaires et une route catch-all ; il ne signifie pas 53 fonctions métier indépendantes.

Les familles principales présentes dans le dépôt sont :

- Accueil, compte et accès : `/home`, `/account`, `/login`, `/signup`, `/recovery`, `/invitation`.
- Pilotage et décision : `/signals`, `/alerts`, `/exceptions`, `/decision-cases` et leurs pages de détail/suivi.
- Parc et maintenance : `/assets`, `/work-orders`, `/preventive`, `/inspections`, `/availability`, `/downtime`, `/fuel`, `/field`.
- Référentiels et opérations : `/map`, `/custody`, `/documents`, `/contracts`, `/third-parties`, `/expenses`, `/imports`, `/indicators`.

Le cadre partagé authentifié est `apps/web/src/components/app-shell.tsx` : il compose `BrandLink`, `AppNav` et la zone `main`. Les composants métier partagés sont principalement sous `apps/web/src/components/fleet/`.

## 3. Navigation horizontale — existante et à préserver

Fichiers examinés :

- `apps/web/src/components/app-shell.tsx`
- `apps/web/src/components/fleet/app-nav.tsx`
- `apps/web/src/lib/decision-navigation.ts`
- `apps/web/src/app/globals.css`
- `tests/decision-navigation.test.ts`

La navigation comprend déjà les sept espaces suivants, dans l'ordre testé :

1. Pilotage
2. Signaux
3. Décisions
4. Actions
5. Résultats
6. Registre
7. Données et réglages

Le menu appelle `GET /me`, lit les permissions du client actif et utilise `visibleNavigation()` pour ne présenter que les entrées autorisées. Un espace sans page autorisée disparaît. En cas d'échec de vérification des droits, les liens métier ne sont pas affichés et un état d'indisponibilité est présenté. Les sous-pages sont accessibles par des menus contextuels ; le compte de la personne figure à droite.

Responsive constaté dans le CSS :

- Au-dessus de 960 px : bandeau horizontal sans retour à la ligne forcé.
- De 641 à 960 px : le menu peut passer sur plusieurs lignes.
- À 640 px et moins : un bouton Menu ouvre une grille de navigation sur deux colonnes ; les sous-pages restent accessibles.

**Conséquence design :** il faut conserver cette navigation horizontale et son modèle par permissions. La maquette doit travailler la composition, les proportions, les états actifs, les sous-menus et la hiérarchie du bandeau, pas réinventer les sept entrées.

## 4. Système visuel existant

Fichiers examinés :

- `apps/web/src/app/globals.css`
- `apps/web/src/app/fonts/fonts.css`
- `apps/web/src/components/card.ts`
- `docs/interface-cartes.md`
- `apps/web/src/components/brand.tsx`
- `apps/web/src/components/showcase.tsx`

Constats :

- Le CSS déclare `color-scheme: light` et utilise des surfaces blanches sur une page gris très clair.
- Les couleurs de marque sont construites autour du pétrole et de l'ambre, avec des couleurs sémantiques pour les domaines.
- La police intégrée est IBM Plex Sans, avec IBM Plex Sans Arabic pour l'arabe.
- Les propriétés CSS logiques (`inline`, `block`) et le conteneur HTML `dir="rtl"` pour l'arabe sont déjà utilisés.
- Les cartes partagées sont des cartes blanches, avec bordure discrète et icône de sujet ; la couleur n'est pas censée remplacer le libellé d'état.
- Les styles de réduction des animations (`prefers-reduced-motion`) sont présents.
- Le fichier `brand.tsx` qualifie explicitement le dessin du logo comme provisoire, le logo définitif restant à approuver.

Le contenu principal est plafonné par `max-inline-size: 72rem` (1152 px) dans `.app-main`. Pour un centre de commandement à forte densité, il faudra mesurer le rendu sur écrans larges avant d'ajuster cette limite : ne pas l'élargir arbitrairement sans vérifier les tables, formulaires et pages existants.

Le thème sombre n'est pas implémenté dans le système CSS actuel. La 3.46 le classe également hors périmètre. Il faut donc obtenir un choix explicite du porteur et mettre à jour les décisions de design concernées avant de développer un thème sombre.

## 5. Les trois écrans de référence déjà livrés

### 5.1 Pilotage — mission 3.49

Route : `/home`. Composant : `apps/web/src/components/fleet/home.tsx`. Contrat : `packages/contracts/src/home.ts`.

Le contenu est personnalisé selon les droits et les tâches de la personne. Le contrat expose notamment :

- l'heure de lecture (`readAt`) et le périmètre consulté ;
- les gestes et dossiers en attente, les signaux, les ordres et les entretiens concernés ;
- les premiers pas éventuels d'un nouvel environnement ;
- une chaîne de pilotage Données → Preuves → Signaux → Décisions → Actions → Résultats ;
- les changements réellement consignés provenant des sources couvertes ;
- les derniers résultats de décisions lisibles.

La mission 3.49 précise que les événements V1 sont limités aux sources instrumentées (actifs, ordres de travail, décisions). Un fil vide ne signifie pas que rien n'a changé dans toute l'entreprise.

Le code de l'accueil ne compose pas actuellement le composant de carte. La route `/map` est distincte. Une vue cartographique dans le centre de commandement serait donc une composition ou une évolution à cadrer, à partir des données autorisées des missions 3.40 et 3.44, et non une capacité déjà démontrée sur `/home`.

**Conclusion :** conserver le pilotage par rôle et sa logique de tâches. Une présentation exécutive plus riche peut être étudiée, mais les indicateurs, valeurs préservées, taux, tendances et statuts ne doivent être affichés que s'ils existent avec des sources, des définitions et des droits vérifiés.

### 5.2 Signaux — mission 3.48

Route : `/signals`. Composant : `apps/web/src/components/fleet/signals.tsx`.

L'écran consolide trois catégories qui restent distinctes dans leurs modules propriétaires : alertes, exceptions et anomalies à trier. Il charge les sources selon les permissions disponibles et évite de compter à nouveau une exception explicitement liée à une alerte déjà visible. Les filtres, compteurs, états inconnus et limites de couverture sont encadrés dans la fiche 3.48.

**Conclusion :** le travail visuel doit améliorer le balayage, la hiérarchie, le détail et les liens vers le processus métier sans fusionner ces trois types d'objets.

### 5.3 Décisions et dossier — mission 3.47

Route principale : `/decision-cases`, avec pages de détail et de suivi. Composants : `decision-cases.tsx`, `decision-follow-up.tsx` et composants associés.

La mission 3.47 demande une lecture du cycle signal → dossier → preuves → options → décision → actions → résultat, pour un équipement comme pour un contrat. Elle interdit notamment de fabriquer une réversibilité, un coût, une preuve ou un résultat absent.

**Conclusion :** le nouveau langage visuel doit rendre cette progression compréhensible sans créer un second moteur de décision ou un workflow parallèle.

## 6. Langues, RTL et qualité déjà présentes

Fichiers examinés : `apps/web/messages/{fr,ar,en}.json`, `apps/web/src/app/[locale]/layout.tsx`, `apps/web/src/i18n/routing.ts`, `apps/web/src/components/intl-client.tsx`.

- Les trois catalogues web français, arabe et anglais sont présents.
- Le layout pose `lang` et choisit `dir="rtl"` pour `ar`.
- Une police arabe dédiée est incluse.
- Les tests `decision-navigation.test.ts` vérifient les sept espaces, leur ordre et plusieurs scénarios de permissions.
- Les tests de messages de l'accueil et de la maintenance vérifient les textes dans les trois langues et la cohérence de certaines routes.

Ces éléments constituent une base de tests, mais **ne prouvent pas à eux seuls** que les écrans sont visuellement équilibrés en arabe ou sur mobile.

## 7. Écarts et points à décider avant P1

| Sujet | Constat factuel | Traitement proposé |
|---|---|---|
| Recherche globale | Absente du cadre partagé `AppShell/AppNav` inspecté | Ne pas la dessiner comme fonction opérationnelle. Décider séparément si elle fait partie du périmètre futur. |
| Notifications globales | Aucun centre/cloche de notifications dans les composants partagés inspectés | Ne pas ajouter de compteur ni de notifications fictives à la maquette. |
| Sélecteur de langue dans le bandeau | Non présent dans le shell authentifié inspecté | Vérifier le parcours de changement de langue existant avant de décider son emplacement visuel. |
| Carte dans Pilotage | `/map` existe, mais `home.tsx` ne l'intègre pas actuellement | Prototype conditionnel seulement ; établir exactement les données disponibles et les limites des positions. |
| Thème sombre | Non implémenté ; `color-scheme: light` ; explicitement hors périmètre de 3.46 | Comparer clair/sombre en maquette, puis faire approuver le choix et les changements documentaires requis. |
| Largeur d'écran | `.app-main` limité à 72 rem | Mesurer à 1360 et 1920 px ; proposer une grille de travail plus large uniquement si elle améliore les écrans denses sans dégrader les formulaires. |
| Logo | Le dessin dans `brand.tsx` est documenté comme provisoire | Garder le logo actuel dans le premier prototype ou préparer une proposition de marque distincte à valider. |
| Validations visuelles | Les fiches 3.46 à 3.49 déclarent encore des contrôles navigateur et relectures indépendantes à consigner | Rejouer les parcours réels en FR/AR/EN, RTL et mobile ; conserver captures et résultats. |

## 8. Travail restant pour fermer P0

L'audit statique ci-dessus est terminé pour le périmètre source. **P0 n'est pas encore déclaré complètement fermé**, car les preuves navigateur et VPS ne sont pas produites dans ce compte rendu.

À effectuer sur l'environnement de validation officiel, sans changer le code :

1. Ouvrir les parcours existants dans les trois langues et relever les versions/commit effectivement servis.
2. Capturer au minimum 1360 px et 390 px ; ajouter 1920 px pour mesurer la largeur disponible et les pages denses.
3. Vérifier le menu horizontal, ses sous-menus, son état actif, les permissions, les erreurs de `GET /me` et le comportement mobile.
4. Rejouer les pages Pilotage, Signaux et Décisions en français, arabe (RTL) et anglais.
5. Relever séparément les problèmes de style, de contenu, d'accessibilité, de responsive et de fonctionnement. Ne pas transformer un problème visuel en changement de logique métier.
6. Faire relire les constats par une personne/agent qui n'a pas réalisé l'audit initial.

Aucune commande de réinitialisation, migration ou déploiement n'est nécessaire pour ces contrôles.

## 9. Décisions conservées et prochaine étape

- Conserver la navigation principale horizontale et les sept espaces de la 3.46.
- Faire du Pilotage (3.49) le premier écran de la direction artistique, sans remplacer son modèle de permissions et ses contrats.
- Préserver les missions 3.47 et 3.48 comme parcours complémentaires de décision.
- Comparer les thèmes clair et sombre uniquement en maquette ; aucun thème n'est changé dans le code.
- Ne pas inventer la recherche globale, les notifications, les KPI, les données de carte ou les statuts temps réel.
- Ne créer aucune mission, ne déplacer aucune mission et ne pas altérer les verrous de la 3.39, 3.45 ou du pilote.

Quand les preuves navigateur de P0 sont consignées, passer à P1 : produire deux maquettes hautes fidélités comparables du même centre de commandement (clair premium et sombre premium), en utilisant uniquement des données réellement disponibles ou explicitement fictives et étiquetées.
