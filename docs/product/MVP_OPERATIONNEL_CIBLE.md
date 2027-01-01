# Cible produit et déploiement — MVP opérationnel NextTransit

**Statut : décision opérationnelle à intégrer au plan approuvé, sans le remplacer.**  
**Dépôt de référence :** `redafarsi2025/nexttransit-decisional-and-intelligent-plateforme`  
**Serveur unique de validation et de déploiement :** `https://nexttransit-decision.com/`

## 1. Décision et hiérarchie documentaire

NextTransit est construit et livré comme un **MVP opérationnel**, et non comme un serveur d'essai destiné seulement à montrer des écrans.

Le VPS déjà existant est l'unique serveur de déploiement et de validation en conditions réelles. Aucun second VPS ni serveur de staging séparé ne fait partie de la cible. Le dépôt GitHub officiel reste la source de vérité : développement sur branches, contrôles, revue, fusion, puis déploiement d'un commit identifié sur ce même VPS.

Ce document ne crée pas un deuxième plan et ne remplace aucune décision métier ou technique déjà approuvée. L'ordre, les dépendances et les critères restent ceux de :
- `docs/gate-0/PLAN_DE_DEVELOPPEMENT.md` — étapes 0 à 5 et feuille de route après MVP ;
- `docs/gate-0/09-version-pilote.md` — contenu exact de la première livraison pilote ;
- `docs/gate-0/10-tableau-des-missions.md` — état et ordre des 51 missions de l'étape 3 ;
- `docs/gate-0/11-dossier-de-decision.md` et `12-seuils-de-validation.md` — contrat décisionnel et seuils, ces derniers restant soumis aux validations indiquées ;
- `docs/gate-0/13-avant-donnees-reelles.md` — verrou préalable à toute donnée réelle ;
- `docs/HANDOFF.md` — état de réalisation et validations restant à consigner.

**Aucune mission supplémentaire n'est créée par cette décision.** Les travaux d'accès public, de démonstration publique et de transformation de la configuration d'installation sont rattachés aux sections et missions existantes ci-dessous. Toute nécessité d'ajouter une nouvelle mission devra être justifiée séparément, sans modifier silencieusement le périmètre approuvé.

## 2. Deux parcours depuis le site public

La page d'accueil doit proposer deux entrées clairement distinctes :

1. **Accéder à NextTransit** : inscription, vérification de l'adresse, création d'une organisation, connexion, récupération de compte, invitations et utilisation des fonctions métier autorisées.
2. **Consulter la démonstration** : accès sans création de compte, en lecture seule, avec données fictives clairement identifiées et scénarios des secteurs transport, logistique et BTPH.

La démonstration publique doit être un parcours de consultation distinct. Elle ne doit pas réutiliser un compte partagé dont les identifiants seraient visibles, ni exposer les données d'une organisation réelle, ni permettre d'écrire, d'importer, d'inviter, de modifier ou de supprimer. Les comptes `.demo.invalid` de la démonstration interne peuvent rester utiles aux essais et à la validation par rôle ; ils ne deviennent pas des identifiants publics.

Le dépôt contient déjà les jeux de trois tenants fictifs et les commandes `demo:load`, `demo:reset` et `demo:remove`. La fiche `docs/missions/donnees-de-demonstration.md` décrit ces scénarios et comptes. **L'existence d'une démonstration publique anonyme et read-only n'est pas encore établie** par les fichiers vérifiés : elle doit donc être construite et testée comme une façade publique dédiée, adossée aux données fictives, sans considérer le seul chargement des tenants comme suffisant.

Rattachement au plan existant : section « Démonstrations possibles » (vagues 1 à 5, dont la démonstration complète en fin de vague 5), étape 4 (assemblage des trois secteurs), jeux fictifs décrits dans `docs/missions/donnees-de-demonstration.md`, mission 3.29 (accueil par rôle), mission 3.46 (cadre/navigation), missions 3.47 à 3.49 (décisions, signaux, pilotage), puis 3.50 et 3.51 (fiche détaillée, actions, résultats et recherche). **Le parcours public anonyme et read-only est une exigence additionnelle demandée le 01/01/2027 : il n'est pas explicitement décrit dans le plan initial.** Il doit être spécifié comme extension de la démonstration existante, sans inventer un état de livraison et sans déplacer les missions déjà ordonnées.

