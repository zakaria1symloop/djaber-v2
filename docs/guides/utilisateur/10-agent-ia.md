# Créer et configurer votre agent IA

L'agent IA répond à vos clients sur Messenger et Instagram, présente vos produits, donne le prix de livraison et prend les commandes. Vous le créez avec un assistant en 5 étapes, puis vous le reliez à vos pages. Une page n'a qu'un seul agent ; un même agent peut répondre sur plusieurs pages.

## Où le trouver

- Menu, rubrique **IA & CANAUX** : « Agents IA ».
- En haut de la liste : « + Nouvel agent » et « Générer depuis une page ».
- Cliquez sur un agent pour ouvrir sa fiche : onglets « Vue d'ensemble », « Configuration », « Insights », « Bac à essai », et liens « Conversations » et « Commandes ».
- Le propriétaire et les admins créent et modifient les agents. Un opérateur voit la configuration en lecture seule.

## Créer un agent avec l'assistant

1. Ouvrez « Agents IA » puis « + Nouvel agent ».
2. Au « POINT DE DÉPART », choisissez un modèle (par exemple Vendeur Pro, Service Client, Conseiller Produit ou Réponse Express) ou « De zéro » : aucun préréglage, vous réglez chaque étape vous-même.
3. Remplissez les étapes avec « Continuer » et « Précédent » : Identité, Connaissances, Comportement, Canaux, Test & activation.
4. Pour vous arrêter, cliquez sur « Enregistrer et quitter » : le brouillon se reprend depuis la liste (« Reprendre le brouillon »).

Le panneau « RÉCAPITULATIF » à droite résume vos choix et estime les crédits consommés par conversation.

> Le modèle de départ ne se change plus une fois le brouillon créé ; tout le reste reste modifiable. Le modèle d'intelligence artificielle utilisé est choisi par Djaber : vous n'avez rien à régler.

## Générer un agent depuis une page

1. « Agents IA » › « Générer depuis une page ».
2. Choisissez la page (« CANAL ») et la « PÉRIODE », puis « Analyser ». L'IA lit les conversations passées de la page (environ une minute ; vous pouvez quitter l'écran).
3. Relisez la proposition : résumé, langues et ton détectés, questions fréquentes, règles de la boutique, instructions. Tout se corrige.
4. Cliquez sur « Créer un nouvel agent » (créé en brouillon) ou, si la page a déjà un agent, sur « Mettre à jour » cet agent (nouvelle version, restaurable).

C'est gratuit : 3 analyses par jour et 1 par page toutes les 24 h. Une analyse échouée ne compte pas. Rien n'est créé avant votre validation.

## Étape 1 — Identité

- « NOM INTERNE » : visible par votre équipe uniquement.
- « NOM AFFICHÉ AU CLIENT » : vide, c'est le nom de la page. Ce nom est vérifié par Djaber avant d'être utilisé ; en attendant, l'agent garde le nom déjà validé ou se présente comme l'assistant de la boutique. S'il est refusé, le motif s'affiche : changez-le pour le soumettre à nouveau.
- « DESCRIPTION (INTERNE) » et « AVATAR » (Initiales, Photo de la page, ou image JPEG, PNG ou WebP de 5 Mo maximum).
- **Langues & ton** : cochez les langues autorisées (Darija (arabe algérien), Arabizi (3arbi bel latin), Français, Arabe standard, Kabyle (tamazight), Anglais) et la « LANGUE PAR DÉFAUT (SI INDÉTERMINÉE) », qui doit être cochée. Réglez le « TON » (Chaleureux & concis, Professionnel, Décontracté, Premium), le « TUTOIEMENT » (Tutoyer, Vouvoyer, Suivre le client) et les « EMOJIS » (Sans emoji, Avec modération, Beaucoup). L'« APERÇU » montre un exemple fictif.

## Étape 2 — Connaissances

**Catalogue**

