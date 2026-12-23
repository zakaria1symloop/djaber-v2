# Djaber — fiche de test pour la cliente

Version en ligne du 20/12/2026 · fonctions existantes uniquement

Chaque ligne se teste en quelques minutes. Cochez « OK » ou « Pas OK » et écrivez ce que vous avez vu dans « Remarque ». Les numéros « ligne » renvoient au fichier Excel de suivi ; « PV » renvoie aux procès-verbaux signés.

## Avant de commencer (important)

1. **Coupez l'envoi automatique.** Livraison › Transporteurs : l'interrupteur « Envoi automatique au transporteur » doit être éteint. S'il est allumé, confirmer une commande crée un vrai colis chez le transporteur.
2. **Ne cliquez pas sur « Envoyer au transporteur »** pendant ces tests : ce bouton crée un vrai colis.
3. **Créez un produit de test** : nom « TEST fiche », prix 1 000 DA, stock 10. Attendez qu'il soit « VALIDÉ DJABER » avant les tests avec l'IA (parties 9 et 10).
4. **Utilisez votre propre numéro de téléphone** comme client de test.
5. **Ne payez aucun lien avec une vraie carte.**
6. À la fin, annulez les commandes de test et archivez le produit.

## 1. Commande à la main et stock

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 1.1 | Commandes › nouvelle commande : 2 × « TEST fiche », livraison à domicile, votre numéro. Enregistrez. Ouvrez le produit. | Commande « Nouvelle ». Produit : stock 10, réservé 2. Aucun mouvement de stock. | | |
| 1.2 | Confirmez la commande. Ouvrez le produit, puis ses mouvements. | Commande « Confirmée » et « Non envoyée ». Stock 8, réservé 0. Un mouvement « Commande confirmée » de 2 unités. | | |
| 1.3 | Annulez cette commande confirmée. | Stock revenu à 10. Un mouvement « Commande annulée ». | | |
| 1.4 | Créez une autre commande de 2 unités et annulez-la sans la confirmer. | Stock 10, réservé 0. Aucun mouvement. | | |

