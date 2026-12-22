# Tableau de bord et santé de la plateforme

Deux pages servent à surveiller Djaber au quotidien. « Vue d'ensemble » donne la santé commerciale (boutiques, revenus, consommation) et la liste des alertes. « Tâches & santé » montre le fonctionnement technique : files de tâches, échecs, messages reçus de Meta, incidents. Tous les rôles plateforme peuvent les consulter. Les actions sur les files et les incidents sont réservées au Super admin. Le Support peut aussi relancer une tâche en échec.

## Où le trouver

- « Vue d'ensemble » : premier élément du menu de la console, la page qui s'ouvre à la connexion.
- « Tâches & santé » : dans le menu, après « Journal d'audit ».

## Lire la vue d'ensemble

1. Choisissez la période avec le bouton en haut à droite : « 7 j », « 30 j » (par défaut) ou « 90 j ».
2. Lisez les cinq indicateurs :
  - « espaces actifs » : les boutiques actives, avec les nouvelles boutiques de la période et le nombre de boutiques suspendues ;
  - « DA MRR » : le revenu mensuel récurrent des abonnements payants (un abonnement annuel compte pour un douzième), sa variation et la répartition par plan ;
  - « crédits consommés » : les crédits dépensés par les agents IA, avec le coût IA facturé, la marge, et à part le coût des appels non facturés (tests, analyses) ;
  - « conversations / j (moy.) » : la moyenne par jour, avec le jour de pointe ;
  - « disponibilité webhooks Meta » : la part du temps où les messages Messenger et Instagram ont été reçus normalement, avec les minutes d'incident.
3. Le graphique « Inscriptions · activations · churn par jour » compare les nouvelles boutiques, les boutiques qui ont connecté une page et les résiliations. La ligne au-dessus donne les totaux et la part des boutiques créées qui ont connecté une page.
4. En bas, « Top espaces (crédits) » classe les boutiques qui consomment le plus, « Coût IA par fournisseur / modèle » détaille la dépense en dollars, et « Essais qui expirent sous 7 j » liste les essais à convertir, avec un signal (« cmd · bon signal », « 0 page connectée »).

Chaque nom de boutique ouvre sa fiche dans « Espaces de travail ».

## Traiter les alertes plateforme

Le bloc « Alertes plateforme » liste ce qui demande une action. Chaque ligne a un lien vers la bonne page. Les alertes critiques sont en tête.

| Alerte | Où agir |
|---|---|
| Fournisseur IA : taux d'erreurs comparé au seuil, bascule vers le secours active | « Fournisseurs IA » (chapitre 5) : vérifiez la clé et l'état du fournisseur, puis levez la bascule quand tout est rétabli |
| Routage IA sans modèle actif, modèle principal indisponible ou secours désactivé | « Fournisseurs IA » : corrigez le routage de la capacité |
| Pages Instagram en attente de validation Meta | « Paramètres plateforme », bloc Meta (chapitre 9) |
| Boutiques à 100 % de crédits | « Espaces de travail », filtre crédits « Épuisés » : proposez un pack |
| Éléments de modération au-delà du délai | « Modération », onglet « Urgents » (chapitre 6) |
| Tickets support au-delà du délai | « Support », filtre « Hors SLA » (chapitre 7) |
| Clé d'un transporteur expirée pour des boutiques | « Espaces de travail » : les propriétaires sont déjà prévenus, aidez-les si besoin |
| Abonnements en relance (impayés) | « Abonnements & factures », abonnements en relance (chapitre 4) |
| 10 tâches en échec ou plus en 24 h | « Tâches & santé » |

## Surveiller les tâches et la santé

En haut de « Tâches & santé », cinq indicateurs : webhooks Meta acquittés en moins d'une seconde, tâches en retard, taux d'erreurs IA sur 24 h par rapport au seuil, commandes en double sur 7 jours (doit rester à 0) et incidents ouverts.

Le tableau « Files (BullMQ) » montre chaque file de travail en arrière-plan (réception des messages, réponses IA, transporteurs, Google Sheets, notifications, exports…). Les colonnes sont « EN ATTENTE », « ACTIVES », « ÉCHOUÉES », « RETARD », « P95 » (durée de traitement) et « ÉTAT » : « OK », « ATTENTION », « INCIDENT » ou « PAUSE ».

Actions d'une file (Super admin), dans son menu :

1. « Pause » arrête le traitement : les tâches attendent dans la file. « Reprendre » relance le traitement.
2. « Rejouer les … » remet en file les tâches échouées, avec les mêmes données : 1 000 au plus par action. Le message de fin donne le nombre réellement remis en file et, s'il en reste, combien sont encore en échec : relancez l'action pour les suivantes.
3. « Vider les échecs » supprime définitivement les tâches échouées : elles ne pourront plus être rejouées.
4. Sur la file des tâches planifiées, « Lancer maintenant… » liste les tâches périodiques et leur prochaine exécution, et permet d'en lancer une tout de suite.

Le bloc « Échecs récents (DLQ) » liste les dernières tâches en échec (10, puis « Voir tout »). Un clic ouvre le détail : données envoyées, message d'erreur et bouton « Rejouer » (Super admin et Support). Les e-mails, téléphones et clés y sont masqués.

Le bloc « Webhooks Meta (entrants) · dernières 24 h » donne le nombre d'événements reçus, les signatures invalides, les acquittements lents et le délai médian entre la réception d'un message et la réponse de l'IA.

## Déclarer et suivre un incident

1. Cliquez « Déclarer un incident » (Super admin).
2. Remplissez le « TITRE » en français, arabe et anglais, la « GRAVITÉ » (« Mineur », « Majeur », « Critique »), les « SERVICES CONCERNÉS », un message facultatif et, si vous le connaissez, le nombre d'espaces concernés.
3. Cochez la case du bandeau si les marchands doivent voir l'incident dans l'application.
4. Cliquez « Déclarer l'incident ». L'incident apparaît sur la page de statut publique et dans le widget d'aide des marchands.
5. Pendant l'incident, ouvrez-le, choisissez le statut (« IDENTIFIÉ », « SOUS SURVEILLANCE »…), écrivez la « MISE À JOUR » puis « Publier la mise à jour ».
6. À la fin, « Résoudre l'incident » avec le « POST-MORTEM » : cause, impact, durée, mesures prises. L'incident rejoint l'historique public.

## Règles de fonctionnement

- Les chiffres de « Vue d'ensemble » sont calculés par jour, à l'heure d'Algérie.
- Rejouer une tâche est sans risque de doublon : chaque tâche est conçue pour pouvoir s'exécuter deux fois sans effet en double.
- Vider les échecs est irréversible. Vérifiez d'abord le détail d'un échec et la cause du problème.
- Ne mettez une file en pause que pour une raison précise, par exemple un fournisseur externe en panne. Les messages Meta ne sont pas perdus, mais les réponses attendent la reprise.
- Toute action sur une file, un incident ou une tâche planifiée est journalisée.

## Questions fréquentes

### Que vérifier chaque matin ?

Les « Alertes plateforme », les essais qui expirent sous 7 jours, les tâches en échec de « Tâches & santé », puis les compteurs des menus « Modération », « Signalements » et « Support ».

### La disponibilité des webhooks Meta baisse : que faire ?

Regardez la file de réception des messages dans « Files (BullMQ) » et les « Échecs récents ». Si le problème vient de Meta, déclarez un incident pour informer les marchands.

### Pourquoi la marge des crédits est-elle différente du calculateur ?

La vue d'ensemble compte le coût réel des réponses facturées sur la période. Le calculateur de « Fournisseurs IA » donne une estimation à partir de moyennes.
