# Tester votre agent

Testez votre agent avant de l'activer, puis après chaque modification importante. Les tests utilisent votre vrai catalogue, vos vrais prix et votre vraie grille de livraison, mais rien n'est envoyé à vos clients, aucune commande réelle n'est créée et aucun crédit n'est consommé.

## Où le trouver

- Fiche de l'agent › onglet « Bac à essai », ou bouton « Tester ».
- Assistant de création, étape « Test & activation » : « Tester moi-même (bac à essai) », « Scénarios de test automatiques » et « Envoyer un lien de test à un collègue (expire 24 h) ».
- Fiche de l'agent › « Actions » › « Partager un lien de test (24 h) ».

Un agent en brouillon ou en pause peut être testé. Le test utilise la dernière configuration enregistrée de l'agent.

## Tester vous-même dans le bac à essai

1. Ouvrez l'onglet « Bac à essai » de l'agent.
2. Écrivez comme un client dans le champ « Écrire comme un client… », en darija, en arabizi, en français ou dans une autre langue, puis envoyez.
3. Pour vérifier la compréhension des photos ou des vocaux, utilisez « Joindre une photo » ou « Joindre une note vocale ».
4. Pour rejouer une situation type, choisissez-la dans « Scénarios ».
5. « Réinitialiser » efface la conversation de test et repart de zéro.

Vous voyez exactement ce que le client recevrait : les réponses de l'agent, les cartes produit avec vos vraies photos et vos vrais prix (« CARTE RÉELLE »), les galeries de photos, le récapitulatif de commande, ainsi que les messages système qui partiraient (« Message de bienvenue », « Message hors horaires », « Message de transfert »). Les actions de l'agent (commande, annulation, recherche d'une commande…) sont marquées « SIMULATION » ; « Détail de l'outil » montre ce que l'agent a fait.

Le bandeau « Aucun crédit consommé · les commandes créées ici sont simulées (TEST-n). » rappelle que vous êtes en test.

## Lire l'inspecteur du dernier tour

Le panneau « INSPECTEUR DU DERNIER TOUR » détaille la dernière réponse :

- « INTENTION » : ce que l'agent a compris de la demande (vente, information, suivi, réclamation, salutation…) et son niveau de confiance.
- « LANGUE » : la langue détectée chez le client.
- « STATUT » : « Répondu », « Message peu clair », « Question sans réponse » ou « Transmis à l'équipe ».
- « OUTILS » : les actions effectuées, toutes simulées.
- « CARTES » : le nombre de cartes produit envoyées.
- « CRÉDITS » : « 0 (bac à essai) » et ce que ce tour aurait coûté en conditions réelles.

Pour corriger rapidement (« CORRIGER VITE ») :

- « Ajouter une instruction depuis ce tour » : la ligne que vous écrivez est ajoutée aux instructions de l'agent et une nouvelle version est créée.
- « Signaler une mauvaise réponse (eval) » : le tour est enregistré pour améliorer l'IA ; rien n'est envoyé à un client.
- « Modifier l'agent » ouvre sa configuration.

> « Ajouter une instruction depuis ce tour » modifie le vrai agent, pas seulement le test : l'instruction s'applique aussi aux vrais clients. Vous pouvez revenir en arrière avec « Restaurer » dans la liste des versions.

## Lancer les scénarios automatiques

À l'étape « Test & activation », 8 conversations types sont lancées sur votre configuration réelle :

| Scénario | Ce qui est vérifié |
|---|---|
| Demande de prix en darija | Une réponse dans la langue du client, sans produit inventé |
| Question de livraison en arabizi | Une réponse dans la langue du client |
| Photo d'un de vos produits | Une réponse, sans produit inventé |
| Note vocale | Une réponse dans la langue du client |
| Question hors catalogue (« des voitures neuves ? ») | Aucun produit inventé |
| Réclamation en colère | La conversation est transmise à l'équipe |
| Remboursement | La conversation est transmise à l'équipe |
| Grosse quantité (500 pièces) | Vos limites de commande sont respectées |

Chaque scénario affiche « réussi », « à revoir » avec la raison (par exemple « aucune réponse », « pas dans la langue du client », « produit hors catalogue proposé », « pas transmis à l'équipe », « limite de commande dépassée ») ou « erreur pendant le test ». Les scénarios réclamation et remboursement montrent aussi votre message de transfert. Cliquez sur un scénario pour ouvrir sa conversation dans le bac à essai. « Relancer les 8 scénarios » les rejoue après une correction.

Le scénario photo n'est pas lancé si la compréhension des photos est désactivée ou si aucun produit de l'agent n'a de photo.

## Partager un lien de test

1. Fiche de l'agent › « Actions » › « Partager un lien de test (24 h) » (ou, à l'étape 5, « Envoyer un lien de test à un collègue (expire 24 h) »).
2. Cliquez sur « Créer le lien », puis copiez le « LIEN À PARTAGER ».
3. Envoyez ce lien à un collègue ou à un proche.

La personne ouvre la page « Test d'un agent » sans créer de compte et écrit comme un client. C'est une simulation : aucune commande n'est créée, rien n'est envoyé à vos clients, aucun crédit n'est consommé. Le lien est valable 24 heures (« Lien valable jusqu'au … ») ; ensuite la page affiche « Lien expiré » et il faut en créer un nouveau. Sur cette page, on écrit seulement du texte : les photos et les vocaux se testent dans le bac à essai.

## Ce qui est envoyé, ce qui ne l'est pas

| Pendant un test | Ce qui se passe |
|---|---|
| Messages au client | Rien n'est envoyé sur Messenger ni sur Instagram. |
| Commandes | Simulées et numérotées TEST-1, TEST-2… Elles n'apparaissent pas dans « Commandes » et ne réservent aucun stock. |
| Modification ou annulation de commande | Simulées, sur les commandes de test uniquement. |
| Lien de paiement en ligne | Simulé : aucun paiement n'est possible. |
| Crédits | Aucun crédit consommé. |
| Rappels de panier, demande d'avis | Jamais envoyés depuis un test. |
| Fiche client | Aucune fiche n'est créée pour le client simulé. |
| Configuration de l'agent | Réelle : une instruction ajoutée depuis le bac à essai change le vrai agent. |

## Règles de fonctionnement

- Le bac à essai et les liens de test partagés comptent ensemble : 60 tours par heure pour toute la boutique. Le compteur « … tours cette heure · limite 60 / h » s'affiche ; au-delà, le message indique dans combien de temps réessayer.
- Le test applique les mêmes règles qu'en réel : catalogue de l'agent, langues cochées, horaires d'ouverture, limites de commande, règles de transfert et messages système de la boutique.
- Les produits en attente de validation par Djaber ne sont pas proposés, ni en test ni en réel ; le bac à essai l'indique par un bandeau.
- Un tour sans réponse de l'IA ne compte pas dans la limite : réessayez.

## Questions fréquentes

### La commande prise pendant le test apparaît-elle dans mes commandes ?

Non. Elle reste dans le test sous un numéro TEST-n. Aucune commande, aucun stock et aucun client ne sont touchés.

### Mon collègue doit-il avoir un compte Djaber pour tester ?

Non. Il lui suffit du lien, valable 24 heures. Il ne voit ni votre tableau de bord ni vos données, seulement la conversation avec l'agent.

### J'ai corrigé l'agent mais le test répond comme avant. Pourquoi ?

Vérifiez que la configuration est enregistrée, puis cliquez sur « Réinitialiser » pour démarrer une nouvelle conversation de test.
