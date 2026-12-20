# Remises et ristournes – prototype V1

Prototype de la version 1 décrite dans le cahier des charges « Gestion des remises et ristournes » (pharmacies d'Algérie).

## Lancer l'application

```bash
cd pharma-remises
python3 -m http.server 8090 --bind 127.0.0.1
```

Puis ouvrir http://127.0.0.1:8090/index.html

## Opérations, instance et annuaire des délégués

- **Ajouter une opération** : offre (commande, remise, situation, facture, délégué, date prévue, reçue) ou convention (même champs, plus une périodicité de 1 à 12 mois et un objectif de commande). L'avancement d'une convention est calculé à partir des achats du laboratoire sur la période.
- **Historique et analyse** : filtres par laboratoire, délégué et période ; montant attendu, reçu et écart.
- **Instance** : orange = remise attendue non reçue ; rouge = facture non envoyée.
- **Annuaire délégués** : nom, téléphone, laboratoire. Import depuis les contacts sur Android (Chrome) uniquement.
- La facture jointe est stockée dans le navigateur, limitée à 1 Mo par fichier.

## Nomenclature nationale

`data/nomenclature.json` contient les 5 425 médicaments de la nomenclature officielle au 31 août 2026 (feuille « Nomenclature Aout 2026 ») et les 537 laboratoires détenteurs. Les feuilles « Non Renouvelés » et « Retraits » ne sont pas incluses (produits non commercialisés).

- Labels : « Labo › Importer les 537 laboratoires » sur la page Laboratoires.
- Achats : la saisie du médicament propose les références, filtrées sur le laboratoire choisi. Le code de nomenclature, la DCI et le libellé sont enregistrés avec l'achat.

Le fichier JSON a été extrait du classeur Excel ; il doit être régénéré si la nomenclature change.

## Tests du moteur de calcul

```bash
npm test
```

Le moteur (`js/calc.js`) ne dépend pas du navigateur : il applique les formules de la section 4 du cahier (remise sur facture, bonus par tranches, ristourne au seuil, périodes, versions de grille, arrondi à 0,01 DA).

## Contenu

- `js/calc.js` : calculs purs, testés (`test/calc.test.mjs`).
- `js/app.js` : interface, stockage local, rôles, journal d'audit, exports, sauvegarde.
- `index.html`, `css/styles.css` : interface en français.
- `sw.js`, `manifest.webmanifest` : mise en cache pour l'usage hors connexion.

## Ce que le prototype fait

- Laboratoires avec versions de conditions datées (une modification ne réécrit pas le passé).
- Achats, remises reçues, suppressions journalisées.
- Tableau de bord par laboratoire : achats HT, remise, bonus, ristourne, total dû, reçu, écart, statut.
- Imports CSV (laboratoires, médicaments), exports CSV compatibles Excel, sauvegarde et restauration JSON.
- Rôles Titulaire / Adjoint / Comptable (sélecteur d'utilisateur, sans authentification).

## Ce que le prototype ne fait pas encore

- Pas de serveur ni de synchronisation réelle : « Marquer comme synchronisé » vide seulement la file locale.
- Pas d'authentification ni de chiffrement des données.
- Pas de modification d'un enregistrement existant (seulement création et suppression).
- Pas de figement des périodes closes ni de résolution de conflits.
- Import Excel non implémenté (CSV seulement).
- Interface en français uniquement.

## Points à valider (cahier, section 8)

- Règle de résolution des conflits de synchronisation.
- Avis juridique sur la loi 18-07 avant mise en production.
- Hypothèses retenues dans le moteur de calcul : voir le message de synthèse.
