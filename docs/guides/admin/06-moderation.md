# Modération, signalements et visionneuses

Avant d'être proposés aux clients par l'IA, les produits des boutiques et les noms de leurs agents IA sont contrôlés. Un produit qui contient un mot interdit est refusé automatiquement, même si le mot est écrit lettre par lettre (« d r o g u e », « d.r.o.g.u.e »). Les autres attendent la décision d'un modérateur. La page « Signalements » traite les plaintes contre des clients, des marchands ou des réponses IA. Les visionneuses permettent de lire une conversation ou un produit d'une boutique sans rien pouvoir modifier. Les décisions et les listes de mots sont réservées aux rôles **Modérateur** et **Super admin**. Les autres rôles consultent.

## Où le trouver

- « Modération » dans le menu. Le bouton « Mots & catégories interdits », en haut de la page, ouvre les listes de mots. « Règles de modération » ouvre les « Pages légales » du chapitre 8.
- « Signalements » dans le menu, avec en haut les boutons « Mots bloqués » et « Règles automatiques ».
- Les visionneuses s'ouvrent depuis la fiche d'une boutique : lien « Visionneuses (lecture seule) : conversations et produits → ».
- Le menu affiche en badge le nombre d'éléments en attente.

## Tenir à jour les listes de mots interdits

1. Dans « Modération », cliquez « Mots & catégories interdits ».
2. Choisissez la « Liste » :
  - « Mots interdits » et « Catégories interdites » : un produit qui en contient un est refusé automatiquement ;
  - « Marques protégées » : le produit est signalé au modérateur ;
  - « Catégories sensibles » : le produit passe toujours par un modérateur ;
  - « Prix de référence » : un produit vendu à moins de la moitié de ce prix est signalé comme prix trompeur.
3. Pour les mots et les catégories, écrivez le terme en français, en arabe et en anglais (au moins une langue), puis ajoutez-le.
4. Pour suspendre une entrée sans la perdre, coupez son interrupteur « Active ». Vous pouvez aussi la supprimer.

La liste « Mots bloqués » de la page « Signalements » (insultes, arnaques) compte aussi comme liste de mots interdits pour les produits.

> La recherche ignore les majuscules et les accents. En arabe, l'article et les terminaisons sont reconnus (« خمر » trouve « الخمر ») ; en français et en anglais, le singulier et le pluriel aussi. Un mot trouvé comme **mot entier** refuse le produit ; un mot trouvé à l'intérieur d'un autre mot envoie seulement le produit au modérateur.

## Valider les produits et les noms d'agents

La page « Modération du contenu » affiche en haut le nombre d'éléments en attente (dont ceux au-delà du délai et les urgents), les éléments validés automatiquement et rejetés sur 7 jours, le taux de rejet et le délai médian de décision.

Les onglets sont « À vérifier », « Urgents », « Appels du marchand », « Auto-approuvés », « Rejetés » et « Agents IA (noms & prompts) ». Le filtre « Type » distingue produits, images, catégories, noms et prompts d'agents. La file est triée par urgence, puis par ancienneté ; la liste « Tri », au bout de la ligne des filtres, permet aussi « plus récents d’abord » ou « plus anciens d’abord » (dans « Rejetés », seulement ces deux choix). Le nombre affiché sur un onglet est le nombre de lignes de sa liste : « Rejetés » compte tous les éléments refusés, quelle que soit leur date (le chiffre « sur 7 jours » est celui de la tuile du haut). Dans « Rejetés », chaque ligne indique le motif du refus et le début du message envoyé au marchand. Le résultat du contrôle automatique est affiché sous « Analyse automatique » et « Score » : aucun modèle d’IA n’intervient dans ce contrôle.

1. Cliquez une ligne : le panneau de revue montre la boutique (plan, confiance, refus passés), toutes les images, le titre, la description, le prix, la catégorie, les autres textes signalés et l'historique.
2. Pour refuser une partie précise, cochez « Refuser ce champ » sur le champ ou l'image concernée.
3. Choisissez un motif : « Contrefaçon / marque protégée », « Produit interdit (santé, armes, tabac, adulte) », « Image inappropriée », « Prix / description trompeuse », « Infos manquantes (demander modification) » ou « Autre (texte libre) ».
4. Écrivez le « Message au marchand ».
5. Cliquez « Rejeter », « Demander une modification » ou « Approuver ».

