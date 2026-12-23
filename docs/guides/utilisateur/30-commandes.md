# Commandes

Toutes vos commandes arrivent dans une seule liste, qu'elles soient prises par l'agent IA sur Messenger ou Instagram, saisies par votre équipe, importées depuis un fichier ou créées par une intégration. Chaque commande suit le même parcours : confirmation avec le client, préparation, expédition, livraison — ou bien annulation ou retour. À chaque étape, Djaber met à jour le stock, la caisse, la fiche du client et, si elle est connectée, votre feuille Google Sheets.

## Où le trouver

- Menu « Commandes » : la liste, avec en haut à droite « + Nouvelle commande », « Importer » et « Exporter ».
- Cliquez sur une ligne pour ouvrir la page de la commande. Elle s'ouvre aussi depuis une fiche client, une conversation, une notification ou « Livraison & suivi ».

> Tous les membres voient, créent et traitent les commandes. « Importer », « Exporter », « Supprimer », la remise, la modification des prix et des frais, et le retour d'une commande déjà livrée sont réservés au propriétaire et aux admins.

## La liste des commandes

En haut, cinq indicateurs suivent vos filtres : « à confirmer », « à expédier », « en transit », le taux de livraison et le chiffre des 30 derniers jours.

- **Onglets** : « Nouvelles », « Confirmées », « Préparation », « Expédiées », « Livrées », « Annulées », « Retournées », « Toutes ».
- **Recherche** : numéro, client, téléphone ou produit.
- **Filtres rapides** : « Source » (IA, Manuel, Import, API), « Page » (si vous avez plusieurs pages), « Confirmation », « Wilaya », « Période ». Le bouton « Filtres » ouvre le panneau complet : appels (« Jamais appelée », « RAPPELS DUS »…), paiement, livraison et transporteur, agent, personne assignée, montant, produit contenu, risque du client.
- Le menu « Actions » de chaque ligne ne propose que ce qui est possible dans l'état actuel ; une action grisée dit pourquoi.

Les filtres sont écrits dans l'adresse de la page : copiez-la pour retrouver la même liste. « Vues » enregistre la liste telle que vous l'avez réglée (voir le chapitre Statistiques et rapports).

**Actions groupées** : cochez des commandes puis choisissez « Confirmer », « Préparer », « Marquer expédiées », « Assigner », « Envoyer au transporteur », « Bordereaux », « Imprimer », « Exporter » ou « Annuler ». Chaque commande est traitée séparément et le résultat s'affiche ligne par ligne. Livrer ou retourner se fait toujours une commande à la fois.

## Les commandes non finalisées

En haut de la page « Commandes », cliquez sur « Non finalisées ». Vous y trouvez les clients qui voulaient quelque chose sur Messenger ou Instagram et n'ont pas de commande :

| Motif | Ce qui s'est passé |
|---|---|
| « Rupture de stock » | Le client voulait un produit en rupture, ou plus de pièces qu'il n'en restait. La ligne garde ce qu'il a demandé et ce qu'il restait. |
| « Produit choisi » | Le client a choisi un produit sans aller jusqu'au bout. « Récapitulatif envoyé, pas confirmé » indique qu'il n'a pas répondu « oui ». |
| « Numéro laissé » | Le client a laissé son numéro sans préciser de produit. |

- « Appeler le client » compose son numéro ; « Créer la commande » ouvre le formulaire déjà rempli avec ce qu'il a donné.
- Une ligne correspond à une demande du client. S'il revient après 6 heures de silence, ou s'il demande d'autres produits après un récapitulatif, une nouvelle ligne est créée avec ses propres produits et son propre motif ; l'ancienne reste dans « À traiter » telle quelle, avec la date de son dernier message. Si le client a donné son nom ou son numéro depuis, l'ancienne ligne les affiche aussi : vous pouvez le rappeler pour le produit qui manquait. Pour garder une seule ligne par conversation, choisissez « Une ligne par conversation » dans « Paramètres » › « Options » › « Commandes non finalisées ».
- Une ligne disparaît toute seule de « À traiter » dès que le client commande. Un produit qui manquait et qu'il n'a pas commandé y reste. Si le client a plusieurs lignes, la commande ne retire que celles des produits commandés.
- « Marquer comme traitée » la passe dans « Clôturées » ; « Remettre à traiter » fait l'inverse.
- « En discussion » signale un client qui a écrit il y a moins de 30 minutes : laissez l'agent finir.

