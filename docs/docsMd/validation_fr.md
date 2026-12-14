# Validation

_Dernière mise à jour : 13 décembre 2026_

La validation peut garantir que la qualité des données répond aux attentes. C’est un repère, pas un verrou : même une fiche renvoyée reste visible et peut être modifiée hors ligne, puis synchronisée.

## Configurer la validation

1. Dans les utilisateurs du projet, ouvre la fiche du membre et coche **Validateur ou validatrice**. Seuls les designers et propriétaires du projet peuvent déléguer cette tâche. La personne peut vérifier les fiches qu’elle a déjà le droit de lire, y compris les siennes. Si une personne ayant un droit de lecture devient validatrice, elle peut seulement valider, pas modifier le contenu.
2. Choisis **Configurer la validation** dans l’en-tête du projet. Les designers, propriétaires et membres désignés y ont accès hors du mode conception. À la première désignation, la fenêtre s’ouvre si rien n’est encore configuré. La fermer n’active rien. Retirer le dernier validateur n’efface ni les réglages ni les fiches à vérifier.
3. Pour chaque niveau de lieu, choisis les lieux, contrôles, mesures, rapports de contrôle ou rapports de mesure, ou certaines vues déjà activées à ce niveau. Les rapports se valident dans leur ensemble : ils n’ont pas de vues. Par exemple, choisis uniquement la vue « Relevés » au niveau 2 pour ne vérifier que les contrôles correspondants. Une fiche qui apparaît dans deux vues ne demande qu’une décision. Comme l’arborescence, la liste suit la configuration du projet : chaque niveau porte le nom configuré, et seules les tables et vues activées à ce niveau apparaissent. Si la validation reste activée pour une table désactivée entre-temps, elle reste visible avec une remarque pour que tu puisses la désactiver. **Valider les observations de ce projet** est un réglage distinct pour tout le projet.

L’activation ne marque pas les anciennes fiches. Les nouvelles fiches concernées sont **À valider** ; une modification qui fait entrer une fiche dans une vue choisie peut aussi la marquer. La désactivation masque le repère et le filtre sans effacer les décisions.

### Objectifs et rapports de sous-projet

Les **Objectifs**, **Rapports d’objectifs** et **Rapports de sous-projet** ont chacun un réglage pour tout le projet, désactivé au départ, avec les mêmes options pour inclure les fiches existantes. Les droits habituels du sous-projet déterminent qui peut les vérifier. Un objectif et chacun de ses rapports sont validés séparément : modifier un rapport ne remet pas l’objectif à valider. La validation porte sur la fiche enregistrée, pas sur une copie figée d’un rapport généré ni de ses données sources.

Les formulaires, icônes et **Valider les fiches affichées** fonctionnent comme pour les contrôles et mesures. Si les rapports sont affichés dans le formulaire du sous-projet ou de l’objectif, ouvre **Rapports à valider** (dans le sous-projet) ou **Rapports d’objectifs à valider** (dans l’objectif) juste sous la section des rapports. Si les rapports figurent dans l’arbre de navigation, leur liste de validation les y suit. Ces listes incluent les fiches renvoyées, suivent l’ordre de leur liste d’origine et proposent la navigation suivante/retour. Les trois tables figurent aussi dans la **Liste de validation** du sous-projet.

### Inclure les fiches existantes

Dans **Configurer la validation**, chaque table/niveau activé et le réglage des observations indiquent combien de fiches existantes n’ont pas encore d’état de validation et que tu peux valider. Choisis **Soumettre à validation** pour les examiner plus tard, ou **Marquer comme validés** si tu fais confiance aux données existantes. Confirme le nombre et le périmètre avant toute modification. Seules les fiches correspondantes déjà présentes sur cet appareil sont incluses, une seule fois même si plusieurs vues se recoupent. Les fiches déjà à valider, validées ou renvoyées restent inchangées.

Chaque fiche modifiée crée une entrée dans l’historique. Cela fonctionne aussi hors ligne : les décisions et les droits sont revérifiés lors de la synchronisation. Si une fiche a reçu un état entre-temps, même par ta propre décision sur un autre appareil, celui-ci n’est pas remplacé. L’app rétablit l’état du serveur et t’en informe. Un droit retiré ou un périmètre désactivé peut aussi empêcher la synchronisation.