Quand la lecture par l'IA est activée (chapitre 9), la ligne et le panneau d'un produit affichent l'« Avis de l'IA » : « Rien d'interdit », « Doute » ou « Interdit », une phrase d'explication, et ce que l'IA a trouvé (mot interdit, marque protégée, catégorie) avec l'endroit (titre, description, catégorie). C'est un avis : la décision vous revient, sauf si « Laisser l'IA décider seule » est activé.

Raccourcis : ✓ sur une ligne approuve tout de suite, ✕ ouvre la fenêtre de rejet. Cochez plusieurs lignes pour « Approuver », « Rejeter (motif commun) » ou « Assigner » d'un coup : chaque élément a son propre résultat.

Pour un **nom d'agent**, le panneau montre le nom demandé et le nom validé utilisé aujourd'hui. Pour un **prompt d'agent**, il montre les instructions écrites par le marchand, qui contiennent un mot interdit ou une marque protégée.

## Décider d'un appel

Un marchand peut contester un refus une fois, dans les 7 jours, avec un message et une pièce jointe. L'appel arrive dans « Appels du marchand ».

1. Lisez le refus contesté et le « Message du marchand ».
2. Choisissez « Maintenir le refus » ou « Annuler le refus (produit validé) ».
3. Écrivez la « Note de décision (envoyée au marchand) », puis « Enregistrer la décision finale ».

## Traiter les signalements

Les onglets de « Signalements & sécurité » sont « À traiter », « Clients signalés », « Marchands signalés », « Contenu IA signalé (hallucination / inapproprié) » et « Traités ».

