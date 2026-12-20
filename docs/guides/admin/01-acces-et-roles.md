# Accès à la console et rôles plateforme

La console d'administration est l'outil interne de l'équipe Djaber : elle sert à suivre la plateforme, à aider les marchands et à régler leurs comptes. Elle est réservée aux comptes qui ont un **rôle plateforme**. Un compte marchand ordinaire qui l'ouvre voit seulement le message « Cet espace est réservé à l'équipe Djaber. » Seul le **Super admin** gère les membres de l'équipe et leurs rôles.

## Où le trouver

- La console a son propre menu latéral. En haut du menu, une étiquette rappelle votre rôle, par exemple « PLATEFORME · SUPPORT ».
- La gestion de l'équipe se trouve dans « Équipe plateforme », le dernier élément du menu.
- Si vous avez aussi une boutique, le menu de votre compte, dans l'application, propose « Plateforme » pour ouvrir la console. En bas du menu de la console, « ← Retour à mon espace » ramène à votre boutique.

| Menu de la console | Chapitre du guide |
|---|---|
| « Vue d'ensemble », « Tâches & santé » | 2 |
| « Espaces de travail », « Utilisateurs » | 3 |
| « Plans », « Abonnements & factures », « Crédits & promos » | 4 |
| « Fournisseurs IA », « Préréglages d'agents » | 5 |
| « Modération », « Signalements » | 6 |
| « Support » | 7 |
| « Contenu (CMS) » | 8 |
| « Paramètres plateforme », « Journal d'audit » | 9 |
| « Équipe plateforme » | 1 (ce chapitre) et 3 |

## Se connecter

1. Ouvrez l'adresse de la console. Si vous n'êtes pas connecté, la page « Connexion » s'affiche, puis vous ramène à la console.
2. Saisissez votre e-mail et votre mot de passe, puis le code de votre application d'authentification (2FA).
3. La console s'ouvre sur « Vue d'ensemble ».

> La 2FA est obligatoire pour tous les rôles plateforme. Sans elle, les pages affichent « 2FA obligatoire pour les rôles plateforme » avec le bouton « Activer la 2FA ». Si vous n'avez pas de boutique, ne créez pas de boutique quand l'application vous le propose après la connexion : ouvrez directement la console.

## Les rôles plateforme

Tous les rôles peuvent **consulter** toutes les pages de la console. Le rôle décide seulement des actions : un bouton que votre rôle ne permet pas n'est pas affiché, ou il est grisé avec sa raison.

| Rôle | Ce qu'il peut faire en plus de la consultation |
|---|---|
| Super admin | Tout : suspendre, réactiver ou supprimer une boutique, changer son plan, prolonger une période, créer une boutique pour un client, gérer les comptes utilisateurs, fournisseurs IA, préréglages, contenus, paramètres plateforme, maintenance, incidents, files de tâches, équipe plateforme, affichage des données client masquées. |
| Support | Tickets support, connexion en lecture seule à une boutique, crédits offerts jusqu'à 1 000, relance des tâches en échec, traitement des demandes de suppression de compte et de données. |
| Modérateur | Modération des produits et des noms d'agents, signalements, liste noire, mots bloqués, niveau de confiance des boutiques. |
| Finance | Plans, abonnements, factures, paiements manuels, remises, packs de crédits, codes promo, crédits offerts sans plafond et retrait de crédits, export du journal d'audit. |
| Lecture | Consultation seulement. |

La matrice des rôles affichée en haut de la page « Équipe plateforme » montre la même chose, capacité par capacité.

## Inviter un membre de l'équipe

1. Dans « Équipe plateforme », cliquez « + Inviter un membre plateforme » (le bouton « + Inviter un admin plateforme » de la page « Utilisateurs » ouvre la même fenêtre).
2. Saisissez l'**e-mail professionnel Djaber** de la personne : seules les adresses du domaine de l'entreprise sont acceptées.
3. Choisissez le « Rôle », puis cliquez « Inviter ».
4. La personne reçoit un e-mail pour choisir son mot de passe. À sa première connexion, elle doit activer la 2FA avant d'ouvrir la console.

Tant qu'elle n'est pas acceptée, l'invitation apparaît sous la liste des membres, avec sa date d'expiration et le bouton « Révoquer ».

## Changer le rôle d'un membre ou retirer son accès

1. Dans « Membres plateforme », ouvrez « Actions ⌄ » sur la ligne du membre, puis « Modifier le rôle ».
2. Choisissez le nouveau rôle, ou « Aucun (retirer l'accès) » pour lui retirer la console.
3. Saisissez « Votre code 2FA » (le vôtre, pas celui du membre), puis « Appliquer ».

Pour donner un rôle à un compte qui existe déjà (par exemple un ancien marchand embauché), utilisez « Promouvoir support / super admin » dans le menu de ce compte, page « Utilisateurs ».

## Forcer la 2FA d'un membre

« Actions ⌄ » › « Forcer la 2FA » réinitialise la 2FA du membre et ferme toutes ses sessions. Saisissez une raison, puis confirmez. Le membre doit réactiver sa 2FA à sa prochaine connexion. Utilisez cette action quand un membre a perdu son téléphone, ou si vous soupçonnez que son compte est compromis.

## Règles de fonctionnement

- La colonne « 2FA » du tableau des membres affiche « Oui », « NON ⚠ (accès bloqué) » ou, pendant une période de transition décidée par la direction, « NON ⚠ (2FA exigée à partir du … ) ».
- Vous ne pouvez ni changer votre propre rôle, ni forcer votre propre 2FA, ni bloquer votre propre compte. Pour ces actions, demandez à un autre Super admin.
- Un rôle plateforme ne donne aucun droit dans les boutiques. Pour voir une boutique comme son propriétaire, utilisez la connexion en lecture seule ou les visionneuses (chapitres 3 et 6).
- Les actions sensibles demandent une **raison** d'au moins 10 caractères. Écrivez-la pour un lecteur futur, par exemple « Geste commercial suite au ticket 1204 » : elle reste dans le « Journal d'audit » (chapitre 9) avec votre nom, la date et l'adresse IP.
- La cloche de notifications de la console vous signale en temps réel ce qui concerne votre rôle : nouvelle boutique, paiement reçu ou échoué, produit à valider, signalement, nouveau ticket, alerte plateforme. Le panneau permet de filtrer par famille, d'afficher les « Non lues » et de « Tout marquer comme lu ».

## Questions fréquentes

### Le nouveau membre n'a pas utilisé son lien à temps

Le lien de l'e-mail d'invitation est valable 60 minutes. Ensuite, la personne demande un nouveau lien avec « Mot de passe oublié ? » sur la page « Connexion », avec la même adresse.

### Un membre a quitté l'équipe

Un Super admin lui retire l'accès avec « Modifier le rôle » › « Aucun (retirer l'accès) ». Ses actions passées restent dans le journal d'audit.

### Pourquoi un bouton n'apparaît-il pas pour moi ?

Votre rôle ne permet pas cette action. Le tableau des rôles ci-dessus indique qui peut la faire.