## Vérifier une fiche

Tant qu’une fiche est à vérifier, la section **Validation** en haut du formulaire indique son état actuel. Après la validation, tu trouveras une coche verte et le libellé **Validé** sous les champs de la fiche, avant les sous-formulaires. Sélectionne ce titre pour lire la discussion ou revoir la décision.

Ouvre la fiche. Une personne désignée, ou qui dispose des droits de conception ou de propriété sur la fiche, peut :

- la marquer comme **Validée** ;
- la **renvoyer** avec un commentaire expliquant ce qui doit être modifié.

La décision indique qui l’a prise et quand. Lorsqu’une personne ayant le droit d’écriture, mais pas de validation, corrige une fiche validée ou renvoyée, elle repasse **À valider**. Les quantités, taxons et fichiers joints font partie de la fiche, tout comme les quantités d’un rapport de contrôle ou de mesure.

Si quelqu’un d’autre a modifié la fiche – ou ses quantités, taxons ou fichiers – après que tu l’as consultée, le serveur n’accepte pas ta décision. Cela arrive surtout hors ligne. L’app affiche alors de nouveau l’état du serveur et te demande de vérifier la fiche à nouveau. Une décision prise entre-temps par une autre personne compte aussi comme une modification.

### Répondre et soumettre à nouveau

La **Discussion de validation** conserve les commentaires de renvoi et les réponses, avec leurs auteurs et dates. Les personnes ayant le droit d’écriture et les validateurs peuvent **Répondre** sans changer l’état. Les simples lecteurs peuvent lire la discussion, mais pas répondre.

Sur une fiche renvoyée, écris ton explication et choisis **Répondre et soumettre à nouveau** pour demander une nouvelle vérification sans modifier le contenu. Le serveur enregistre la réponse et passe la fiche à **À valider** ensemble, ou ne fait ni l’un ni l’autre. Par exemple : « Le comptage inclut les plantules ; la photo le confirme. »

Hors ligne, les réponses portent la mention **En attente de synchronisation** et sont conservées au rechargement. L’état change seulement après acceptation par le serveur. Si la fiche, la décision ou la discussion a changé entre-temps, l’app garde ta réponse non envoyée avec une explication : lis la version actuelle, puis modifie et renvoie ta réponse. Une nouvelle réponse invalide aussi une ancienne décision de validation hors ligne.

Les messages envoyés ne peuvent être ni modifiés ni supprimés. Ils restent après validation et suivent les droits de lecture de la fiche ; supprimer celle-ci supprime sa discussion. Les commentaires existants sont conservés, y compris ceux de l’historique disponible.

## Trouver les fiches à valider

L’arbre de navigation et les listes signalent par des icônes ce qui reste ouvert :

- **Horloge grise :** à valider
- **Flèche orange vers l’arrière :** renvoyé

Sur un sous-projet, un lieu et un dossier de contrôles, de mesures, de rapports ou de vues de tableau, un nombre à côté de l’icône compte les fiches qu’il contient. Survole une icône avec la souris pour voir son texte. La navigation ne signale pas les fiches validées ; dans le formulaire, l’état **Validé** porte une **coche verte**.

Filtre par état : **À valider**, **Validé** ou **Renvoyé**. Dans les listes de contrôles, de mesures et de rapports, **Valider les fiches affichées** indique combien de fiches seront validées avant confirmation ; les autres restent inchangées.

### Une vue de ce qui reste à valider

Dans l’arbre de navigation, chaque liste dont la validation est activée est suivie de son nœud de validation, y compris pour les lieux et les vues individuelles : par exemple **Populations à valider**, **Contrôles à valider** ou **Relevés à valider**. Le même nom configuré apparaît dans le fil d’Ariane et le titre de la liste. Celle-ci inclut les fiches **À valider** et **Renvoyées**, avec leurs commentaires. Les listes de lieux apparaissent sous le sous-projet ou le lieu parent, celles des contrôles, mesures et rapports sous leur lieu. Aucun interrupteur supplémentaire ni copie de vue n’est nécessaire. Les changements de nom ou de filtre s’appliquent aussi ici ; désactiver le périmètre supprime son nœud. **Valider les fiches affichées** et la navigation suivante/retour restent dans ce périmètre.

