# Paramètres plateforme et journal d'audit

« Paramètres plateforme » regroupe ce qui s'applique à toutes les boutiques : validation des produits, maintenance, documents légaux, application Meta, fournisseurs techniques, limites et valeurs par défaut. Chaque modification crée une version et passe par le journal. Le « Journal d'audit » garde la trace de toutes les actions sensibles, de l'équipe comme des marchands. Tous les rôles consultent ces pages. Seul le **Super admin** modifie les paramètres. Le journal d'audit ne se modifie pas : son export est réservé au **Super admin** et à la **Finance**.

## Où le trouver

- « Paramètres plateforme » dans le menu. En haut de la page, « Historique » liste les versions des paramètres et « Enregistrer » sauvegarde les changements.
- « Journal d'audit » dans le menu. Chaque fiche de boutique a aussi un onglet « Audit » (chapitre 3).

## Enregistrer une modification

Les blocs « Validation des produits », « Documents légaux » (contacts) et « Limites & valeurs par défaut » s'enregistrent ensemble :

1. Faites vos changements dans un ou plusieurs de ces blocs.
2. Cliquez « Enregistrer » en haut de la page.
3. Dans « Enregistrer les paramètres », saisissez la raison (10 caractères au moins), puis « Enregistrer ».

« Historique » montre ensuite chaque version : paramètre, auteur, raison et valeur. Les autres blocs (maintenance, Meta, fournisseurs) s'enregistrent depuis leur propre fenêtre.

## Validation des produits

L'interrupteur « Valider manuellement tous les produits » est activé par défaut : aucun produit n'est validé automatiquement, et chaque nouveau produit attend la décision d'un modérateur (chapitre 6). Un produit déjà validé se modifie sans nouvelle validation. Désactivé, les produits sans alerte des boutiques « STANDARD » ou « DE CONFIANCE », hors catégories sensibles, sont validés automatiquement. Ce réglage s'enregistre avec « Enregistrer » et une raison.

## Maintenance et bandeau d'incident

1. Activez « Maintenance activée », ou cliquez le bloc « MODE MAINTENANCE ».
2. Dans « Mode maintenance », choisissez « Quand » : « Immédiatement » ou « Programmer une fenêtre » (début et fin prévue, à l'heure d'Algérie).
3. Choisissez le « PÉRIMÈTRE » et rédigez le « TEXTE DU BANDEAU » en français, arabe et anglais.
4. Indiquez la raison et enregistrez. Pour arrêter la maintenance, désactivez l'interrupteur.

Le bloc « BANDEAU D'INCIDENT » ouvre « Bandeau d'incident » : un texte en trois langues et la case « Visible ». Ce bandeau peut aussi être activé en déclarant un incident (chapitre 2).

## Documents légaux

Le tableau « Documents légaux (versionnés) » montre pour chaque document la « VERSION » en vigueur, la date de publication et le taux d'« ACCEPTATION » (par exemple « 96 % · 12 en attente »). « Gérer dans Contenu (CMS) » ouvre les textes (chapitre 8). Ce bloc contient aussi les contacts légaux : l'adresse de la page publique de suppression de compte et l'« E-MAIL DPO / CONTACT ».

## Application Meta

Djaber utilise une seule application Meta pour toutes les boutiques. Le bloc « Application Meta (Facebook / Instagram) » montre :

- le tableau des permissions Meta, avec leur « STATUT » (« APPROUVÉE », « EN REVUE · … J », « NON DEMANDÉE », « REFUSÉE ») et la « FONCTION DÉPENDANTE » ;
- l'« APP ID », le « SECRET » (jamais réaffiché, seulement remplaçable), l'état du « WEBHOOK » et le « MODE », avec le nombre de pages Instagram en attente d'approbation.

Quand Meta rend une décision sur une permission, reportez-la avec « Changer le statut ». Dès qu'une permission est approuvée, les pages Instagram en attente sont activées.

> Changer l'identifiant ou le secret de l'application Meta touche toutes les boutiques en même temps. Ne le faites qu'en accord avec l'équipe technique.

## Fournisseurs techniques

Le tableau « Fournisseurs techniques » liste les services externes de la plateforme : paiement (« Chargily Pay (CIB / Edahabia) »), e-mail, SMS, Google (pour Google Sheets) et les comptes de test des transporteurs (ZR Express, EcoTrack, Yalidine). La colonne « SANTÉ » vaut « OK », « ATTENTION », « ERREUR » ou « DÉSACTIVÉ », avec un avertissement quand c'est utile (par exemple un solde SMS bas).

