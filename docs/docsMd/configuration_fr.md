# Configuration

_Dernière mise à jour: 3 décembre 2026_

---

## Pourquoi?

- [apflora.ch](https://apflora.ch) est [développé depuis 2005](https://apflora.ch/Dokumentation/geschichte) et illustre l'utilité d'un tel outil. Quelques expert·e·s en protection de la nature impliqué·e·s ont souhaité pouvoir l'utiliser dans d'autres projets aussi
- Il n'existe pas de solution «universelle» pour les projets de protection de la nature: la plupart des projets ne pourraient/devraient pas utiliser apflora.ch sans modifications
- Très peu d'institutions publiques ou de bureaux d'écologie peuvent ou veulent se permettre de développer un produit sur mesure comme https://apflora.ch, https://vermehrung.ch ou https://arteigenschaften.ch

Différentes organisations peuvent donc utiliser la même application avec des projets configurés différemment. Les bases communes — stockage des données, droits d’accès, synchronisation et développement — n’ont pas besoin d’être créées et maintenues séparément pour chaque projet.

## Qui configure un projet?

Tu dois avoir le [rôle](/docs/user-roles) **Designer** ou **Propriétaire** dans le projet. Active le mode conception avec le bouton au crayon du projet. Les modifications des champs, des vues et des formulaires s’appliquent au projet et à ses collaborateurs, pas seulement à ton affichage.

## Quoi?

Les possibilités suivantes sont disponibles aujourd’hui.

### Structure et manière de travailler

- Dénomination libre des sous-projets (p.ex. comme 'espèces' ou 'biotopes')
- Choix des fonctionnalités utilisées et de leur mode d'affichage
- Choix du nombre de niveaux pour les lieux (1 ou 2)
- Dénomination libre des niveaux de lieux
- Dans chaque niveau de lieu, les libellés peuvent combiner champs standard, champs personnalisés et séparateurs. Chaque vue de contrôles ou de mesures peut définir ses propres libellés; les règles existantes apparaissent dans l'éditeur. Vider le modèle d'un lieu utilise l'identifiant; vider celui d'une vue utilise l'année.
- Modifier le modèle des lieux recalcule les libellés existants et synchronise les lieux modifiés sur les appareils. Dans un grand projet, cela peut entraîner du travail et du trafic de données. Planifier la configuration au début et coordonner les changements ultérieurs avec les personnes concernées.
- Choix des fonctionnalités utilisées pour chaque niveau de lieu (mesures, contrôles, rapports etc.)
- Sous **Ordre** dans la configuration du projet, choisir l’ordre des contrôles, mesures, rapports, objectifs et observations dans l’arbre de navigation et dans les listes. Par défaut, l’entrée la plus récente est en haut. Choisir des champs avec un sens, par exemple la date décroissante. Les observations sont triées par leur libellé, qui commence par la date, ou par un de leurs champs. Le même ordre s’applique en passant d’une fiche à l’autre. Une vue de contrôles ou de mesures peut avoir son propre ordre; sans ordre propre, elle suit le projet. Les projets importés d’apflora gardent l’ordre d’apflora.ch.
- Vues nommées des tables de contrôles et de mesures : sélectionner les fiches avec un filtre et/ou les champs personnalisés avec un groupe de champs. On peut par exemple séparer les contrôles bénévoles des contrôles professionnels. Les groupes de champs permettent aussi des formulaires distincts sur un sous-projet ou un lieu, par exemple pour décrire un habitat.
- Travailler principalement avec l’arbre de navigation, la carte ou les deux. C’est un choix de méthode de travail, pas un type de projet distinct.

Une vue présente des fiches existantes ; elle ne crée pas une copie séparée des données. Les vues et les champs masqués ne protègent pas l’accès aux données. Les [rôles](/docs/user-roles) déterminent qui peut les lire ou les modifier.

### Champs et formulaires

- Possibilité d'ajouter des champs personnalisés dans de nombreuses tables
  - Ajouter des **Consignes de saisie** en texte simple. Sous **Afficher à la suite du champ**, choisir un autre champ du formulaire et préciser s’il doit avoir une réponse, être sans réponse ou avoir une valeur donnée. Pour une liste, saisir le code ; en sélection multiple, un code correspondant suffit. **Non** et zéro sont des réponses. Retirer le champ de référence pour toujours afficher la question. Masquer un champ ne supprime pas sa réponse. Les filtres et l’éditeur affichent tous les champs.
  - Pour un booléen, choisir **boolean-buttons** pour distinguer **Non** de **Non évalué**. Les nouvelles fiches sont initialement non évaluées. Dans le filtre, **Non évalué** trouve les réponses manquantes et **Tous** supprime la restriction. Utiliser une liste de codes si d’autres états sont nécessaires.
  - Pour les champs de saisie entiers ou décimaux, on peut définir une unité, un minimum, un maximum et un pas. Ces réglages sont facultatifs. Les bornes sont incluses. Le pas est compté depuis le minimum, ou depuis zéro sans minimum. Par exemple, un minimum de 0,5 et un pas de 1 autorisent 0,5, 1,5, 2,5, etc. L’unité est uniquement affichée. Modifier les réglages ne change pas les données existantes.
  - Pour choisir une seule valeur dans une longue liste, utiliser **options-many**. Saisir une partie du libellé ou du code, puis sélectionner un résultat. La recherche seule ne modifie pas la valeur enregistrée.
  - Pour sélectionner plusieurs valeurs dans une liste, choisir **multiselect-few** (cases à cocher) ou **multiselect-many** (recherche). La liste doit correspondre au type du champ : texte, entier ou décimal (liste numérique). Les deux widgets enregistrent le même tableau de codes. Le filtre recherche au moins une valeur, ou toutes avec **Exiger toutes les valeurs sélectionnées**. Les exports de géométries contiennent les codes et une colonne `_label` dans le même ordre.
  - Dans un champ Markdown, sélectionner du texte puis utiliser la barre de mise en forme pour les titres, le gras, l’italique, les listes ou les liens. Sur petit écran, ouvrir **Autres formats**. Ctrl (Mac : ⌘) + B, I ou K applique le gras, l’italique ou insère un lien.
  - Choisir **text → rich-text** pour voir la mise en forme pendant la saisie. La barre propose titres, gras, italique, listes, liens, annulation et rétablissement. Le collage conserve la mise en forme prise en charge. Les notes sont enregistrées en Markdown même hors ligne et imprimées avec leur mise en forme.
  - Choisir **text → markdown** pour modifier directement la source Markdown, y compris les tableaux. **Aperçu** affiche le résultat mis en forme.
- Utiliser les formulaires générés automatiquement ou créer sa propre mise en page. En mode conception, choisir **Créer le formulaire** sur un formulaire de projet qui le permet. Disposer les champs standard disponibles et les champs personnalisés en grilles, avec titres, images, espacements et sauts de page. Un modèle s’applique à une table ou à une vue particulière dans le projet et peut être imprimé. **Formulaire personnalisé** bascule entre le formulaire conçu et le formulaire automatique pour tout le monde ; le désactiver ne supprime pas les données saisies.

### Listes, taxonomies et résultats

- Définition et import libres de taxonomies
- Définition et import libres de listes
- Choix d’unités par défaut dans des listes définies soi-même
- Sélection de graphiques prédéfinis, possibilité d'en créer soi-même
- Possibilité de créer des rapports personnalisés au niveau projet et sous-projet, avec intégration des graphiques
- Sélection de [contrôles de qualité](/docs/quality-controls) et d’[exports](/docs/exports) prédéfinis, possibilité d’en créer soi-même. Écrire ses propres requêtes nécessite des connaissances SQL. Les contrôles signalent les fiches suspectes ; la [validation](/docs/validation) facultative enregistre une décision de vérification. Ni l’un ni l’autre ne bloque la saisie.
- Dans l’en-tête du projet, **Configurer la validation** permet aux designers, propriétaires et membres désignés de choisir des tables ou vues par niveau de lieu et, séparément, les observations du projet. Rien n’est activé par défaut.
- Disponible en 4 langues: allemand, français, italien, anglais

### Cartes et échanges de données

Dans **Couches → Modèle de carte**, les concepteurs en mode conception peuvent enregistrer la carte actuelle comme vue de départ du projet. Le modèle conserve le fond, les couches visibles et leur ordre, les filtres de sous-projets et de périmètre, ainsi que l’étendue géographique. Les styles restent ceux du projet. Les nouveaux membres reçoivent le modèle en vigueur au moment de leur ajout. Un nouvel enregistrement ne réinitialise pas les vues existantes. Chaque membre peut choisir **Appliquer le modèle du projet** en ligne et confirmer pour remplacer sa vue par la dernière version, sans modifier ses droits d’accès.

- Possibilité d'importer des observations de n'importe quelle source
- Intégration de diverses sources de couches cartographiques (WMS, WFS, imports...)
  - Pour les géométries réparties, sélectionner les fichiers ensemble, cocher les couches souhaitées et choisir le champ UUID de chaque couche (inutile pour un seul objet cible). L’ajout ou le remplacement est appliqué une seule fois par objet pour toutes les couches choisies. En cas d’erreur, rien n’est modifié.
  - Ouvrir un projet, un sous-projet ou un lieu et choisir **Importer ou exporter les géométries des tables enfants** dans l’en-tête de sa liste ou de son formulaire. Choisir une table ou une vue activée au niveau voulu. Un projet couvre tous ses sous-projets, un sous-projet tous ses lieux. Un lieu de niveau 1 couvre ses actions et contrôles ainsi que ses lieux enfants et leurs actions et contrôles. Au niveau 2, seules les actions et les contrôles du lieu sont concernés. Les deux opérations portent sur tous les objets accessibles correspondants. Le filtre enregistré d’une vue s’applique, mais pas les filtres temporaires de liste ou de carte. Les observations sont exclues.
  - **Exporter les géométries** télécharge les objets correspondants ayant une géométrie en WGS84. Choisir GeoPackage, GeoJSON, CSV (WKT) ou KML. Chaque objet conserve son UUID et ses attributs. Les codes des listes sont accompagnés, si possible, d’une colonne `_label`. Les champs personnalisés utilisent `data_<clé>` et un suffixe numérique en cas de conflit. À la réimportation, choisir la colonne UUID d’origine ; les autres attributs ne sont pas modifiés.
  - Pour partager un fichier SIG, choisir le type de couche vectorielle **Upload**. Formats : GeoPackage, Shapefile zippé (avec ses fichiers associés), GeoJSON, KML/KMZ, GPX, CSV et géodatabase fichier zippée. Choisir la couche et, pour un CSV, les colonnes X et Y. Vérifier le code EPSG source si demandé ; les coordonnées sont converties en WGS84.
  - Pour un seul projet, lieu, contrôle ou action, choisir **Importer des géométries** dans le menu géométrie de l’objet : aucun identifiant n’est nécessaire. Pour un import groupé, chaque UUID doit correspondre à un objet du périmètre choisi, même s’il n’a pas encore de géométrie. Les formats et les options de projection sont identiques. Par défaut, les géométries sont ajoutées. Le remplacement ne concerne que les objets correspondants. Il faut une connexion et des droits d’écriture ; pour les projets, des polygones et les droits de conception ou de propriété sont requis. Une erreur annule tout l’import.
  - L’importation nécessite une connexion et des droits d’écriture dans le projet. L’ajout conserve les objets existants ; le remplacement ne les supprime que si l’importation réussit. Après synchronisation, la couche peut être activée, stylisée et interrogée même hors ligne. Limites : 64 Mio par fichier, 256 Mio par archive décompressée.
- Choix libre du système de référence de coordonnées, possibilité de définir le sien
  - Le globe à côté de « Afficher le centre de la carte » permet de choisir entre WGS84 et les systèmes configurés dans le projet. En mode conception, ce choix modifie la valeur par défaut du projet ; sinon, il ne s’applique qu’à votre compte sur cet appareil.

## Quand la configuration ne suffit pas

La configuration a ses limites. Des besoins comme les suivants peuvent nécessiter du développement plutôt qu’un réglage supplémentaire :

- Un outil de saisie spécialisé, un relevé de terrain en plusieurs étapes ou un formulaire impossible à réaliser avec les composants de mise en page existants
- Une méthode d’évaluation propre à une organisation ou des calculs portant sur plusieurs fiches
- Un processus obligatoire de soumission et d’approbation, avec notifications ou étapes qui bloquent la poursuite du travail
- Des échanges automatiques avec le système d’une autre organisation

L’approche proposée consiste à examiner d’abord la configuration existante, puis à enrichir l’application commune avec des fonctionnalités réutilisables si elles peuvent aussi servir à d’autres projets. Un comportement réellement spécifique à un projet pourrait être réalisé par une petite extension de code, en conservant le modèle de données, les permissions et la synchronisation communs.

**Les extensions de code propres à un projet sont actuellement une proposition, pas une fonction que les designers peuvent activer ou téléverser.** Leur portée, leur coût et leur maintenance devraient être convenus. Modifier un seul formulaire n’exige pas en soi une copie de toute l’application ni un nouveau serveur.

Une exploitation séparée est une autre question : des exigences sur le lieu de stockage des données, une infrastructure propre ou un calendrier de mises à jour indépendant peuvent la justifier. Il faut en discuter avant le démarrage du projet, indépendamment de la conception des formulaires.

## Comment?

Tu dois réfléchir dès le tout début à la façon d'organiser ton projet de manière optimale et d'y utiliser arten-fördern.app.

Commence avec quelques fiches représentatives :

1. Définir la hiérarchie, les niveaux de lieux et les tables enfants nécessaires.
2. S’accorder sur les champs, listes, vues, libellés et mises en page.
3. Essayer la saisie avec les futurs collaborateurs, aussi sur téléphone et [hors ligne](/docs/offline), et vérifier leurs rôles.
4. Vérifier que les graphiques, rapports, contrôles de qualité et exports donnent les résultats attendus avant d’importer de grandes quantités de données.
5. Coordonner les remaniements ultérieurs : tester d’abord les changements sur un petit exemple et [exporter le projet existant](/docs/exports) avant les modifications importantes. Les changements peuvent affecter les données, les résultats et la prochaine synchronisation de chaque collaborateur.

Pour cela, tu as trois options:

### 1 «Je me lance et je m'occupe de la configuration quand ce sera nécessaire»

Je suis ravi si tu prends un abonnement pour cela. Mais il est probable que les choses auraient pu se passer bien mieux pour vous. Les modifications de configuration après coup peuvent être très coûteuses en temps et concerner toutes les personnes impliquées.

Si un projet est couronné de succès, il évolue au fil des années. Des ajustements et extensions ultérieurs sont donc rarement évitables même avec une bonne préparation. Mais ils peuvent être minimisés.

### 2 «Je prends du temps au départ et je configure moi-même»

Bonne idée. Dis-moi s'il te plaît ce que je devrais mieux documenter, et ce qui manque ou devrait fonctionner différemment pour ton projet.

### 3 «Je prends du temps au départ et je me fais accompagner»

Je développe certes des logiciels aujourd'hui, mais je [comprends aussi quelque chose à la protection de la nature](https://gabriel-software.ch/kontakt). Si je réfléchis avec toi, tu peux probablement réduire ton effort — ainsi que la probabilité ou l'ampleur des modifications ultérieures.

Ton projet et sa configuration optimale dans arten-fördern.app m'intéressent. Je serais donc heureux d'aider à planifier dès le départ gratuitement ou à des tarifs modestes, et de comptabiliser l'effort comme formation continue, réseautage et marketing.