Dans le formulaire d’une vue de tableau, les contrôles et les mesures peuvent aussi être filtrés par **État de validation**. Une telle vue n’est pas proposée comme périmètre de validation : une nouvelle fiche n’a pas encore d’état quand son périmètre est déterminé.

### Vérifier plusieurs lieux

Ouvre la **Liste de validation** dans l’en-tête du sous-projet ou dans son arbre de navigation tant que des validations sont en attente. Elle réunit lieux, contrôles, mesures, leurs rapports et observations des différents niveaux de lieu du sous-projet. Seules les fiches des périmètres de validation activés apparaissent ; des vues qui se recoupent ne créent pas de doublons.

Filtre par **À valider**, **Renvoyé** ou les deux, choisis une table et recherche un libellé ou un lieu. Chaque entrée montre son chemin de lieu et l’éventuel commentaire de renvoi. **Valider les fiches affichées** ne traite que les fiches filtrées que tu as le droit de valider ; la confirmation en indique le nombre. Cela fonctionne aussi hors ligne ; le serveur vérifie les droits lors de la synchronisation.

Ouvre une fiche dans son formulaire habituel. **Fiche suivante à valider** suit la même liste filtrée, même après la validation de la fiche actuelle. Ce bouton ne valide rien et le passage à la fiche suivante n’est pas automatique. **Retour à la liste de validation** conserve tes filtres. S’il ne reste aucune autre fiche correspondante, le bouton suivant est désactivé. Les personnes ayant le droit d’écriture peuvent utiliser **Renvoyé** pour trouver les corrections à apporter dans les différents lieux.

**Observations :** quand leur validation est activée, le sous-projet de l’import reçoit un nœud **Observations à valider**. Toute personne pouvant y écrire peut valider ses observations, même avant leur attribution à un lieu. Cette décision ne change pas l’attribution. Pour ne travailler qu’avec les observations jugées fiables, choisis **Validé** dans la liste. Les autres états ne sont pas automatiquement exclus des cartes, exports ou rapports.

## N’utiliser que les fiches validées

Les exports, graphiques, rapports et publications SIG montrent par défaut toutes les fiches, quel que soit leur état. Dans un projet qui valide quelque chose, chacun d’eux peut laisser de côté les fiches encore **À valider** ou **Renvoyé**. Les fiches hors validation comptent comme validées.

- **Exports :** coche **Uniquement les fiches validées** avant d’exécuter un export. Cela vaut pour cette exécution seulement.
- **Graphiques :** active **Uniquement les fiches validées?** dans le formulaire du graphique. Le graphique garde le réglage.
- **Rapports :** dans le design d’un rapport, quand aucun bloc n’est sélectionné, le panneau des propriétés montre **Paramètres du design**. Actives-y **Uniquement les fiches validées**. Cela vaut pour les tableaux, listes et graphiques du rapport. Un rapport de projet l’applique aussi aux rapports de sous-projet qu’il contient. Un graphique ou un design de rapport de sous-projet dont le réglage est lui-même activé continue de l’appliquer.
- **Publications SIG :** dans une publication de lieux, contrôles ou mesures, active **Uniquement les fiches validées** sous **Lignes**.

Chaque fiche compte selon son propre état : un contrôle validé d’un lieu encore à valider compte. Un lieu qui décide seulement quelles autres fiches sont incluses continue de le faire, par exemple une population dont les mesures sont listées. Il n’est laissé de côté que là où les lieux eux-mêmes sont comptés. Les quantités, taxons et fichiers suivent leur contrôle ou leur mesure.

Les exports fonctionnent autrement : un export lit chaque table déjà filtrée. Si son SQL relie des contrôles à leur lieu, un lieu encore à valider laisse aussi de côté ses contrôles.

Les options n’apparaissent que dans les projets qui valident quelque chose. Une option déjà activée reste visible.

## Contrôles de qualité et validation

Les contrôles de qualité sont des requêtes conçues pour trouver des incohérences dans les données. La validation est une étape manuelle du contrôle de qualité appliquée aux données nouvellement saisies ou modifiées. Ni l’un ni l’autre ne bloque la saisie.