- « Tester » vérifie la connexion : « OK · … MS », « REJETÉE » ou « INJOIGNABLE ».
- « Configurer » change les paramètres du compte. La clé n'est jamais réaffichée.

Les comptes de transporteurs de ce tableau servent uniquement aux tests de la plateforme. Chaque boutique connecte ses propres comptes de transporteur.

## Limites et valeurs par défaut

| Réglage | Valeur d'origine | Effet |
|---|---|---|
| « ESSAI (JOURS) » | 14 | Durée de l'essai d'une nouvelle boutique |
| « CRÉDITS ESSAI » | 300 | Crédits donnés à une nouvelle boutique pour son essai |
| « SUPPRESSION (JOURS) » | 30 | Délai avant la suppression d'une boutique ou d'un compte |
| « FENÊTRE IMPERSONATION (MIN) » | 30 | Durée d'une connexion en lecture seule à une boutique |
| « API : REQ / MIN / CLÉ » | 600 | Affiché pour information |
| « WEBHOOKS : TENTATIVES / 24 H » | 6 | Affiché pour information |

Chaque champ indique les valeurs autorisées (« Entre … et … »).

## Consulter le journal d'audit

1. Ouvrez « Journal d'audit ». Par défaut, la page montre les 7 derniers jours.
2. Filtrez par « Acteur », « Action », « Type de cible », « Espace », « Période » (24 h, 7 j, 30 j, 90 j) et « Impersonation » (« Uniquement les sessions d'impersonation » ou « Exclure l'impersonation »). Vous pouvez aussi chercher par « Acteur, cible, raison, IP… ».
3. Lisez les colonnes : « Quand », « Acteur » (avec son rôle, ou « Système » pour une action automatique), « Action » (un nom technique, en couleur : rouge pour les actions sensibles, vert pour l'argent, orange pour les changements), « Cible », « Raison » et « Contexte » (adresse IP, web ou automatique).
4. Cliquez une ligne pour voir le détail : la raison et la différence « Avant » / « Après ». Pour une action faite pendant une connexion en lecture seule, « Voir toutes les actions de cette session d'impersonation » liste la session complète.

## Exporter le journal

1. Filtrez le journal sur ce que vous voulez exporter.
2. Cliquez « Exporter (CSV signé) » (Super admin, Finance).
3. Choisissez le format : « CSV signé (SHA-256 dans l'en-tête) » ou « JSON », puis « Exporter ».
4. L'export tourne en arrière-plan. Un lien de téléchargement valable 24 heures s'affiche à la fin.

## Règles de fonctionnement

- Les secrets (clés, mots de passe, jetons) ne sont jamais réaffichés, ni écrits en clair dans le journal.
- Pendant une maintenance, l'application passe en lecture seule pour les marchands, avec le bandeau : toute écriture est refusée. Les messages reçus de Meta sont mis en file, pas perdus, et traités à la fin de la maintenance. Prévenez les marchands à l'avance avec une annonce (chapitre 8).
- Une nouvelle durée ou un nouveau nombre de crédits d'essai vaut pour les boutiques créées ensuite. Les essais en cours ne changent pas.
- Le journal d'audit est en lecture seule : personne ne peut modifier ou effacer une entrée. Les entrées sont conservées 24 mois.
- Le journal contient les actions de l'équipe (avec leur raison) et les actions sensibles faites dans les boutiques (paiements, rôles, suppressions…).
- L'export du journal est lui-même journalisé. Le fichier CSV signé permet de prouver qu'il n'a pas été modifié.
- Les panneaux « Applications mobiles (Google Play · App Store) » et « Fonctions (feature flags) » ne pilotent aucune fonction livrée aujourd'hui : ne les modifiez pas.
- Les réglages « API : REQ / MIN / CLÉ » et « WEBHOOKS : TENTATIVES / 24 H » n'ont pas d'effet dans la version actuelle.

## Questions fréquentes

### Qui a modifié ce paramètre ?

Ouvrez « Historique » dans « Paramètres plateforme », ou filtrez le « Journal d'audit » sur l'action correspondante.

### Un marchand conteste une action de l'équipe

Filtrez le journal sur sa boutique (« Espace ») et la période : vous retrouvez qui a agi, quand, avec quelle raison et ce qui a changé.