## Les statuts et les passages permis

| Statut | Signification | Passages possibles |
|---|---|---|
| « NOUVELLE » | Prise par l'IA ou saisie, pas encore confirmée | Confirmée, En préparation, Expédiée, Livrée, Annulée |
| « CONFIRMÉE » | Le client a confirmé | En préparation, Expédiée, Livrée, Annulée |
| « EN PRÉPARATION » | Le colis se prépare | Expédiée, Livrée, Annulée |
| « EXPÉDIÉE » | Colis remis au transporteur ou à votre livreur | Livrée, Retournée, Confirmée (retour arrière) |
| « LIVRÉE » | Colis livré, reste à payer encaissé | Retournée (propriétaire ou admin) |
| « ANNULÉE » | Commande close | aucun |
| « RETOURNÉE » | Colis revenu, commande close | aucun |

La colonne CONFIRMATION montre où en est l'appel : « À APPELER », « SANS RÉPONSE 1/3 », « RAPPEL 16:00 », « CONFIRMÉE », « REFUS » ou « FAUX NUMÉRO ».

Pour changer de statut, utilisez l'action dédiée (« Préparer », « Marquer livrée (auto-livraison) »…) ou « Changer le statut » dans « Actions » : cette fenêtre ne propose que les passages autorisés, avec une « DATE EFFECTIVE » antidatable de 7 jours au plus.

## Confirmer une commande par téléphone

