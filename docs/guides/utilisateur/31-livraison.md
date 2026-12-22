# Livraison et transporteurs

Djaber crée vos colis chez Yalidine (ou Guepex), ZR Express et EcoTrack, imprime les bordereaux, suit chaque colis et met vos commandes à jour selon ce que dit le transporteur. Vous pouvez aussi livrer avec vos propres livreurs : c'est la « Livraison propre ». Dans tous les cas, le client paie les frais de votre grille, jamais directement le tarif du transporteur.

## Où le trouver

- Menu « Livraison & suivi », trois onglets :
  - « Vue d'ensemble » : vos colis, les envois à faire, les échecs et les retours ;
  - « Grille des frais » : vos prix de livraison par wilaya ;
  - « Transporteurs » : vos comptes transporteurs.
- Sur la page d'une commande, le bloc « LIVRAISON » montre le colis, son suivi et ses actions.

> Tous les membres envoient et suivent les colis. Les transporteurs, l'envoi automatique et la modification de la grille des frais sont réservés au propriétaire et aux admins.

## Connecter un transporteur

1. Ouvrez « Livraison & suivi » › « Transporteurs » et cliquez sur « + Ajouter un transporteur ».
2. Choisissez le transporteur et collez les identifiants de votre espace chez lui :

| Transporteur | Identifiants à saisir |
|---|---|
| Yalidine ou Guepex | « ID API » et « Jeton API » (rubrique Développement de votre espace). Indiquez dans « Compte Yalidine ou Guepex » la plateforme où les clés ont été créées. |
| ZR Express, nouvelle plateforme | « Clé API » et « ID tenant » |
| ZR Express, ancienne plateforme (Procolis) | « Token » et « Clé » |
| EcoTrack | « Société de livraison », puis « URL de l'instance » (l'adresse EcoTrack de votre société de livraison) et « Token » |

EcoTrack regroupe plusieurs sociétés de livraison (Anderson, DHD, Conexlog, Rocket…). Dans « Société de livraison », choisissez la vôtre : son adresse se remplit toute seule et son nom est proposé dans « Nom affiché ». C'est ce nom que vos clients lisent sur la page de suivi et sur le bordereau ; vous pouvez le modifier, comme l'adresse. Si votre société n'est pas dans la liste, choisissez « Autre » et saisissez son adresse. Une fois le compte enregistré, sa carte indique la société (par exemple « EcoTrack · Anderson »).

Le « Nom affiché » d'un transporteur est le nom que vos clients lisent partout où il leur est nommé : les réponses de l'agent (« où est ma commande ? », la question sur la société de livraison), le message « en route », les modèles de message de la boîte de réception et la page de suivi. Écrivez le nom qu'ils connaissent (par exemple « Yalidine » pour un compte Guepex). Vos propres écrans ne changent pas.