## 3. Synchronisation avec le plan et missions non terminées

| Exigence opérationnelle | Référence du plan existant | Situation vérifiée dans les documents du dépôt | Suite à faire, sans nouvel axe parallèle |
|---|---|---|---|
| Inscription, connexion, récupération, invitations | Étape 1 ; missions 1.2, 1.3, 1.3b, 1.4 | Missions fusionnées dans `main`. Les pages signup/login existent. Le relais Caddy de `infra/trial/Caddyfile` répond encore 403 sur signup et recovery | Revalider les parcours web/API et leurs protections ; corriger la configuration du relais afin que les routes suivent l'état de préparation réel, pas une fermeture héritée du mode d'essai |
| Accueil public et redirection racine | Mission 3.46 ; exigence publique additionnelle du porteur | La page Next.js `apps/web/src/app/[locale]/page.tsx` existe et propose connexion et inscription. Mais `infra/trial/Caddyfile` redirige `/` vers `/fr/login` et les pages locales racine vers `/login` : l'accueil public est donc contourné | Faire servir l'accueil public depuis le domaine, dans les trois langues, avec les deux parcours attendus ; vérifier navigation, liens et états d'erreur avant le déploiement |
| Démonstration publique anonyme et read-only | Démonstrations possibles (vagues 1 à 5), étape 4, données de démonstration ; exigence additionnelle notée au tableau 10 | Trois tenants fictifs et chapitres de démonstration existent via `tools/demo/`. Les comptes sont des comptes internes par rôle et en `.demo.invalid`. Aucune route web anonyme ni API guest read-only n'a été identifiée. Les contrôleurs API utilisent actuellement une session et un acteur tenant | Concevoir un accès invité strictement limité au jeu fictif, et une façade API de lecture seule ; rejeter toute écriture, ne pas exposer les identifiants de comptes démo, et tester explicitement qu'un appel ne peut lire aucun tenant réel ni modifier le jeu fictif |
| Rôles configurés par organisation | Mission 3.45 ; tableau 10 | **À faire**, requise avant la version pilote | Développer la mission 3.45 dans son ordre approuvé ; tester SoD, absence d'élévation, maintien du dernier administrateur et isolation entre tenants |
| Accueil et navigation publique | Mission 3.46 ; étape 4 | 3.46 fusionnée, mais contrôles navigateur FR/AR/EN à 1360 px et 390 px et revue indépendante restent à consigner | Rejouer tous les liens sur le VPS ; faire apparaître les deux accès publics, y compris la démonstration read-only, et corriger tout lien menant à un refus |
| Décisions et dossier de décision | 2.5, 3.13, 3.35, 3.47 | 2.5 et missions 3.13/3.35 fusionnées ; 3.47 fusionnée, contrôles navigateur et revue indépendante restants | Valider le parcours signal → dossier → options → décision → action → résultat ; ne pas assimiler la vue démo à une décision réelle |
| Signaux et pilotage | 3.48, 3.49 | Fusionnées ; relectures navigateur FR/AR/EN, RTL/mobile et revue indépendante à terminer selon les fiches | Consigner les preuves exactes, vérifier les droits sur les montants et la concordance nombre/liste |
| GPS et distances | 3.40, 3.44, 3.39 | 3.40 fusionnée ; 3.44 Flespi et Traccar fusionnée, revue indépendante et validation Traccar 6.15.2 à consigner ; 3.39 **à faire**, essai de vingt trajets d'abord | Respecter l'ordre : 3.44 puis essai 3.39 ; aucun GPS réel chez un client sans les formalités et preuves de la liste 13. Le GPS n'est pas un prérequis du pilote |
| Version pilote engins | `09-version-pilote.md` ; missions 3.1 à 3.8, 3.12, 3.13, 3.29, 3.46 à 3.49, 3.45 | Plusieurs missions fusionnées ; 3.45 reste à faire et les validations de 3.46 à 3.49 restent à consigner | Finir la chaîne pilote étroite, puis étape 4 pour le secteur concerné et toutes les conditions de l'étape 5 avant données réelles |
| Version pilote transport/logistique | `09-version-pilote.md` ; chemin engins + 3.10 ; l'ordre carte 3.40/3.44/3.39 s'applique | 3.10 **à faire** ; 3.39 **à faire** ; 3.44 fusionnée avec validations restantes | Ne pas annoncer la prédiction pneus comme prête avant 3.10 et les validations de `12-seuils-de-validation.md`. Le volet engins n'attend pas la 3.10 |
| Fonctions livrées pendant le pilote | Tableau 10 : 3.50, 3.51, 3.43, 3.9, 3.20 (écrans absents), 3.11, 3.21, 3.22 (sept règles restantes), 3.23 seconde partie, 3.38 | Majoritairement **à faire** ou partielles selon le tableau 10 | Continuer ces travaux dans les vagues et dépendances prévues ; ne pas les requalifier en prérequis de départ lorsqu'ils sont marqués « Pendant » |
| Assemblage des secteurs | Étape 4 du plan | Pas encore établi comme validé dans la passation | Tester un compte neuf et les parcours bout en bout en FR/AR/EN pour transport, logistique et BTPH ; les différences doivent venir des packs, pas de forks de code |
| Droits des personnes et conformité | Étape 5 ; liste 13 §1 | Plusieurs obligations absentes ou partielles : demande d'accès/rectification/effacement/opposition, registres, DPO, formalités ANPDP, flux transfrontaliers, conservation et revue juridique | Fermer les cases bloquantes avec preuves et responsables ; aucune donnée personnelle réelle avant levée des verrous applicables |
| Journaux complets et suivi par client | Étape 5 ; liste 13 §2 et §4 | Le carnet prévu pour les opérations sur données personnelles est incomplet ; le journal de sécurité, les opérations d'e-mail, les demandes liées aux droits des personnes et les opérations de l'article 41 bis 3 ne sont pas tous tracés. Les logs API/worker ne portent pas de contexte tenant exploitable ; métriques de requêtes, erreurs, durée et stockage par tenant sont absentes | Livrer séparément les deux travaux déjà décrits : (a) journaux complets avec contrôle d'accès, durée de conservation et effacement conforme ; (b) observabilité par tenant sans nom ni donnée personnelle, quotas, alertes et limites de durée/charge |
| E-mails et événements sans perte | Étape 5 : « E-mails et événements sans perte » ; mission 1.3 | Nodemailer existe déjà et impose TLS pour un serveur distant. L'envoi réel n'est pas configuré/proouvé. L'API pousse les e-mails dans BullMQ après la transaction de base : une panne entre commit et enqueue peut perdre l'envoi. La file supprime les jobs après échec final. Le worker n'a pas encore de consommateur d'événement métier raccordé ; `events.dead_letter` n'est pas à elle seule une preuve de livraison. | Configurer un fournisseur réel autorisé ; écrire la demande d'e-mail dans la même transaction que l'action métier ; relancer et réconcilier e-mails et événements après panne, sans lien secret stocké en clair ; prouver absence de perte/doublon selon les essais du plan |
| Mise en route / fichiers | Étape 5 ; O-44 ; import 1.6 | CSV disponible ; import direct XLSX et rapport de préparation explicitement listés comme travaux non réalisés | Réaliser le lecteur XLSX approuvé et le rapport de préparation selon les critères de l'étape 5 |
| Sauvegarde, restauration, supervision, incidents, charge, contrôle sécurité | Étape 5 ; liste 13 §3 et §4 | Restauration chronométrée, supervision, procédure d'incident, tests de charge et contrôle de sécurité complet restent à prouver | Fermer chaque ligne avec un compte rendu ; restauration sans écraser la base active ni interrompre les services |
| Deuxième client | Étape 5 §5 | Test d'intrusion tiers, verrou S-08/registre dans le produit, console 3.18 et restauration par client sont prévus avant le deuxième client | Ne pas les déplacer silencieusement avant le pilote ni les oublier pour le deuxième client ; suivre la liste 13 |
| Après la première mise en service | Plan, section « Après la première mise en service » et feuille « après le MVP » | Explicitement hors du périmètre immédiat | GPS réel, algorithmes complets à partir de mesures réelles, API/connecteurs, modules complets finance/stocks/opérations et certifications restent soumis à leurs déclencheurs et à un accord séparé |

