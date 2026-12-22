# Paramètres

Les paramètres regroupent votre compte personnel (profil, sécurité, notifications) et les réglages de la boutique (espace de travail, mode de stock, messages envoyés aux clients, réponses rapides, suppression). Chaque membre gère son propre compte ; les réglages de la boutique sont réservés au propriétaire et aux admins.

## Où le trouver

« Paramètres », en bas du menu de gauche. Le sous-menu n'affiche que les pages permises par votre rôle :

| Page | Qui peut l'ouvrir |
|---|---|
| Profil, Sécurité, Notifications, Membres, Crédits | Tous les membres |
| Espace de travail, Mode stock, Réponses rapides, Messages système, Intégrations, Plan & facturation | Propriétaire et admins |
| Zone de danger | Propriétaire |

Membres, Plan & facturation et Crédits sont décrits dans les chapitres « Membres et rôles » et « Abonnement, crédits et factures ».

## Profil

- « Changer la photo » : PNG, JPG ou WEBP, 5 Mo au plus, carré conseillé.
- Prénom, nom et « Langue de l'interface », puis « Enregistrer ».
- E-mail : « Modifier » ouvre « Changer l'e-mail ». Saisissez la nouvelle adresse et votre mot de passe, puis « Envoyer le lien ». L'ancienne adresse reste active jusqu'à la confirmation (lien valable 24 heures) et reçoit un avis du changement.
- « Supprimer mon compte… » : voir « Zone de danger » ci-dessous.

## Sécurité

**Changer le mot de passe** : saisissez le mot de passe actuel, le nouveau (8 caractères au minimum, au moins une lettre et un chiffre) et sa confirmation, puis « Changer ». Vos autres appareils sont déconnectés.

**Mot de passe oublié** : sur la page de connexion, « Mot de passe oublié ? », saisissez votre e-mail puis « Envoyer le lien ». Le lien est valable 60 minutes et ne sert qu'une fois ; un nouvel envoi n'est possible qu'après une minute et seul le dernier lien fonctionne. Après « Réinitialiser », vous êtes connecté et toutes vos autres sessions sont fermées.

**Activer la vérification en deux étapes**

1. Installez une application d'authentification sur votre téléphone (Google Authenticator, Authy…).
2. Section « Vérification en deux étapes (TOTP) » › « Activer ».
3. Scannez le QR code (ou saisissez la clé) et entrez le code à 6 chiffres, puis « Activer ».
4. Djaber affiche 10 codes de récupération : « Télécharger les codes », gardez-les en lieu sûr, cochez « J'ai enregistré mes codes de récupération » et cliquez sur « Terminer ».

Ensuite, chaque connexion demande le code de l'application ; vous avez 5 minutes pour le saisir. Sans votre téléphone, choisissez « Utiliser un code de récupération » : chaque code ne sert qu'une fois. « Régénérer les codes » et « Désactiver » demandent votre mot de passe ; régénérer invalide les 10 anciens codes.

**Sessions actives** : la liste des appareils connectés à votre compte, la vôtre marquée « CETTE SESSION ». « Déconnecter » ferme un appareil ; « Déconnecter tous les autres appareils » les ferme tous sauf celui-ci. Ils devront se reconnecter avec le mot de passe (et la 2FA).

**Vos signalements à Djaber** (rôles qui peuvent bloquer un client) : la liste des signalements envoyés par la boutique, avec la date et l'auteur, le client ou le produit signalé, le motif, le statut (« En attente », « En cours d'examen », « Traité », « Classé sans suite ») et, une fois le signalement traité, la décision de Djaber. La notification « Signalement traité » ouvre la page à cet endroit.

## Notifications

Chaque membre choisit comment il est prévenu ; ces réglages ne concernent que lui.

