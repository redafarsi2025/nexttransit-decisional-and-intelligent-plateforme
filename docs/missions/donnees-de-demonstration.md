# Données de démonstration

Demande du porteur, 23/12/2026 : « il nous faut des données de démonstration à ajouter pour proposer à nos clients de voir les écrans en fonctionnement ».

## Ce que c'est

Trois clients fictifs, à côté de ceux de la base du poste, chacun avec six mois d'activité jusqu'à la veille du chargement :

- « DÉMO Transport (données fictives) », « DÉMO Logistique (données fictives) » et « DÉMO BTPH (données fictives) » ;
- sept comptes chacun, d'adresse `<fonction>@<transport|logistique|btph>.demo.invalid` : `admin`, `direction`, `finances`, `parc`, `atelier`, `technicien`, `conducteur` (en arabe) ;
- ses clients, fournisseurs, contrats ou chantiers, auxquels les dépenses se rattachent ;
- dix équipements actifs ou sortis, un brouillon, un relevé par semaine, les pleins, les salaires, les loyers et les réparations.

Tout est inventé et le dit : nom du client, des personnes, des sites, des fournisseurs, des fichiers, et code de chaque équipement (`DEMO-TR-03`), que presque chaque écran affiche. Aucune marque réelle, aucun nom de personne (loi 18-07). Le domaine `.invalid` n'existe pas : aucun e-mail ne peut partir vers quelqu'un. Les montants sont des exemples, calés sur les prix algériens de décembre 2026 (voir « Montants et sources »).

## Sur le poste

Docker lancé, après avoir récupéré `main` :

```powershell
pnpm install
pnpm build
pnpm db:migrate
pnpm demo:load
```

| Commande | Effet |
|---|---|
| `pnpm demo:load` | Ajoute les trois clients fictifs, puis affiche les comptes et leur mot de passe. Moins d'une minute |
| `pnpm demo:reset` | Les remet à neuf, datés du jour. **À lancer avant chaque rendez-vous** |
| `pnpm demo:remove` | Les retire, sans toucher aux autres clients |

Le mot de passe commun est tiré au hasard sur le poste, gardé dans `.env` (`DEMO_PASSWORD`, modifiable) et recopié avec les comptes dans `comptes-demo.txt`. Ces deux fichiers sont ignorés par Git. `admin` demande en plus un second facteur, dont la clé et les codes sont dans ce fichier ; les autres comptes entrent avec le mot de passe seul.

Un compte n'a qu'un client : pour changer de secteur, se déconnecter et prendre le compte de l'autre secteur.

## Ce qui se montre

Chaque compte arrive sur son **Accueil** : la question de son métier, puis ce qui attend un geste de lui. Commencer par `parc`, puis `atelier`, et ouvrir un nombre pour montrer que la liste dit la même chose.