### Ordre de référence à préserver

Le plan approuvé indique comme ordre courant de l'étape 3 : 3.44 (partie Flespi déjà fusionnée, partie Traccar fusionnée), 3.46 à 3.49 (fusionnées avec validations restantes), 3.39 (essai mesuré d'abord), 3.45 (à faire), 3.50, 3.51, puis 3.10 (à faire pour transport/logistique). Les autres missions de l'étape 3 poursuivent les vagues prévues par le plan et le tableau 10.

Pour le premier pilote, `09-version-pilote.md` fait foi : le volet engins et le volet transport/logistique ne sont pas identiques ; 3.10 est nécessaire à la prédiction pneus du volet transport/logistique, pas au volet engins. Les 51 missions de l'étape 3 restent l'objectif de la plateforme complète, mais ne sont pas toutes exigées avant le démarrage du pilote.

## 4. Déploiement : une cible unique, sans réinitialisation

Le VPS actuel est à la fois le serveur de déploiement et l'environnement de validation en conditions réelles. La modification de la cible ne justifie pas une réinstallation à blanc, une suppression de volumes, une recréation des bases ou l'arrêt de services existants.

Les fichiers actuellement nommés `infra/trial` constituent une installation héritée : le README et `install.sh` disent explicitement « données fictives seulement », et le script vérifie le refus public de signup/recovery comme critère d'installation réussie. Cette configuration ne correspond donc pas à la cible opérationnelle. Son évolution devra être une migration contrôlée de configuration, de documentation et d'unités de service — pas un simple renommage de dossier.