1. Ouvrez la commande et cliquez sur « Appeler & confirmer ».
2. Étape « VÉRIFIER » : contrôlez les articles, le téléphone et l'adresse ; si l'adresse est incomplète, cliquez sur « Compléter l'adresse ». Puis « Continuer → ».
3. Étape « APPEL » : appelez le client et choisissez le résultat : « Confirmée », « Sans réponse », « Occupé », « Messagerie », « Rappeler plus tard » (avec la date), « Faux numéro » ou « Refusée ». Validez avec « Confirmer la commande » (ou « Enregistrer l'appel »).
4. Étape « RÉSULTAT » : Djaber propose la suite, « Préparer » ou « Envoyer au transporteur ».

À l'étape « APPEL », le champ « Société de livraison souhaitée par le client » (affiché quand vous avez au moins deux sociétés de livraison actives) permet de noter la société que le client demande au téléphone, de la changer ou de choisir « Aucune préférence ». Elle est enregistrée avec l'appel. C'est une information : à l'envoi, vous choisissez librement le transporteur.

Avant de confirmer, Djaber contrôle l'adresse, la wilaya, le téléphone, le stock et, si le produit a reçu des variantes depuis la prise de commande, la variante de chaque ligne (« Choisir la variante »).

- « Refusée » et « Faux numéro » annulent la commande tant qu'aucun colis n'est parti ; « Faux numéro » marque aussi le client « risque ».
- Après 3 appels sans réponse, Djaber propose d'annuler ou de « Programmer un rappel » (« Dans 1 h », « Cet après-midi 16:00 », « Demain 10:00 » ou « Choisir… »). À l'heure prévue, vous êtes notifié et la commande apparaît dans Accueil › À traiter.
- Le client a confirmé par message ? Utilisez « Marquer confirmée ».
- « Journaliser un appel » note un appel hors confirmation ; sur une commande close, l'appel est seulement noté.

> Tant que le dernier appel est resté sans réponse ou qu'un rappel est prévu, la commande ne peut pas passer directement en préparation, expédiée ou livrée : « Le client n'a pas encore confirmé : confirmez d'abord la commande. »

## Créer une commande à la main

1. Cliquez sur « + Nouvelle commande ».
2. **CLIENT** : recherchez-le par nom ou téléphone, ou choisissez « + Créer « … » comme nouveau client » (nom et téléphone). Un numéro déjà connu rattache la commande à la fiche existante, avec son adresse par défaut.
3. **ARTICLES** : « Ajouter un produit (nom, SKU, mot-clé)… », puis la variante et la quantité. Le stock s'affiche à côté de chaque produit.
4. **LIVRAISON** : wilaya, commune, « Mode de livraison » (« À domicile » ou « Bureau du transporteur ») et adresse. Les frais viennent de votre grille ; un admin peut les remplacer avec « Modifier (Admin) ».
5. **PAIEMENT & STATUT** : mode de paiement, « Montant déjà payé » (acompte), « Remise (DA) » (admins), et « Statut de la commande » : « Nouvelle » (à appeler) ou « Confirmée » (client déjà joint). Ajoutez si besoin une « Note de commande (imprimée sur le bon) ».
6. Cliquez sur « Enregistrer la commande », ou « Enregistrer et confirmer plus tard » pour la garder « Nouvelle ».

Le numéro est attribué à l'enregistrement et le brouillon reste sur l'appareil si vous quittez la page. « Dupliquer la commande » (menu « Actions ») repart d'une commande existante.

## Importer des commandes depuis un fichier

Réservé au propriétaire et aux admins.

1. Cliquez sur « Importer », puis « Choisir un fichier » : CSV ou Excel, 1 000 lignes au plus, une commande par ligne.
2. Colonnes : nom client, téléphone, wilaya, commune (facultatif), adresse, articles au format « SKU×qté;SKU×qté », note (facultatif), date de commande (facultatif, jj/mm/aaaa hh:mm ; sinon la date de l'import).
3. « Correspondance des colonnes » : vérifiez quelle colonne va dans quel champ, puis « Continuer ».
4. L'aperçu compte les commandes valides, les lignes en erreur et les nouveaux clients (onglets « Erreurs » et « Valides »).
5. Cliquez sur « Importer N commandes ». À la fin, « Voir les commandes importées » ouvre la liste de cet import et « Télécharger les erreurs » récupère les lignes refusées.

Chaque ligne valide devient une commande « Nouvelle », source Import ; le client est retrouvé par son téléphone ou créé. Les lignes en erreur sont ignorées. Le stock comparé est le stock libre (stock moins ce que réservent les commandes non confirmées) ; un produit qui accepte les commandes en rupture passe avec un avertissement. Une commande de services seuls n'a besoin ni de wilaya ni d'adresse. Un fichier exporté depuis Djaber peut être réimporté.

> Importer deux fois le même fichier crée deux fois les commandes. En cas de doute, vérifiez d'abord avec « Voir les commandes importées ».

## La page d'une commande

En haut : la date, l'auteur (un membre, ou l'agent suivi de « (IA) »), la source, la page d'origine, et les boutons « Imprimer », « Annuler », « Appeler & confirmer » (« Appeler le client » une fois confirmée : il ouvre « Résultat de l'appel » pour noter l'appel, plus la confirmation) et « Actions ».

- **CLIENT** : nom, téléphones, adresse, liens vers la fiche client et la conversation.
- **ARTICLES** : produits, variantes, quantités, prix, remise, frais et total. Modifiables tant que le colis n'est pas parti (prix, remise et frais : admins).
- **LIVRAISON** : mode, frais client, coût transporteur et marge, ce que la livraison vous coûte de votre poche (« DE VOTRE POCHE » = coût transporteur moins frais client, ou « VOUS GARDEZ » si le client paie plus ; affiché quand le coût du transporteur est connu), colis et suivi.
- **SOCIÉTÉ DE LIVRAISON SOUHAITÉE** : la société que le client préfère et qui l'a choisie — « choisie par le client » (il l'a écrite à l'agent ou dite au téléphone), « choisie par vous » (un membre de l'équipe l'a notée) ou « la moins chère pour cette livraison » (livraison à domicile, d'après les prix de vos transporteurs). Vous pouvez la noter, la changer ou choisir « Aucune préférence » tant que la commande n'est pas close ; chaque changement apparaît dans l'historique. Pour information seulement : elle ne choisit jamais le transporteur du colis.
- **PAIEMENT** : payé, reste à payer ; « Enregistrer un paiement » pour un acompte.
- **HISTORIQUE** : chaque changement (statut, confirmation, paiement, livraison, articles, adresse…) avec son auteur — un membre, l'IA ou « Système » — et l'heure ; « effective le … » pour un changement antidaté.
- **Avis du client**, **APPELS** (résultat, auteur, note de chaque appel) et **NOTES** (internes, jamais envoyées au client).