1. Ouvrez un signalement (« Traiter », l'icône œil de sa ligne) : le panneau de traitement s'affiche sous la liste et la ligne traitée reste marquée. Vous pouvez aussi le prendre avec « M'assigner ».
2. Lisez l'extrait des messages joints (dix messages au plus). Les données du client y sont partiellement masquées, y compris un numéro écrit dans un message. « Ouvrir la conversation (lecture seule) » mène à la visionneuse de la conversation : une raison est demandée, et seul le Super admin peut y afficher le numéro complet avec « Afficher ».
3. Choisissez la décision : « Confirmer le blocage pour ce marchand », mettre le numéro sur la « Liste noire plateforme », « À signaler à Meta à la main (outil de signalement Messenger) », « Rejeter le signalement (pas de violation) » ou « Demander plus d'infos ». Une décision impossible est grisée et sa raison est écrite sous son libellé : « Confirmer le blocage » ne s'applique pas à un signalement qui vise une boutique, et la « Liste noire plateforme » demande un numéro de téléphone. « À signaler à Meta à la main » ne fait que noter la décision : Djaber n'envoie rien à Meta, le signalement reste à faire dans l'outil de Meta, et l'auteur lit « à signaler à Meta par nos soins ».
4. Écrivez la note (10 caractères au moins), puis « Clore & notifier » l'auteur, ou « Clore ». Si un autre modérateur a traité le signalement entre-temps, le panneau l'indique, montre sa décision et garde votre note pour que vous puissiez la relire.

« Règles automatiques » montre les règles qui créent des signalements tout seuls, la « Liste noire plateforme » (« Ajouter un numéro », « Retirer de la liste noire ») et, pour les rôles qui peuvent modifier (Super admin, Modérateur), l'export mensuel des signalements. « Mots bloqués » gère la liste plateforme : toute modification demande une raison.

## Lire une conversation ou un produit (visionneuses)

1. Depuis la fiche d'une boutique, ouvrez les visionneuses. La page porte le badge « LECTURE SEULE · JOURNALISÉ ».
2. Cliquez une conversation, saisissez la « Raison de l'ouverture », puis « Ouvrir en lecture seule ».
3. Pour les produits, la raison est demandée une fois par visite. La fiche montre la galerie, la description et l'« Historique de validation ». « Ouvrir dans Modération → » mène à la revue si le produit est en attente.

## Règles de fonctionnement

- Par défaut, le réglage « Valider manuellement tous les produits » est activé (chapitre 9) : chaque nouveau produit attend un modérateur. S'il est désactivé, les produits sans aucune alerte des boutiques « STANDARD » ou « DE CONFIANCE », hors catégories sensibles, sont validés automatiquement et listés dans « Auto-approuvés ».
- Avec « Laisser l'IA décider seule » (chapitre 9), l'IA valide les produits où elle ne trouve rien d'interdit et refuse ceux où elle trouve un contenu interdit ; les cas douteux, les produits déjà signalés par les règles de la plateforme et ceux des boutiques en « SURVEILLANCE » restent dans « À vérifier ». Une décision prise par l'IA est marquée « IA » dans le panneau, dans l'historique et dans le journal d'audit, jamais au nom d'une personne. Un produit validé par l'IA est listé dans « Auto-approuvés », où vous pouvez encore le retirer ; un produit refusé par l'IA est dans « Rejetés », et la boutique peut contester : n'importe quel modérateur décide alors de l'appel. Si l'IA ne répond pas, le produit attend simplement un modérateur.
- Un produit est vérifié une seule fois, à sa création. Les modifications d'un produit déjà validé s'appliquent tout de suite et apparaissent dans « Auto-approuvés » pendant 7 jours. Repassent en revue : un produit jamais validé, refusé, ou renvoyé pour modification. Un mot interdit refuse toujours le produit automatiquement.
- Délai cible : 2 heures ouvrées (du dimanche au jeudi, de 9 h à 18 h, heure d'Algérie). Au-delà, l'élément passe dans « Urgents » et une alerte apparaît.
- Pendant l'attente, le marchand voit « En attente de validation ». L'IA ne propose pas un nouveau produit tant qu'il n'est pas validé. La vente au comptoir reste possible.
- Refus automatique ou rejet : le produit est caché de l'IA et des listes publiques, et le marchand est prévenu dans l'application et par e-mail. Il peut corriger et resoumettre, ou contester une fois.
- « Demander une modification » laisse le produit dans son état précédent. Le marchand voit « MODIFICATION DEMANDÉE » avec votre message.
- Un appel doit être décidé par un autre modérateur que celui qui a refusé, sous 24 heures. La décision est définitive.
- Un nom d'agent contenant un mot interdit ou une insulte est refusé dès la saisie. Les autres noms attendent un modérateur : en attendant, l'agent se présente sans prénom, ou avec son dernier nom validé. Un prompt rejeté met l'agent en pause.
- Niveaux de confiance : une nouvelle boutique est « NOUVEAU ». Elle passe « STANDARD » automatiquement après 10 validations sans refus en 30 jours. « DE CONFIANCE » se donne à la main. 3 refus pour contrefaçon en 90 jours font passer la boutique en « SURVEILLANCE » : tout est alors revu par un modérateur. Tout changement manuel demande une raison. Un niveau fixé à la main est conservé : une boutique remise en « STANDARD » ne repasse en « SURVEILLANCE » que si un nouveau refus pour contrefaçon est décidé après ce changement.
- Signalements : décision sous 24 heures. L'auteur est informé si vous choisissez de notifier. « Demander plus d'infos » garde le signalement en cours, sans envoyer de message.
- Un numéro sur la liste noire ne peut plus commander dans aucune boutique. Si vous le retirez, le blocage que la boutique avait posé elle-même s'applique de nouveau.
- Une réponse IA qui contient un mot bloqué n'est jamais envoyée : un membre de la boutique prend le relais. Les messages entrants qui en contiennent sont marqués.
- Dans les visionneuses, le téléphone, le nom et l'adresse du client sont masqués (par exemple 05•• •• •• 56). Il n'y a ni zone de réponse ni export. Seul le Super admin peut cliquer « Afficher » (avec une raison) pour voir les données. Chaque ouverture et chaque affichage est journalisé.

## Questions fréquentes

### Un produit a été refusé à tort pour un mot interdit

Le marchand conteste le refus. Approuvez l'appel. Si le mot de la liste crée trop de faux positifs, précisez-le ou désactivez-le.

### Un marchand dit que l'IA ne propose pas son produit

Ouvrez les visionneuses de sa boutique et regardez la colonne « Validation » du produit. S'il est en attente, traitez-le dans « Modération ». S'il est refusé, le motif est dans son historique de validation.

> Un produit passé automatiquement peut être retiré après coup : ouvrez-le dans « Auto-approuvés », puis « Rejeter » avec un motif. Il est caché des clients, et sa version suivante attend un modérateur. Seule la version actuelle du produit peut être retirée. Un produit validé à la main ne se rejette plus depuis la file.
