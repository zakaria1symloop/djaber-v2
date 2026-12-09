# Boutiques et utilisateurs

Dans la console, une boutique s'appelle un **espace** (« Espaces de travail ») : un espace = une boutique = un propriétaire. Les **utilisateurs** sont les comptes de connexion : un même compte peut être membre de plusieurs boutiques, mais il n'est propriétaire que d'une seule. Tous les rôles plateforme consultent ces pages. Les actions dépendent du rôle (tableau plus bas).

## Où le trouver

- « Espaces de travail » et « Utilisateurs » dans le menu de la console.
- Les demandes de suppression de compte et de données clients sont en bas de « Équipe plateforme ».

## Trouver une boutique

1. Tapez dans la recherche « Nom, propriétaire, e-mail, page Meta… ».
2. Affinez avec les filtres rapides (« Plan », « Statut », « Crédits », « Créé », « Wilaya ») ou le panneau de filtres (« Abonnement », « Niveau de confiance », « Activité », « Pages », « Produits », « Chiffre d'affaires », « Avec pages connectées », « Avec agents »).
3. Cliquez une ligne pour ouvrir la fiche. Les filtres restent dans l'adresse de la page : vous pouvez l'envoyer à un collègue.

Le statut d'une boutique est « ACTIF », « SUSPENDU » ou « SUPPRESSION J+30 ».

## Lire la fiche d'une boutique

La fiche s'ouvre sur le côté, avec ses onglets :

- « Résumé » : commandes et conversations sur 30 jours, part des crédits utilisés, propriétaire (e-mail vérifié, 2FA, « Compte du propriétaire bloqué » le cas échéant), abonnement, crédits, pages, agents, intégrations, mode de stock, dernière activité, niveau de confiance. Le lien « Visionneuses (lecture seule) : conversations et produits → » ouvre les visionneuses (chapitre 6).
- « Membres » : les membres et leur rôle dans la boutique.
- « Abonnement » : plan, statut, cycle, prix appliqué, fin de période, mode de paiement.
- « Crédits » : l'historique des mouvements de crédits (chapitre 4).
- « Canaux » : les pages Facebook et comptes Instagram connectés.
- « Agents » : les agents IA et leur préréglage.
- « Audit » : les actions sensibles faites sur cette boutique.

## Actions sur une boutique

Toutes les actions sont dans « Actions ⌄ » (ligne de la liste ou en-tête de la fiche). Une action impossible reste visible, grisée, avec sa raison.

| Action | Rôles |
|---|---|
| « Se connecter en tant que (impersonation) » | Super admin, Support |
| « Ajouter des crédits » | Super admin, Finance, Support (1 000 crédits au plus) |
| « Retirer des crédits » | Super admin, Finance |
| « Niveau de confiance » | Super admin, Modérateur |
| « Changer de plan », « Prolonger l'essai / la période », « Suspendre », « Réactiver », « Programmer la suppression », « Annuler la suppression », « Libérer » une page | Super admin |

Les crédits sont décrits au chapitre 4, le niveau de confiance au chapitre 6.

### Voir la boutique comme son propriétaire

1. Cliquez « Se connecter en tant que », lisez les règles, puis saisissez la raison (par exemple le numéro du ticket).
2. Cliquez « Se connecter (lecture seule) ». La boutique s'ouvre telle que la voit son propriétaire, avec un bandeau rouge « Vous agissez en tant que … · lecture seule » et le temps restant.
3. Cliquez « Quitter » pour revenir à la fiche.

La session est en lecture seule : toute modification est refusée. Elle dure 30 minutes (réglable dans « Paramètres plateforme »). Recharger la page met fin à la session. Chaque page consultée est journalisée.

### Suspendre ou réactiver

1. « Suspendre » : choisissez le « Motif de suspension » (« Fraude / arnaque signalée », « Impayé », « Violation des règles de contenu », « Demande du propriétaire », « Autre »).
2. Écrivez le « Détail (journalisé, visible par le marchand) ».
3. Cochez ou non « Envoyer l'e-mail de suspension au propriétaire », puis confirmez.

Dans une boutique suspendue, l'IA ne répond plus et les webhooks sont arrêtés. Le marchand ne peut plus rien modifier : il voit « Espace suspendu » avec l'invitation à contacter le support. Ses réglages et l'aide restent ouverts. « Réactiver » (avec une raison) rétablit tout et prévient le propriétaire.

### Changer de plan

1. « Changer de plan » : choisissez le plan, le « Cycle » (« Mensuel » ou « Annuel ») et « Quand » : « Immédiatement » ou « À la prochaine période ».
2. Lisez l'aperçu : ancien et nouveau plan, nouvelle période, crédits (les packs achetés sont gardés). Un avertissement rouge s'affiche si une période déjà payée est interrompue.
3. Saisissez la raison et validez. Le propriétaire est prévenu dans l'application et par e-mail.

### Prolonger l'essai ou la période

1. « Prolonger l'essai / la période » : choisissez « +7 jours », « +30 jours » ou « Jusqu'à une date ».
2. Saisissez la raison, cliquez « Prolonger », vérifiez « Ancienne date … → nouvelle date … », puis « Confirmer ».

Le Super admin peut aussi choisir « Corriger la date (revenir en arrière) » pour annuler une prolongation faite par erreur.

### Programmer la suppression

« Programmer la suppression » demande de taper le nom de la boutique et une raison. À J+30, l'export des données est envoyé au propriétaire, les pages sont déconnectées et l'abonnement est résilié. Jusqu'à cette date, « Annuler la suppression » rend la boutique active.

### Libérer une page

Dans l'onglet « Canaux », « Libérer » déconnecte une page de cette boutique pour qu'une autre boutique puisse la connecter (par exemple quand le vrai propriétaire de la page apporte une preuve). Le propriétaire actuel est prévenu, et l'historique reste lisible chez lui.

### Créer une boutique pour un client

1. « + Créer un espace (pour un client) » : « Nom de l'espace », « E-mail du propriétaire », plan (vide = essai Pro standard), « Durée offerte » (de « aucune offre » à 12 mois), « Crédits initiaux ».
2. Laissez cochée « Envoyer l'invitation (lien de création de mot de passe) ». Cochez « onboarding assisté » si l'équipe accompagne le client.
3. Saisissez la raison, puis « Créer l'espace ».

## Gérer les utilisateurs

La page « Utilisateurs » se recherche par « Nom, e-mail, téléphone… » et se filtre par rôle plateforme, statut (« ACTIF », « BLOQUÉ », « SUPPRESSION PROGRAMMÉE », « NON VÉRIFIÉ »), e-mail vérifié, 2FA et dernière connexion. La fiche montre l'identité, les boutiques, les sessions et appareils, et l'activité.

Actions du Super admin, avec une raison :

- « Renvoyer l'e-mail de vérification » (une fois toutes les 10 minutes au plus) ;
- « Réinitialiser le mot de passe » : envoie un lien à l'utilisateur, vous ne voyez jamais le mot de passe ;
- « Désactiver la 2FA » : seulement sur une demande vérifiée par ticket, jamais pour un membre de l'équipe ;
- « Déconnecter toutes les sessions » ;
- « Bloquer » : connexion refusée, ses boutiques sont conservées ; « Débloquer » l'annule ;
- « Programmer la suppression (RGPD) » : suppression à J+30.

## Traiter les demandes de suppression

**Comptes** (« Équipe plateforme ») : l'utilisateur demande la suppression depuis son profil ou depuis la page publique, puis la confirme. Son compte est désactivé tout de suite, puis anonymisé après un délai de grâce de 30 jours. S'il se reconnecte pendant ce délai, la demande est annulée. Les états sont « EN ATTENTE DE CONFIRMATION », « EN GRÂCE », « BLOQUÉE », « ANONYMISÉ » et « ANNULÉE ». Le Super admin et le Support peuvent :

- « Annuler » : le compte est réactivé et l'utilisateur prévenu par e-mail ;
- « Résoudre » : revérifie les blocages (boutique encore possédée, facture impayée) ;
- « Traiter maintenant » : anonymise tout de suite, de façon irréversible.

**Données des clients des boutiques** : une demande Meta est traitée automatiquement. Pour une demande reçue par e-mail :

1. Cliquez « Nouvelle demande ».
2. Identifiez la personne par « Téléphone » ou « Identifiant Messenger / Instagram ».
3. Choisissez une boutique (laissez vide pour toutes) et indiquez le ticket.
4. Saisissez la raison, puis « Lancer la suppression ».
5. Envoyez à la personne le lien de suivi affiché.

Les états sont « EN COURS », « TERMINÉE », « AUCUNE DONNÉE » et « INTROUVABLE ».

## Règles de fonctionnement

- Une boutique n'est jamais suspendue automatiquement, ni pour un impayé : seule une action d'un Super admin la suspend.
- Changer de plan « Immédiatement » ouvre une nouvelle période dès aujourd'hui, sans paiement. Le renouvellement suivant est facturé normalement. Une période payée interrompue n'est jamais remboursée automatiquement. Pendant un essai, l'essai continue sur le nouveau plan jusqu'à sa date de fin. « À la prochaine période » ne s'applique qu'à un abonnement payant.
- Une prolongation va jusqu'à un an au plus après la fin actuelle. Elle est impossible sur le plan gratuit : utilisez « Changer de plan ». Elle relance les rappels de paiement à partir de la nouvelle date et le propriétaire est prévenu.
- Une boutique en suppression programmée ne peut plus être modifiée (plan, crédits, suspension) tant que la suppression n'est pas annulée.
- Pour « Créer un espace », si l'e-mail a déjà un compte, ce compte devient propriétaire, sauf s'il possède déjà une boutique. Un nouveau propriétaire reçoit un lien valable 7 jours pour choisir son mot de passe.
- Un compte propriétaire d'une boutique active ne peut pas être supprimé : la propriété doit d'abord être transférée, ou la boutique supprimée. Une facture impayée bloque aussi la suppression.
- Les factures sont conservées 10 ans sans données personnelles. Pour les clients des boutiques, les conversations sont supprimées, les fiches clients anonymisées, et les commandes restent sans nom.

## Questions fréquentes

### Un marchand dit que sa boutique « ne répond plus »

Ouvrez sa fiche : regardez le statut (suspendue ?), les crédits (épuisés ?) et l'onglet « Canaux » (page à reconnecter ?). Si besoin, connectez-vous en lecture seule pour voir ce qu'il voit.

### Un marchand ne reçoit pas l'e-mail de vérification

« Renvoyer l'e-mail de vérification » sur son compte, puis demandez-lui de regarder ses courriers indésirables.
