# Contenus : annonces, pages légales et aide

« Contenu (CMS) » gère les textes que la plateforme montre aux marchands et au public : annonces, pages légales (conditions, confidentialité, règles de contenu…) et guides d'aide. Chaque texte (une **entrée**) existe en français, en arabe et en anglais, avec un repli possible sur le français. Une entrée a des versions, et une entrée non publiée n'est pas visible. Seul le **Super admin** peut créer, modifier et publier. Les autres rôles consultent.

## Où le trouver

- « Contenu (CMS) » dans le menu. Les onglets sont « Annonces », « Pages légales », « Aide », « E-mails », « Textes plans » et « Messages système par défaut ».
- Le lien « Règles de modération » de la page « Modération » et le bouton « Gérer dans Contenu (CMS) » de « Paramètres plateforme » ouvrent l'onglet « Pages légales ».

## Lire la liste

Chaque ligne montre l'entrée, une pastille par langue (« PUBLIÉ », « BROUILLON » ou « MANQUANT »), la « Fenêtre » d'affichage et la date de la dernière modification. Les filtres sont « Statut » (« Brouillon », « Programmé », « Publié », « Archivé »), « Langue manquante » et « Cible ». La recherche porte sur « Titre, clé, contenu… ».

Le menu « Actions ⌄ » d'une ligne propose « Modifier », « Aperçu (lien signé 24 h) » (ou « Aperçu » pour une annonce), « Publier », « Programmer », « Dépublier », « Traduire avec l'IA depuis FR » et « Historique des versions ».

## Créer une entrée

1. Cliquez « + Nouvelle entrée ».
2. Choisissez le « Type », saisissez le « Slug » (lettres minuscules, chiffres et tirets : c'est l'identifiant de l'entrée) et le « Titre (FR) ».
3. Laissez cochée « Créer les 3 langues ».
4. Cliquez « Créer ». L'entrée est créée en brouillon et s'ouvre dans l'éditeur.

## Rédiger et publier

1. Ouvrez l'entrée avec « Modifier ».
2. Remplissez le titre et le contenu en français, puis en arabe (écrit de droite à gauche) et en anglais. « Traduire avec l'IA depuis FR » prépare les traductions en brouillon : relisez-les toujours.
3. Réglez au besoin la « Cible » (« Tous les espaces », « Plans payants », « Plan gratuit », « Espaces en essai »), le « Début », la « Fin » et le « Lien ».
4. Cliquez « Enregistrer le brouillon ».
5. Vérifiez le rendu avec « Aperçu ».
6. Cliquez « Publier » et donnez une raison. Si le début est dans le futur, le bouton devient « Programmer la publication » : l'entrée sera visible à cette date.

Le contenu accepte une mise en forme simple : une ligne qui commence par « ## » est un intertitre, une ligne vide sépare les paragraphes, et des lignes qui commencent par « - » forment une liste. Le gras, les liens, les tableaux et les listes numérotées ne sont pas mis en forme : ils s'afficheraient tels quels.

## Publier une annonce

Une annonce informe les marchands (nouveauté, maintenance, changement de tarif).

1. Dans l'onglet « Annonces », créez l'entrée et rédigez-la dans les trois langues.
2. Cochez les « Canaux » :
  - « Bandeau » : en haut de l'application des boutiques ciblées, le marchand peut le fermer ;
  - « Web public » : un bandeau sur le site public, pour les annonces adressées à « Tous les espaces » ;
  - « In-app » et « E-mail » : une notification aux propriétaires ciblés, qui ouvre l'annonce.
3. Choisissez le « Lien » de « En savoir plus » : une page de Djaber trouvée par son nom, ou « Adresse externe (https://…) ».
4. Fixez le « Début » et la « Fin » de la période d'affichage.
5. « Aperçu » montre le bandeau, la notification et le site public par langue, tels que les marchands les verront. Il prévient aussi quand une langue n'a pas de texte.
6. Publiez.

## Mettre à jour une page légale

1. Dans l'onglet « Pages légales », ouvrez l'entrée (conditions d'utilisation, confidentialité, règles de contenu, suppression de compte, cookies, suppression des données).
2. Remplacez le titre et le texte dans **les trois langues** dans la même séance.
3. Vérifiez avec « Aperçu (lien signé 24 h) », puis « Publier » avec une raison.

La page publique affiche alors la nouvelle version, sa date d'entrée en vigueur, l'historique des versions et les différences avec la version précédente.

> Publier un nouveau texte légal change ce qui est affiché, mais ne demande pas aux utilisateurs de l'accepter de nouveau. La demande de ré-acceptation (nouvelle version majeure, avec un écran d'acceptation à la prochaine connexion) n'est pas disponible dans la console : demandez-la à l'équipe technique après la publication. Le panneau « Documents légaux (versionnés) » de « Paramètres plateforme » montre la version en vigueur de chaque document et son taux d'acceptation.

## Rédiger un guide d'aide

Les entrées « Aide » sont les guides du centre d'aide des marchands et des pages d'aide publiques. Elles se créent et se publient comme les autres entrées. Le premier paragraphe sert de résumé dans les listes et la recherche.

> Un guide créé depuis la console apparaît dans la liste complète et dans la recherche de l'aide. Il n'est pas rangé dans une catégorie et n'apparaît pas dans le panneau d'aide contextuel « ? » des pages : pour cela, demandez le réglage à l'équipe technique. Sur un guide existant, ne modifiez que le titre et le contenu : changer la « Cible », les « Canaux », le « Début », la « Fin » ou le « Lien » retirerait le guide du panneau « ? ».

## Règles de fonctionnement

- Le texte français est toujours obligatoire pour publier. Une langue vide bloque aussi la publication, sauf si la case « Replier sur FR pour les langues vides » est cochée : les lecteurs de cette langue voient alors le français.
- Tant qu'une entrée publiée a des modifications non publiées, le public continue de voir la dernière version publiée. Ce n'est qu'après « Publier » que la nouvelle version s'affiche.
- Chaque publication crée une version, visible dans « Historique des versions », avec son auteur et sa raison dans le journal d'audit.
- Une entrée programmée devient visible à sa date de début, et reste modifiable jusque-là. Une annonce n'est visible qu'entre son « Début » et sa « Fin ».
- « Dépublier » demande une confirmation. L'entrée n'est plus visible (la page publique n'existe plus) jusqu'à sa republication.
- Le lien d'aperçu est signé et valable 24 heures : vous pouvez l'envoyer à un relecteur sans publier.
- Les onglets « E-mails », « Textes plans » et « Messages système par défaut » ne sont pas utilisés par l'application aujourd'hui : les e-mails, les descriptions de plans (réglées dans « Plans ») et les messages système viennent de l'application elle-même. Les modifier ne change rien pour les marchands.

## Questions fréquentes

### Une annonce ne s'affiche pas chez un marchand

Vérifiez qu'elle est publiée, que la date du jour est entre son début et sa fin, que la « Cible » inclut la boutique (essai, gratuit, payant), et que la langue du marchand a un texte ou que le repli sur le français est coché.

### J'ai publié un texte avec une erreur

Corrigez-le et publiez à nouveau : une nouvelle version remplace la précédente. L'ancienne reste dans l'historique.