3. Renseignez l'expéditeur : « Expéditeur (nom) », « Téléphone expéditeur », « Adresse de ramassage », « Wilaya de départ ».
4. Cochez « Transporteur par défaut » si c'est lui que Djaber doit proposer à l'envoi.
5. Cliquez sur « Tester » (10 secondes au plus) : « OK » (compte reconnu, avec le nombre de wilayas servies), « Refusé » (vérifiez les identifiants) ou « Injoignable » (réessayez plus tard ; l'enregistrement reste possible).
6. Cliquez sur « Enregistrer ».

> Le jeton Yalidine ou Guepex ne s'affiche qu'au moment où vous le générez : copiez-le en entier. Si vos clés viennent de l'autre plateforme, le test le détecte et bascule le compte.

Chaque carte affiche son état (« Connecté », « Non testé », « Identifiants refusés », « Injoignable », « Inactif ») et les boutons « Tester », « Modifier », « Définir par défaut », « Désactiver » (ou « Activer ») et « Supprimer ». Les identifiants sont chiffrés et jamais réaffichés : en modification, laissez un champ vide pour le garder.

| Depuis Djaber | Yalidine / Guepex | ZR Express (nouvelle) | ZR Express (Procolis) | EcoTrack |
|---|---|---|---|---|
| Créer et suivre les colis | oui | oui | oui | oui |
| Étiquette du transporteur | oui | oui | non : bordereau Djaber | oui |
| Annuler un colis avant ramassage | oui | oui | non : dans votre espace ZR | oui |
| Choisir le bureau du transporteur | oui | oui | non | oui |
| Relancer une livraison échouée | non | non | non | oui |
| Copier ses tarifs dans votre grille | oui | oui | oui | oui |

**Envoi automatique** : sur la même page, l'interrupteur « Envoi automatique au transporteur » envoie seule, chez le transporteur par défaut, chaque commande qui passe de « Nouvelle » à « Confirmée ». Si l'envoi échoue (aucun transporteur actif, adresse incomplète), la commande reste confirmée et vous l'envoyez à la main. Laissez-le désactivé si vous voulez vérifier chaque commande.

## Envoyer un colis

1. Sur une commande confirmée (ou en préparation), choisissez « Envoyer au transporteur » : dans « Actions », à la fin de la confirmation, ou dans l'onglet « À envoyer ».
2. La fenêtre est préremplie depuis la commande. Si une société de livraison souhaitée est notée sur la commande, une ligne la rappelle (« Société souhaitée : Yalidine · choisie par le client ») : c'est une information, rien n'est choisi à votre place. Vérifiez le transporteur (celui par défaut est proposé), la wilaya, la commune, le mode (domicile ou bureau), le bureau si le transporteur le demande, et l'adresse.
3. Vérifiez le « Montant à encaisser (COD) » (le reste à payer, 0 si payée), le « Poids (kg) » (0,1 à 30) et le « Contenu (envoyé au livreur) ».
4. Cliquez sur « Créer le colis ».

Le transporteur renvoie un numéro de suivi : la commande passe « Expédiée », le client reçoit le message « en route » avec son lien de suivi, et l'étiquette est récupérée.

- **Colis refusé** : Djaber nomme le champ en cause, par exemple « Le transporteur a refusé le colis : téléphone non valide. ». Rien n'est créé et la commande reste confirmée : corrigez, puis « Corriger et renvoyer ».
- **Compte refusé** : le transporteur rejette le compte lui-même. Cliquez sur « Tester » dans « Transporteurs », réglez le problème avec lui, puis renvoyez.
- **Transporteur indisponible** : l'envoi est mis en attente et Djaber réessaie seul ; vous êtes notifié du résultat.

**Plusieurs commandes** : « Envoyer les confirmées (n) » en haut de « Livraison & suivi », ou cochez des commandes puis « Envoyer au transporteur ». Un transporteur sert pour toute la sélection, chaque commande garde son adresse, et le résultat s'affiche commande par commande.

## Imprimer les bordereaux

- Un colis : « Imprimer le bordereau » dans le menu du colis.
- Plusieurs : cochez les commandes, cliquez sur « Bordereaux », choisissez le format — « Étiquettes 100 × 150 mm (imprimante thermique) », « PDF fusionné » en A6 ou « Bon A5 (148 × 210 mm) » — et, si vous voulez, « Marquer « bordereau imprimé » sur les commandes ». Les commandes sans colis sont ignorées.

Quand le transporteur ne fournit pas d'étiquette (ZR Express Procolis, livraison propre) ou qu'elle n'est pas disponible, Djaber imprime son propre bordereau : numéro de suivi, expéditeur, destinataire, montant à encaisser, code-barres et QR code vers la page de suivi du client.

## Suivre les colis

| Onglet de « Vue d'ensemble » | Contenu |
|---|---|
| « À envoyer » | Commandes confirmées sans colis |
| « En transit » | Colis créés, ramassés ou en route |
| « Échecs » | Échecs de livraison et colis refusés par le transporteur |
| « Sans mouvement » | Aucun événement du transporteur depuis plus de 5 jours |
| « Retours » | Colis retournés |
| « Toutes » | Tout |

La page s'ouvre sur « Échecs » s'il y en a, sinon sur « Toutes ». Un colis passe par « CRÉÉE », « RAMASSÉE », « EN TRANSIT », « EN LIVRAISON », puis « LIVRÉE ✓ », « ÉCHEC », « RETOURNÉE » ou « ANNULÉE » (« ENVOYÉE » en livraison propre).

- Djaber interroge le transporteur toutes les 2 heures pendant 3 jours après l'envoi, puis toutes les 12 heures. Après 30 jours sans événement, le suivi automatique s'arrête.
- « Actualiser le suivi » force une mise à jour, au plus une fois toutes les 5 minutes par colis.
- « Voir le suivi (événements) » montre l'historique du colis et son « LIEN DE SUIVI » : la page que voit votre client, sans ses coordonnées.
- Livraison annoncée par le transporteur : la commande passe « Livrée » et le reste à payer entre en caisse.
- Retour annoncé : le colis passe « RETOURNÉE », mais la commande attend votre confirmation (« Retour en cours : confirmez la réception pour réintégrer le stock. »). À la réception, utilisez « Marquer retournée » (chapitre Commandes).

## Échec de livraison

Quand le transporteur signale un échec, le colis passe « ÉCHEC » avec son motif et le compteur « tentative n/3 ». L'équipe est notifiée, le client reçoit un message, et la commande reste « Expédiée ». Dans le menu du colis :

- « Appeler le client » pour comprendre le problème ;
- « Relancer la livraison » demande une nouvelle tentative, avec un « Message au livreur » facultatif. Seul EcoTrack le permet depuis Djaber ; sinon, demandez-la dans votre espace transporteur ou par téléphone ;
- « Marquer livrée manuellement » si le colis a finalement été livré ;
- « Marquer retournée » quand il vous revient. Après 3 échecs, Djaber vous propose le retour.

« Échec de livraison » sert à enregistrer vous-même une tentative ratée, par exemple en livraison propre.

## Annuler, changer de transporteur, corriger l'adresse

**Annuler l'expédition** : dans le menu du colis, choisissez « Annuler l'expédition », puis « Remettre la commande en « Confirmée » (à renvoyer) » ou « Annuler aussi la commande », et validez avec « Annuler le colis ». C'est possible tant que le transporteur n'a pas ramassé le colis ; ensuite : « Colis déjà ramassé : annulation impossible, utilisez « Retournée ». ». Avec ZR Express Procolis, annulez dans votre espace ZR Express.

**Changer de transporteur** : « Changer de transporteur », choisissez l'autre compte, puis « Changer et renvoyer ». Possible pour un envoi qui a échoué, un envoi en attente ou un colis en livraison propre ; un colis déjà créé chez un transporteur doit d'abord être annulé. Le coût transporteur est recalculé, pas les frais du client.

**Corriger l'adresse** : avant tout colis, « Modifier le contact / adresse » suffit (les frais sont recalculés). Dès que le colis existe chez le transporteur : « Adresse verrouillée : annulez le colis d'abord. ». Annulez-le en remettant la commande « Confirmée », corrigez, puis renvoyez.

## Livrer par vos soins (livraison propre)

Aucun compte n'est nécessaire.

1. Sur une commande confirmée, choisissez « Marquer expédiée (manuel) » dans « Actions », avec un numéro de suivi si vous en avez un (facultatif). Aucun transporteur n'est appelé. En groupe : cochez les commandes dans « Livraison & suivi » puis « Marquer expédiées (livraison propre) ».
2. Imprimez si besoin le bordereau Djaber.
3. Au retour du livreur, choisissez « Marquer livrée (auto-livraison) » : vérifiez le « MONTANT ENCAISSÉ (DA) » (le reste à payer par défaut ; un autre montant demande un motif) et la « DATE DE LIVRAISON », puis « Confirmer la livraison ».
4. En cas de problème : « Échec de livraison » pour une tentative ratée, « Marquer retournée » si la marchandise revient (aucun frais de retour n'est enregistré).

Pour finalement passer par un transporteur, choisissez « Changer de transporteur » sur le colis.

## La grille des frais

« Livraison & suivi » › « Grille des frais » : une ligne par wilaya (69), avec les colonnes « ACTIVE », « DOMICILE », « BUREAU », « RETOUR », « COÛT TRANSPORTEUR » et « DE VOTRE POCHE ».

1. Cliquez sur un prix, tapez le montant et quittez la case : il est enregistré aussitôt.
2. Décochez « ACTIVE » pour une wilaya que vous ne livrez pas : elle devient « Non desservie — l'IA le dit au client ».
3. L'icône ↺ « Réinitialiser la ligne (valeurs par défaut) » remet une wilaya aux prix de Djaber ; « Compléter les manquants » remplit les wilayas sans tarif ; « Tout réinitialiser » remet toute la grille par défaut (vos prix personnalisés sont perdus).

**Copier les tarifs d'un transporteur** : cliquez sur « Copier depuis un transporteur → » (« Copier les tarifs … → » si vous n'en avez qu'un). Djaber affiche les différences avec votre grille (domicile et bureau) ; cliquez sur « Appliquer tout (n) » ou choisissez les lignes. Une wilaya que le transporteur ne tarife pas, ou affiche à 0 DA, reste inchangée.

**Ce que vous payez de votre poche** : « COÛT TRANSPORTEUR » affiche le tarif de votre transporteur par défaut pour la wilaya (à domicile, et « bureau … » en dessous). « DE VOTRE POCHE » fait la différence avec votre prix : si le transporteur vous prend 500 DA et que vous facturez 400 DA au client, la ligne affiche « Domicile : 100 DA » — c'est ce que vous payez vous-même à chaque livraison. Si vous facturez plus que le transporteur, la ligne affiche « vous gardez … ». Un tiret (—) signifie que Djaber ne connaît pas le tarif du transporteur pour cette wilaya (aucun transporteur par défaut, ou transporteur sans tarifs). Cette colonne est une information : elle ne change ni vos prix ni ce que l'IA annonce au client.

**Livraison offerte** : activez « Livraison offerte » et saisissez le « Seuil de livraison offerte (DA) ». Avec un seuil de 8 000 DA, une commande de 8 500 DA après remise, livrée à domicile, ne paie pas de frais.

## Règles de fonctionnement

- Le client paie toujours votre grille. Les tarifs du transporteur ne servent qu'à calculer votre coût et votre marge.
- « De votre poche » = coût du transporteur moins frais facturés au client. Vous le retrouvez à trois endroits : dans la grille des frais (par wilaya), sur la page d'une commande envoyée (bloc « LIVRAISON », sous « FRAIS CLIENT » et « COÛT TRANSPORTEUR » : « DE VOTRE POCHE 100 DA », ou « VOUS GARDEZ 150 DA » si le client paie plus que le transporteur) et dans « Statistiques » › « Livraison » (total de la période). Rien n'est affiché tant que le coût du transporteur n'est pas connu (livraison par vos soins, transporteur sans tarifs).
- Les frais d'une commande sont calculés à sa création (par l'IA comme par le formulaire) selon la wilaya et le mode ; un admin peut les modifier sur la commande.
- La livraison offerte s'applique au sous-total après remise, à domicile seulement, jamais au bureau.
- Seule une commande confirmée ou en préparation peut être envoyée ; une commande déjà envoyée, livrée, annulée ou retournée ne peut pas l'être.
- Au retour d'un colis transporteur, le prix « RETOUR » de votre grille (ou celui du transporteur) est enregistré en caisse ; en livraison propre, rien n'est retiré.
- Un transporteur qui a des colis en cours ne se supprime pas : désactivez-le, ses colis restent suivis.
- Les wilayas 59 à 69 sont envoyées aux transporteurs sous le code de leur wilaya d'origine, avec le vrai nom de la commune.
- Marquer livré ou retourné se fait colis par colis, jamais en groupe.

## Questions fréquentes

### Je facture la livraison moins cher que mon transporteur : où voir ce que cela me coûte ?
Dans « Statistiques » › « Livraison », la tuile « DA payés de votre poche » additionne, sur la période choisie, la différence de chaque colis facturé moins cher que le transporteur, et indique le nombre de colis concernés. La ligne du dessous indique ce que vous avez gardé sur les colis facturés plus cher. Le détail d'une commande se lit sur sa page, bloc « LIVRAISON ».

### Pourquoi « Envoyer au transporteur » est-il grisé ?
Survolez-le pour lire la raison : commande pas encore confirmée, colis déjà existant, ou aucun transporteur actif (« Aucun transporteur actif : ajoutez-en un ou activez-en un (Livraison › Transporteurs), ou utilisez la livraison propre. »).

### Puis-je utiliser plusieurs transporteurs ?
Oui. Le transporteur par défaut est proposé, mais vous choisissez à chaque envoi.

### Le client dit avoir reçu son colis, mais la commande est toujours « Expédiée ».
Cliquez sur « Actualiser le suivi ». Si le transporteur ne l'annonce toujours pas, choisissez « Marquer livrée manuellement » dans le menu du colis.