Avant toute opération sur le VPS :
- identifier le commit réellement déployé et le comparer à la branche GitHub destinée à la livraison ;
- inventorier Caddy, services systemd, conteneurs, ports, réseaux, volumes, migrations et état des bases sans afficher de secrets ;
- sauvegarder et valider un plan de retour arrière ;
- préserver les services actuels, notamment PostgreSQL, Traccar, Valkey, workers et API/site ;
- déployer un commit contrôlé et vérifier la santé des services et les parcours concernés ;
- ne jamais exécuter une commande destructive de nettoyage, de réinitialisation ou de suppression de volume pour « repartir proprement ».

Un essai de restauration peut employer une base cible temporaire non servie sur le même hôte, afin de ne jamais écraser la base active ; cela ne crée pas un second VPS ni une seconde cible de déploiement.

## 5. Inscription publique : règle de sécurité et conformité

Le code du produit contient les pages signup/login et le socle d'authentification de l'étape 1. Cela ne suffit pas pour rendre l'inscription publique opérationnelle : le relais Caddy bloque actuellement signup et recovery, l'envoi SMTP réel n'est pas configuré et la reprise fiable des e-mails n'est pas prouvée.

Le blocage hérité doit être retiré seulement après validation des routes, limites de tentatives, jetons à usage unique, CSRF, second facteur requis, journalisation et tests d'abus. L'ouverture de l'inscription et le traitement d'adresses e-mail sont eux-mêmes des traitements de données personnelles. **L'ouverture publique à de vraies personnes reste donc soumise aux cases bloquantes de `13-avant-donnees-reelles.md`, notamment O-04 et aux validations juridiques/ANPDP applicables.**

Jusqu'à la levée de ces verrous, les parcours peuvent être développés et testés avec des identités et données fictives, sans prétendre que l'inscription publique réelle est ouverte. L'hébergement du SMTP, le lieu de traitement, les sauvegardes, les destinataires et les flux sortants doivent être vérifiés avant de confier des adresses réelles à un fournisseur.

## 6. E-mails et configuration réelle

L'autorisation de configurer le transport SMTP réel est donnée. Le code d'envoi existe déjà : `apps/workers/src/mail-sender.ts` utilise `nodemailer`, valide `MAIL_FROM` et exige TLS pour un serveur distant. Il ne faut donc pas réécrire ni réinstaller cet adaptateur sans défaut démontré. Il ne faut toutefois inventer ni fournisseur, ni serveur, ni adresse expéditeur, ni identifiants. `SMTP_URL=CONFIGURE` et `MAIL_FROM=CONFIGURE` ne constituent pas une configuration opérationnelle.