Une commande livrée, annulée ou retournée est en lecture seule ; seules les notes restent modifiables, ainsi que « Marquer retournée » pour une commande livrée.

## Les messages envoyés au client

Quand la commande vient d'une conversation Messenger ou Instagram, Djaber prévient le client dans cette conversation, dans sa langue :

| Moment | Message envoyé (version française) |
|---|---|
| Commande confirmée | « Votre commande #… est confirmée ✓ Nous vous appelons pour confirmer la livraison. » |
| Colis créé | « Votre commande #… est en route · suivi … », avec le transporteur (son « Nom affiché » dans « Transporteurs ») et le lien de suivi |
| Colis en cours de livraison | « Votre colis #… est en cours de livraison aujourd'hui. » |
| Échec de livraison | « La livraison de #… n'a pas abouti (motif). Nous vous recontactons. » |
| Commande livrée | « Votre commande #… a été livrée. Merci ! », puis la demande d'avis |
| Commande annulée | « Votre commande #… a été annulée. » |
| Rappel programmé, case cochée | « Nous vous rappelons à … » |

- En livraison propre, le message « en route » part seulement si vous saisissez un numéro de suivi. Un retour n'envoie rien.
- Meta n'autorise ces messages que dans les 24 heures qui suivent le dernier message du client. Au-delà, rien n'est envoyé et la conversation affiche « Non délivré — hors fenêtre 24 h ».
- Une commande sans conversation (saisie, importée) n'envoie aucun message.

## L'avis du client

