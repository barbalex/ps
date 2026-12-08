# Utiliser votre propre SIG

_Dernière mise à jour : 8 décembre 2026_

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

Le compagnon te dit de lui-même quand une nouvelle version existe : en bas de sa fenêtre, avec le lien vers le téléchargement.

## Installer

- **Windows :** Lance l'installateur. Il installe le compagnon pour ton compte d'utilisateur, sans droits d'administrateur. Tant que le compagnon n'est pas signé, Windows avertit (SmartScreen) : sous **Informations complémentaires**, tu peux l'exécuter quand même.
- **macOS :** Ouvre l'image disque et fais glisser « PS GIS companion » dans le dossier « Applications ». Tant que le compagnon n'est pas signé, macOS refuse la première ouverture : dans les Réglages Système, sous **Confidentialité et sécurité**, tu peux choisir **Ouvrir quand même**. macOS peut demander le mot de passe de ton trousseau quand le compagnon y dépose ta connexion.
- **Linux :** Installe le deb (Debian, Ubuntu) ou le rpm (Fedora, openSUSE). Les deux demandent une fois le mot de passe de l'administrateur, parce que leur script d'installation met en place le bac à sable de Chromium. Ensuite, tu lances « PS GIS companion » depuis le menu des applications.

## Se connecter

1. Lance le compagnon. Choisis **Se connecter** dans sa fenêtre.
2. Le navigateur ouvre promote-species.app : connecte-toi là et autorise le compagnon.
3. Le compagnon télécharge tes données. Sa fenêtre dit où il en est — **Synchronisation — 3 étapes sur 7** — et, quand la copie est à jour : **À jour**.

La durée du premier téléchargement dépend de la quantité de tes données. Ensuite, le compagnon garde la copie à jour.

La connexion reste sur cet ordinateur, là où le système a une place sûre pour elle. Dans les paramètres de promote-species.app, tu vois les compagnons de ton compte et tu peux mettre fin à leur connexion.

**Démarrer avec l'ordinateur :** Sous les boutons de la fenêtre, tu peux activer que le compagnon démarre à chaque ouverture de session et se synchronise en arrière-plan. Sa fenêtre reste fermée ; tu l'ouvres depuis l'icône du compagnon.

Le compagnon télécharge tous les projets que tes rôles atteignent. Les sous-projets d'un projet que ton SIG propose, c'est toi qui les choisis : dans la fenêtre, sous **Données locales**, **Choisir des sous-projets…** sous un projet — dans apflora, les espèces avec lesquelles tu travailles. Les couches des autres sous-projets quittent le SIG ; leurs données restent.

## Connecter QGIS

1. La fenêtre du compagnon montre sous **Connexions** les valeurs de la base : hôte, port, base de données, utilisateur et mot de passe. **Copier la chaîne de connexion** les donne en une seule chaîne, pour les programmes qui les attendent ainsi.
2. Dans QGIS : **Couche ▸ Ajouter une couche ▸ Ajouter des couches PostGIS…**, puis **Nouveau**. Donne un nom, saisis l'hôte, le port et la base, et sous **Authentification**, dans l'onglet **De base**, le nom d'utilisateur et le mot de passe — avec **Stocker** coché pour les deux, sinon QGIS les demande à chaque démarrage. **Tester la connexion**, puis **OK**.
3. **Connecter**, ouvrir le schéma `gis`, cocher les couches, **Ajouter**.

La fenêtre du compagnon montre les mêmes étapes sous **Dans QGIS**, avec chaque champ de la fenêtre de connexion de QGIS, et nomme chaque couche de la base avec sa clé.

Le schéma `gis` contient une couche par projet, sous-projet et niveau de lieu : les lieux, les actions, les contrôles — et les périmètres des projets. QGIS prend de lui-même la clé d'une couche ; là où il demande une clé primaire, c'est celle que la fenêtre du compagnon nomme à côté de la couche.

Testé : QGIS 3.40. ArcGIS Pro n'est pas testé. Un [guide pour tester ArcGIS Pro](https://github.com/barbalex/ps/blob/main/companion/testing/arcgis-pro_en.md) y mène en dix étapes (en anglais).

## Ce que tu peux modifier — et ce que tu ne peux pas

- **Les géométries seulement.** Dans le SIG, tu modifies la géométrie des lieux, des actions et des contrôles. Tout le reste se change dans promote-species.app : créer et supprimer des lignes, modifier d'autres champs. Une écriture sur un autre champ est refusée par la base, qui dit où elle a sa place.
- **Avec tes rôles et tes droits.** Ce que tu peux voir et modifier dans promote-species.app vaut dans la base de la même manière. Une modification refusée par le serveur figure dans la fenêtre sous **Modifications**, avec les mots du serveur — par exemple quand ton rôle ne permet pas la modification. Tu peux l'y abandonner.
- **La modification la plus récente l'emporte.** Une modification qui attend encore d'être envoyée depuis le SIG n'est pas écrasée par une modification faite dans l'app. Sinon, l'état le plus récent l'emporte, comme dans promote-species.app lui-même.
- **Une copie reste jusqu'à ce que tu la retires.** Ce qui est supprimé dans promote-species.app, ou sort de ta portée, le compagnon le retire de lui-même. Un ordinateur éteint garde son état jusqu'à la synchronisation suivante. Tu retires la copie de cet ordinateur dans la fenêtre, sous **Données locales** ; les modifications qui attendent encore, tu peux d'abord les garder dans un fichier.

## Quand cela ne marche pas

- **Mise à jour nécessaire** s'affiche en rouge dans la fenêtre : le compagnon et le serveur ne sont pas au même niveau. Télécharge la version actuelle et installe-la par-dessus l'ancienne. Les modifications qui attendent restent.
- **QGIS ne se connecte pas :** Le compagnon tourne-t-il — **À jour**, **Rattrapage** ou **En pause** ? Arrêté, la base n'est pas accessible. Prends le port et le mot de passe exactement comme la fenêtre les donne.
- **Le compagnon ne démarre pas parce qu'un autre utilise le même répertoire de données :** la fenêtre le dit et redémarre de lui-même dès qu'il est libre.
- **Diagnostic pour l'assistance :** En bas de la fenêtre, **Copier le diagnostic pour l'assistance** copie un rapport dans le presse-papiers : les versions, l'état de la synchronisation et la fin du journal. Il ne contient aucun jeton, aucune géométrie et aucune ligne de tes données.
- Sinon : [Commentaires et problèmes](/docs/issues).

## Ce qui est testé

Testé : le compagnon avec QGIS 3.40 sur Linux. À la main, il a été vérifié sur Linux et macOS ; sur Windows, la connexion a été vérifiée. Pas vérifiés avec un SIG : Windows et ArcGIS Pro.
