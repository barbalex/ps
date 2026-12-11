# Analyser tes données avec l’outil de ton choix

Combien de contrôles avons-nous enregistrés cette année ? Quels sites avons-nous visités le plus souvent ? L’exemple ci-dessous montre comment y répondre avec Microsoft Excel ou LibreOffice Calc sans rien changer dans l’application. Il suffit de pouvoir consulter les données ; tu n’as besoin de connaître ni les SIG ni le SQL. Si tu préfères R, Python ou Power BI, ces options sont présentées plus bas.

## À qui cela peut-il servir ?

- **Aux équipes qui coordonnent le terrain**, pour comparer les visites par site et par année avant de planifier la saison suivante.
- **Aux responsables d’espèces ou de projets**, pour reprendre le graphique du rapport annuel sans devoir le reconstruire à partir d’un nouveau fichier.
- **Aux personnes à l’aise avec les tableaux croisés dynamiques**, pour essayer un filtre ou un regroupement sans faire modifier un graphique partagé dans l’application.

Pour une **question ponctuelle**, le plus simple est un [export pour tableur](/docs/exports) : ouvre le fichier `.xlsx` ou `.ods`. Pour un **rapport périodique**, tu peux relier ton classeur au [compagnon PS GIS](/docs/desktop-gis). La requête, le tableau croisé et le graphique restent dans le classeur ; la fois suivante, il suffit d’actualiser les données.

## Exemple : représenter le nombre de contrôles par année

1. Démarre le compagnon sur le même ordinateur, connecte-toi et attends que les données soient à jour. Sous **Connexions**, relève l’hôte, le port, la base, l’utilisateur et le mot de passe. Utilise ce mot de passe, pas celui de l’application.
2. Connecte ton tableur :
   - **Excel pour Windows :** sous **Données → Obtenir des données → À partir d’une base de données**, choisis **PostgreSQL** si ton édition le propose. Saisis le serveur sous la forme `hôte:port`, puis la base et ses identifiants. Dans le schéma `gis`, choisis une couche de contrôles. Utilise **Transformer les données** pour garder `check_id`, `date` et `place`, puis **Fermer et charger**. Consulte le [guide de Microsoft](https://learn.microsoft.com/fr-fr/power-query/connectors/postgresql) pour les pilotes nécessaires.
   - **LibreOffice Calc :** dans **Base**, crée un document de base de données connecté à une base **PostgreSQL** existante. Saisis les paramètres, référence la base dans LibreOffice et enregistre le fichier `.odb`. Crée une requête qui sélectionne `check_id`, `date` et `place` dans une couche de contrôles du schéma `gis`. Dans Calc, ouvre **Affichage → Sources de données** et fais glisser la requête enregistrée sur la feuille. Voir l’[aide de LibreOffice](https://help.libreoffice.org/latest/fr/text/sdatabase/dabawiz02pgsql.html).
3. Crée un tableau croisé dynamique. Place `date` en lignes et regroupe les dates par année. Dans les valeurs, **compte** les `check_id`. Présente les contrôles sans date à part. Ajoute `place` comme filtre pour examiner un site. Crée un graphique en colonnes à partir des effectifs.
4. La saison suivante, laisse le compagnon se synchroniser, actualise la requête dans Excel ou la plage importée dans Calc, puis actualise le tableau croisé.

**Que compte le graphique ?** Une couche couvre un sous-projet, un niveau de lieu et un type de géométrie. Une couche de points exclut les contrôles sans point, y compris ceux sans géométrie. Pour les compter aussi, choisis plutôt un export basé sur la table des contrôles. Plus de contrôles signifie plus de visites enregistrées, pas nécessairement plus d’individus d’une espèce.

**Que reste-t-il dans le classeur ?** Les lignes importées sont des copies. Modifier une cellule ne change pas les données de l’application. Retirer un droit d’accès ne rappelle pas un classeur déjà enregistré. Si tu veux partager uniquement le graphique, transmets-le plutôt que le classeur avec ses données sources et ses paramètres de connexion.

Ces méthodes utilisent la connexion PostgreSQL des logiciels de bureau. Ni Excel ni Calc n’ont encore été testés de bout en bout avec le compagnon.

## Quand préférer un autre outil ?

- **R / RStudio Desktop** convient aux écologues qui veulent répéter une analyse statistique et régénérer les figures d’un rapport. [RPostgres](https://rpostgres.r-dbi.org/) relie R à PostgreSQL ; le script garde la trace des contrôles retenus.
- **Python / Jupyter** permet de combiner les relevés avec une autre source, par exemple un fichier météo local. Un notebook peut [lire une requête dans pandas](https://pandas.pydata.org/docs/reference/api/pandas.read_sql_query.html) via une connexion PostgreSQL de SQLAlchemy et présenter le calcul à côté du graphique.
- **Power BI Desktop** convient aux responsables qui préfèrent un rapport avec des filtres interactifs par site et par année. Son [connecteur PostgreSQL](https://learn.microsoft.com/fr-fr/power-query/connectors/postgresql) permet d’importer les colonnes utiles.

Ce sont des pistes à explorer, pas des logiciels testés avec le compagnon. Lance le programme ou le noyau du notebook **sur l’ordinateur du compagnon**. Un notebook ou un tableau de bord hébergé en ligne ne peut pas atteindre le `localhost` de cet ordinateur. Publier un rapport peut aussi en divulguer les données.

## Interroger tes données avec un agent IA

Tu connais la question de terrain, mais pas le SQL ? Un agent IA peut préparer une requête et en représenter le résultat. Il n’a pas accès aux données par défaut : configure sur ton ordinateur un outil PostgreSQL avec les paramètres indiqués sous **Connexions** dans le compagnon. Ne colle pas le mot de passe dans la conversation. Choisis un outil qui impose la lecture seule et vérifie la requête avant son exécution.

Par exemple : *« Dans cette couche, combien de contrôles ont été enregistrés chaque année ? Montre-moi d’abord la requête. Renvoie uniquement les années et les effectifs, présente les contrôles sans date à part et crée un graphique en colonnes. »* Vérifie le total d’une année par ton propre décompte avant de reprendre le graphique dans un rapport.

Même si l’outil fonctionne sur ton ordinateur, le modèle d’IA peut être hébergé en ligne. Les résultats peuvent alors être transmis au fournisseur. Pour des données confidentielles, comme la localisation d’espèces sensibles, utilise une solution entièrement locale. Tu peux aussi fournir uniquement des exemples de noms de colonnes à l’agent et exécuter toi-même la requête proposée.
