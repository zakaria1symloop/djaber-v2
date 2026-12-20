# Intégrations

Les intégrations relient Djaber à vos autres outils. La principale est Google Sheets : chaque commande s'ajoute toute seule dans une feuille de calcul et s'y met à jour. Pour un développeur ou un prestataire, Djaber propose aussi des clés API et des webhooks sortants. Vos transporteurs ne sont pas ici : ils se connectent dans « Livraison & suivi » › « Transporteurs » (voir le chapitre Livraison).

## Où le trouver

- « Paramètres » › « Intégrations », trois onglets : « Google Sheets », « Clés API » et « Webhooks sortants ».
- Le bouton « Documentation de l’API » ouvre la documentation technique destinée à votre développeur.

> Les intégrations sont réservées au propriétaire et aux admins. Chacune dépend de votre plan : si l'écran affiche « Google Sheets n’est pas inclus dans votre plan » (ou le même message pour les clés API ou les webhooks), changez de plan dans « Paramètres » › « Plan & facturation ».

## Connecter Google Sheets

1. Ouvrez « Paramètres » › « Intégrations » › « Google Sheets ».
2. Cliquez sur « Connecter Google » et autorisez l'accès avec votre compte Google.
3. De retour dans Djaber, cliquez sur « Choisir la feuille ». Trois possibilités :
   - « Choisir dans mon Drive (Google Picker) » : une feuille existante de votre Drive ;
   - « Coller l’URL d’une feuille » : l'adresse complète d'une feuille accessible à votre compte Google ;
   - « Créer « Djaber · Commandes … » » : une nouvelle feuille, créée dans Mon Drive avec son onglet et ses en-têtes.
4. Réglez si besoin les « Filtres » (pages et sources, voir plus bas) et la période d'historique à envoyer (« Exporter l’historique depuis » / « Jusqu’au » ; laissez vide pour n'envoyer que les nouvelles commandes).
5. Cliquez sur « Connecter ».

L'état de la connexion s'affiche en haut : « Connecté · synchro il y a … », « Connecté · feuille à choisir », « Erreur » ou « Non connecté ». Le bloc indique aussi le compte Google, la feuille, les filtres, le nombre de commandes synchronisées et la dernière erreur.

> Tant que Google n'a pas fini de vérifier l'application Djaber, l'écran affiche « Vérification Google en attente ». Si Google refuse la connexion de votre compte, contactez le support de Djaber.

## Ce que contient la feuille

Les commandes arrivent dans l'onglet « Commandes », une ligne par commande, avec ces colonnes : Numéro, Date, Canal, Client, Téléphone, Wilaya, Commune, Adresse, Articles, Sous-total, Frais, Total, Mode, Statut, Transporteur, Suivi, Source. Une dernière colonne, cachée, permet à Djaber de reconnaître chaque commande.

- Une nouvelle commande est ajoutée en bas de la feuille.
- À chaque changement (statut, suivi, contact, articles…), sa ligne est réécrite quelques secondes après.
- Sur la page de la commande, la mention « Ligne Google Sheets à jour » confirme la synchronisation.

> La synchronisation va dans un seul sens, de Djaber vers la feuille. Une modification faite dans la feuille ne change rien dans Djaber, et elle est écrasée au prochain changement de la commande. Pour vos propres notes, ajoutez des colonnes à droite de la colonne cachée : Djaber n'y touche pas.

## Choisir les commandes envoyées

1. Cliquez sur « Modifier les filtres ».
2. Cochez les pages et les sources à envoyer : IA, manuel, mobile, API, import. Par défaut, tout est envoyé (« Toutes les pages », « toutes les sources »).
3. Enregistrez.

Si vous limitez l'envoi à certaines pages, les commandes sans page (saisies à la main, importées) ne sont plus envoyées.

## Ajouter les anciennes commandes

1. Cliquez sur « Exporter l’historique (période) ».
2. Choisissez la période, puis « Lancer le rattrapage ».

La tâche tourne en arrière-plan avec une barre de progression. Les commandes déjà présentes sont mises à jour, jamais dupliquées. À la fin : « Rattrapage terminé : la feuille est à jour. ».