| Compte | À montrer |
|---|---|
| `direction` | **À montrer en premier** : Alertes, « À l'arrêt mais utilisé ». Un véhicule réparé attend la signature de l'atelier ; il est encore déclaré à l'arrêt, et il a pris du gasoil et roulé. Ouvrir le plein cité, puis « Règles et délais » : la marge vient du client. Registre des exceptions : une réparation payée sans ordre de travail. **Décisions, dossier n° 6 : le prix de chaque choix.** Réparer, attendre dix jours, remplacer ou ne rien faire, côte à côte, avec les jours d'arrêt en dinars : attendre coûte dix journées de plus. Le dossier n° 4 montre un équipement qui roulait : risque de panne « non chiffré » ; le n° 7 porte sur un contrat. **« Suivi des décisions »** : trois décisions déjà jugées, confirmée (n° 2), non confirmée (n° 3, la même panne est revenue) et non mesurable (n° 1, un contrat), chacune avec sa leçon ; une action oubliée au dossier n° 4. « Coût prévu et coût réel » : la réparation du dossier n° 3, ligne par ligne. « Plafonds » : 200 000 DA pour le responsable de parc. Contrats : la dernière fiche attend sa confirmation, face au document signé. Dépenses : coût au kilomètre ou à l'heure, un équipement qui consomme un quart de plus. **« Carburant »** (saisir des dates sur six mois) : ce même équipement dépasse son attendu un peu à chaque plein, un autre a un plein plus grand que son réservoir, un dernier attend ses réglages. Indicateurs : ouvrir un chiffre sur ses lignes, ou le chiffre figé cité par les dossiers n° 6 et n° 7. Disponibilité. Alertes : un constat vérifié par la direction, « Règles et délais » |
| `parc` | L'alerte « À l'arrêt mais utilisé », dont il répond : « Préparer la décision » propose les causes possibles et les actions. Dossier n° 6 : ce que son plafond lui permet de décider, et ce qu'il refuse. Parc, relevés (un relevé impossible en quarantaine), équipement sorti, brouillon. Import : `depenses-a-controler-demo.csv` attend, avec une dépense écrite deux fois, un prix au litre anormal, une dépense sur un équipement sorti et une ligne bloquante. **Documents** : un expiré, un bientôt, un absent et une date à retrouver, chacun avec son mot. **Affectations** : un équipement est en route depuis hier ; « Confirmer l'arrivée » le change de site en direct. Sur la fiche de l'équipement qui a changé de conducteur, « Qui l'avait à une date ? » donne deux réponses |
| `atelier` | **Inspections** : une mesure prise à la main atteint la limite de l'entreprise (tracteur `DEMO-TR-04`, porteur frigorifique `DEMO-PF-02`, chargeuse `DEMO-CG-01`), et personne ne l'a encore signalée. Ouvrir l'équipement, « Signaler une anomalie » : le texte et le système sont déjà remplis. D'autres mesures approchent de la limite, sont à refaire, ou n'ont aucune limite et restent sans jugement. Une faute de frappe a été écartée avec son motif. « Points de mesure et limites » : un tracteur a ses propres limites. **Entretiens** : le même jour, un entretien en retard, dû, bientôt dû, à venir et à compléter, en kilomètres pour un véhicule, en heures pour un engin. Ouvrir « Détail du calcul », puis la fiche d'un équipement : déclarer le dernier entretien inconnu en direct, grouper deux entretiens en un seul ordre. « Plans d'entretien » : les intervalles viennent de l'entreprise. Une anomalie signalée en arabe à trier, dont le système touché se choisit en direct, un ordre de travail à signer (n° 8) : une fois signé, l'arrêt est fini et, au passage suivant du moteur (cinq minutes, worker lancé), l'alerte dit que le fait a cessé. Les mêmes jours d'arrêt, sans l'argent |
| `finances` | **Alertes, le geste à montrer en premier** : un contrat ouvert après sa date de fin et le client qui conteste, rapprochés ; « Préparer la décision » ouvre un dossier prérempli. À faire en direct : le dossier ouvert reste jusqu'au prochain `pnpm demo:reset`. Registre des exceptions : le contrat, l'import bloqué. Jours d'arrêt : à quelle étape ils partent et leur coût en dinars ; coût d'une journée réglé par classe, et un coût propre à l'équipement qui tombe toujours en panne. Au BTPH, les compacteurs restent « en attente de réglage ». Dépenses de toute l'entreprise, réglages. Contrats : fiches, dépenses rattachées, un code sans fiche (`DEMO-CT-SANS-FICHE`) à créer |
| `conducteur` | Les mêmes écrans en arabe, de droite à gauche |

Au début d'un mois, « Mois en cours » est presque vide : choisir « Mois dernier ». Pour les jours d'arrêt et la disponibilité, saisir plutôt des dates qui couvrent les six mois : une panne n'arrive pas tous les mois.

## Ce qui protège les vrais clients

