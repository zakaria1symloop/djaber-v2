# Recommandations : ventes croisées et montées en gamme

L'agent IA peut proposer à vos clients un produit complémentaire (vente croisée) ou une version supérieure du produit choisi (montée en gamme). Il ne propose rien au hasard : il suit uniquement les règles que vous gérez dans « Recommandations ». Ce chapitre explique comment créer ces règles et quand l'agent s'en sert.

## Où le trouver

- Menu, rubrique **STOCK** : « Recommandations », onglet « Ventes croisées ».
- Dans la configuration de l'agent, étape « Comportement » : la capacité « Proposer des produits complémentaires » (activée par défaut). Désactivée, l'agent ne fait aucune suggestion.
- Le propriétaire et les admins créent et modifient les règles ; les autres membres les consultent.
- Les onglets « Recommandations » et « Historique » de la même page concernent le stock, les prix et les achats : ils ne changent pas ce que dit l'agent.

## Comprendre une règle

Une règle relie un produit à un produit recommandé :

| Champ | Rôle |
|---|---|
| « Produit » | Le produit que le client choisit ou demande. |
| « Recommandé » | Le produit que l'agent propose. Il doit être différent du produit source. |
| Type « Vente croisée (cross-sell) » | Un produit complémentaire (par exemple un sac avec une robe). |
| Type « Montée en gamme (up-sell) » | La version supérieure du produit choisi. |
| « Score (0–100) » | La priorité de la règle : plus il est élevé, plus la règle passe en premier. |
| « Raison affichée à l'IA » | Une courte raison que l'agent peut reprendre, par exemple « souvent achetés ensemble ». |
| « Active » | Seules les règles actives sont utilisées par l'agent. |

## Créer une règle à la main

1. Ouvrez « Recommandations » › « Ventes croisées ».
2. Cliquez sur « + Règle manuelle ».
3. Choisissez le « Produit », puis le produit « Recommandé » (« Chercher un produit… »).
4. Choisissez le type : « Vente croisée (cross-sell) » ou « Montée en gamme (up-sell) ».
5. Indiquez le « Score (0–100) » et, si vous voulez, la « Raison affichée à l'IA ».
6. Laissez « Active » cochée, puis enregistrez.

Une même paire ne peut avoir qu'une règle par type : si elle existe déjà, la fenêtre le signale et propose « Modifier la règle existante ».

## Générer les règles automatiquement

1. Dans « Ventes croisées », cliquez sur « Générer ».
2. L'analyse cherche trois sortes de paires :
   - les produits achetés ensemble dans au moins 2 commandes (commandes des 180 derniers jours, hors commandes annulées) ;
   - un produit plus cher de la même catégorie (de 10 % plus cher jusqu'à 2 fois le prix), proposé en montée en gamme ;
   - des produits qui ont au moins 2 mots-clés en commun.
3. Les nouvelles règles apparaissent avec la source « Automatique ».

L'analyse est gratuite, ne consomme aucun crédit et se relance au plus une fois toutes les 10 minutes. Elle tourne aussi chaque nuit. Si elle ne trouve aucune paire, elle l'explique : ajoutez des mots-clés et des catégories à vos produits, ou créez des règles manuelles.

## Gérer les règles

- Le tableau affiche, pour chaque règle : « Produit → recommandé », le type, le « Score », la source (« Manuelle » ou « Automatique »), les « Impressions », les « Conversions », le « CA généré » et l'interrupteur « Active ».
- Le menu « Actions » de chaque ligne propose « Modifier », « Désactiver » ou « Réactiver », et « Supprimer » (avec confirmation).
- En haut, quatre indicateurs : règles actives (avec le nombre de manuelles et d'automatiques), impressions, conversions et chiffre d'affaires généré sur les 30 derniers jours, avec la date du dernier calcul.

> Une règle automatique que vous modifiez devient « Manuelle » : les analyses suivantes ne la touchent plus. Les règles manuelles ne sont jamais supprimées par l'analyse ; les règles automatiques qui ne se vérifient plus sont retirées.

## Quand l'agent fait une suggestion

| Moment | Ce que l'agent peut proposer |
|---|---|
| Juste après le choix d'un produit | Une vente croisée, ou une montée en gamme de ce produit |
| Pendant la prise de commande, avant que le client confirme le récapitulatif | Une vente croisée, ou une montée en gamme |
| Après la confirmation du récapitulatif | Une vente croisée seulement, jamais de montée en gamme |
| Après la commande, dans le message de confirmation | Une seule vente croisée : « Pour compléter votre commande : … à … DA. Voulez-vous l'ajouter ? » |

Pour la proposition jointe à la confirmation de commande, Djaber choisit la première règle de vente croisée (par score) d'un produit commandé, dont le produit recommandé est en stock, ne fait pas partie de la commande et n'a pas déjà été proposé dans la conversation.

## Règles de fonctionnement

- L'agent ne propose que des produits issus de vos règles actives ; sans règle, il ne fait aucune suggestion.
- Au maximum 3 suggestions différentes par conversation, et 3 par réponse.
- Jamais deux fois le même produit dans une conversation, et jamais de nouveau un produit que le client a refusé.
- Jamais un produit en rupture de stock, ni le produit que le client a déjà choisi.
- Le produit recommandé doit faire partie du catalogue de l'agent ; un produit masqué, archivé ou en attente de validation n'est jamais proposé.
- Pour chaque produit, l'agent connaît au plus ses 3 règles actives les mieux notées : le score décide lesquelles.
- Le prix annoncé est celui du catalogue ; pour un produit à variantes, c'est le prix le plus bas des variantes disponibles.
- Une impression est comptée quand l'agent propose le produit dans une réponse envoyée. Une conversion est comptée quand le produit recommandé est commandé dans la même conversation, dans les 7 jours qui suivent la proposition ; elle est retirée si la commande est annulée.
- Les packs à prix réduit et les suggestions selon les tendances ou l'historique d'achat ne sont pas proposés.

## Questions fréquentes

### L'agent ne propose jamais rien. Pourquoi ?

Vérifiez trois points : la capacité « Proposer des produits complémentaires » est activée sur l'agent, il existe des règles actives pour les produits que vos clients choisissent, et les produits recommandés sont en stock et dans le catalogue de l'agent.

### « Générer » ne trouve aucune paire. Que faire ?

L'analyse a besoin de commandes contenant plusieurs produits, de catégories regroupant des produits de prix différents, ou de mots-clés communs. Complétez les catégories et les mots-clés de vos produits, ou créez des règles manuelles.

### Le client a refusé une suggestion : va-t-il la recevoir de nouveau ?

Non. Un produit refusé ou déjà proposé n'est plus suggéré dans la même conversation.
