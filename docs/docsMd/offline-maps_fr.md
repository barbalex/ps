# Utiliser les cartes hors ligne

_Dernière mise à jour : 2 déc. 2026_

---

## À quoi ça sert ?

Hors ligne, la carte perd tout ce qu'elle charge depuis le réseau tuile par tuile : le fond de carte, tes propres couches de tuiles, tes couches WMS et WFS. Tes propres couches et les couches vectorielles téléversées fonctionnent sans connexion – elles sont déjà sur ton appareil. Avec les cartes hors ligne, tu télécharges une zone de carte avec les couches dont tu as besoin.

## Télécharger une zone

1. Ouvre la carte et déplace-la et zoome-la jusqu'à ce qu'elle montre la zone dont tu as besoin hors ligne. La zone est toujours ce que tu vois actuellement.
2. Dans le menu des couches, ouvre la section **Cartes hors ligne** et choisis **Télécharger une zone de carte**. Le menu passe à la vue **Cartes hors ligne** avec les onglets **Télécharger** et **Téléchargées**. La carte reste visible : la déplacer et zoomer change la zone, et les chiffres du menu se recalculent au fur et à mesure.
3. Dans l'onglet **Télécharger** :
   - **Nom** : la date du jour par défaut. Change-le si tu as besoin de plusieurs zones.
   - **Couches** : chaque couche qui peut être téléchargée, avec une case à cocher et son propre niveau. Les couches actives sur la carte sont déjà cochées, le fond de carte y compris. Les couches WMS en font partie lorsque leur service autorise le téléchargement ; leur taille et leur durée sont mesurées sur cinq tuiles de la zone. Les couches WFS aussi : leurs objets sont comptés pour la zone, et la taille et la durée en sont déduites.
   - **Niveau** : jusqu'où la couche est chargée. À côté se trouve ce que la zone coûte à ce niveau : tuiles, taille et durée estimée. **Afficher les niveaux** liste chaque niveau avec les mètres par pixel, les tuiles et le total jusqu'ici.
   - En dessous : le budget des fournisseurs qui en ont un, l'espace libre de l'appareil et le total.
4. Choisis **Télécharger**. La progression apparaît comme notification, et la vue passe à **Téléchargées**.

## Bien choisir les niveaux

Le niveau décide du niveau de détail que tu vois hors ligne – et de la taille du téléchargement. Chaque niveau montre quatre fois plus de tuiles que le précédent.

| Niveau | Mètres par pixel | Ce que tu reconnais |
| ------ | ---------------- | ------------------- |
| 14     | 6.5              | villages, routes principales, champs |
| 16     | 1.6              | bâtiments isolés, chemins |
| 17     | 0.8              | arbres isolés |
| 18     | 0.4              | détails des bâtiments |

Pour une zone de 10 km × 10 km, une couche compte environ 880 tuiles jusqu'au niveau 16 (environ 22 Mo), environ 3'300 jusqu'au niveau 17 (82 Mo) et environ 12'700 jusqu'au niveau 18 (317 Mo). C'est pourquoi une couche commence au niveau 17 et une image aérienne au niveau 18. Au-delà du niveau téléchargé, tu peux quand même zoomer : la carte agrandit alors les tuiles du dernier niveau téléchargé, jusqu'à trois niveaux.

## Fonds de carte en Suisse et à l’étranger

Chacun des huit fonds associe une carte suisse à une carte des pays voisins. En Suisse, tu as le choix entre la carte nationale en couleur, en gris, sombre ou d’hiver, la carte TLM en couleur ou en gris, le relief et l’image aérienne. La carte suisse s’arrête à la frontière, même si une tuile la traverse. Au-delà, tu vois OpenStreetMap, CARTO ou, pour l’image aérienne, Esri. Même sans clé Esri, tu peux choisir l’image aérienne : tu vois celle de swisstopo en Suisse et OpenStreetMap ailleurs.

Les cartes TLM et le relief apparaissent à partir du niveau 9. Comme ces cartes sont transparentes, la carte du fournisseur utilisé à l’étranger s’affiche aussi en dessous. Avant le niveau 9, seule la carte de ce fournisseur s’affiche. Les autres cartes suisses sont opaques : seules les tuiles à cheval sur la frontière nécessitent les deux sources. Le téléchargement compte les tuiles par fournisseur ; seules celles de CARTO ou d’Esri sont imputées à leur budget respectif.

Même pour une zone au cœur de la Suisse, une tuile à faible niveau de zoom peut traverser la frontière et nécessiter les deux sources. Chaque source garde son niveau maximal : hors de Suisse, CARTO va jusqu’au niveau 20, même si la carte suisse s’arrête à 19.

## Budgets