- `demo:load` ne crée que des clients neufs ; aucun client existant n'est lu ni modifié. L'essai compare chaque ligne de chaque table avant et après.
- La commande refuse si `NODE_ENV` vaut `production`, ou si le site ou une seule connexion à la base ne désigne pas le poste. Seule exception : le site d'un serveur déclaré d'essai (`TRIAL_SITE_ORIGIN`, posé par `infra/trial/install.sh`), dont la base doit rester sur la même machine. Rien dans l'application ne l'appelle. Limite : un tunnel ouvert sur ce poste vers une base distante ne se voit pas ; il faudrait aussi le mot de passe du superutilisateur de cette base dans `.env`.
- `demo:remove` ne reconnaît un client de démonstration qu'à son nom exact **et** à son fondateur fictif, que personne n'a invité. Il refuse tout si un compte de démonstration appartient aussi à un autre client.
- Un chargement interrompu par une erreur se retire seul. Coupé net (fenêtre fermée), il se nettoie par `pnpm demo:reset`.

## Comment

`tools/demo/` passe par l'API réelle, avec le compte de la bonne personne : aucune règle n'est contournée. Ensuite, les heures d'enregistrement de ce seul client sont reculées en superutilisateur, sinon six mois d'histoire sembleraient saisis à la même minute. Le journal d'audit, le journal des événements et les comptes gardent la vraie heure. Aucune migration, aucun contrat changé, aucune dépendance ajoutée.

**Ajouter un écran à la démonstration** (chaque mission qui apporte un écran) : un fichier dans `tools/demo/chapters/`, ajouté à `chapters/index.ts`. Un chapitre rend des histoires ; chaque `yield [jours, heure]` date les gestes qui le suivent. Les valeurs propres à un secteur vont dans `sectors.ts`. Compléter l'essai `tests/isolation/demo.test.ts` (« chaque écran montre des faits »). Si une mission ajoute un schéma dont les heures se voient à l'écran, l'ajouter à `datedSchemas` (`session.ts`).

Clients, fournisseurs, contrats et chantiers (3.24) : `chapters/contracts.ts`. Coût des jours d'arrêt (3.1) : `chapters/downtime.ts`. De la décision au résultat (3.35) : `chapters/follow-up.ts` ; les jours de revue et d'échéance s'y comptent depuis la décision. Alertes (3.25) : `chapters/alerts.ts` ; le deuxième contrat de chaque secteur est fini depuis douze jours. Le moteur passe pendant le chargement, sans attendre le worker. Selon le jour, un site sous la cible de disponibilité le mois dernier s'y ajoute.

**Contrôle séparé, 23/12/2026 :** aucun point bloquant, trois importants et quatre mineurs, tous corrigés. L'histoire se charge et reste dans l'ordre pour les sept jours de la semaine (essai).

## Défaut trouvé au passage

L'écran « Dépenses » répondait « Cette valeur n'est pas acceptée » dès qu'un client avait quelques centaines de dépenses : PostgreSQL lisait un mois (`2026-12`) comme un identifiant avant d'écarter la ligne. Corrigé dans `modules/assets/src/expense-costs.ts`. L'essai de la démonstration échoue si l'on remet l'ancienne requête.

## Montants et sources

Demande du porteur, 23/12/2026 : « Revérifier les montants, il faut que ce soit réaliste ». Prix relevés le 23/12/2026, en dinars, toutes taxes comprises. « Estimation » : aucune source algérienne publique trouvée ; à confirmer par Akram. D'un mois à l'autre, les dépenses qui reviennent varient de plus ou moins 3 %.

