# Stock et inventaires

Djaber suit le stock de chaque produit et de chaque variante. Chaque entrée ou sortie est un mouvement daté, avec son motif et son auteur. Ce chapitre explique les modes de stock, le stock réservé, les ajustements, les alertes et les inventaires.

## Où le trouver

- Menu, rubrique **STOCK** › « Tableau de bord stock » : produits actifs, stock faible, valeur du stock et produits sous leur seuil.
- Fiche produit, bloc « Stock » : stock, « RÉSERVÉ », « DISPONIBLE POUR L’IA » et « SEUIL D’ALERTE ».
- « Mouvements » et « Inventaires » : en mode avancé uniquement.
- « Paramètres » › « Mode stock » : le choix du mode.

## Choisir le mode de stock

| Mode | Ce que vous voyez |
|---|---|
| Simple | Produits (variantes comprises), commandes, clients, livraison. Pas de prix de revient, d'achats ni de caisse. |
| Avancé | Tout le mode simple, plus : prix de revient et marges, « Mouvements », « Fournisseurs », « Achats », « Ventes », « Caisse », « Inventaires ». |

1. Ouvrez « Paramètres » › « Mode stock ».
2. Cliquez sur la carte « Simple » ou « Avancé ». Le passage en mode avancé est immédiat ; le retour en mode simple demande une confirmation (« Passer en mode simple »).

Le mode ne change que les écrans : rien n'est supprimé. Seuls le propriétaire et les admins changent de mode. En mode avancé, la même page propose la « Marge cible (%) » visée par les recommandations de prix.

## Stock, réservé et disponible

- **Stock** : les unités physiquement présentes.
- **Réservé** : les unités des commandes nouvelles, pas encore confirmées. Elles restent dans le stock mais ne sont plus proposées.
- **Disponible pour l'IA** : stock moins réservé. C'est ce que l'agent peut vendre.

Une commande qui demande plus que le disponible est refusée, avec le détail (par exemple « 14 en stock, 12 réservés par d'autres commandes, 2 disponibles »). Quand vous confirmez une commande, ses unités sortent du stock ; si vous l'annulez, sa réservation est libérée ou ses unités reviennent en stock.

> Avec « Accepter les commandes en rupture de stock » (fiche produit), rien n'est réservé : le produit reste commandable à stock 0 et son stock peut passer sous zéro. L'agent prend la commande et prévient, dans le récapitulatif et la confirmation, que la livraison peut prendre un peu plus de temps. Vous pouvez décocher l'option à tout moment ; un stock négatif le reste jusqu'à une « Entrée » ou un « Définir ».

## Ce qui fait bouger le stock

| Événement | Effet | Motif du mouvement |
|---|---|---|
| Nouvelle commande | Réservation, aucune sortie | — |
| Commande confirmée | Sortie | « Commande confirmée » |
| Commande annulée | Réservation libérée (sans mouvement), ou unités déjà sorties remises en stock | « Commande annulée » |
| Retour avec « Réintégrer le stock » coché | Entrée | « Retour de commande » |
| Retour avec la case décochée | Aucune entrée, trace des articles perdus | « Perte » |
| Vente comptoir validée | Sortie | « Vente comptoir » |
| Vente annulée avec stock réintégré | Entrée | « Vente annulée » |
| Achat réceptionné | Entrée | « Achat reçu » |
| Inventaire validé | Correction de chaque écart | « Inventaire » |
| Import de produits | Entrée du stock du fichier | « Import » |
| Archivage avec « Sortir le stock restant » | Sortie | « Archivage » |
| Ajustement manuel | Entrée ou sortie | le motif choisi |

Les services ne sont jamais concernés : ils n'ont pas de stock.

## Ajuster le stock

1. Cliquez sur « Ajuster le stock » (fiche produit, menu « Actions » d'un produit, « Ajuster un stock » du tableau de bord ou « + Ajuster le stock » de la page Mouvements).
2. Choisissez le produit et, pour un produit à variantes, la variante : les ajustements se font toujours par variante.
3. Choisissez le type : « Entrée » (+ quantité), « Sortie » (− quantité) ou « Définir » (valeur exacte).
4. Saisissez la quantité et le motif (obligatoire). Pour une entrée : Alimentation (réception), Stock initial, Inventaire, Correction ou Autre. Pour une sortie : Casse, Perte, Inventaire, Correction ou Autre.
5. Ajoutez une note si besoin, vérifiez la ligne « Résultat : … passe de … à … », puis « Enregistrer l’ajustement ».

Avec le motif « Perte » ou « Casse » (mode avancé), la fenêtre affiche avant l'enregistrement ce que ces unités vous coûtent : « Valeur qui sort du stock : 1 500 DA (3 × 500 DA, prix d'achat). » La ligne n'apparaît pas si le produit n'a pas de prix d'achat.

Une sortie plus grande que le stock est refusée (« Stock insuffisant ») : réduisez la quantité, choisissez « Définir », ou cochez « Forcer (stock négatif) ». Pour un produit qui accepte les commandes en rupture, la sortie passe sous zéro directement.

## Suivre les mouvements

La page « Mouvements » (mode avancé) est le journal de toutes les entrées et sorties : date, quantité, stock avant et après, référence (commande, vente, achat, inventaire), motif et auteur. La colonne « VALEUR » donne le montant de chaque mouvement : quantité × prix d'achat d'une unité au moment du mouvement (« — » si le produit n'avait pas de prix d'achat). La tuile « pertes et casse » additionne, pour la période et les filtres choisis, la valeur des unités sorties avec le motif « Perte » ou « Casse », et rappelle le nombre d'unités ; si certaines n'avaient pas de prix d'achat, elle le dit (« dont 2 sans prix d'achat, non comptées »). Elle se filtre et s'exporte (« Exporter CSV », avec les colonnes « Prix d'achat unitaire (DA) » et « Valeur (DA) »). « Voir le stock à cette date », dans le menu d'une ligne, affiche tout votre stock à la fin de cette journée.

