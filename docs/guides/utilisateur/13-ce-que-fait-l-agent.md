# Ce que fait l'agent avec vos clients

Ce chapitre décrit, règle par règle, comment l'agent IA se comporte avec un client : comment il présente vos produits et vos prix, comment il prend une commande, ce qu'il envoie ensuite et quand il passe la main à votre équipe. Ces règles valent pour tous les agents ; vos réglages (catalogue, langues, limites, transferts) les complètent.

## Où le trouver

- Les réglages : « Agents IA » › fiche de l'agent › « Configuration ».
- Pour voir ces règles à l'œuvre sans risque : le « Bac à essai » (voir « Tester votre agent »).
- Les vraies conversations : la « Boîte de réception ».

## Accueil et langues

- Avant la première réponse d'une nouvelle conversation, le client reçoit votre message « Accueil » (Paramètres › « Messages système »), s'il est rempli. Hors de vos horaires d'ouverture, le message « Hors horaires » part une fois par conversation et par 24 heures ; l'agent continue de répondre et de prendre les commandes.
- Une simple salutation (« salam », « bonjour », « slt ») reçoit une salutation et « comment puis-je vous aider ? », sans prix ni proposition de commande.
- L'agent répond dans la langue et l'écriture du dernier message du client : darija en lettres arabes, arabizi, français, arabe, anglais… Un mot neutre (« oui », « merci », un nom de produit) ne change pas la langue. Une langue que vous n'avez pas cochée reçoit une réponse en darija algérienne.
- Les prix s'écrivent en chiffres latins : « 12 500 DA » en français, en anglais et en arabizi, « دج » en lettres arabes.
- En français, l'agent vouvoie ; il tutoie seulement un client qui le tutoie.
- L'agent attend quelques secondes (votre « DÉLAI DE RÉPONSE ») pour regrouper les messages envoyés à la suite, puis répond à l'ensemble.

## Produits, prix et disponibilité

