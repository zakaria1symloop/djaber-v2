# Produits, variantes et services

Votre agent IA ne vend que les produits de votre catalogue, à leur prix et selon leur stock. Ce chapitre explique comment créer vos produits, leurs variantes (taille, couleur…), vos services et vos catégories, et comment importer un catalogue entier.

## Où le trouver

- Menu, rubrique **STOCK** : « Produits », « Services » et « Catégories ».
- La liste « Produits » a cinq onglets : « Tous », « Actifs », « En attente de validation », « Refusés » et « Masqués » (produits désactivés). Les produits archivés s'affichent avec « Filtres » › Statut › « Archivés ».
- Chaque produit a un menu « Actions » (modifier, dupliquer, ajuster le stock, archiver…).
- Le propriétaire et les admins créent et modifient les produits ; un opérateur les consulte.

## Créer un produit

1. « Produits » › « + Ajouter un produit ».
2. À « Que vendez-vous ? », choisissez « Un produit » (un article avec un stock, livré au client) ou « Un service ou un produit digital ».
3. Saisissez le nom (obligatoire), la description (5 000 caractères au maximum) et les « MOTS-CLÉS (IA) », séparés par des virgules. Laissez le SKU vide pour qu'il soit généré.
4. Saisissez le « PRIX DE VENTE (DA) » (obligatoire) et, pour une promotion, l'« ANCIEN PRIX (PROMO) », plus élevé que le prix de vente. En mode de stock avancé, ajoutez le « PRIX DE REVIENT (DA) ».
5. Ajoutez jusqu'à 10 photos (JPG, PNG, WEBP ou GIF, 5 Mo maximum, 800 × 800 px recommandé).
6. Renseignez le « STOCK INITIAL », le « SEUIL D’ALERTE », puis la catégorie, l'unité et le poids (utile au transporteur).
7. Laissez « Actif — vendu par les agents IA » activé et cliquez sur « Enregistrer ».

> « Remplir depuis la photo (nom, description, catégorie) » lit vos photos et remplit les champs encore vides. Le prix n'est jamais proposé et vos saisies sont conservées. L'analyse coûte 5 crédits ; rien n'est débité si elle échoue. Relisez les champs marqués « PRÉREMPLI PAR L’IA · À VÉRIFIER ».

## Ajouter des variantes

1. Dans le bloc **STOCK** du formulaire, cliquez sur « Générer des variantes ».
2. Écrivez un attribut par ligne au format « Nom : valeur 1, valeur 2 », par exemple « Taille : S, M, L, XL » puis « Couleur : Noir, Rouge ».
3. Indiquez le « PRIX PAR DÉFAUT » et le « STOCK PAR DÉFAUT ». L'aperçu annonce le nombre de variantes créées ; les variantes existantes sont conservées.
4. Corrigez si besoin chaque variante, puis « Enregistrer ».

« + Ajouter une variante » en crée une à la main. Sur la fiche produit, cliquez sur une ligne du tableau « Variantes » pour changer son prix, son coût ou son seuil ; son stock se change avec « Ajuster ».

## Modifier, dupliquer, archiver

- « Modification rapide » ouvre un panneau latéral pour le prix, l'ancien prix, le coût, l'état actif et le stock ; chaque valeur est enregistrée dès que vous quittez le champ. « Modifier » ouvre le formulaire complet.
- Sur la fiche produit, « Définir comme image principale » sous une photo choisit celle des listes et de la carte Messenger.
- « Dupliquer » crée une copie « (copie) », avec au choix les images, les variantes (stock à 0) et le prix de revient.
- « Désactiver » retire le produit des réponses de l'IA ; « Réactiver » le remet en vente.
- En cochant plusieurs produits, vous pouvez changer leur catégorie, leur seuil, leur prix (« Prix (+ / − %) »), les ajouter à un agent, les exporter ou les archiver.
- « Archiver » masque le produit des listes et de l'IA en gardant son historique. Cochez « Sortir le stock restant » pour retirer son stock. « Supprimer définitivement » n'est possible que pour un produit jamais commandé ni vendu. Dans le menu « Actions », « Archiver » et « Supprimer » ouvrent la même fenêtre, sur le choix cliqué.
- Pour revenir en arrière : « Filtres » › Statut › « Archivés », puis « Restaurer ».

## Catégories et unités

- « Catégories » › « + Catégorie » : un nom unique, une couleur et, si besoin, une catégorie parente (2 niveaux au maximum). Le formulaire produit permet aussi « + Créer une catégorie… ».
- Pour supprimer une catégorie utilisée, choisissez la catégorie qui reprend ses produits (« RÉASSIGNER À »).
- Les 7 unités système (Pièce, Boîte, Gramme, Kilogramme, Litre, Millilitre, Mètre) ne se modifient pas. Ajoutez les vôtres avec « + Unité personnalisée ».

## Les services

Un service (formation, création de site, abonnement…) est un produit sans stock et sans livraison. Le menu « Services » les liste et « + Nouveau service » en crée un.