- « Tout le catalogue » : tous vos produits actifs ; les produits masqués ou en attente de validation sont exclus automatiquement.
- « Seulement certaines catégories » : l'agent ne propose que ces catégories, plus les produits que vous lui ajoutez un par un depuis la page Produits (« Ajouter à un agent »).
- « Produits en rupture » : activé, l'agent propose un autre produit en stock de la même catégorie ; désactivé, il dit que le produit n'est pas disponible.
- « Afficher les variantes manquantes » : par exemple « la taille M est épuisée, il reste S et L ».

**Règles de la boutique** : « LIVRAISON », « PAIEMENT », « RETOURS / ÉCHANGES » et « HORAIRES / DÉLAI DE RÉPONSE HUMAINE », repris dans chaque réponse. Écrivez-les courts et factuels, par exemple « Paiement à la livraison uniquement ».

**FAQ & connaissances supplémentaires** (50 entrées et 20 000 caractères au maximum) :

- « + Ajouter une question » : saisie manuelle.
- « Extraire depuis ma page Facebook (gratuit · 3 par jour) » : l'IA propose des questions et réponses tirées des conversations récentes d'une page Facebook active.
- « Importer un fichier (DOCX, TXT · 5 Mo) ».
- « Voir les questions sans réponse › » ouvre l'onglet « Insights ».

La FAQ s'ajoute une fois le brouillon créé. Le bloc « Réponses de l'équipe à valider » propose des réponses apprises de votre équipe, à approuver ou ignorer (voir « Suivre la performance de votre agent »).

## Étape 3 — Comportement

**Capacités**

| Option | Ce qu'elle change |
|---|---|
| « Répondre aux messages texte » | Toujours activée. 1 crédit par réponse. |
| « Comprendre les photos envoyées par le client » | L'agent cherche sur la photo le produit de votre catalogue (5 crédits par réponse à une photo). Désactivée, une photo envoyée seule reçoit un texte fixe disant que ce type de message ne peut pas être lu. |
| « Transcrire et répondre aux notes vocales » | L'agent transcrit la note (2 minutes au maximum) et répond (3 crédits). Désactivée, la note reçoit le même texte fixe. |
| « Prendre les commandes » | Donne accès au choix des champs demandés (ci-dessous). |
| « Donner le prix de livraison » | Prix d'après votre grille de livraison dès que la wilaya est connue. |
| « Proposer des produits complémentaires » | Suggestions selon vos règles de ventes croisées (voir « Recommandations »). Désactivée : aucune suggestion. |
| « Demander un avis après la livraison » | Activée par défaut : à la livraison, le client reçoit une demande de note de 1 à 5. |

> L'agent prend les commandes et donne le prix de livraison même si vous désactivez « Prendre les commandes » ou « Donner le prix de livraison ». Désactiver « Prendre les commandes » empêche seulement de modifier les champs demandés.

**Prise de commande**

- « Produit + variante », « Quantité », « Nom », « Téléphone (10 chiffres, 05/06/07) » et « Wilaya » sont obligatoires (« Obligatoire : ne se désactive pas »). « Commune » et « Adresse ou bureau » sont cochés par défaut ; « Second téléphone » et « Note client » sont facultatifs.
- « QUANTITÉ MAX PAR COMMANDE » et « MONTANT MAX (DA) » : vides, pas de limite ; au-delà, la conversation passe à l'équipe.
- « CLIENT DÉJÀ 2 RETOURS » : pour un client marqué « risque », « Prendre la commande + marquer « risque » » ou « Transférer à un humain ».
- « RÉCAPITULATIF AVANT CRÉATION » : toujours « Toujours (le client dit « oui ») ».

**Passer la main à un humain** : cochez les situations où l'agent transmet la conversation (détail dans « Boîte de réception et file d'attente »). Pour « Mot-clé personnalisé », ajoutez vos « MOTS-CLÉS DE TRANSFERT » (Entrée ou virgule, 30 au maximum). Le « MESSAGE DE TRANSFERT » et le « MESSAGE HORS HORAIRES » se modifient dans Paramètres › « Messages système ».

**Horaires et délai**

