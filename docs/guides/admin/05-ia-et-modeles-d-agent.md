# Fournisseurs IA et préréglages d'agents

Les agents IA des boutiques utilisent des modèles d'intelligence artificielle choisis par la plateforme. **Le marchand ne choisit jamais le modèle.** La page « Fournisseurs IA » règle les clés des fournisseurs, les modèles disponibles, le modèle utilisé pour chaque usage (texte, image, vocal) avec son modèle de secours, et la tarification des crédits. La page « Préréglages d'agents » gère les modèles d'agent proposés aux marchands quand ils créent un agent. Tous les rôles consultent ces pages ; seul le **Super admin** peut les modifier.

## Où le trouver

- « Fournisseurs IA » dans le menu (titre de la page : « Fournisseurs IA & tarification »).
- « Préréglages d'agents » dans le menu.
- La « Vue d'ensemble » (chapitre 2) affiche le coût IA par fournisseur et les alertes IA.

## Gérer les fournisseurs et leurs clés

Chaque fournisseur a une carte avec son état (« ACTIF · PRINCIPAL », « ACTIF · SECOURS », « DÉSACTIVÉ », « SANS CLÉ », « CLÉ REFUSÉE », « CLÉ NON TESTÉE »), sa « Clé » (seulement les derniers caractères, la date d'ajout et le dernier test), ses « Modèles » et sa « Santé » (taux d'erreurs sur 24 h, avec ⚠ au-dessus du seuil).

### Ajouter ou remplacer une clé

1. Cliquez « + Clé fournisseur », ou « Remplacer la clé » sur la carte.
2. Choisissez le « Fournisseur » et collez la « Nouvelle clé ».
3. Cliquez « Tester ». Le résultat s'affiche : « OK · … MS », « REJETÉE » ou « INJOIGNABLE », avec la raison (délai dépassé, réseau, quota atteint, fournisseur en panne…). Le test signale aussi les modèles inconnus du fournisseur avec cette clé.
4. Enregistrez. La clé est stockée chiffrée et n'est plus jamais réaffichée.

« Tester les clés », en haut de la page, teste d'un coup toutes les clés enregistrées.

### Activer ou désactiver un fournisseur

« Désactiver » demande une confirmation : les usages qui l'utilisaient passent sur leur modèle de secours. **Sans secours, l'usage s'arrête pour toutes les boutiques.** « Activer » est impossible sans clé, ou si la clé a été refusée au dernier test.

## Gérer les modèles

1. Cliquez « + Modèle », ou ouvrez un modèle existant.
2. Renseignez le « Fournisseur », l'« ID modèle » (le nom exact chez le fournisseur), les « Capacités », le « Coût entrée / 1 M tok ($) » et le « Coût sortie / 1 M ($) », le « Contexte (tokens) », le « Timeout (s) », le « Seuil de bascule (% erreurs) », l'« État » et le « Nom affiché ».
3. Enregistrez. Les coûts alimentent le calculateur de tarification.

« Supprimer » efface un modèle qui n'a jamais servi. Un modèle qui a déjà répondu à des clients est désactivé à la place, et l'historique le garde.

## Régler le routage par usage

Le tableau « Routage par capacité » a une ligne par usage : « Texte (réponse) », « Image (photo produit) », « Vocal (transcription) », « Embeddings (catalogue) ». Il montre le « Modèle principal », le modèle de secours, le coût réel, les crédits, la marge et l'« État ».

1. « Modifier le routage » : choisissez le modèle principal et le « Modèle de secours », puis réglez les crédits, le timeout et le seuil de bascule.
2. « Forcer la bascule » : toutes les boutiques utilisent le modèle de secours jusqu'à ce que vous leviez la bascule. Une raison est demandée.
3. « Lever la bascule » : les réponses reviennent au modèle principal. Une raison est demandée.

Pendant une bascule, la ligne affiche « BASCULE ACTIVE » avec l'heure de début.

## Simuler la tarification des crédits

Le bloc « Calculateur de tarification des crédits » aide à vérifier la marge :

1. Saisissez le « Taux USD → DA », le « Prix de vente d'un crédit (DA) », les « Tokens moyens / message » et la « Marge cible (%) ».
2. Cliquez « Simuler ». Le calculateur affiche le coût réel d'un message texte, d'une image et d'une note vocale, la marge obtenue (« ⚠ sous cible » si elle est trop basse) et une recommandation.
3. Pour garder ces valeurs, cliquez « Enregistrer une version de grille », choisissez la « Date d'effet » et donnez une raison. Les versions sont listées dans « Historique des grilles » (page « Crédits & promos »).