Certains fournisseurs comptent chaque tuile comme une requête, et le contingent de l'appli appartient à tous les utilisateurs ensemble. C'est pourquoi un téléchargement limite ces fournisseurs (aujourd'hui CARTO et Esri) à 20'000 tuiles par zone. La ligne sous les couches montre combien la zone en utilise, et **Pourquoi ?** l'explique. Si le budget est dépassé, **Télécharger** reste désactivé jusqu'à ce que tu baisses d'un niveau ou réduises la zone. Les fournisseurs gratuits comme swisstopo n'ont pas de budget : là, seule la limite est l'espace libre de l'appareil.

## Sur le terrain

- Les tuiles téléchargées viennent toujours de l'appareil, en ligne ou non. Elles sont là immédiatement et ne coûtent pas de données.
- Une couche WMS est d'abord demandée au serveur en ligne – ses images changent (parcelles, zones de protection). Hors ligne, sur une connexion instable ou lorsque le serveur ne répond pas, la carte l'affiche depuis l'appareil.
- Une couche WFS affiche hors ligne ses objets téléchargés, avec leurs infos : un clic ouvre les propriétés comme en ligne. Hors des zones téléchargées, une couche WFS n'affiche rien hors ligne.
- Sans connexion, une note en haut de la carte indique **Hors ligne** et nomme la zone où tu te trouves. Les contours des zones téléchargées sont affichés. En dehors, la carte reste vide.
- Sur une connexion instable, la même chose se fait d'elle-même : la carte affiche **Connexion instable**, prend ce qu'elle peut sur l'appareil et ne charge pas la ligne avec des tuiles.
- L'interrupteur **Charger les cartes depuis cet appareil uniquement** (en haut de la vue Cartes hors ligne) garde la carte entièrement hors du réseau, quelle que soit la connexion. Sur le terrain, cela économise des données et de la batterie.

## Gérer

L'onglet **Téléchargées** liste chaque zone avec sa taille, son âge et les couches avec leurs niveaux.

- **Afficher** zoome la carte sur la zone. Si le fond de carte actuel n'a aucune tuile téléchargée à cet endroit mais que la zone en a un autre, il te sera demandé de l'activer.
- **Actualiser** récupère les tuiles qui ont changé chez le fournisseur. Cela nécessite une connexion.
- **Supprimer** efface la zone de l'appareil et libère l'espace.
- Un téléchargement interrompu peut être repris avec **Continuer**.
- **Couche modifiée – actualiser** indique que la configuration d'une couche a changé depuis le téléchargement (par exemple la transparence d'une couche WMS). **Actualiser** télécharge à nouveau la couche telle qu'elle est configurée aujourd'hui.

## Fournisseurs propres

Quand tu ajoutes une couche de tuiles, le **+** (Ajouter une couche de tuiles) propose sous **Fournisseurs** des entrées toutes prêtes : les cartes nationales de swisstopo en couleur, en gris et d’hiver, ses cartes TLM en couleur et en gris, son relief et ses images aériennes, ainsi que CARTO, les images aériennes d’Esri et MapTiler. Elles remplissent le modèle d'URL, l'attribution et les réglages hors ligne. Pour ceux qui sont payants, mets ta propre clé API à la place de `{key}`. Avec ta propre clé, tu paies toi-même et tu décides du budget. La clé fait partie de l'URL et est visible pour tous les membres du projet : restreins-la à promote-species.app dans le tableau de bord du fournisseur. Si une couche contient une clé de l'appli, le budget de l'appli s'applique dans tous les cas.

Ce qui est autorisé hors ligne se règle dans l'onglet Configuration d'une couche de tuiles et dans le formulaire d'un service WMS ou WFS, sous **Cartes hors ligne** :

- **Téléchargement autorisé** : la couche peut-elle être téléchargée ? Par défaut : non.
- **Durée de cache (jours)** : combien de temps les tuiles peuvent rester sur un appareil. Vide : illimité.
- **Zoom max. pour les téléchargements hors ligne** : ne définir que si le fournisseur limite le niveau.
- **Budget (tuiles par zone)** : le fournisseur facture-t-il à la tuile ? Alors limite-le ici.

Vérifie que ton fournisseur autorise le téléchargement. Le serveur de tuiles d’OpenStreetMap interdit l’utilisation hors ligne. Si un fond utilise OpenStreetMap à l’étranger ou sous une carte suisse, ces tuiles ne sont pas téléchargeables, mais tu peux quand même télécharger la carte suisse de swisstopo.

Si un fournisseur ne laisse pas l'appli lire ses tuiles, sa couche ne peut pas être téléchargée – elle reste visible sur la carte, et la vue le signale.

Les couches WMS se téléchargent comme les couches de tuiles : avec **Téléchargement autorisé** dans le formulaire du service WMS, elles apparaissent dans l'onglet **Télécharger**. Un WMS calcule chaque tuile à la demande, c'est pourquoi un téléchargement ne prend que deux tuiles à la fois par service – une grande zone prend du temps, la durée estimée est indiquée à côté. Les couches WFS apparaissent dans l'onglet **Télécharger** dès que **Téléchargement autorisé** est activé dans le formulaire du service WFS. L'appli demande au service combien d'objets contient la zone et en déduit la taille et la durée ; elle charge les objets en plusieurs requêtes, pour qu'une grande zone ne devienne jamais une seule réponse immense. Plus de 50'000 objets dans une zone ne sont pas téléchargés – réduis la zone ou omette la couche.

## Bon à savoir

- **Certaines cartes expirent.** CARTO n'autorise les tuiles sur l'appareil que 30 jours. L'appli actualise ces zones d'elle-même quand elles arrivent à échéance et que tu es en ligne. Sinon, elles sont supprimées après 30 jours ; télécharge-les à nouveau avec **Actualiser**.
- **Installe l'appli** sur l'écran d'accueil. Sans installation, le navigateur peut supprimer les données après une semaine sans utilisation.
- **Se déconnecter supprime** toutes les cartes téléchargées avec les autres données locales.
- **Garde l'appli ouverte pendant le téléchargement.** Un téléchargement interrompu peut être repris plus tard.
- L'info obtenue en cliquant sur une couche WMS nécessite toujours une connexion.
- **Les couches WFS sont comptées par zone.** Le nombre indiqué à côté de la couche est ce que le service déclare pour la zone ; quand la zone change, il est recompté.