| Poste | Montant retenu | Source |
|---|---|---|
| Gasoil | 31 DA le litre | [Prix officiel depuis le 01/01/2026](https://observalgerie.com/2026/01/03/economie/hausse-surprise-des-prix-du-carburant-en-algerie-le-ministere-sexplique/) |
| Pneu de tracteur | 92 000 DA ; quatre pneus montés, 374 000 DA | [Tarif Naftal, janvier 2026](https://maghrebemergent.news/fr/pneus-continental-chez-naftal-comment-les-acheter-et-a-quel-prix/) ; montage estimé |
| Pneu de porteur frigorifique, de camion benne | 71 650 DA, 143 500 DA | Même tarif |
| Pneu d'utilitaire | 26 000 DA ; deux pneus et le réglage du train, 58 000 DA | Estimation, d'après [les pneus de tourisme de 16 pouces, 18 000 à 27 000 DA](https://just-infodz.com/combien-coute-le-pneu-continental-de-naftal-pour-les-vehicules-touristiques-les-prix-devoiles/) |
| Huile moteur | 830 DA le litre en bidon, 795 DA en fût | [Tarif public d'un distributeur, décembre 2026](https://dz.totalenergies.com/fr/lubrifiants/tarif-public-0) |
| Loyers | 345 000 DA par mois (transport), 1 100 000 (logistique), 220 000 (BTPH) | [Annonces d'octobre 2026](https://darjadida.com/annonces/immobilier?q=location+hangar) : 300 à 780 DA le m² par mois. Surfaces estimées : 450 m² près d'Alger et une cour à Oran, 1 300 m² à Blida et 800 m² à Sétif, 500 m² à Boumerdès |
| Contrôle technique d'un camion | 3 600 DA | Calcul : [visite d'un camion à 2 504 DA et d'un utilitaire à 1 253 DA avant taxes](https://zoomalgerie.com/controle-technique-algerie-vehicule-importe-tarifs-procedure/) ; l'utilitaire [paie 1 803 DA en tout](https://www.algerie360.com/controle-technique-algerie-delais-tarifs-enacta/), soit 1,44 fois plus |
| Amende de surcharge, de 10 à 20 % | 8 000 DA | [Loi n° 26-09 du 12/05/2026](https://www.algerie360.com/camions-surcharge-amende-code-route/) |
| Salaires, cotisations comprises | 1 620 000 DA par mois pour 18 personnes, 1 980 000 pour 30, 2 480 000 pour 34 | [Cotisations et impôt](https://zoomalgerie.com/calcul-salaire-net-algerie/) ; ouvrier du bâtiment, 25 000 à 45 000 DA net, d'après [ce relevé de 2026](https://zoomalgerie.com/travailler-algerie-opportunites-salaires/). Chauffeur de poids lourd à 55 000 DA net et conducteur d'engin à 50 000, effectifs et salaires des autres postes : estimation |
| Turbocompresseur | 285 000 DA | Estimation : [820 à 1 295 € en Europe](https://www.truck1-dz.com/pieces-de-rechange/turbocompresseurs/scania), plus droits et marge |
| Pompe hydraulique de pelle | 640 000 DA | Estimation : [3 000 € hors taxes en Europe](https://machineryline.pk/-/sale/hydraulic-pumps/excavator/Kawasaki/K3V112DTP1KMR-YTOK-H--26060813362547559200), plus droits et marge |
| Tracteur neuf, porteur frigorifique neuf | 13 500 000 DA, 12 500 000 DA | Estimation : [40 000 à 63 000 $ au départ de Chine](https://fr.accio.com/business/shacman-alg%C3%A9rie) plus droits et taxes ; [camion de 8 tonnes assemblé en Algérie, 5 800 000 DA](https://www.algerie360.com/avec-livraison-immediate-tirsam-devoile-le-prix-de-son-nouveau-camion-de-8-tonnes/), sans caisse ni groupe froid |
| Pelle de 22 tonnes neuve | 22 000 000 DA | Estimation |
| Reprise de l'ancien équipement | 2 700 000 DA (tracteur), 2 500 000 (porteur frigorifique), 5 500 000 (pelle) | Estimation, sans source trouvée : un cinquième à un quart du prix neuf |
| Compresseur de groupe froid, train de roulement, main-d'œuvre d'atelier | 410 000 DA, 480 000 DA, 48 000 à 95 000 DA | Estimation |
| Assurance | 15 000 à 95 000 DA par an et par équipement | Estimation : aucun tarif public pour les poids lourds |
| Sous-traitance, par mois | 390 000 DA (transport), 310 000 (logistique), 720 000 (BTPH) | Estimation |
| Pièces du mois | 350 000 DA, 200 000, 360 000 | Estimation |
| Frais généraux, par mois | 420 000 DA, 260 000, 320 000 | Estimation |
| Contrats | 33, 20,5 et 11,6 millions de DA (transport), 26, 11,6 et 22 millions (logistique), 48 et 27 millions (BTPH) | Estimation : montants convenus pour toute la durée, calculés pour couvrir les dépenses du parc fictif avec 12 à 25 % de plus. Transport : 70 à 97 DA par kilomètre |
| Contrôle périodique d'un compacteur | 12 000 DA | Estimation |
| Petites dépenses du dernier jour et du fichier à contrôler | 9 500 à 61 800 DA | Estimation. Le plein à 1,6 fois le prix du litre est faux exprès |
| Coût d'une journée d'arrêt | Tracteur 26 000 DA, porteur 12 000, porteur frigorifique 18 000, utilitaire 7 000, chariot 6 000, pelle 30 000, chargeuse 24 000, camion benne 20 000, groupe électrogène 8 000. L'équipement qui tombe toujours en panne : 34 000, 26 000 et 42 000 DA | Estimation, sans source algérienne trouvée. Porteur et utilitaire : la recette perdue à 61 DA par kilomètre (grille ci-dessous), moins le gasoil non brûlé, arrondie. Davantage pour un tracteur, dont la semi-remorque porte plus, pour un porteur frigorifique, qu'il faut remplacer par un autre camion froid, et pour une benne, dont l'arrêt fait attendre la pelle. Engins : supposé proche du prix d'un engin de remplacement |

**Cohérence.** Six mois de dépenses donnent environ 4,6 millions de dinars par mois pour le transport (69 DA par kilomètre roulé, toutes dépenses comprises), 4,4 pour la logistique et 5,3 pour le BTPH, avec dix équipements chacun. Une [grille de prix de vente non datée](https://seltygo.com/le-prix-du-transport-en-algerie/) donne 22 000 DA pour 359 km en camion de 10 tonnes, soit 61 DA par kilomètre : même ordre de grandeur. Le parc fictif roule surtout avec des semi-remorques, qui portent plus et se vendent plus cher ; la démonstration ne montre aucune recette, seulement le montant convenu des contrats. La consommation des bennes (42 à 44 litres aux 100 km) suit [une référence française](https://cnr.fr/download/file/publications/R%C3%A9f%C3%A9rentiel%20Benne%20TP%2040%20T%20d%C3%A9c%202021%20-%20derni%C3%A8re%20actualisation%20publi%C3%A9e.pdf) de 42,7 litres ; les autres consommations sont des estimations.

**Ce qui n'allait pas.** Les pneus étaient trop bon marché et n'étaient achetés qu'une fois en six mois. La plupart des compteurs étaient environ deux fois trop bas pour l'âge des véhicules et leur usage de chaque jour. Des pleins dépassaient le réservoir. Loyers et salaires étaient trop bas, la pelle neuve trop chère.

`tests/demo-amounts.test.ts` garde ces ordres de grandeur : prix du litre, d'un pneu et de l'huile, salaires par personne, loyers, réparations, assurance, compteur selon l'âge, plein dans le réservoir, part de chaque poste, contrats rapportés aux dépenses. Quand un prix officiel change, le changer dans `sectors.ts` ou `chapters/expenses.ts`, et ici.

**Contrôle séparé des montants, 23/12/2026 :** aucun point bloquant, trois importants et huit mineurs, tous corrigés. Le contrôle n'a pas ouvert les pages web citées.

**Contrôle séparé du coût des jours d'arrêt, 23/12/2026 :** aucun point bloquant, trois petits points, corrigés.

**Réglages des règles croisées (3.23).** Marge à l'arrêt : 20 km ou 1 heure. Sans plein : 2 000 km ou 120 heures. Réparation sans ordre : à partir de 30 000 DA, à 7 jours près. Ce sont des exemples choisis pour la démonstration, à confirmer par Akram ; le produit n'en propose aucun. Le plein à l'arrêt vaut 40 % du réservoir au prix officiel du litre, la réparation sans ordre le montant de main-d'œuvre du secteur.

**Entretiens préventifs (3.5).** `chapters/services.ts`. Intervalles, préavis et tolérances de `sectors.ts` : estimations, à confirmer par Akram ; par exemple 40 000 km pour un tracteur, 500 heures pour une pelle. Usage moyen mesuré sur 60 jours : un exemple de réglage. Au BTPH, les compacteurs n'ont aucun plan exprès : l'écran compte l'actif que rien ne suit. Le produit ne propose aucune de ces valeurs.

**Inspections mesurées (3.6).** `chapters/inspections.ts`, une tournée tous les quinze jours. Points, limites, seuils d'alerte, durées et mesures de `sectors.ts` : exemples inventés pour la démonstration, à confirmer par Akram ; par exemple une garniture de frein à 4 mm. Ce ne sont pas des limites de constructeur. Le produit n'en propose aucune.

**Gasoil (3.4).** `chapters/fuel.ts`. Contenance et consommation attendue de `sectors.ts` ; 10 % d'écart admis et une limite d'un demi-réservoir : exemples de réglage, à confirmer par Akram. Le plein plus grand que le réservoir (un dixième de plus) est faux exprès. Le produit ne propose aucune de ces valeurs.

**Alertes de limite (3.22).** `chapters/limits.ts`, après les contradictions. La direction active les règles des points qu'elle mesure ; les limites viennent des chapitres des inspections et du gasoil. Changer une mesure ou un plein de `sectors.ts` change donc les alertes montrées.

**Documents et affectations (3.7).** `chapters/documents.ts` et `chapters/custody.ts`. Préavis de 30 jours : un exemple de réglage, à confirmer par Akram. Numéros, organismes et dates inventés. Un contrôle technique expiré, une vignette qui finit bientôt, une assurance jamais enregistrée et une autre sans date de fin sont exprès. Les conducteurs se nomment « Conducteur démo 1 (fictif) » ; la référence de la formalité est fictive et le dit : elle ne remplace aucune déclaration réelle. Le produit ne propose aucune de ces valeurs.

**Pièces jointes (3.36).** `chapters/attachments.ts`, et des gestes dans `workshop.ts`, `decisions.ts` et `follow-up.ts`. Les fichiers sont fabriqués par `tools/demo/files.ts`, marqués DEMO : une facture, un contrat signé, un devis, un relevé signé et deux photos. `pnpm demo:load` attend l'antivirus jusqu'à trois minutes ; s'il ne répond pas, ou si ses signatures ont plus de 7 jours, la démonstration se charge sans fichiers et le dit. `pnpm demo:remove` retire aussi les fichiers du stockage.

**Positions GPS (3.44).** `chapters/positions.ts` et `routes.ts`. Un véhicule vient de finir un trajet, avec un trou ; un boîtier s'est tu ce matin ; un autre a changé d'équipement ; un dernier attend d'être posé devant le client. Tout porte la marque « essai ». Les positions s'arrêtent à l'heure du chargement : le signal devient ancien après cinq minutes, ce qui est exact. Pour un véhicule qui bouge en direct : `infra/gps/README.md`. Un boîtier réel se réattribue après `demo:reset`.

**Carte (3.40).** `chapters/map.ts`. Les sites sont fictifs, posés sur des villes réelles ; leurs positions, dans `sectors.ts`, sont approchées et ne désignent aucune entreprise. Au BTPH, le « Parc matériel Boumerdès » n'est pas placé exprès : il attend dans « À placer », pour montrer le geste.

**Plafond.** Les 200 000 DA du responsable de parc sont un exemple de réglage : le produit n'en propose aucun.

**Cible.** La direction fictive vise 95 % de disponibilité : un exemple de réglage, confirmé par le porteur le 23/12/2026. Le produit ne propose aucune cible.

## À confirmer

- **Akram :** les textes, et les montants, intervalles d'entretien et limites de mesure marqués « estimation » ci-dessus, sont-ils crédibles pour un transporteur, un logisticien et une entreprise de travaux publics ?
- **Relecteur arabe (O-35) :** les trois anomalies en arabe de `sectors.ts`.