Juste après le message « livrée », Djaber demande au client « Comment s'est passée votre expérience ? », avec cinq boutons de 1 à 5 ; il peut aussi répondre par un chiffre. La note s'affiche dans le bloc « Avis du client » (par exemple « ★★★★☆ 4 / 5 · le … »). Le client est remercié et l'IA ne répond pas à cette note. Après une note de 4 ou 5, le remerciement peut aussi l'inviter à donner son avis sur Djaber (liens réglés par l'équipe Djaber).

- « Sera demandé au prochain message du client » : la fenêtre de 24 heures était fermée à la livraison. La question partira une fois, après la réponse à son prochain message, dans les 30 jours.
- « Demandé le … · pas encore de réponse » : le client n'a pas encore noté.
- Une seule note par commande : la première réponse compte.
- Pour ne plus demander d'avis, décochez « Demander un avis après la livraison » dans les « Capacités » de l'agent IA (cochée par défaut).

## Imprimer le bon de commande

1. Cliquez sur « Imprimer » en haut de la commande.
2. Réglez « Avec les prix », « 2 par page (A4) » et « LANGUE DU BON » (français, arabe ou anglais).
3. Cliquez sur « Imprimer », ou « Télécharger le PDF ».

Le bon est au format A5. Pour plusieurs commandes, cochez-les dans la liste puis « Imprimer » : un PDF unique est préparé. Les étiquettes de colis (« Bordereaux ») sont dans le chapitre Livraison.

## Annuler, retourner, supprimer

**Annuler** : cliquez sur « Annuler » en haut de la commande, choisissez le motif — « Client a changé d'avis », « Doublon », « Faux numéro / commande blague », « Produit indisponible », « Client injoignable » ou « Autre » — et validez. C'est possible tant que la commande n'est pas expédiée ; si un colis existe chez un transporteur, annulez d'abord l'expédition (chapitre Livraison).

**Marquer retournée**
1. Choisissez « Marquer retournée » sur la commande ou sur le colis.
2. Choisissez le « MOTIF DU RETOUR » : « Erreur d'adresse », « Client absent / injoignable », « Refus à la livraison », « Colis endommagé » ou « Autre ».
3. Laissez cochée « Réintégrer le stock » si les articles reviennent en bon état ; décochée, ils sont comptés comme perdus.
4. Pour un colis transporteur, laissez cochée « Le transporteur facture le retour » pour enregistrer les frais en caisse.
5. Validez avec « Marquer retournée ».

**Supprimer** (propriétaire et admins) : « Supprimer » dans « Actions », puis tapez le numéro pour confirmer. Impossible pour une commande livrée ou dont un colis est en cours. Le stock réservé ou sorti revient.

## Effets sur le stock et la caisse

| Événement | Stock | Caisse |
|---|---|---|
| Commande « Nouvelle » | Quantités réservées, aucun mouvement | — |
| Confirmation (ou passage direct en préparation, expédiée, livrée) | Sortie « Commande confirmée » | — |
| « Enregistrer un paiement » | — | Encaissement automatique |
| Livraison | — | Reste à payer encaissé, ligne automatique verrouillée |
| Annulation | Réservation libérée, ou unités remises en stock | Paiements retirés, commande « Non payée » |
| Retour | Retour en stock, ou perte si la case est décochée | Paiements retirés, frais de retour du transporteur enregistrés |

## Règles de fonctionnement

- Seuls les passages du tableau des statuts sont possibles ; « ANNULÉE » et « RETOURNÉE » sont définitives.
- « Confirmée (retour arrière) », dans « Changer le statut », remet à envoyer une commande expédiée en livraison propre. Pour un colis confié à un transporteur, utilisez plutôt « Annuler l'expédition » (chapitre Livraison).
- Confirmer, préparer ou expédier demande la wilaya, la commune et une adresse d'au moins 10 caractères (ou un bureau, en livraison au bureau).
- Une confirmation est refusée si le stock ne couvre plus une ligne, sauf pour un produit qui accepte les commandes en rupture. Le message donne le détail, par exemple « 14 en stock, 12 réservés par d'autres commandes, 2 disponibles ».
- Modifier les articles d'une commande confirmée ajuste le stock à l'enregistrement ; une fois le colis parti, les articles sont verrouillés.
- À la livraison, le montant proposé est le reste à payer, acompte déduit ; un autre montant demande un motif.
- Une annulation ou un retour retire de la caisse les paiements enregistrés : rendez l'acompte au client si vous l'aviez encaissé.
- Une commande de services seuls est marquée « Service — sans livraison » : elle se confirme sans adresse, n'a ni colis ni transporteur, et se clôt avec « Marquer terminée (service rendu) », qui encaisse le reste.
- Le client compte un retour de plus et passe « risque » à partir de 2 retours en 90 jours (règle réglable, voir le chapitre Clients).

## Questions fréquentes

### Pourquoi une action est-elle grisée ?
Elle n'est pas permise dans l'état actuel de la commande, ou pas avec votre rôle. Survolez-la pour lire la raison, par exemple « Confirmez la commande avant l'envoi. ».

### J'ai annulé par erreur, puis-je revenir en arrière ?
Non, une commande annulée est close. Utilisez « Dupliquer la commande » pour la recréer.

### Le client n'a pas reçu le message de confirmation, pourquoi ?
La commande n'a pas de conversation, ou le client n'a pas écrit depuis plus de 24 heures : Meta bloque alors l'envoi.
