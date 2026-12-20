# Achats et fournisseurs

Les achats enregistrent ce que vous commandez à vos fournisseurs. Le stock n'augmente qu'à la réception, et chaque réception recalcule le prix de revient moyen de vos produits, donc vos marges. Les paiements aux fournisseurs sortent automatiquement de la caisse.

## Où le trouver

- Menu, rubrique **STOCK** › « Fournisseurs » et « Achats ».
- Fiche produit, bloc « Prix & marge » : coût moyen pondéré, dépenses et marge.
- Ces écrans n'existent qu'en mode de stock avancé (« Paramètres » › « Mode stock ») et sont réservés au propriétaire et aux admins.

## Ajouter un fournisseur

1. « Fournisseurs » › « + Nouveau fournisseur ».
2. Saisissez le nom (obligatoire) et, si vous le voulez, le téléphone, l'e-mail, l'adresse, le « Délai de paiement (j) », le « Délai de livraison moyen (j) », les « Conditions » et des « Notes ».
3. Enregistrez.

La fiche d'un fournisseur affiche ce que vous lui avez acheté, ce que vous lui devez, son délai moyen et ses derniers achats. Son menu « Actions » propose « Modifier », « Nouvel achat », « Enregistrer un paiement », « Désactiver » et « Supprimer ».

## Créer un achat

1. « Achats » › « + Nouvel achat » (ou « Nouvel achat » depuis un fournisseur).
2. Choisissez le fournisseur (« + Nouveau fournisseur » si besoin), et éventuellement la date prévue (« Prévu le ») et le « N° facture ».
3. Ajoutez les produits par leur nom, SKU ou code-barres. Pour chaque ligne : la variante si le produit en a, la quantité et le « Coût u. » (obligatoire ; tapez 0 pour un article gratuit).
4. Ajoutez si besoin la « Taxe (DA) » et la « Livraison (DA) ». Si vous avez déjà versé un acompte, saisissez-le dans « Payé (DA) » avec son mode.
5. Cliquez sur « Brouillon » pour le garder en préparation, ou sur « Commander » pour le passer à « Commandé ».

Un achat passe par les statuts « Brouillon » → « Commandé » → « Reçu en partie » → « Reçu », ou « Annulé ». Il est signalé « (retard) » quand sa date prévue est dépassée. Tant qu'il est « Brouillon » ou « Commandé », « Modifier » permet de changer ses lignes.

## Réceptionner la marchandise

1. Ouvrez l'achat et cliquez sur « Réceptionner ».
2. Pour chaque ligne, saisissez la quantité « Reçu aujourd'hui ». Corrigez le coût unitaire s'il a changé ; « Ajouter une ligne reçue » ajoute un article livré en plus.
3. Indiquez la « Date de réception », le « N° facture fournisseur » et, si vous payez sur place, le « Paiement à la réception (DA) » (le « solde dû après » s'affiche).
4. Cliquez sur « Valider la réception ».

Chaque ligne reçue crée un mouvement d'entrée « Achat reçu ». L'achat passe « Reçu en partie » ou « Reçu ». Une quantité reçue supérieure à la quantité commandée est acceptée : le bon de commande est complété.

## Le prix de revient et la marge

À chaque réception, le prix de revient du produit (ou de la variante) devient la moyenne pondérée du stock déjà présent et des unités reçues, arrondie au dinar.

> Exemple : vous avez 10 unités à 1 000 DA et vous en recevez 20 à 1 300 DA. Le nouveau prix de revient est (10 × 1 000 + 20 × 1 300) ÷ 30 = 1 200 DA.

- Seul le coût unitaire des lignes compte : la taxe et la livraison de l'achat s'ajoutent au total dû, pas au prix de revient.
- Si un produit n'a encore aucun prix de revient, il prend le coût unitaire de la première réception.
- Si le coût change lors d'une nouvelle réception, les unités déjà reçues gardent leur coût.

Sur la fiche produit, bloc « Prix & marge », « + Dépense » ajoute une dépense propre au produit (Marketing, Livraison, Emballage, Douane, Stockage, Autre), soit « Par unité vendue », soit « Fixe (répartie sur les ventes de la période) ». Le coût réel est le coût moyen pondéré plus les dépenses par unité ; une dépense fixe est répartie sur les unités vendues des 30 derniers jours (commandes livrées et ventes comptoir validées). La marge est (prix de vente − coût réel) ÷ prix de vente. L'aperçu affiche la nouvelle marge avant l'enregistrement. Ces dépenses servent au calcul de la marge ; elles n'ajoutent pas de ligne en caisse.

## Payer un fournisseur

- Sur un achat : « Payer le solde », puis le montant et le mode.
- Sur un fournisseur : « Enregistrer un paiement », puis le montant (au plus le solde dû), « Affecter à » un achat précis ou « Au plus ancien », et une « Référence / note ».

Chaque paiement crée une ligne de sortie verrouillée en Caisse (« Achat … (paiement fournisseur) ») et met à jour le montant payé de l'achat. Le solde dû reste visible sur l'achat, sur la fiche du fournisseur et dans le rapport « Achats par fournisseur ».

## Annuler, supprimer, dupliquer

- « Annuler l'achat » est possible tant que l'achat n'est pas entièrement reçu. Si rien n'a été reçu, les paiements et leurs lignes de caisse sont retirés. Si une partie a été reçue, ces unités restent en stock et restent dues au fournisseur ; seul le reste n'est plus dû.
- « Supprimer » n'est possible que pour un achat « Brouillon » ou « Commandé » sans aucun paiement.
- « Dupliquer » crée une copie en brouillon ; « Imprimer le bon de commande » produit le document à envoyer au fournisseur.

## Règles de fonctionnement

- Le stock n'augmente qu'à la réception ; commander ne change pas le stock.
- Une réception validée ne s'annule pas : corrigez le stock par un ajustement.
- Le total d'un achat est la somme des lignes (quantité × coût unitaire), plus la taxe et la livraison.
- Les services et les produits sans suivi de stock ne peuvent pas être achetés.
- Pour un produit à variantes, chaque ligne d'achat porte sur une variante.
- Un fournisseur sans achat se supprime ; un fournisseur qui a des achats se désactive seulement, et son historique est conservé. Un fournisseur désactivé ne reçoit plus de nouvel achat : réactivez-le d'abord.
- Un paiement ne peut pas dépasser ce qui reste dû. Il est refusé si la journée de caisse est clôturée : rouvrez-la d'abord (voir le chapitre Ventes et caisse).
- Tant qu'aucun prix de revient n'est connu, la marge du produit n'est pas calculée et s'affiche « — ».

## Questions fréquentes

### J'ai reçu moins que prévu, que faire ?

Saisissez la quantité réellement reçue : l'achat passe « Reçu en partie ». Réceptionnez le reste plus tard, ou annulez l'achat pour ne plus devoir les unités manquantes.

### Je me suis trompé dans une réception déjà validée.

Elle ne s'annule pas. Corrigez la quantité avec « Ajuster le stock » (motif « Correction »).

### Pourquoi la marge de mon produit a-t-elle changé sans que je touche au prix ?

Une réception a modifié le coût moyen pondéré, ou une dépense produit a été ajoutée. Les dépenses fixes dépendent aussi du nombre d'unités vendues sur les 30 derniers jours.