## 2. Ce qu'on peut modifier selon le statut (ligne 37)

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 2.1 | Commande « Nouvelle » : ouvrez-la et utilisez chaque lien « Modifier » (articles, contact, adresse, note). | Tout se modifie. | | |
| 2.2 | Confirmez-la, puis passez-la « En préparation ». Essayez les mêmes liens. | Tout se modifie encore. | | |
| 2.3 | Passez-la « Expédiée » en livraison propre (sans transporteur). | Articles verrouillés, avec la phrase « Articles verrouillés : la commande est partie en livraison (annulez l'expédition pour les modifier). ». Contact, adresse et note se modifient. | | |
| 2.4 | Passez-la « Livrée ». | Bandeau « lecture seule ». Articles, contact et adresse ne se modifient plus (« Commande clôturée. »). Une note peut encore être écrite. | | |
| 2.5 | Ouvrez une commande annulée. | Même résultat que 2.4. | | |

## 3. Changer la quantité d'une commande (ligne 37, PV-01 R2)

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 3.1 | Produit « TEST fiche » à 8 en stock. Créez une commande de 5 unités. Modifiez-la pour passer à 8. | Accepté : les 5 unités déjà réservées sont celles de cette commande. | | |
| 3.2 | Essayez de passer à 9. | Refusé : « Stock insuffisant pour … (8). 8 en stock, aucun réservé par d'autres commandes, 8 disponibles. » | | |

## 4. Page d'origine de chaque commande (ligne 104, PV-03 D4)

La page s'affiche seulement pour les commandes venues d'une conversation, et seulement si la boutique a plusieurs pages connectées (une page Facebook et son compte Instagram comptent pour deux).

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 4.1 | Commandes, sur un grand écran (fenêtre de plus de 1536 px de large). Vérifiez dans « Affichage » que « Source » est coché. | Colonne SOURCE : « FB · nom de la page » ou « IG · compte ». | | |
| 4.2 | Même liste sur un ordinateur portable. | Pas de colonne SOURCE : la page est écrite en petit, en gris, **sous le numéro de la commande**. | | |
| 4.3 | Dans « Affichage », décochez « Source ». | La page disparaît de la liste. Recochez « Source » pour la revoir. | | |
| 4.4 | Utilisez le filtre « Page » et choisissez une page. | Seules les commandes de cette page restent. | | |
| 4.5 | Regardez une commande saisie à la main ou importée. | Aucune page affichée : c'est normal, elle ne vient pas d'une conversation. | | |

## 5. Envoi automatique au transporteur (ligne 110, PV-03 D5)

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 5.1 | Livraison › Transporteurs : notez l'état de l'interrupteur « Envoi automatique au transporteur » dans chacune de vos boutiques. | À noter dans « Remarque » pour chaque boutique. | | |
| 5.2 | Interrupteur éteint : confirmez une commande de test. | La commande reste « Confirmée » et « Non envoyée ». Aucun colis. | | |
| 5.3 | Pour information, sans le tester : interrupteur allumé. | Confirmer une commande crée le colis chez le transporteur par défaut, et la commande passe « Expédiée » à ce moment-là. | | |

## 6. Rôles et facturation (ligne 97)

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 6.1 | Connectez-vous avec un compte « admin » de la boutique. Ouvrez Paramètres › Plan & facturation. | L'admin lit le plan et les factures. Les boutons d'achat (plan, « Acheter un pack », « Payer ») sont grisés. | | |
| 6.2 | Connectez-vous avec un compte « opérateur ». | Aucune entrée « Plan & facturation » dans Paramètres. | | |

## 7. Produit validé puis modifié (ligne 71)

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 7.1 | Sur « TEST fiche » (validé), changez le nom, puis le prix, puis la description, puis le stock. | Après chaque changement le produit reste « VALIDÉ DJABER ». Il ne repart pas en validation. | | |

## 8. Filtres des rapports (lignes 85 et 87)

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 8.1 | Ouvrez un rapport, filtre « Produit », choisissez un produit. Rechargez la page. | Le bouton affiche « Produit : nom du produit », avant et après le rechargement. | | |
| 8.2 | Dans une boutique de plus de 25 produits, ouvrez la liste du filtre « Produit ». | La liste finit par « N produits affichés sur M : tapez un nom ou un SKU pour trouver les autres ». | | |

## 9. Pack proposé par l'IA (ligne 86)

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 9.1 | Recommandations › Ventes croisées › « + Règle manuelle » : type pack, entre « TEST fiche » et un autre produit validé en stock, remise 100 DA. | La règle apparaît dans la liste : « Pack -100 DA », active. | | |
| 9.2 | Dans le chat de test de l'agent, commandez 1 × « TEST fiche » jusqu'au récapitulatif. | Le récapitulatif finit par une ligne « 🎁 Pack : ajoutez … pour … DA au lieu de … DA. Écrivez « pack » pour l'ajouter. ». Si rien n'est proposé, notez-le avec l'heure. | | |
| 9.3 | Répondez « pack », puis « oui ». | Nouveau récapitulatif avec les deux produits et la ligne « Remise pack : -100 DA ». Après « oui » : une commande avec les deux produits et la remise. | | |
| 9.4 | Refaites 9.2 et répondez « non », puis « oui ». | « D'accord, sans le pack. », puis une commande avec le premier produit seul, sans remise. | | |

## 10. L'IA dans le chat de test

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 10.1 | Demandez « TEST fiche » par son nom. | L'IA le propose avec son prix (1 000 DA). | | |
| 10.2 | Mettez le stock d'un produit de test à 0, option « Accepter les commandes en rupture de stock » activée. Demandez ce produit. | L'IA le propose comme un produit commandable (PV-03 D2). | | |
| 10.3 | Même produit, option désactivée. Demandez-le. | L'IA dit qu'il est en rupture et ne prend pas la commande. Une ligne apparaît dans « Commandes non finalisées » avec le produit et la raison « Rupture de stock ». | | |
| 10.4 | Passez une commande par l'IA, puis demandez de changer la quantité avant de la confirmer dans la boutique. | L'IA remplace la commande tant qu'elle est « Nouvelle ». | | |
| 10.5 | Confirmez cette commande dans la boutique, puis demandez à l'IA de l'annuler. | L'IA ne l'annule pas : la conversation passe à l'équipe. | | |
| 10.6 | Sans aucune commande, écrivez « où est ma commande ? ». | L'IA n'invente pas de commande. | | |
| 10.7 | Avec une commande non envoyée, écrivez « où est ma commande ? ». | L'IA ne dit jamais qu'elle est « en route ». | | |

## 11. Lien de paiement en ligne

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 11.1 | Sur une commande de test non payée : « Lien de paiement ». **Ne payez pas.** | Le lien est créé (« CRÉÉ », valable 15 min) pour le total de la commande. | | |
| 11.2 | Sur une commande déjà payée, puis sur une commande annulée. | Bouton « Lien de paiement » grisé : « Commande déjà entièrement payée. » ; « Paiement verrouillé (commande clôturée). » | | |
| 11.3 | Attendez 15 minutes sans payer, rouvrez la commande. | Le lien est « EXPIRÉ », la commande est de nouveau « non payée », et « Générer un nouveau lien » donne une nouvelle adresse. | | |

## 12. Interface en arabe (PV-01 R6)

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 12.1 | Passez l'interface en arabe. Ouvrez la liste des commandes et une commande. | Les montants et les numéros de téléphone se lisent de gauche à droite (« 14 000 », jamais « 000 14 »). | | |
| 12.2 | Ouvrez une conversation qui contient un prix. | Même résultat dans les messages. Si un prix est inversé **dans Messenger sur le téléphone du client**, joignez une capture d'écran : nous ne pouvons pas le voir de notre côté. | | |

## 13. Import de commandes à domicile (PV-01 R3)

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 13.1 | Importez un fichier d'une commande **à domicile** avec wilaya et commune. Confirmez-la, puis annulez-la. | La commande importée se comporte comme une commande saisie à la main : réservée tant qu'elle est « Nouvelle », stock retiré à la confirmation, stock rendu à l'annulation. | | |

Les commandes **au bureau** importées ont un défaut connu (voir plus bas) : inutile de les tester avant la correction.

## 14. Chiffres

| N° | Étapes | Résultat attendu | OK / Pas OK | Remarque |
|---|---|---|---|---|
| 14.1 | Notez le chiffre d'affaires du jour dans Statistiques. Passez une commande de test de 1 000 DA à « Livrée ». Rechargez. | Le chiffre d'affaires a augmenté du total de la commande. | | |
| 14.2 | Ouvrez la fiche du client de test. | Le total de ses commandes correspond aux commandes livrées. | | |

## Points déjà connus (inutile de les signaler)

Ces points sont enregistrés chez nous. Ils ne sont pas encore corrigés dans cette version.

| Point | Ce que vous verrez aujourd'hui |
|---|---|
| Ligne 45 (PV-03 D1, demande à l'étude) | La phrase sur le délai de livraison apparaît dans le récapitulatif et la confirmation quand la quantité dépasse le stock. |
| Ligne 80 (PV-03 D3) | Une commande au bureau importée revient « à domicile » ou est refusée « Adresse invalide ». |
| Ligne 88 (PV-01 R5) | Une ligne de « Commandes non finalisées » garde l'ancien produit et l'ancienne raison. |
| Ligne 94 | La fiche d'un produit en rupture est envoyée avec sa photo. |
| Ligne 95 | Pas de bouton « Forcer » quand la quantité dépasse le stock. |
| Ligne 100 | « CMD-… (20/12) » sans l'année. |
| Ligne 87 | Le filtre « Client » d'un rapport affiche « 1 sélectionné » au lieu du nom. |
| Ligne 85 | La liste des fournisseurs d'un filtre s'arrête à 100. |
| Statistiques | « Taux de livraison » peut dépasser 100 % quand la boutique livre elle-même. |
| Commande retournée | « stock réintégré » reste affiché même si la marchandise n'a pas été remise en stock. |
| Export des commandes | Un compte Instagram est écrit avec une apostrophe devant (« '@… ») dans la colonne « Canal ». |
