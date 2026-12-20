# Clients

La liste « Clients » réunit toutes les personnes qui ont écrit à votre page, commandé ou acheté chez vous. Chaque client a une fiche unique, reconnue par son numéro de téléphone : ses commandes, ses ventes, ses conversations, son niveau de risque et vos étiquettes s'y retrouvent. Djaber tient ces chiffres à jour tout seul, à chaque commande.

## Où le trouver

- Menu « Clients » : la liste, avec « + Nouveau client » et « Exporter » (propriétaire et admins) en haut.
- Cliquez sur un client pour ouvrir sa fiche dans un panneau ; « Précédent » et « Suivant » passent au client voisin.
- La fiche s'ouvre aussi depuis une commande (« Fiche client »), une conversation de la « Boîte de réception » ou une notification.

> Tous les membres voient, créent et modifient les clients. Fusionner, archiver, supprimer et exporter sont réservés au propriétaire et aux admins.

## Comment les clients sont créés

| Origine | Ce qui se passe | Source affichée |
|---|---|---|
| Une conversation | Dès qu'une personne écrit à votre page sur Messenger ou Instagram, Djaber crée une fiche « À COMPLÉTER » à son nom Facebook ou Instagram (ou « FB User ·123456 » si le nom n'est pas connu). | IA |
| Une commande de l'IA | L'agent complète la fiche avec le nom, le téléphone et l'adresse donnés par le client. | IA |
| Une commande saisie | Le formulaire cherche le client par son téléphone ; s'il n'existe pas, il est créé. | MANUEL |
| Un import de commandes | Chaque ligne retrouve le client par son téléphone ou le crée. | IMPORT |
| À la main | Bouton « + Nouveau client ». | MANUEL |
| Une intégration | Création par une application connectée. | API |