> Le prix d'un crédit enregistré dans la grille sert au calcul des marges de la console. Dans la version actuelle, ce qui est décompté aux boutiques ne change pas : 1 crédit par réponse texte, 5 par photo, 3 par note vocale, quelle que soit la grille ou la colonne « Crédits » du routage. Toute modification de ce barème passe par l'équipe technique, avec une annonce aux marchands.

## Gérer les préréglages d'agents

Un préréglage est un modèle d'agent : nom, accroche, consignes (prompt système), ton, capacités et règles de transfert. Le marchand le choisit à la création de son agent. La liste montre pour chaque préréglage la version publiée, le brouillon en cours, le nombre d'agents créés avec lui, et un statut (« PUBLIÉ », « BROUILLON », « ARCHIVÉ », « Recommandé »).

### Créer un préréglage

1. Cliquez « + Nouveau préréglage » (ou « Dupliquer » sur un préréglage existant).
2. Saisissez le « Nom (FR) » (AR et EN facultatifs : vide, le nom français est affiché), la « Clé », les « Secteurs cibles », et le « Point de départ » (« Vide » ou une copie d'un préréglage).
3. Cliquez « Créer le brouillon ». Le préréglage est créé en brouillon v1.

### Modifier et publier une version

1. Ouvrez le préréglage (« Modifier »). Choisissez la langue dans « Langues du préréglage ».
2. Remplissez « Nom », « Accroche » et « Prompt système » pour chaque langue. Le prompt peut utiliser les variables listées dans le libellé du champ (nom de la boutique, catalogue, grille de livraison, règles, langue), écrites entre doubles accolades.
3. Réglez le « Ton », les « Capacités », les « Règles de transfert », la longueur maximale des réponses, le « Badge » et l'« Ordre ».
4. Cliquez « Enregistrer le brouillon », puis « Tester (bac à essai) » pour mettre à jour le bloc « Publication · contrôles » : langues complètes, variables connues, différences avec la version précédente, nombre d'agents concernés.
5. Cliquez « Publier v… ». Pour changer une version publiée, cliquez « Créer le brouillon v… », modifiez, puis publiez à nouveau.

« Aperçu » (menu d'un préréglage) et « Aperçu onboarding » (en haut de la page) ouvrent dans un nouvel onglet la création d'agent telle que la voient les marchands.

## Règles de fonctionnement

- Quand le modèle principal dépasse son seuil d'erreurs, le modèle de secours prend le relais automatiquement pendant quelques minutes, puis le principal est réessayé. Une alerte arrive dans la cloche de notifications, et « Tâches & santé » affiche le taux d'erreurs. Un appel en échec est aussi retenté une fois sur l'autre modèle.
- Un usage sans modèle actif (principal et secours indisponibles) ne fonctionne plus pour personne : vérifiez le routage avant de désactiver un fournisseur ou un modèle.
- Les clés ne sont jamais réaffichées ni écrites dans le journal d'audit.
- La publication d'un préréglage exige le prompt français. Une langue vide n'empêche pas de publier : les agents dans cette langue reçoivent les textes et consignes en français. Une variable inconnue dans le prompt bloque la publication.
- Publier une nouvelle version **ne modifie pas les agents existants**. Leurs propriétaires voient « MAJ PRÉRÉGLAGE DISPO » sur l'agent et choisissent de l'appliquer ou non.
- Un préréglage archivé n'est plus proposé pour les nouveaux agents. Les agents déjà créés ne changent pas. « Restaurer » le propose à nouveau.
- Un préréglage déjà publié ne peut plus être supprimé : archivez-le.

## Questions fréquentes

### Un fournisseur répond « quota atteint »

Le compte chez le fournisseur n'a plus de crédit ou a atteint sa limite. Rechargez-le chez le fournisseur, puis cliquez « Tester ». En attendant, vérifiez que le secours fonctionne, ou forcez la bascule.

### Les marchands peuvent-ils voir quel modèle répond ?

Ils voient seulement le nom du modèle, en lecture, dans la configuration de leur agent. Ils ne peuvent pas le changer.