- L'agent ne parle que des produits de son catalogue, au prix du catalogue. Il n'invente ni prix, ni produit, ni caractéristique : ce qu'il dit d'un produit vient de sa description.
- Une question de prix seule (« ch7al ? », « c'est combien ? ») reçoit le prix et « voulez-vous commander ? », sans démarrer de commande.
- « Quels produits vous avez ? » reçoit tous les produits qu'on peut commander (en stock, services, produits vendus en rupture), chacun avec son prix. Une question sur un type de produit (« et les vestes ? ») reçoit tous les produits correspondants. Dans une grande boutique, quand une catégorie compte plus de produits qu'un message ne peut en présenter, l'agent dit combien il y en a, présente les premiers, puis montre les suivants quand le client les demande.
- Produit à variantes : le prix est donné en fourchette, du moins cher au plus cher. Une variante épuisée n'est ni citée ni comptée dans la fourchette.
- L'agent ne donne jamais le nombre d'unités en stock : il dit si le produit est disponible. Le stock disponible déduit les unités réservées par les commandes non confirmées.
- Produit absent du catalogue : l'agent commence par dire que la boutique ne l'a pas, puis peut proposer autre chose.
- Produit en rupture : selon votre réglage « Produits en rupture », l'agent propose un produit en stock de la même catégorie, ou dit qu'il n'est pas disponible avec votre message « Rupture de stock ».
- Produit vendu en rupture (« Accepter les commandes en rupture de stock ») : il se commande normalement ; le délai plus long est annoncé dans le récapitulatif et dans la confirmation seulement.
- Produit déjà validé que vous modifiez : l'agent utilise tout de suite la nouvelle version.

## Cartes produit et photos

- Jusqu'à 5 cartes produit par réponse : photo principale, nom, variantes et prix. Chaque carte a un bouton « Commander », qui démarre la commande de ce produit, et « Plus de photos » si le produit a plusieurs photos.
- Quand le client demande les photos d'un produit, l'agent envoie sa galerie (10 photos au maximum), sous son texte. Sans photo, il dit que la boutique n'en a pas pour le moment.
- Photo envoyée par le client : l'agent cherche le produit dans votre catalogue. S'il n'est pas sûr, il dit ce que montre la photo et propose les produits les plus proches, ou dit que la boutique ne vend pas cet article, sans jamais donner de prix pour un produit incertain. Plusieurs articles : il demande lequel ; photo floue : il en demande une autre.

## Notes vocales et autres messages

- Note vocale de 2 minutes au maximum : l'agent la transcrit et répond comme à un message écrit.
- Note incompréhensible : le client reçoit « Je n'ai pas bien compris votre message vocal. Pouvez-vous le redire plus lentement, ou l'écrire ? ». Si un mot important est incertain (produit, lieu, quantité), l'agent répète ce qu'il a compris et attend la confirmation avant de toucher à une commande.
- Vidéo, fichier, position, sticker (ou photo et vocal quand la capacité est désactivée) : texte fixe « Je ne peux pas lire ce type de message. Envoyez-moi un texte ou une photo 😊 », au plus une fois par conversation et par 24 heures.
- Message écrit incompris : l'agent le dit et demande de reformuler ; il ne répond jamais au hasard.

## Prix de livraison

- Le prix vient de votre grille (Livraison & suivi › « Grille des frais »), à domicile et au bureau du transporteur. Aucun autre prix n'est donné.
- « Vous livrez à Blida ? » reçoit oui ou non, avec le prix à domicile et au bureau. Une wilaya absente ou inactive dans votre grille n'est pas desservie.
- La livraison à domicile est gratuite à partir du montant réglé dans Paramètres › « Espace de travail » › « LIVRAISON GRATUITE À PARTIR DE (DA) » ; jamais la livraison au bureau.
- Pour le client, la livraison au bureau s'appelle « bureau » (« المكتب » en arabe, « office » en anglais).

## Prendre une commande

1. **Produit** : le client nomme un produit, tape « Commander » ou accepte une proposition. Sans nombre, la quantité est 1 ; la variante est demandée si besoin.
2. **Coordonnées** : en un seul message, l'agent demande tout ce qui manque (nom, téléphone, wilaya, commune, quartier ou cité), puis seulement ce qui manque encore. Ce qu'il sait déjà du client est repris sans être redemandé.
3. **Contrôles** : un téléphone qui n'a pas 10 chiffres commençant par 05, 06 ou 07 est redemandé avec un exemple ; une commune seule n'est pas une adresse ; une commune d'une autre wilaya fait poser la question. Une adresse de rue veut dire livraison à domicile ; pour le bureau, seule la commune est demandée.
4. **Stock** : si la quantité n'est pas disponible, l'agent propose la quantité restante ou d'autres variantes.
5. **Récapitulatif** : Djaber envoie le récapitulatif exact (articles et prix, livraison, total « à payer à la livraison », nom, téléphone, adresse), terminé par « Répondez « oui » pour confirmer la commande, ou dites-moi ce qu'il faut changer. ».
   **Société de livraison** : si vous avez au moins deux sociétés de livraison actives, le récapitulatif d'une livraison au bureau ajoute une ligne « 🚚 Société de livraison : Yalidine ou ZR Express ? Écrivez son nom si vous en préférez une, sinon nous choisissons pour vous. ». L'agent le demande une seule fois et n'insiste pas : si le client ne répond pas, dit « n'importe » ou nomme une société que vous n'avez pas, rien n'est noté et c'est vous qui choisissez. S'il écrit le nom d'une de vos sociétés, elle est notée sur la commande (« choisie par le client »). Pour une livraison à domicile, l'agent ne demande pas : la société la moins chère est notée quand les prix de vos transporteurs sont connus. Ce choix est une information : vous envoyez toujours le colis avec le transporteur que vous voulez. Réglage dans « Paramètres » › « Options » › « Société de livraison : demander au client » (au bureau seulement, jamais, ou pour chaque commande).
6. **Confirmation** : la commande est créée seulement quand le client répond « oui » (« ih », « إيه », « yes ») dans le message suivant. Elle arrive dans « Commandes » au statut NOUVELLE ; votre équipe la confirme ensuite par téléphone.
7. **Message de confirmation** : numéro de commande, articles, livraison, total, délai indicatif de livraison (2 à 5 jours) et « Merci pour votre confiance ! ».

Une commande de services uniquement (« Un service ou un produit digital ») demande seulement le nom et le téléphone, sans adresse ni livraison.

> Au-delà de votre « QUANTITÉ MAX PAR COMMANDE » ou de votre « MONTANT MAX (DA) », la commande n'est pas créée et la conversation passe à l'équipe. Si le client donne ensuite une quantité dans la limite, l'agent reprend la commande.

## Refus, modification, annulation

- Récapitulatif refusé (« non », « laisse tomber », « annule ») : rien n'est commandé, et l'agent demande ce que le client souhaite à la place. Une commande déjà passée n'est jamais annulée si le client ne la désigne pas.
- Un récapitulatif ne confirme qu'une commande. Pour une deuxième commande identique, le client demande une « nouvelle commande » et reçoit un nouveau récapitulatif.
- Modification (quantité, produit, taille, adresse) d'une commande encore NOUVELLE et non envoyée au transporteur : nouveau récapitulatif ; après le « oui », la nouvelle commande remplace l'ancienne, qui est annulée.
- Annulation : possible tant que la commande est NOUVELLE et non envoyée. Une commande déjà confirmée par votre équipe n'est ni annulée ni modifiée par l'agent : il dit que la boutique va recontacter le client et transmet la conversation.
- L'agent n'agit que sur les commandes de ce client : celles de sa fiche et celles passées dans la conversation.

## « Où est ma commande ? »

- L'agent donne le statut en mots simples, le transporteur (sous le « Nom affiché » que vous lui avez donné dans « Transporteurs »), le numéro de suivi, le lien de la page de suivi et le dernier événement connu.
- S'il ne trouve rien, il demande le téléphone utilisé pour la commande ou le numéro de suivi. Une commande trouvée ainsi s'affiche sans son montant, et ce numéro ne devient pas le téléphone du client.
- Une question sur une commande n'est jamais un motif de transfert.

## Paiement en ligne

- Seulement si « Paiement en ligne (Chargily · CIB / Edahabia) » est activé dans Paramètres › « Espace de travail ». Sinon, paiement à la livraison.
- L'agent crée un lien uniquement quand le client demande à payer en ligne, pour une de ses commandes. Le lien vaut le reste à payer et expire après 15 minutes ; un seul lien est actif à la fois. Le paiement à la livraison reste possible.
- Si le paiement échoue, le client peut demander un nouveau lien ou payer à la livraison.

## Rappels de panier

Quand le client a reçu le récapitulatif mais n'a pas répondu :

| Rappel | Quand | Texte |
|---|---|---|
| Premier | 1 heure après le dernier message du client (au plus tard 3 heures après) | « Bonjour 👋 Votre commande chez … n'est pas encore confirmée. Voulez-vous la finaliser ? Répondez simplement ici. » |
| Dernier | Entre 22 h 30 et 23 h 30 après son dernier message, si le premier est parti | « Bonjour 👋 Dernier rappel : votre commande chez … attend votre confirmation. Répondez « oui » pour la confirmer, ou dites-nous ce que vous voulez changer. » |

Aucun rappel si le client est passé à autre chose après le récapitulatif, si une commande a été passée ensuite, si le client a refusé, si la conversation est « À traiter » ou terminée, ou si l'IA y est en pause. Les conversations restées sans commande se retrouvent dans la boîte de réception, filtre « COMMANDE » › « Abandonné ».

## Demande d'avis après la livraison

Avec la capacité « Demander un avis après la livraison » (activée par défaut) :

- Quand une commande liée à une conversation passe en livrée, le message « livrée » est suivi de « Votre commande #… est bien livrée. Comment s'est passée votre expérience ? Donnez une note de 1 à 5 (5 = très satisfait). », avec cinq boutons « 1 ⭐ » à « 5 ⭐ ».
- Si la fenêtre de 24 heures est fermée, la question est posée une seule fois, après la réponse de l'agent au prochain message du client, si la livraison date de moins de 30 jours.
- Le client répond par un bouton, ou par un chiffre de 1 à 5 juste après la question (dans les 7 jours). Il reçoit « Merci pour votre avis ! », ou un message d'excuse pour une note inférieure à 4. L'agent ne répond pas à ce message.
- Après une note de 4 ou 5, le remerciement peut aussi inviter le client à donner son avis sur Djaber (page Facebook, application Android, application iPhone), avec un lien pour chacun. Ces liens sont réglés par l'équipe Djaber ; sans lien, le message reste « Merci pour votre avis ! ».
- Une seule note par commande. Elle s'affiche sur la page de la commande, bloc « Avis du client ».

## Quand l'agent passe la main

L'agent transmet la conversation dans les cas cochés dans « Passer la main à un humain » : demande d'un humain, remboursement ou réclamation, client en colère, 3 messages incompréhensibles d'affilée, demande que seule l'équipe peut traiter, commande au-delà de vos limites, client marqué « bloqué » ou « risque », mot-clé. La plateforme transmet aussi quand l'IA ne peut pas répondre (crédits épuisés, erreur) ou quand sa réponse contient un mot bloqué.

Il ne passe jamais la main pour une salutation, une photo, un problème de stock, une question sur une commande ou une question sans réponse. Dans ce dernier cas, il dit qu'il se renseigne auprès de l'équipe, garde la conversation, et la question apparaît dans l'onglet « Insights ». Les motifs et le retour de l'IA sont détaillés dans « Boîte de réception et file d'attente ».

## Règles de fonctionnement

- Aucun prix, produit, délai ou statut inventé : tout vient de votre catalogue, de votre grille, de vos règles et de vos commandes. Une réponse qui contient un montant inconnu est corrigée avant l'envoi.
- Aucune commande sans récapitulatif ni « oui » du client.
- Les messages automatiques (récapitulatif, confirmation, rappels, demande d'avis) sont écrits par Djaber dans la langue du client et disent toujours « vous ».
- Rien n'est envoyé hors de la fenêtre de 24 heures de Meta, et jamais de message promotionnel.
- Une conversation où l'IA est en pause ou transmise à l'équipe ne reçoit aucune réponse de l'agent.

## Questions fréquentes

### Le client a dit « oui » mais aucune commande n'apparaît. Pourquoi ?

Le « oui » doit répondre au dernier récapitulatif, dans le message qui suit. Si le client a changé quelque chose entre-temps, l'agent envoie un nouveau récapitulatif à confirmer.

### Puis-je désactiver les rappels de panier ?

Non. Ils sont limités à deux par silence du client et ne partent pas quand l'équipe a repris la conversation ou que l'IA y est en pause.
