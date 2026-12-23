# Plans, abonnements et crédits

Ce chapitre couvre l'argent de la plateforme : les plans proposés aux marchands, leurs abonnements et factures, les paiements reçus hors ligne, les crédits IA, les packs et les codes promo. Les modifications sont réservées aux rôles **Finance** et **Super admin**. Le Support peut offrir des crédits (1 000 au plus par geste). Les autres rôles consultent seulement.

## Où le trouver

- « Plans », « Abonnements & factures » et « Crédits & promos » dans le menu de la console.
- « Ajouter des crédits » et « Retirer des crédits » dans le menu « Actions ⌄ » d'une boutique (« Espaces de travail »).

## Gérer les plans

Chaque carte de plan montre le prix mensuel, les limites, les crédits par mois, les fonctions, le nombre d'abonnés et une étiquette : « VISIBLE », « MASQUÉ », « POPULAIRE » ou « ARCHIVÉ · n ABONNÉS RESTANTS ».

### Créer un plan

1. Cliquez « + Nouveau plan », ou « Dupliquer » sur un plan existant pour partir de ses valeurs : tout est repris (noms et descriptions dans les trois langues, prix, limites, fonctions, « Actif », « Visible »), sauf le « Slug », à saisir, et « Populaire », décoché.
2. Renseignez le nom en français, arabe et anglais, le « Slug » (identifiant, non modifiable ensuite), le « Prix mensuel (DA) » et le « Prix annuel (DA) » (la remise annuelle s'affiche toute seule), l'« Essai (jours) ».
3. Renseignez les « Limites (−1 = illimité) » (pages, agents, membres, produits, conversations, clés API, webhooks), les « Crédits / mois » et les fonctions incluses.
4. Réglez la visibilité : « Actif (souscriptible) », « Visible sur la page tarifs » (sinon le plan ne peut être attribué que depuis la console, pour une offre privée) et « Mis en avant « Populaire » » (un seul plan à la fois : le cocher ici le retire de l'autre plan). Un plan dont « Actif » est décoché porte la mention « INACTIF » : aucune boutique ne peut y souscrire tant que la case n'est pas cochée dans « Modifier ».
5. Cliquez « Créer le plan ». Il est créé en version 1.

### Modifier un plan

1. Cliquez « Modifier ». L'éditeur indique « version n → n+1 » et calcule l'**impact** : nombre d'abonnés, et boutiques qui dépasseraient une limite que vous baissez.
2. Cliquez « Enregistrer la version … » et saisissez la raison.
3. « Historique des versions » montre toutes les versions et leur impact.

Un nouveau prix s'applique à chaque abonné à son prochain renouvellement. Chaque abonné concerné est prévenu dès l'enregistrement (application et e-mail), avec son montant et sa date.

### Archiver, migrer ou supprimer

- « Archiver » cache le plan aux nouvelles souscriptions. Les abonnés le gardent. « Restaurer » le sort des archives, mais il reste masqué : pour le proposer de nouveau, ouvrez « Modifier » et recochez « Visible sur la page tarifs ». Une raison est demandée à chaque fois.
- « Migrer les abonnés » fait passer tous les abonnés vers un autre plan, tout de suite ou à leur prochaine période. La fenêtre explique ce qui se passe. « Immédiatement » garde la période déjà payée et remplace les crédits du plan. Vers le plan gratuit, les abonnés payants gardent leur plan jusqu'à la fin de leur période. Chaque propriétaire est prévenu.
- « Supprimer » n'est possible que si le plan n'a aucun abonné actif. Sinon, archivez-le ou utilisez « Migrer puis archiver » (les abonnés changent de plan à leur prochaine période). Une raison est demandée.
- Le plan gratuit ne peut être ni archivé ni supprimé : c'est le plan de repli de toutes les boutiques.

## Suivre les abonnements et les factures

En haut de « Abonnements & factures », cinq indicateurs : « DA MRR », « renouvellements sous 7 j », abonnements « en relance (impayés) », « essais → payant ce mois » et « factures à régulariser ». La page a quatre onglets : « Abonnements », « Factures », « Paiements manuels » et « Packs de crédits ».

Statuts d'un abonnement : « ESSAI », « ACTIF », « RELANCE » (avec l'étape), « EXPIRÉ », « RÉSILIÉ ». Statuts d'une facture : « À VENIR », « IMPAYÉE », « PAYÉE », « ANNULÉE », « REMBOURSÉE », et l'étiquette « Partiel » quand une partie a été réglée.

### Les étapes du renouvellement

Le marchand paie chaque renouvellement en ligne (carte CIB ou Edahabia), ou hors ligne avec un paiement manuel enregistré par la Finance. Il n'y a aucun prélèvement automatique. Les rappels suivent ce calendrier :

| Moment | Ce qui se passe |
|---|---|
| J−7 | La facture de renouvellement est créée (« À VENIR ») et le propriétaire reçoit un rappel. |
| J0 (fin de période) | La facture devient « IMPAYÉE », l'abonnement passe en « RELANCE J0 » avec un lien de paiement. Le plan reste actif. |
| J+3 | Nouveau rappel (« RELANCE J+3 »). |
| J+7 | L'abonnement expire. La boutique passe au plan gratuit : rien n'est supprimé, mais ce qui dépasse les limites gratuites est mis en pause. |

À la fin d'un essai non payé, la boutique passe directement au plan gratuit.

### Enregistrer un paiement manuel (virement, CCP, espèces)

1. Cliquez « + Paiement manuel », choisissez la boutique puis la « Facture à régler ». Vous pouvez aussi passer par « Marquer la facture payée (paiement manuel) » sur la ligne de la facture ou de l'abonnement.
2. Choisissez le « Mode » (« Virement bancaire », « Virement CCP », « Espèces (agence) »).
3. Saisissez la « Référence », le « Montant reçu (DA) » et la « Date ». Joignez le « Justificatif » (PDF ou image).
4. Cliquez « Confirmer et réactiver ». Si le montant est inférieur au reste dû, le bouton devient « Enregistrer le paiement partiel ».

### Créer ou modifier un abonnement à la main

- « Créer un abonnement » sert pour une vente hors ligne ou une offre. Indiquez la boutique, le plan, le cycle, le « Début », le « Prix appliqué (DA) » (vous pouvez y mettre une remise), le paiement (« Manuel (virement) » ou « Aucun (offert) ») et la raison. Un essai ou un plan gratuit en cours est remplacé. Aucune facture n'est créée pour cette première période : le prochain paiement est dû à son terme. Le propriétaire est prévenu.
- « Modifier l'abonnement » change le prix appliqué ou le cycle. Un nouveau cycle prend effet au renouvellement, au prix du plan. Le propriétaire est prévenu quand son prochain paiement change ; il le voit aussi dans « Plan & facturation ».

### Autres actions d'une ligne d'abonnement

- « Voir les factures » : les factures de cette boutique seulement.
- « Renvoyer la relance » : renvoie au propriétaire le rappel de la facture impayée (seulement en relance).
- « Prolonger la période (+3 j / +7 j, motif) » : mêmes règles qu'au chapitre 3.
- « Changer de plan / cycle » : Super admin, voir le chapitre 3.
- « Accorder une remise » : en % (de 1 à 100) ou en DA, sur 1 à 12 périodes, avec un code promo facultatif. Une valeur hors limites est signalée sous « Valeur » avec la limite, et le bouton reste grisé. La remise s'applique aux prochaines factures.
- « Résilier à la fin de période » : la boutique garde son accès jusqu'au terme, puis passe au plan gratuit. Le propriétaire est prévenu et peut garder son plan.
- « Résilier immédiatement » : la boutique passe au plan gratuit et à ses crédits tout de suite, rien n'est supprimé. Le propriétaire est prévenu. Un éventuel remboursement se fait hors de l'outil.

### Exporter la comptabilité

« Exporter comptabilité » produit les factures d'une période en CSV ou XLSX. Le bouton est réservé aux rôles Finance et Super admin : les autres rôles lisent les listes sans pouvoir exporter. L'export tourne en arrière-plan, puis un lien de téléchargement valable 24 heures s'affiche. Les dates sont à l'heure d'Algérie.

## Gérer les crédits d'une boutique

Rappel du fonctionnement : le plan donne des crédits chaque mois, à la date anniversaire de l'abonnement. Une réponse texte de l'IA coûte 1 crédit, une photo reconnue 5, une note vocale 3. Une commande prise par l'IA ne coûte rien. Les crédits de packs achetés n'expirent pas et sont utilisés après ceux du plan. L'IA s'arrête quand les deux sont à zéro.

### Offrir des crédits

1. Dans la fiche de la boutique, « Actions ⌄ » › « Ajouter des crédits ».
2. Saisissez le nombre de « Crédits », le « Type » (« Geste commercial », « Incident », « Achat manuel ») et le « Motif ».
3. Cliquez « Créditer ». Le propriétaire reçoit un e-mail et une notification.

### Retirer des crédits

« Retirer des crédits » (Finance, Super admin) reprend des crédits du plan restants, jamais ceux des packs achetés. La ligne apparaît comme « Ajustement » avec le motif, et le propriétaire est prévenu.

### Lire l'historique

L'onglet « Crédits » de la fiche liste chaque mouvement avec son étiquette : « RENOUVELLEMENT », « ESSAI », « GESTE », « PROMO », « PACK », « AJUSTEMENT », « TEXTE », « PHOTO », « VOCAL »… Après un changement de plan, une ligne « Changement de plan : crédits restants de l'ancien plan » solde les crédits du plan précédent.

## Packs de crédits et codes promo

Dans « Crédits & promos » :

- **Packs** : « + Pack » crée un pack (slug, nom en français, arabe et anglais — un nom arabe ou anglais laissé vide est affiché en français —, crédits, « Prix web (DA) », « Actif », « Visible sur le web », « Populaire »). « Modifier le pack » le change. « Supprimer le pack » n'est possible que si le pack n'a jamais été acheté : sinon, désactivez-le. Les achats apparaissent dans l'onglet « Packs de crédits » de « Abonnements & factures ».
- **Codes promo** : « + Code promo » crée un code. Choisissez l'« Effet » (« % remise », « Remise DA », « Crédits offerts », « Jours d'essai »), la « Valeur », les « Périodes », les plans, la « Cible » (« Tous », « Nouveaux espaces », « Espaces existants », « Un espace précis »), la « Limite », l'usage « Par espace » et la « Validité ». « Utilisations » montre qui a utilisé le code. « Désactiver » l'arrête définitivement.
- « Historique des grilles » montre les versions successives de la tarification des crédits (chapitre 5).