**Créer un client à la main**
1. Cliquez sur « + Nouveau client ».
2. Saisissez le nom et le téléphone (obligatoires), puis si besoin « Téléphone 2 », l'e-mail, les étiquettes, la wilaya, la commune et l'adresse (elle devient l'adresse par défaut de ses commandes) et des notes.
3. Enregistrez. Si le numéro appartient déjà à un client, Djaber propose « Utiliser ce client » au lieu de créer un doublon.

## La liste des clients

Chaque ligne affiche le client et son badge, le téléphone, la source, « CMD. + VENTES », « DÉPENSÉ », la date de « DERNIÈRE » commande, les « ÉTIQUETTES » et la date de création.

- **Recherche** : « Nom ou téléphone ».
- **Filtres rapides** : « Source », « Étiquettes », « Période » (date de création), et deux boutons :
  - « À relancer » : les clients intéressés sans commande confirmée (commande restée « Nouvelle » ou annulée, ou conversation sans commande), clients bloqués exclus ;
  - « Archivés » : les clients archivés.
- **« Filtres »** ouvre le panneau complet : canal, « Sans conversation », nombre de commandes et ventes (« ≥ 2 commandes ou ventes », « Jamais commandé ni acheté », « Clients retournés »), total dépensé, dernière commande (« < 30 j », « 30 – 90 j », « > 90 j (inactifs) », « Jamais »), wilaya, « QUALITÉ DE LA FICHE » (« Fiche incomplète », « Sans téléphone », « Sans adresse », « Doublons probables »), risque élevé, clients bloqués, et le tri.
- **Actions groupées** : cochez des clients, puis « Étiquettes », « Exporter » ou « Supprimer ».

Comme pour les commandes, les filtres sont dans l'adresse de la page et « Vues » enregistre la liste réglée.

## La fiche client

- En haut : trois chiffres, « COMMANDES + VENTES », « DÉPENSÉ » et le taux de « RETOURS ».
- Des bandeaux signalent une fiche incomplète, un client bloqué, archivé ou issu d'une fusion.
- **CONTACT** : téléphone (normalisé), e-mail, « ADRESSE PAR DÉFAUT », « CANAUX » (Messenger, Instagram), étiquettes et notes.
- **COMMANDES** : les dernières commandes, avec « Voir les N » pour la liste complète.
- **VENTES COMPTOIR** (si vous en faites) et le reste dû sur ces ventes.
- **CONVERSATIONS** : ses conversations, à ouvrir d'un clic.
- « Nouvelle commande pour … » crée une commande avec le client déjà rempli.

Le menu « Actions » propose : « Modifier » (ou « Compléter la fiche »), « Fusionner avec un client existant », « Ouvrir la conversation », « Nouvelle commande », « Voir ses commandes », « Étiquettes », « Exporter la fiche », « Marquer « risque » » (ou « Retirer « risque » »), « Bloquer le client » (ou « Débloquer le client »), et « Archiver le client » ou « Supprimer le client ».

## Les étiquettes

Les étiquettes sont vos propres mots pour classer les clients : « fidèle », « vip », « grossiste »…

1. Ouvrez « Étiquettes » dans le menu du client, ou cochez plusieurs clients puis « Étiquettes ».
2. Cliquez sur une étiquette pour l'ajouter ou la retirer, ou tapez-en une nouvelle (« + nouvelle étiquette (40 caractères max) »).
3. Enregistrez.

Un client porte 20 étiquettes au plus. Elles servent à filtrer la liste « Clients » et figurent dans l'export.

## Le badge et le niveau de risque

| Badge | Signification |
|---|---|
| « FIABLE » | Au moins une commande livrée et aucun retour |
| « INCONNU » | Aucune commande pour l'instant |
| « RISQUE » | Client à surveiller (règles ci-dessous, ou marqué à la main) |
| « BLOQUÉ » | Client bloqué : ses commandes sont refusées |
| « À COMPLÉTER » | Fiche créée depuis une conversation, dont le téléphone n'est pas encore connu |

Djaber passe automatiquement un client en « RISQUE » quand il a :
- 3 commandes annulées ou plus en 30 jours ;
- 2 commandes retournées ou plus en 90 jours (ce nombre se règle dans « Paramètres » › « Sécurité » › « Règles automatiques ») ;
- une commande annulée pour « Faux numéro » dans les 90 derniers jours.

Le niveau est recalculé à chaque changement de commande et chaque nuit : un client redevient normal quand ces conditions ne sont plus remplies. Vous pouvez aussi choisir « Marquer « risque » » ou « Retirer « risque » » : votre choix est alors gardé, la règle automatique ne le modifie plus. Selon vos règles automatiques, la conversation d'un client « risque » peut être transférée à un membre de l'équipe.

## Fusionner, archiver, supprimer

**Fusionner deux fiches** (propriétaire et admins)
1. Ouvrez l'une des deux fiches et choisissez « Fusionner avec un client existant ».
2. Recherchez l'autre fiche par nom ou téléphone.
3. Cliquez sur la fiche à conserver, puis « Confirmer la fusion ».

Les commandes, conversations et notes passent sur la fiche conservée ; un téléphone ou une adresse manquants sont complétés. La fusion est irréversible.

**Archiver ou supprimer**
- Un client qui a des commandes ou des ventes est **archivé** : il sort des listes et de la recherche, mais ses commandes et ventes restent visibles. Retrouvez-le avec le bouton « Archivés » et choisissez « Restaurer le client ». Une nouvelle commande avec son numéro le restaure aussi.
- Un client sans commande ni vente est **supprimé** : il disparaît des listes ; ses conversations restent dans la boîte de réception, sans fiche.

## Règles de fonctionnement

- Un numéro de téléphone correspond à un seul client dans votre boutique. Les numéros sont normalisés (0555 12 34 56, +213 555 12 34 56… désignent le même client).
- Une commande saisie ou importée avec le numéro d'un client existant est rattachée à sa fiche ; une commande avec le numéro d'un client archivé le restaure.
- « CMD. + VENTES » compte les commandes non annulées et les ventes comptoir.
- « DÉPENSÉ » additionne les commandes livrées et les ventes comptoir ; les commandes annulées ne comptent pas.
- Les chiffres d'un client ne sont jamais saisis à la main : ils sont recalculés à partir de ses commandes et ventes.
- Un client bloqué voit ses commandes refusées ; le formulaire de commande vous prévient (« Client bloqué ») et vous laisse « Créer quand même ».
- L'export des clients contient la colonne « Risque » (BLOQUÉ, RISQUE ou FIABLE) et vos étiquettes.

## Questions fréquentes

### J'ai deux fiches pour la même personne, que faire ?
C'est le cas, par exemple, quand elle a commandé avec deux numéros différents. Utilisez le filtre « Doublons probables », puis « Fusionner avec un client existant » sur l'une des deux fiches.

### Pourquoi un client est-il marqué « RISQUE » sans que je l'aie fait ?
Il remplit l'une des règles automatiques : annulations répétées, retours, ou faux numéro. Si vous lui faites confiance, choisissez « Retirer « risque » ».

### Pourquoi beaucoup de fiches « À COMPLÉTER » ?
Chaque personne qui écrit à votre page a sa fiche, même sans commander. Elle se complète dès qu'elle commande ; le filtre « À relancer » vous aide à recontacter ces clients intéressés.