- « Son à chaque nouveau message client » : un son dans la boîte de réception, sur ce navigateur.
- Le tableau « Préférences de notifications (vous) » a une ligne par type d'événement (commandes, conversations à traiter, problèmes IA, stock, colis, paiements, pages, crédits et plan, membres, intégrations, tâches terminées) et une colonne par canal.
- « In-app » est toujours actif. « E-mail » et « Son » (un signal sonore dans le navigateur à l'arrivée de la notification) s'activent par ligne. « Push » est grisé : il n'est pas encore disponible.
- Une case « toujours envoyé » ne peut pas être coupée ; « partiel » signifie que seuls certains événements de la ligne sont activés.
- Chaque changement est enregistré immédiatement (« Préférences enregistrées »).

## Espace de travail

- **Boutique** : logo (PNG/JPG, 5 Mo, utilisé sur les PDF et les étiquettes), « Nom de la boutique », téléphone, adresse, « Langue par défaut (clients, exports) » et « Wilaya de départ » (utilisée pour les tarifs des transporteurs). Ces informations figurent sur les bons de commande et les étiquettes.
- **Boîte de réception & livraison** : « Répondre manuellement met l'IA en pause sur la conversation (recommandé) » ; le délai du « Rappel propriétaire si transfert sans réponse » en minutes (30 par défaut, 0 = désactivé) ; « Livraison gratuite à partir de (DA) » (vide = jamais gratuite).
- **Paiement en ligne** : active les liens de paiement CIB / Edahabia sur les commandes. Le lien vaut le reste à payer et expire après 15 minutes.
- Cliquez sur « Enregistrer ». Si un autre membre a modifié la page entre-temps, Djaber vous propose « Recharger » ou « Écraser ».
- « Reprendre la configuration » apparaît pour le propriétaire s'il a passé la configuration guidée.

## Mode stock

- « Simple » : produits avec variantes, commandes, clients, livraison.
- « Avancé » : en plus, prix de revient et marges, fournisseurs, achats, ventes au comptoir, caisse, inventaires et rapports, ainsi que la « Marge cible (%) » utilisée par les recommandations de prix.

Le changement est immédiat. Repasser en simple demande une confirmation : les menus Mouvements, Fournisseurs, Achats, Ventes, Caisse et Inventaires disparaissent, mais rien n'est supprimé.

## Messages système

Quatre textes envoyés automatiquement aux clients, modifiables en français, arabe et anglais (onglet « Langue du message ») :

| Message | Quand il part | Variables |
|---|---|---|
| Transfert à un humain | L'IA transmet la conversation à l'équipe | {shop} |
| Hors horaires | Message hors des horaires de l'agent, une fois par conversation et par 24 h | {shop} |
| Rupture de stock | Le produit demandé est en rupture | {product}, {shop} |
| Accueil | Juste avant la première réponse IA d'une nouvelle conversation | {shop} |

Le client reçoit le texte dans la langue de son dernier message. Un texte vide reprend le texte de Djaber, sauf l'accueil : vide, il n'est pas envoyé. L'« Aperçu » montre le résultat, une variable inconnue est refusée, et « Réinitialiser » remet le texte de Djaber dans les trois langues. Trois textes fixes de Djaber ne sont pas modifiables : assistant indisponible (crédits ou quota épuisés), type de message non pris en charge, note vocale non comprise.

## Réponses rapides

Des textes prêts à insérer dans la boîte de réception en tapant « / ».

1. « + Ajouter une réponse rapide ».
2. Saisissez un « Titre » (unique par langue), le « Texte » (1 000 caractères au plus, variables {prénom}, {boutique}, {total}), le « Raccourci » et la « Langue ».
3. « Enregistrer ».

Réordonnez par glisser-déposer ou avec « Monter » / « Descendre ». Quatre réponses sont créées avec la boutique (salutation, infos livraison, merci pour la commande, horaires) et restent modifiables.

## Zone de danger

**Supprimer l'espace** (propriétaire) : « Supprimer l'espace… », tapez le nom exact de l'espace et votre mot de passe, puis « Programmer la suppression ». Les pages sont déconnectées et l'IA s'arrête tout de suite, les membres perdent l'accès et l'abonnement n'est pas remboursé. Pendant 30 jours, toute modification est bloquée et le propriétaire peut « Annuler la suppression » (il faudra reconnecter les pages) ; ensuite, la suppression est définitive. Une facture impayée doit être réglée avant.

**Supprimer mon compte** (dans « Profil » ou « Zone de danger ») : « Supprimer mon compte… », votre mot de passe (et le code 2FA si elle est activée), puis « Supprimer ». Le compte est désactivé immédiatement, vos sessions sont fermées et vous quittez les boutiques dont vous étiez membre. Un e-mail de confirmation vous permet d'annuler ou d'exporter vos données (JSON et CSV, lien valable 7 jours). Après 30 jours, la suppression est définitive.

## Règles de fonctionnement

- Le propriétaire d'une boutique active ne peut pas supprimer son compte : il transfère d'abord la propriété (« Paramètres › Membres ») ou programme la suppression de l'espace.
- Pendant les 30 jours de grâce, se reconnecter affiche « Compte désactivé » avec « Annuler la suppression » et « Exporter mes données ». L'annulation ne rend pas l'accès aux boutiques quittées : leur propriétaire doit vous réinviter.
- Les réglages de la boutique s'appliquent à tous les membres ; profil, sécurité, langue d'interface et notifications sont personnels.
- Un membre en lecture seule voit les pages de réglages mais ne peut rien enregistrer.
- Pour garder une copie des données de la boutique avant sa suppression, utilisez les boutons « Exporter » des listes et des rapports.