## Règles de fonctionnement

- Les nouvelles limites et fonctions d'un plan modifié s'appliquent tout de suite à tous ses abonnés. Une boutique au-dessus d'une limite baissée garde ce qu'elle a, mais ne peut plus rien ajouter.
- Un nouveau prix s'applique au prochain renouvellement de chaque abonné, et les abonnés reçoivent un avis de changement de prix. Les crédits mensuels changent à la prochaine période de crédits.
- Un prix appliqué à la main est refacturé à chaque renouvellement tant que le plan, sa version et le cycle ne changent pas. Une nouvelle version du plan remet le prix du catalogue.
- « Créer un abonnement » est refusé si un abonnement payant est déjà en cours : utilisez « Modifier l'abonnement existant ».
- Paiement manuel : un montant égal au reste dû paie la facture et renouvelle l'abonnement. Un montant inférieur est enregistré comme partiel (« … reçus · reste … ») et la facture reste impayée. Un montant supérieur est refusé. La date ne peut pas être dans le futur.
- Les crédits offerts s'ajoutent aux crédits du plan de la période en cours : ils ne sont pas reportés au mois suivant, contrairement aux packs.
- Le Support offre 1 000 crédits au plus par geste. Au-delà, il faut la Finance ou un Super admin.
- Un code promo ne peut plus changer d'effet ni de valeur après sa première utilisation. Les codes de remise ne se cumulent pas. Une remise ne compte comme utilisée qu'une fois le paiement de l'abonnement confirmé.
- Le marchand saisit un code dans sa page de facturation, au moment de changer de plan.

## Questions fréquentes

### Un marchand a payé par virement mais sa facture n'apparaît pas

La facture de renouvellement n'existe qu'à partir de J−7. Pour une première souscription payée hors ligne, utilisez « Créer un abonnement » avec le paiement « Manuel (virement) ».

### Un marchand demande un remboursement

L'outil ne rembourse pas. Faites le remboursement hors de l'outil, puis, si besoin, « Résilier immédiatement » avec la raison.