- Un service n'a ni stock ni variantes et ne s'achète pas chez un fournisseur. Il se vend au comptoir et par l'agent IA.
- Pour une commande qui ne contient que des services, l'agent demande seulement le nom et le téléphone, sans adresse ni frais de livraison. La commande se clôt avec « Marquer terminée (service rendu) — encaisse le reste ».

## Importer votre catalogue

1. « Produits » › « Importer », puis déposez un fichier CSV, XLSX ou XLS (5 Mo et 2 000 lignes au maximum). La première ligne porte les noms de colonnes ; le nom et le prix de vente sont obligatoires.
2. Si Djaber ne reconnaît pas une colonne, associez-la au bon champ à l'étape « Correspondance des colonnes ». Cochez « Mettre à jour les produits existants (correspondance par SKU) » pour modifier des produits déjà présents.
3. Lisez l'aperçu : lignes valides, lignes en erreur (ignorées), catégories à créer, limite du plan. « Télécharger les erreurs » liste les lignes à corriger.
4. Cliquez sur « Importer N produits ».

Rien n'est écrit avant votre confirmation, et un import qui échoue ne change rien. Les catégories manquantes sont créées. Pour un produit existant mis à jour, le stock du fichier remplace le stock actuel. Les lignes au même SKU avec une colonne « Variante » forment un produit et ses variantes. Un fichier obtenu avec « Exporter » se réimporte tel quel.

Vous pouvez aussi extraire des produits de vos publications Facebook : « Pages connectées » › votre page › « Analyse de la page » (gratuit, 3 analyses par jour).

## La validation Djaber

Chaque nouveau produit, importé ou dupliqué, est vérifié par l'équipe Djaber avant d'être proposé aux clients, en général en moins de 2 heures ouvrées.

- Un produit est vérifié une seule fois, à sa création. Une fois validé, toutes vos modifications (titre, images, catégorie, description, variantes, prix, stock) s'appliquent tout de suite.
- Un mot interdit sur Djaber reste refusé automatiquement, même dans une modification.
- La vérification d'un nouveau produit peut être faite par un modérateur de Djaber ou par une IA qui lit le titre, la description et la catégorie. Dans les deux cas vous voyez le même résultat : « VALIDÉ » ou « REFUSÉ » avec la raison, et vous pouvez corriger ou contester de la même façon. Cette lecture ne consomme aucun de vos crédits.
- « REFUSÉ » : le produit est masqué des clients et de l'IA (le stock et la vente au comptoir restent possibles). Lisez le motif, corrigez puis « Resoumettre », ou « Contester » une seule fois dans les 7 jours. Pendant l’examen de la contestation, la fiche affiche « CONTESTATION EN COURS ». Si le refus est maintenu, la fiche redevient « REFUSÉ » avec la mention « Refus maintenu après votre contestation », la réponse du second modérateur et le bouton « Modifier et resoumettre » ; il n’y a pas de seconde contestation. Un refus pour catégorie interdite le dit et nomme la catégorie : choisissez une autre catégorie puis enregistrez.

> Un mot interdit sur Djaber (dans le nom, la description, les variantes, les mots-clés ou la catégorie) fait refuser le produit automatiquement, avec le message « Refusé automatiquement : « mot » est un mot interdit sur Djaber ». Retirez le mot puis « Resoumettre ».

## Ce que l'agent IA utilise

| Élément | Utilisation par l'agent |
|---|---|
| Nom et mots-clés | Reconnaître le produit demandé par le client |
| Prix et ancien prix | Annoncer le prix ; l'ancien prix est présenté comme le prix d'avant |
| Description | Seule source de ses arguments : il n'invente rien d'autre |
| Catégorie | Répondre sur une famille de produits, proposer une alternative de même catégorie |
| Photos | Envoyer les photos, reconnaître un produit sur la photo d'un client |
| Variantes | Nom, prix et disponibilité de chaque variante |
| Stock | Disponible, épuisé ou commandable : jamais le nombre d'unités |

Un produit n'est proposé que s'il est actif, validé et vendu par un agent (tout le catalogue, une de ses catégories, ou ajouté avec « Ajouter à un agent »).

## Règles de fonctionnement

- Le SKU est unique dans tout votre catalogue, variantes comprises ; un produit archivé libère le sien.
- Les prix sont des nombres entiers de dinars. Un prix de vente inférieur au coût affiche un simple avertissement.
- Un produit compte au plus 100 variantes, aux noms tous différents. Il est vendu au prix de ses variantes et son stock est la somme de leurs stocks.
- Un produit à variantes ne peut pas devenir un service.
- Une variante supprimée n'est plus comptée ; les commandes passées gardent leur ligne.
- La limite de produits dépend de votre plan ; les produits archivés n'y comptent pas.

## Questions fréquentes

### Pourquoi l'agent ne propose-t-il pas mon produit ?

Il attend la validation Djaber, il est désactivé, ou aucun agent ne le vend. La colonne « IA » de la liste affiche alors « EXCLU » : survolez-la pour lire la raison.

### Je change mon prix : faut-il attendre une validation ?

Non, le nouveau prix s'applique tout de suite.

### Comment transformer un produit en service ?

Dans « Modifier », désactivez « Suivre le stock » (impossible pour un produit à variantes). Son stock restant est remis à 0.
