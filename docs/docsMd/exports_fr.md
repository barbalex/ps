# Exports

*Dernière mise à jour: 17 décembre 2026*

---

Les exports permettent de:

1. Exporter des parties des données
2. Générer des requêtes personnalisées

Formats:

- .csv (simple, utilisable partout)
- .ods (pour les tableurs)
- .xlsx (pour les tableurs)

Les utilisateurs ayant le rôle « Propriétaire » ou « Concepteur » peuvent choisir lesquels des exports préparés sont disponibles — et peuvent en créer de nouveaux.

Les exports sont disponibles au niveau du projet et du sous-projet (espèce/biotope).

Tu veux filtrer l'export? Tu peux définir un filtre quelconque sur la table de base dans le formulaire de filtre, puis l'appliquer lors de l'exécution de l'export.

Dans un projet qui valide des fiches, tu peux aussi cocher **Uniquement les fiches validées**: cette exécution laisse de côté les fiches encore à valider ou renvoyées (voir [Validation](/docs/validation)).

Si tu écris ton propre SQL d’export, nomme les tables sans schéma (`checks`, pas `public.checks`) et pas par une vue. Ce n’est qu’ainsi que le filtre et **Uniquement les fiches validées** s’appliquent. Sinon, l’export ne s’exécute pas et un message nomme les tables.

Une colonne contient un objet JSON, comme `data` dans `observations`? L’export a alors une colonne par clé, nommée d’après les deux: `data_date`, `data_latitude`. Les listes restent telles quelles, en notation JSON. Pour avoir l’objet entier dans une cellule, sélectionne la colonne comme texte: `data::text`.

## Ouvrir un projet dans QGIS

Pour créer une carte, ouvre le projet et choisis **Exporter le projet → GeoPackage (.gpkg)** dans son en-tête. Glisse le fichier téléchargé dans QGIS et sélectionne les couches voulues. Un GeoPackage est une base SQLite qui indique à QGIS les colonnes géométriques et leur système de coordonnées. Aucun export SpatiaLite supplémentaire n’est nécessaire.

Si tous les lieux sont des points, sélectionne `places`. Si la table contient plusieurs types de géométrie, choisis les couches correspondantes, par exemple `places_points` ou `places_lines`. Utilise `place_id` pour les joindre aux attributs de `places`. Les lieux sans géométrie restent dans la table mais ne figurent pas sur la carte.

### Tu as déjà un export SQLite?

**SQLite (.sqlite)** convient aux requêtes et aux jointures. Les géométries y sont stockées sous forme de texte GeoJSON: QGIS ouvre donc `places` comme une table. Pour afficher les points sans modifier le fichier:

1. Glisse le fichier `.sqlite` dans QGIS, ajoute la table `places` et renomme la couche `places_raw`.
2. Dans **Couche → Ajouter une couche**, ouvre le dialogue des couches virtuelles.
3. Colle cette requête et clique sur **Ajouter**:

```sql
SELECT p.place_id, p.name,
       SetSRID(CastToMultiPoint(CollectionExtract(GeomFromGeoJSON(p.geometry), 1)), 4326) AS geom
FROM places_raw AS p
WHERE p.geometry IS NOT NULL
```

La couche virtuelle affiche tous les points en WGS 84 (EPSG:4326), mais ni les lignes ni les polygones.