## En cas d'erreur

| Message | Que faire |
|---|---|
| « Google a retiré l’accès de Djaber : la synchronisation est en pause. » | Cliquez sur « Reconnecter Google ». |
| « La feuille a été supprimée ou n’est plus accessible » | Cliquez sur « Choisir une autre feuille ». |
| « Erreur de synchronisation » | Le détail s'affiche dans « Dernière erreur » ; une notification vous prévient aussi. |

Après la reconnexion, Djaber rattrape les commandes modifiées pendant la pause.

**Déconnecter** : la déconnexion arrête la synchronisation ; la feuille n'est pas supprimée. Pour changer de feuille sans déconnecter, utilisez « Changer de feuille (Picker / URL) ».

## Clés API

Une clé API permet à un autre logiciel (logiciel de gestion, comptabilité, outil d'automatisation, script) de lire ou d'écrire des données de votre boutique. C'est en général votre développeur qui s'en sert.

1. Ouvrez l'onglet « Clés API » et cliquez sur « + Créer une clé ».
2. Donnez-lui un « Nom » (par exemple « Intégration comptabilité »), choisissez l'« Environnement » (« Production » ou « Test ») et cochez les « Portées » : seulement ce dont l'intégration a besoin.
3. Cliquez sur « Créer la clé », puis copiez-la tout de suite et transmettez-la à votre développeur.

La clé n'est affichée qu'une fois. Une clé perdue ou qui n'est plus utile se révoque : les appels avec elle sont refusés immédiatement, et c'est irréversible. Chaque clé indique sa dernière utilisation. Le nombre de clés actives dépend de votre plan.

## Webhooks sortants

Un webhook prévient automatiquement un autre logiciel quand quelque chose se passe dans votre boutique : commande créée, payée, expédiée, livrée, annulée ou retournée, changement de statut, stock bas ou rupture, produit modifié, nouveau client, client bloqué, conversation transférée à l'équipe…

1. Ouvrez l'onglet « Webhooks sortants » et cliquez sur « + Ajouter un endpoint ».
2. Saisissez l'« URL » de réception (une adresse sécurisée en https, fournie par votre développeur) et cochez les « Événements » à envoyer.
3. Enregistrez, puis copiez le secret de signature affiché une seule fois et transmettez-le à votre développeur.
4. Cliquez sur « Tester » pour envoyer un événement d'essai.

Le « Journal des livraisons » montre chaque envoi, son résultat et son contenu ; un envoi peut être renvoyé. Les livraisons sont conservées 30 jours.

## Règles de fonctionnement

- Seuls le propriétaire et les admins voient et règlent les intégrations ; leur disponibilité dépend du plan.
- Google Sheets : une seule feuille connectée par espace, onglet « Commandes », synchronisation dans un seul sens.
- Une commande modifiée plusieurs fois de suite n'est écrite qu'une fois, quelques secondes après le dernier changement.
- Déconnecter Google Sheets ne supprime jamais la feuille.
- Une clé API et un secret de webhook ne sont affichés qu'une fois ; Djaber ne peut pas les réafficher.
- Un webhook qui échoue est renvoyé automatiquement, jusqu'à 7 tentatives étalées de 1 minute à 24 heures. Après 50 échecs de suite, l'endpoint est désactivé et vous êtes notifié ; corrigez-le puis réactivez-le.
- « Régénérer le secret » rend l'ancien secret inutilisable immédiatement.

## Questions fréquentes

### Puis-je modifier mes commandes depuis la feuille Google Sheets ?
Non. La feuille est une copie de vos commandes. Toute modification se fait dans Djaber, et la feuille suit.

### J'ai supprimé une ligne par erreur dans la feuille.
Lancez « Exporter l’historique (période) » sur la période de la commande : la ligne est rajoutée.

### Où connecter Yalidine, ZR Express ou EcoTrack ?
Dans « Livraison & suivi » › « Transporteurs ». Le lien « Livraison › Transporteurs » est rappelé en haut de la page « Intégrations ».
