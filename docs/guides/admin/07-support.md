# Support aux marchands

La page « Support » regroupe les demandes des marchands : celles envoyées depuis l'aide de l'application, et celles que l'équipe crée pour un e-mail ou un échange par chat. Chaque demande est un **ticket** numéroté, avec un délai de réponse qui dépend du plan de la boutique. Répondre, assigner et résoudre est réservé aux rôles **Support** et **Super admin**. Les autres rôles consultent.

## Où le trouver

- « Support » dans le menu. Le badge du menu indique le nombre de tickets ouverts.
- « Réponses types », en haut de la page « Support », gère les réponses préparées.
- Un ticket s'ouvre dans un panneau latéral, ou en pleine page avec « Ouvrir en pleine page ».

## Lire la file des tickets

En haut, les indicateurs : tickets « ouverts » (dont hors délai), « première réponse médiane », « résolus au 1er échange » sur 30 jours, « satisfaction » moyenne et « Top sujets ».

Les onglets sont « Ouverts », « Assignés à moi », « En attente du client », « Résolus » et « Tous ». Vous pouvez chercher par numéro, boutique, e-mail ou sujet, et filtrer par catégorie, priorité, canal, plan, personne assignée et « Hors SLA ».

La colonne « SLA » indique le temps restant (« … RESTANTES »), le dépassement (« DÉPASSÉ DE … ») ou « EN ATTENTE CLIENT ».

## Répondre à un ticket

1. Ouvrez le ticket. Le fil montre les messages du marchand, le message de contexte automatique (boutique, plan, page, dernière erreur) et vos réponses.
2. Regardez le bloc « CONTEXTE » : boutique et son statut, utilisateur, état des intégrations, langue des réponses types, tickets précédents et satisfaction, incident lié.
3. Écrivez votre réponse. Tapez « / » pour insérer une réponse type : son texte est inséré dans la langue du propriétaire de la boutique, indiquée dans le bloc « CONTEXTE » à la ligne « RÉPONSES TYPES ». Il est inséré en français si cette langue n'est pas enregistrée sur le ticket, ou si la réponse type n'a pas de texte dans cette langue.
4. Ajoutez au besoin une « Pièce jointe » (image, PDF ou CSV, 5 Mo au plus).
5. Cliquez « Envoyer & attendre le client » : le marchand est notifié et le ticket passe « En attente du client ».
6. Pour une remarque réservée à l'équipe, cliquez « Note interne » à la place : le marchand ne la voit pas.

## Résoudre, rouvrir et assigner

- « Résoudre » : si une réponse est en cours d'écriture, elle est d'abord envoyée. Le marchand est notifié et peut noter le support de 1 à 5.
- Si un collègue a résolu le ticket pendant que vous écriviez, rien n'est envoyé : la fiche l'indique (« Un autre membre vient de résoudre ce ticket… »), garde votre texte et affiche le ticket à jour. Relisez le fil ; « Envoyer & attendre le client » rouvre le ticket si votre réponse reste utile.
- « Rouvrir » remet un ticket résolu ou clôturé dans les tickets ouverts, avec un nouveau délai.
- « M'assigner » ou « Retirer l'assignation » depuis le menu d'une ligne. Répondre à un ticket non assigné vous l'assigne.
- « Mettre en attente du client » change le statut sans envoyer de message.

## Les actions du bloc contexte

- « Ouvrir l'espace (admin) » ouvre la fiche de la boutique (chapitre 3).
- « Se connecter en tant que (lecture seule) » ouvre la boutique comme son propriétaire. La session est rattachée au ticket.
- « Lier à l'incident » rattache le ticket à un incident déclaré (chapitre 2). Le contexte affiche alors « INCIDENT LIÉ ».
- « Escalader (ingénierie) » marque le ticket « ESCALADÉ » avec une note qui décrit le problème pour l'équipe technique.

## Créer un ticket pour un marchand

Quand un marchand écrit par e-mail ou par chat :

1. Cliquez « + Nouveau ticket ».
2. Cherchez l'« Espace », puis choisissez l'« Utilisateur ».
3. Saisissez le « Sujet » (3 caractères au moins), la catégorie, la priorité, le canal et, si vous voulez, le premier message.
4. Cliquez « Créer le ticket ». Le ticket vous est assigné. Le marchand le voit dans « Mes demandes » et est notifié de vos réponses.

## Gérer les réponses types

1. Dans « Réponses types », cliquez « + Nouvelle réponse type », ou ouvrez une réponse existante.
2. Saisissez le « RACCOURCI » (« / » puis des minuscules, des chiffres et des tirets, non modifiable ensuite), le « TITRE » et la catégorie (ou « Toutes catégories »).
3. Écrivez le « TEXTE » en français (obligatoire), en arabe et en anglais.
4. Enregistrez. La suppression demande une confirmation : le raccourci n'est alors plus proposé.

## Règles de fonctionnement

| Plan de la boutique | Délai de réponse |
|---|---|
| Pro | 1 heure ouvrée |
| Starter | 4 heures ouvrées |
| Gratuit | 1 jour ouvré (9 heures ouvrées) |

Une boutique en essai suit le délai du plan de son essai (Pro en général).

- Les heures ouvrées vont du dimanche au jeudi, de 9 h à 18 h, heure d'Algérie. Le délai court tant que le ticket est « Ouvert » : il s'arrête quand vous répondez et repart quand le marchand répond.
- Un ticket hors délai passe en rouge et déclenche une alerte dans « Vue d'ensemble ».
- Un ticket résolu est clôturé automatiquement 30 jours après sa résolution, ou dès que le marchand donne sa note. Un ticket clôturé n'accepte plus de réponse : rouvrez-le d'abord.
- Les priorités sont « Basse », « Normale », « Haute » et « Urgent ». Le marchand choisit « Urgent » quand sa boutique est bloquée.
- Les messages des clients des boutiques ne sont jamais joints automatiquement à un ticket. Pour lire une conversation, utilisez la connexion en lecture seule ou les visionneuses (chapitre 6), avec une raison.
- Un ticket ne peut être assigné qu'à un membre Support ou Super admin.
- Chaque réponse, note et changement d'état est journalisé.

## Questions fréquentes

### Une personne demande par e-mail la suppression de ses données

C'est un client qui a écrit à une boutique. Créez la demande dans « Équipe plateforme » › « Nouvelle demande », en indiquant le numéro du ticket (chapitre 3). Répondez-lui ensuite avec le lien de suivi.

### Le marchand ne voit pas ma réponse

Vérifiez que vous n'avez pas cliqué « Note interne » : une note interne n'est jamais montrée au marchand.
