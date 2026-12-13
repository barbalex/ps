# Publier des couches pour un SIG

_Dernière mise à jour : 13 décembre 2026_

---

En tant que concepteur ou propriétaire d'un projet, tu peux rendre une couche de carte disponible pour un SIG comme QGIS ou ArcGIS Pro. Le SIG lit la couche via internet comme service **OGC API – Features**.

Tu peux publier tes propres couches de lieux, d'actions, de contrôles et la zone du projet, ainsi que les couches importées. Les observations ne peuvent pas être publiées : leurs données sont importées.

## Publier une couche

1. Ouvre le formulaire de la couche. Sous les affichages, tu trouves **Publications**.
2. Clique sur **+**. La nouvelle publication s'ouvre.
3. Donne-lui un nom. Le nom est prérempli avec le projet et la couche, afin que tes collections soient reconnaissables dans le SIG.
4. Sous **Accès**, crée un identifiant. Tu reçois un nom d'utilisateur et un mot de passe. **Le mot de passe n'est affiché qu'une seule fois** : copie-le maintenant.
5. Ajoute l'adresse du service dans ton SIG comme connexion OGC API – Features, avec le nom d'utilisateur et le mot de passe.

Une couche peut être publiée plusieurs fois. Chaque publication est sa propre collection.

## Ce que contient une publication

- **Lignes :** quelles lignes la collection fournit. Avec **Appliquer le filtre actuel**, tu reprends le filtre que tu as actuellement sur la liste de cette table. Le filtre vaut pour tout le projet, pour chaque sous-projet. Sans filtre, toutes les lignes sont fournies. Dans un projet qui valide des fiches, **Uniquement les fiches validées** laisse de côté les lignes encore à valider ou renvoyées, chaque ligne selon son propre état (voir [Validation](/docs/validation)).
- **Propriétés :** ce que la collection donne pour chaque objet. Tout est coché au début. Une propriété que la couche gagne plus tard n'est publiée que dès que tu la coches ici.

## Bon à savoir

- Quiconque possède l'identifiant voit les données publiées sans compte chez promote-species. Chaque identifiant ouvre toutes les collections publiées du projet. Sous **Accès**, tu peux révoquer un identifiant à tout moment.
- Les modifications de tes données atteignent le SIG au prochain chargement.
- Supprimer une couche supprime aussi ses publications. Tu es demandé avant.
- Publier fonctionne aussi hors ligne : la collection est fournie dès que la modification est synchronisée.
- Tu préfères lire les données directement dans une base sur ton ordinateur et y modifier les géométries ? Consulte [Modifier les géométries avec ton propre SIG](/docs/desktop-gis).
