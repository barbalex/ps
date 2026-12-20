# Modifier les géométries avec ton propre SIG

_Dernière mise à jour : 21 décembre 2026_

---

Le **PS GIS companion** garde une copie de tes données de promote-species.app sur ton ordinateur, sous forme de base de données PostGIS, gardée synchronisée. QGIS ou un autre SIG se connecte à cette base. Tu modifies ainsi les géométries de tes lieux, contrôles et actions directement dans le SIG, avec tes rôles et tes droits. Le compagnon envoie chaque modification à promote-species.app.

Le programme existe pour Windows, macOS et Linux. Il ne demande ni conteneur ni serveur de base de données.

## Télécharger

| Système                                       | Fichier                                                                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Windows (x64)                                 | [ps-gis-companion-win-x64.exe](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-win-x64.exe)           |
| macOS sur Apple Silicon, à partir de macOS 13 | [ps-gis-companion-mac-arm64.dmg](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-mac-arm64.dmg)       |
| Debian et Ubuntu (x64)                        | [ps-gis-companion-linux-amd64.deb](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-linux-amd64.deb)   |
| Fedora et openSUSE (x64)                      | [ps-gis-companion-linux-x86_64.rpm](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-linux-x86_64.rpm) |

Les liens mènent toujours à la version actuelle. Il n'y a pas d'installateur pour les Mac à processeur Intel. Les versions plus anciennes et les sommes de contrôle de tous les fichiers (`SHA256SUMS`) se trouvent sur la [page des versions](https://github.com/barbalex/ps/releases).

La [politique de signature du code](/docs/code-signing-policy) en dit plus sur la signature.

Le compagnon te signale toute nouvelle version en bas de sa fenêtre, avec un lien de téléchargement.

## Installer

- **Windows :** Lance l'installateur. Il installe le compagnon pour ton compte d'utilisateur, sans droits d'administrateur. Tant que le compagnon n'est pas signé, Windows avertit (SmartScreen) : sous **Informations complémentaires**, tu peux l'exécuter quand même.
- **macOS :** Ouvre l'image disque et fais glisser « PS GIS companion » dans le dossier « Applications ». Depuis la version 0.1.12, l'installateur est signé et notarisé par Apple, et macOS ouvre le compagnon sans avertissement. Les versions antérieures ne sont pas signées : pour elles, macOS refuse la première ouverture ; dans les Réglages Système, sous **Confidentialité et sécurité**, tu peux choisir **Ouvrir quand même**. macOS peut demander le mot de passe de ton trousseau quand le compagnon y dépose ta connexion.
- **Linux :** Installe le deb (Debian, Ubuntu) ou le rpm (Fedora, openSUSE). Les deux demandent une fois le mot de passe de l'administrateur, parce que leur script d'installation met en place le bac à sable de Chromium. Ensuite, tu lances « PS GIS companion » depuis le menu des applications.

## Se connecter

1. Lance le compagnon. Choisis **Se connecter** dans sa fenêtre.
2. Le navigateur ouvre promote-species.app : connecte-toi là et autorise le compagnon.
3. Le compagnon télécharge tes données. Sa fenêtre dit où il en est — **Synchronisation — 3 étapes sur 7** — et, quand la copie est à jour : **À jour**.

La durée du premier téléchargement dépend de la quantité de tes données. Ensuite, le compagnon garde la copie à jour.

La connexion reste sur cet ordinateur, là où le système a une place sûre pour elle. Dans les paramètres de promote-species.app, tu vois les compagnons de ton compte et tu peux mettre fin à leur connexion.

**Démarrer avec l'ordinateur :** Sous les boutons de la fenêtre, tu peux activer que le compagnon démarre à chaque ouverture de session et se synchronise en arrière-plan. Sa fenêtre reste fermée ; tu l'ouvres depuis l'icône du compagnon.

Le compagnon télécharge tous les projets auxquels tes rôles d’utilisateur te donnent accès. Les sous-projets d'un projet que ton SIG propose, c'est toi qui les choisis : dans la fenêtre, sous **Données locales**, **Choisir des sous-projets…** sous un projet — dans apflora, les espèces avec lesquelles tu travailles. Les couches des autres sous-projets quittent le SIG ; leurs données restent.

## Connecter QGIS

Tu préfères un graphique pour ton rapport annuel à une carte ? Consulte [Analyser tes données avec l’outil de ton choix](/docs/spreadsheet-analysis).

1. La fenêtre du compagnon montre sous **Connexions** les valeurs de la base : hôte, port, base de données, utilisateur et mot de passe. **Copier la chaîne de connexion** les donne en une seule chaîne, pour les programmes qui les attendent ainsi.
2. Dans QGIS : **Couche ▸ Ajouter une couche ▸ Ajouter des couches PostGIS…**, puis **Nouveau**. Donne un nom, saisis l'hôte, le port et la base, et sous **Authentification**, dans l'onglet **De base**, le nom d'utilisateur et le mot de passe — avec **Stocker** coché pour les deux, sinon QGIS les demande à chaque démarrage. **Tester la connexion**, puis **OK**.
3. **Connecter**, ouvrir le schéma `gis`, cocher les couches, **Ajouter**.

La fenêtre du compagnon montre les mêmes étapes sous **Dans QGIS**, avec chaque champ de la fenêtre de connexion de QGIS, et nomme chaque couche de la base avec sa clé.

Pour chaque projet, sous-projet et niveau de lieu, le schéma `gis` propose jusqu’à trois couches pour chacune des catégories (lieux, actions et contrôles) : une pour les points, une pour les lignes et une pour les polygones. Seuls les types de géométrie présents dans les données apparaissent. Les périmètres des projets figurent à part. QGIS sélectionne automatiquement la clé de chaque couche ; là où il demande une clé primaire, c'est celle que la fenêtre du compagnon nomme à côté de la couche.

Testé : QGIS 3.40. Faute de licences, ArcGIS Pro n’a pas pu être testé. Un [guide pour tester ArcGIS Pro](https://github.com/barbalex/ps/blob/main/companion/testing/arcgis-pro_en.md) y mène en dix étapes (en anglais).

## Échanger les géométries sous forme de fichiers

Tu peux aussi travailler dans ton propre SIG sans le connecter au compagnon. Dans promote-species.app, ouvre le projet, le sous-projet ou le lieu concerné et choisis **Importer ou exporter les géométries des tables enfants** dans son en-tête. Choisis une table ou une vue activée et exporte-la en **GeoPackage**. L’export contient les objets correspondants qui possèdent déjà une géométrie, ainsi que leurs UUID et attributs.

Ouvre le GeoPackage dans ton SIG, modifie les géométries, puis exporte à nouveau la couche modifiée en GeoPackage. Dans promote-species.app, choisis ensuite **Importer les géométries** pour la même table ou vue et téléverse le fichier. Conserve le champ UUID d’origine : il associe chaque entité au bon objet. L’import vérifie que chaque UUID appartient au périmètre choisi et ne modifie que les géométries, pas les autres attributs. Une connexion Internet et des droits d’écriture sur les objets concernés sont nécessaires.

Le périmètre choisi et le filtre enregistré d’une vue s’appliquent à l’export comme à l’import. Les filtres temporaires de liste ou de carte ne s’appliquent pas. Les formats pris en charge et le fonctionnement de l’ajout ou du remplacement sont décrits dans [Cartes et échanges de données](/docs/configuration).

## Ce que tu peux modifier — et ce que tu ne peux pas

- **Les géométries seulement.** Dans le SIG, tu modifies la géométrie des lieux, des actions et des contrôles. Tout le reste se change dans promote-species.app : créer et supprimer des lignes, modifier d'autres champs. Une écriture sur un autre champ est refusée par la base, qui dit où elle a sa place.
- **Ce que tes rôles d’utilisateur autorisent.** Ce que tu peux voir et modifier dans promote-species.app vaut dans la base de la même manière. Une modification refusée par le serveur figure dans la fenêtre sous **Modifications**, avec les mots du serveur — par exemple quand ton rôle ne permet pas la modification. Tu peux l'y abandonner.
- **La dernière modification l’emporte.** Si la même géométrie est modifiée dans le compagnon et dans l’application, la modification qui arrive en dernier sur le serveur est conservée.
- **Une copie reste jusqu'à ce que tu la retires.** Le compagnon retire automatiquement les données supprimées dans promote-species.app ou devenues inaccessibles parce que tes rôles d’utilisateur ont été restreints. Un ordinateur éteint garde son état jusqu'à la synchronisation suivante. Tu retires la copie de cet ordinateur dans la fenêtre, sous **Données locales** ; les modifications qui attendent encore, tu peux d'abord les garder dans un fichier.

## Quand cela ne marche pas

- **Mise à jour nécessaire** s'affiche en rouge dans la fenêtre : le compagnon et le serveur ne sont pas au même niveau. Télécharge la version actuelle et installe-la par-dessus l'ancienne. Les modifications de données qui ne sont pas encore synchronisées sont conservées.
- **QGIS ne se connecte pas :** Le compagnon tourne-t-il — **À jour**, **Rattrapage** ou **En pause** ? Arrêté, la base n'est pas accessible. Vérifie que le port et le mot de passe correspondent aux valeurs affichées dans la fenêtre du compagnon.
- **Le compagnon ne démarre pas parce qu'un autre utilise le même répertoire de données :** la fenêtre le dit et redémarre de lui-même dès qu'il est libre.
- **Diagnostic pour l'assistance :** En bas de la fenêtre, **Copier le diagnostic pour l'assistance** copie un rapport dans le presse-papiers : les versions, l'état de la synchronisation et la fin du journal. Il ne contient aucun jeton, aucune géométrie et aucune ligne de tes données.
- Sinon : [Commentaires et problèmes](/docs/issues).

## Ce qui est testé

Testé : le compagnon avec QGIS 3.40 sur Linux. À la main, il a été vérifié sur Linux et macOS ; sur Windows, la connexion a été vérifiée. Pas vérifiés avec un SIG : Windows et ArcGIS Pro.
