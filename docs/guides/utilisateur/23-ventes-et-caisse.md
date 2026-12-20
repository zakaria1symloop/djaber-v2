# Ventes comptoir et caisse

Les ventes comptoir enregistrent ce que vous vendez en boutique, hors Messenger et Instagram : le stock sort à la validation et l'argent entre en caisse. La caisse est le journal de tout l'argent qui entre et qui sort ; chaque soir, vous pouvez compter votre tiroir et clôturer la journée.

## Où le trouver

- Menu, rubrique **STOCK** › « Ventes » (page « Ventes comptoir ») et « Caisse ».
- Ces écrans n'existent qu'en mode de stock avancé (« Paramètres » › « Mode stock ») et sont réservés au propriétaire et aux admins.

## Enregistrer une vente comptoir

1. « Ventes » › « + Nouvelle vente ».
2. Scannez ou cherchez les produits (nom, SKU, code-barres). Choisissez la variante si le produit en a, puis la quantité. Le prix unitaire peut être changé ligne par ligne.
3. Ajoutez si besoin une « Remise », en DA ou en %.
4. « Client (facultatif) » : cherchez un client existant, ou saisissez un nom et un téléphone (le client est créé s'il n'existe pas).
5. Choisissez le mode de paiement (Espèces, CCP / BaridiMob, Carte, Virement, Autre) et le « Montant reçu (DA) ». Djaber affiche la monnaie à rendre (« Rendu ») ou le reste à payer.
6. Cliquez sur « Valider la vente » : le stock sort, le montant reçu entre en caisse et le « Ticket PDF » est disponible. Ou cliquez sur « Brouillon » pour la finir plus tard.

Un brouillon ne sort pas de stock et ne fait entrer aucun argent. Vous le validez plus tard depuis la liste (« Valider la vente », avec une confirmation).

## Après la vente

Le menu « Actions » d'une vente propose :

- « Encaisser le reste » : pour une vente « Partielle » ; le montant entre en caisse et la vente passe « Payée » une fois tout réglé.
- « Modifier le paiement » : le mode et la note seulement.
- « Lier à un client » : la vente apparaît sur sa fiche et ses totaux sont recalculés.
- « Ticket PDF » : le ticket à imprimer.
- « Annuler la vente » : dans les 7 jours, avec un motif (« Retour client », « Produit défectueux », « Erreur de saisie » ou « Autre motif »). « Réintégrer le stock » et « Rembourser les … encaissés » sont cochés par défaut ; le remboursement ajoute une ligne « Remboursement » en caisse. Si vous décochez le remboursement, les lignes d'encaissement de la vente sont retirées de la caisse.
- « Supprimer » : uniquement un brouillon ou une vente non payée.

## Ce qui alimente la caisse

Les lignes automatiques (marquées AUTO) s'inscrivent seules et sont verrouillées :

| Type | D'où elle vient |
|---|---|
| Vente | Paiement d'une vente comptoir, et « Encaisser le reste » |
| Paiement commande | Acompte ou paiement enregistré sur une commande, ou argent encaissé à la livraison (mode « COD ») |
| Achat | Paiement à un fournisseur (sortie) |
| Remboursement | Vente annulée avec remboursement (sortie) |
| Frais | Frais de retour facturés par le transporteur (sortie) |
| Correction | Écart constaté à la clôture d'une journée |

Une ligne automatique disparaît avec sa source : commande annulée, paiements d'une commande retournée, achat annulé avant toute réception, vente annulée sans remboursement. Les dépenses produit (bloc « Prix & marge ») ne créent pas de ligne de caisse. Les lignes s'inscrivent aussi en mode simple : vous les retrouvez en passant en mode avancé.

## Ajouter un mouvement manuel

1. « Caisse » › « + Mouvement manuel ».
2. Choisissez le sens : « Entrée (apport, autre recette) » ou « Sortie (frais, retrait, salaire) ».
3. Saisissez le montant, le mode, le type (Apport, Retrait, Loyer, Salaire, Charges, Marketing, Frais, Autre), la date, le « Libellé » et, si vous voulez, une photo du reçu (« Justificatif »).
4. Enregistrez.

Pour corriger une ligne automatique, ouvrez son menu et choisissez « Corriger (ligne liée) » : une ligne de correction liée est ajoutée, l'originale reste. « Ouvrir la référence » ouvre la vente, la commande ou l'achat d'origine.

## Clôturer la journée

1. Dans « Caisse », sélectionnez un seul jour (« Aujourd'hui », « Hier » ou « Un jour »).
2. Cliquez sur « Clôturer la journée ».
3. Comparez le « Solde théorique (espèces) » à votre tiroir et saisissez le montant « Compté en caisse (DA) ».
4. En cas d'écart, la note est obligatoire. Cliquez sur « Clôturer ».

Le solde théorique est le montant compté à la clôture précédente, plus les entrées et moins les sorties en espèces du jour (COD compris). Un écart crée une ligne « Correction ». Le montant compté devient le solde d'ouverture du lendemain.

> Si le solde théorique est négatif, une sortie en espèces a probablement été saisie sans l'apport qui la finançait. Enregistrez cet apport avant de clôturer, sinon l'écart devient une correction.

## Rouvrir une journée clôturée

Une journée clôturée est verrouillée : aucun ajout ni aucune modification à cette date. Si aujourd'hui est clôturé, tout mouvement d'argent est refusé : vente encaissée, « Encaisser le reste », remboursement, paiement fournisseur, commande marquée livrée ou payée. Le message propose « Rouvrir la journée (Caisse) » au propriétaire et aux admins ; les autres membres lisent « Demandez à un administrateur de rouvrir la journée. ». Une vente en brouillon reste possible.

Pour rouvrir : affichez ce jour dans « Caisse », cliquez sur « Rouvrir la journée » et donnez un motif. L'action est journalisée et, s'il y avait un écart, la ligne de correction de la clôture est annulée par une ligne inverse. Clôturez de nouveau une fois vos saisies terminées.

## Règles de fonctionnement

- Une vente validée ne se modifie plus (articles, prix, remise) : annulez-la puis refaites-la.
- Une vente ne s'annule plus après 7 jours.
- Une vente payée en partie doit être liée à un client identifié.
- Une vente est refusée si le stock ne suffit pas, même pour un produit qui accepte les commandes en rupture.
- Pendant un inventaire lancé avec « Bloquer les ventes comptoir pendant le comptage », les nouvelles ventes sont bloquées ; les commandes et l'agent IA continuent.
- Les lignes automatiques ne se modifient ni ne se suppriment.
- Une ligne manuelle se modifie ou se supprime pendant 24 heures, par son auteur ou un admin, tant que sa journée n'est pas clôturée.
- « COD » désigne l'argent encaissé à la porte à la livraison ; un acompte ou un paiement reçu avant la livraison apparaît en « Espèces ».
- Les montants sont des nombres entiers de dinars. Le journal s'exporte avec « Exporter » et se retrouve dans le rapport « Journal de caisse ».

## Questions fréquentes

### Un client a payé en trop, comment le noter ?

Saisissez le montant reçu : Djaber calcule le « Rendu ». Seul le prix de la vente entre en caisse.

### J'ai validé une vente par erreur.

Ouvrez son menu › « Annuler la vente » avec le motif « Erreur de saisie », en laissant cochés la réintégration du stock et le remboursement.

### Je ne peux plus enregistrer de vente ce soir.

La journée est sans doute clôturée. Un admin doit la rouvrir dans « Caisse », ou enregistrez la vente en brouillon et validez-la le lendemain.
