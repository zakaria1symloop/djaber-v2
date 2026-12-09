# Suivre la performance de votre agent

Djaber mesure ce que fait chaque agent : combien de conversations il mène seul, combien de commandes il crée, combien de crédits il consomme et ce qu'il n'a pas su faire. Ce chapitre explique chaque chiffre et comment améliorer l'agent à partir de ces informations.

## Où le trouver

- « Agents IA » : chaque carte d'agent affiche son « Autonomie de l'IA ».
- Fiche de l'agent : l'« Autonomie de l'IA » en haut de chaque onglet, les indicateurs de l'onglet « Vue d'ensemble » et la liste des problèmes de l'onglet « Insights ».
- « File d'attente » › « PROBLÈMES SIGNALÉS » : les problèmes de tous les agents.
- « Rapports » › groupe « Intelligence artificielle » › « Performance IA » : les mêmes chiffres, jour par jour, à exporter.

## L'autonomie de l'IA

C'est la part des conversations que l'agent a menées sans demander à l'équipe d'intervenir, sur les 30 derniers jours. Exemple : « 92 % — 46 conversations sur 30 jours, 4 passées à l'équipe ».

- **Compte contre l'agent** : une conversation où l'agent a lui-même passé la main, par sa décision ou par une de vos règles (limites de commande, client à risque, troisième message incompréhensible, mot bloqué…).
- **Ne compte pas contre l'agent** : une conversation qu'un membre a prise en main de lui-même, la mise en pause de l'agent, ou un membre qui a simplement répondu.
- Une conversation transmise plusieurs fois compte une seule fois.
- La couleur aide à lire le chiffre : vert à partir de 90 %, orange de 70 à 89 %, rouge en dessous de 70 %. « Pas encore de conversation » s'affiche tant que l'agent n'a répondu à personne.

Le même calcul est utilisé partout : liste des agents, fiche de l'agent, « Statistiques » et rapport « Performance IA ».

À côté de l'autonomie, le lien « … réponses de l'équipe à valider » mène aux réponses que l'agent peut apprendre de votre équipe (voir plus bas).

## Les indicateurs de la vue d'ensemble

Choisissez la période en haut de l'onglet : 7, 30 ou 90 jours.

| Indicateur | Ce qu'il mesure |
|---|---|
| « conversations » | Le nombre de conversations auxquelles l'agent a répondu sur la période, avec le nombre de réponses IA envoyées. |
| « traitées sans humain » | La part de ces conversations que l'agent a menées sans passer la main (même calcul que l'autonomie, sur la période choisie), avec le nombre de transferts. |
| « commandes créées » | Les commandes prises par l'agent, avec la part confirmée par votre équipe et le nombre de commandes livrées. |
| « délai de réponse moyen » | Le temps moyen que met l'IA à préparer sa réponse, et « p95 » : 95 % des réponses ont été préparées en moins de ce temps. Le délai de regroupement que vous avez réglé et l'acheminement par Messenger ou Instagram ne sont pas comptés. |
| « crédits » | Les crédits consommés par l'agent, avec la moyenne par conversation. |
| « satisfaction » | Affiché seulement quand des clients ont réagi aux messages de l'agent avec 👍 ou 👎 : la part de 👍 et le nombre de votes. |

Sous les indicateurs, la carte « Configuration (résumé) » rappelle les réglages de chaque étape et la liste « Versions » permet de comparer ou de restaurer une configuration.

> Les tests du bac à essai et les liens de test ne comptent dans aucun de ces chiffres.

## Les insights : ce que l'agent n'a pas su faire

L'onglet « Insights » liste les situations où l'agent a eu un problème, avec le message du client et la réponse de l'IA.

| Type | Signification |
|---|---|
| « incompréhension » | L'agent n'a pas compris le message du client. |
| « sujet inconnu » | L'agent n'avait pas la réponse (par exemple une question à ajouter à la FAQ). |
| « transfert » | L'agent a passé la main à l'équipe. |
| « erreur IA » | L'IA n'a pas pu répondre. |