- « Horaires d'ouverture » : jours, « DE » et « À ». Hors horaires, le message « hors horaires » part une fois par conversation et par 24 h ; l'agent continue de répondre et de prendre les commandes.
- « DÉLAI DE RÉPONSE » : de « immédiat » à 10 secondes, le temps d'attente pour regrouper les messages envoyés à la suite. Ce n'est pas le temps total de réponse.

**Carte produit & clôture** (facultatif) : le « MODÈLE DE CARTE PRODUIT » fixe le texte qui accompagne une carte (cliquez sur une variable pour l'insérer ; la disponibilité s'écrit « en stock » ou « épuisé », jamais la quantité). Les « INSTRUCTIONS DE CLÔTURE » indiquent comment terminer une vente, par exemple « remercie et rappelle le délai de livraison ».

## Étape 4 — Canaux

1. Choisissez les pages sur lesquelles l'agent répond.
2. Une page reliée à un autre agent porte « LIÉE À « … » » : « Déplacer ici » la retire de l'autre agent, après confirmation.
3. Une page « À RECONNECTER » doit d'abord être reconnectée.

Un agent sans page ne répond à personne.

## Étape 5 — Test & activation

1. Complétez ce qui est listé sous « Complétez avant d'activer : ».
2. Testez l'agent (voir « Tester votre agent »).
3. Choisissez « Activer maintenant », « Activer à une date (ex. lancement) » (heure d'Algérie, annulable avec « Annuler la programmation ») ou « Enregistrer en brouillon ».

L'agent répond dès le prochain message. Les conversations déjà suivies par un autre agent ne basculent pas.

## Modifier un agent

1. Fiche de l'agent › « Modifier » ou onglet « Configuration ».
2. Changez les sections voulues, puis « Enregistrer » ou « Annuler les modifications ».
3. Chaque enregistrement crée une version. Dans « Vue d'ensemble » › « Versions », « Diff » compare deux versions et « Restaurer » remet une ancienne configuration (une nouvelle version est créée).

## Mettre en pause, reprendre, dupliquer, supprimer

- **Pause** : interrupteur « Actif » ou « Actions » › « Mettre en pause ». Vous pouvez cocher « Envoyer le message « hors horaires » aux clients qui écrivent ». Pendant la pause, les nouveaux messages arrivent sans réponse IA et les conversations qui attendent une réponse passent en « À traiter ».
- **Reprendre** : l'agent répond de nouveau, et les conversations que sa pause avait confiées à l'équipe lui reviennent, sauf si un membre y a répondu entre-temps.
- **Dupliquer** : copie en brouillon, sans page.
- **Supprimer** : retirez d'abord ses pages (« Changer les canaux »), puis tapez le nom de l'agent pour confirmer. Les conversations restent dans la boîte de réception.

## Règles de fonctionnement

- Une page n'a qu'un seul agent ; un agent peut répondre sur plusieurs pages.
- Votre plan limite le nombre d'agents actifs ou en pause ; les brouillons ne comptent pas.
- L'activation est bloquée s'il n'y a aucune page libre, si la limite d'agents du plan est atteinte ou si votre e-mail n'est pas vérifié.
- L'agent ne vend que les produits de son catalogue, au prix du catalogue, et ne promet que ce qui figure dans vos règles de la boutique et votre FAQ.
- Un client qui écrit dans une langue cochée reçoit la réponse dans cette langue ; sinon, en darija algérienne (en lettres latines si « Arabizi » est coché et que le client écrit en lettres latines). Cochez seulement « Darija » et « Arabizi » pour que l'agent parle toujours algérien. Si aucune des deux n'est cochée, l'agent suit la langue du client.

## Questions fréquentes

### Puis-je mettre deux agents sur la même page, un par catégorie ?

Non. Une page a un seul agent. Créez un agent limité aux catégories voulues, ou un agent sur tout le catalogue.

### Je modifie mon agent : les conversations en cours sont-elles concernées ?

Oui, dès le message suivant. Si le résultat ne vous convient pas, restaurez la version précédente depuis « Vue d'ensemble ».