Le fournisseur sera choisi et configuré après vérification de son emplacement, de ses sous-traitants et des flux de données autorisés. Les secrets resteront dans l'environnement du VPS et ne seront jamais écrits dans Git, les logs ou les comptes rendus. Les tests couvriront vérification d'adresse, invitation, récupération, second facteur, erreurs du fournisseur et redémarrage du worker. Le code actuel ajoute les e-mails dans BullMQ après le changement en base ; la livraison atomique et la réconciliation des e-mails après panne restent un travail explicite de l'étape 5 (« E-mails et événements sans perte »), pas une capacité considérée comme acquise.

## 7. Conditions de déclaration « MVP opérationnel »

Distinguer les états suivants : **développé**, **fusionné**, **déployé**, **testé**, **revu indépendamment**, **validé en exploitation**. Un état ne permet pas de revendiquer le suivant.

La démonstration peut être déclarée opérationnelle uniquement après preuve du parcours public read-only, de la séparation des jeux fictifs, de l'absence d'écriture et de l'absence d'accès aux données réelles.

Le pilote ne peut être déclaré prêt qu'après les missions requises de `09-version-pilote.md`, l'étape 4 applicable, et la fermeture des cases bloquantes de l'étape 5 et du document 13. La plateforme MVP complète ne peut être déclarée assemblée qu'après les 51 missions et les validations d'étape 4 prévues dans le plan.

Ne jamais transformer une simulation en preuve terrain, ni une CI verte en certification, ni l'installation du site en preuve de fonctionnement métier.

## 8. Prochaine séquence de travail

1. **Conserver l'ordre approuvé de l'étape 3.** La prochaine mission est 3.39 : commencer par l'essai mesuré de vingt trajets connus. Poursuivre ensuite selon le plan et le tableau 10 : 3.45 ; 3.50 et 3.51 pendant le pilote ; 3.10 avant la prédiction pneus du volet transport/logistique. Ne pas avancer une mission devant ses dépendances.
2. **Fermer les validations déjà ouvertes** des missions fusionnées : revue indépendante et validation Traccar 6.15.2 pour 3.44 ; parcours navigateur FR/AR/EN, RTL/mobile et revue indépendante pour 3.46 à 3.49. Consigner les preuves dans les fiches et `HANDOFF.md`.
3. **Achever le périmètre requis du pilote** défini par `09-version-pilote.md`, sans imposer au volet engins la 3.10 ; livrer les éléments « Pendant » (dont 3.43, 3.9, 3.20, 3.11, 3.21, 3.22, 3.23 seconde partie, 3.38, 3.50 et 3.51) au rythme indiqué.
4. **Passer à l'étape 4** : compte neuf et parcours de bout en bout en français, arabe et anglais pour BTPH, transport et logistique ; appliquer les Country/Sector Packs, sans forks de code.
5. **Fermer l'étape 5 et le document 13 avant toute donnée réelle** : droits des personnes et formalités, suivi par client, journaux complets, e-mails/événements sans perte, import XLSX et rapport de préparation, contrôle de sécurité, sauvegarde/restauration, charge, supervision, incident, export et guide de démarrage. Les décisions ouvertes de Redha et du juriste ne sont pas devinées.
6. **Intégrer les deux parcours publics à leurs portes existantes** : la démonstration anonyme read-only est une exigence additionnelle liée aux données fictives et à l'assemblage de l'étape 4 ; l'inscription réelle et SMTP sont ouvertes seulement après validation des protections et des verrous applicables du document 13. La correction Caddy ne doit pas rendre accessibles des routes qui ne satisfont pas encore ces conditions.
7. **Déployer sur le VPS unique** depuis un commit identifié, après contrôles, revue indépendante et accord séparé de déploiement ; sauvegarder et vérifier le retour arrière. Aucun effacement de volume, réinitialisation de base ou arrêt non maîtrisé des services existants.