Pour traiter un insight :

1. Ouvrez l'onglet « Insights » (le nombre en attente est affiché sur l'onglet).
2. Filtrez si besoin par « Type », « Période » ou canal, et cochez « Regrouper par sujet » pour réunir les problèmes identiques (« 3 × »).
3. Cliquez sur « Voir la conversation » pour voir le contexte.
4. Cliquez sur « Résoudre » et choisissez :
   - « Ajouter une instruction à l'agent » : une consigne de 500 caractères au maximum, ajoutée aux instructions de l'agent (une nouvelle version est créée) ;
   - « Créer une FAQ » : une question et sa réponse, ajoutées aux connaissances de l'agent ;
   - « Ignorer » : le sujet n'est plus signalé pendant 30 jours.
5. « Ignorer tout » écarte d'un coup tous les insights affichés.

Les insights se rangent dans « En attente », « Résolus » et « Ignorés ». Ils apparaissent aussi dans la « File d'attente » et dans Accueil › « À faire ». Si un collègue a déjà traité un insight, la fenêtre se ferme et la liste se met à jour.

## Les réponses de l'équipe à valider

Quand l'agent passe la main et qu'un membre de l'équipe répond, Djaber lit l'échange une dizaine de minutes plus tard et propose une question et une réponse générales. Elles s'affichent dans la configuration de l'agent, étape « Connaissances », bloc « Réponses de l'équipe à valider » :

- « Approuver » : la réponse (modifiable) rejoint la FAQ avec la source « APPRIS D'UNE RÉPONSE DE L'ÉQUIPE » ; l'agent la donnera lui-même la prochaine fois.
- « Ignorer » : la suggestion est écartée.

Tant qu'une suggestion n'est pas approuvée, l'agent ne l'utilise pas. Les échanges propres à un client (commande, colis, paiement, adresse, réclamation, promesse de rappel) ne donnent aucune suggestion. Cette analyse ne consomme pas de crédits.

## Le rapport « Performance IA »

Dans « Rapports » › « Intelligence artificielle » › « Performance IA », vous retrouvez jour par jour : « Conversations », « IA seule », « Transferts », « Résolution » (même calcul que l'autonomie), « Réponses IA », « Non comprises », « Sans réponse », « Erreurs » et « Temps méd. (s) » (temps de réponse médian de l'IA). En tête du rapport : « Taux de résolution IA », « Conversations », « Transferts à l'équipe », « Temps de réponse IA (médian) » et « Réponses IA ». Le rapport s'exporte et peut être envoyé par e-mail chaque semaine, comme les autres rapports.

## Règles de fonctionnement

- Une conversation compte pour l'agent qui y a répondu pendant la période.
- Seuls les transferts décidés par l'agent baissent son autonomie ; une prise en main par l'équipe ne la baisse pas.
- Une question sans réponse ne fait pas passer la main : elle crée un insight et l'agent continue la conversation.
- Une instruction ou une FAQ ajoutée depuis un insight s'applique dès le message suivant et reste restaurable dans les versions de l'agent.
- Un sujet ignoré n'est plus signalé pendant 30 jours.

## Questions fréquentes

### Mon autonomie est basse. Par où commencer ?

Ouvrez l'onglet « Insights », cochez « Regrouper par sujet » et traitez d'abord les sujets les plus fréquents : une réponse ajoutée à la FAQ ou une instruction suffit souvent. Vérifiez aussi les cases cochées dans « Passer la main à un humain » et vos limites de commande.

### Pourquoi la satisfaction ne s'affiche-t-elle pas ?

Elle n'apparaît que lorsque des clients ont réagi aux messages de l'agent avec 👍 ou 👎 sur la période choisie.

### Les notes « Avis du client » comptent-elles dans ces chiffres ?

Non. La note donnée après la livraison s'affiche sur la page de la commande, bloc « Avis du client ».