Un mouvement ne se modifie ni ne se supprime. « Contre-passer » crée le mouvement inverse d'un ajustement manuel ou d'un import ; les autres se corrigent depuis leur document ou par un nouvel ajustement.

## Alertes de stock faible

- Fixez le « SEUIL D’ALERTE » sur le produit, ou sur chaque variante. Un produit est en stock faible quand son stock atteint ce seuil ou passe en dessous, et en rupture à 0.
- Vous recevez une notification quand le stock descend au seuil (stock faible) ou à 0 (rupture), au plus une fois par jour pour chaque produit ou variante.
- Le tableau de bord les liste avec « Ajuster » (mode simple) ou « Réapprovisionner » (mode avancé : ouvre un nouvel achat prérempli). Le filtre « Stock faible » de la liste Produits et le rapport « Stock faible / rupture » les montrent aussi.

## Faire un inventaire

1. « Inventaires » › « Lancer un inventaire ».
2. Choisissez le périmètre : « Tout le stock », « Produits en alerte seulement » ou une catégorie (sous-catégories comprises). Cochez si vous le voulez « Bloquer les ventes comptoir pendant le comptage » ; les commandes et l'agent IA ne sont jamais bloqués.
3. Cliquez sur « Commencer ». Imprimez si besoin la « Feuille de comptage ».
4. Saisissez la quantité comptée de chaque ligne : elle est enregistrée aussitôt. Les vues « À compter » et « Écarts » vous aident à finir.
5. Pour une ligne dont l'écart dépasse 10 %, une note est obligatoire.
6. Cliquez sur « Valider l'inventaire », relisez le résumé (lignes comptées, écarts, valeur), puis « Valider (n mouvements) » ou « Reprendre le comptage ».

## Règles de fonctionnement

- Le stock ne passe sous zéro que pour un produit qui accepte les commandes en rupture, ou par un ajustement forcé.
- Le stock d'un produit à variantes est la somme de ses variantes et ne se modifie jamais directement.
- Les ajustements sont réservés au propriétaire et aux admins ; tous les membres consultent le stock et les mouvements.
- Un seul inventaire à la fois. Le propriétaire et les admins le lancent, le valident ou l'annulent ; tout membre peut saisir les quantités.
- Pendant un inventaire, le stock théorique suit les commandes et ventes du moment : l'écart calculé à la validation est réel. Une ligne non comptée ne change pas, et « Annuler l'inventaire » ne crée aucun mouvement.
- La valeur du stock ne compte que les produits suivis ; un article sans prix de revient est exclu de la valeur au coût.
- La valeur d'un mouvement est figée : elle garde le prix d'achat du jour du mouvement, même si vous changez ce prix ensuite. Une perte contre-passée ne compte plus dans « pertes et casse ». Les mouvements d'avant le 22/12/2026 ont reçu le prix d'achat que le produit avait ce jour-là.

## Questions fréquentes

### Pourquoi « Disponible pour l'IA » est-il plus bas que mon stock ?

Des commandes nouvelles réservent des unités. Confirmez-les ou annulez-les pour que le chiffre se mette à jour.

### Combien m'ont coûté mes pertes et ma casse ?

Dans « Mouvements », choisissez la période : la tuile « pertes et casse » affiche le total en DA. Pour le détail, filtrez sur le motif « Perte » ou « Casse » : chaque ligne affiche sa valeur.

### J'ai fait une erreur d'ajustement, comment la corriger ?

Dans « Mouvements », menu de la ligne › « Contre-passer », ou faites un nouvel ajustement en sens inverse.
