# Rôles utilisateurs

_Dernière mise à jour: 22 août 2026_

---

## Propriété

Un utilisateur est propriétaire:

- de sa propre fiche utilisateur,
- des comptes associés,
- des projets
- et de toutes les données créées dans ces projets.

Les projets sont créés au sein d'un compte. Seul le propriétaire du compte peut y créer des projets.

Les rôles Propriétaire sont définis automatiquement par l'app et ne peuvent pas être modifiés.
Comme dans la vraie vie, la propriété n'est pas seulement un privilège, mais aussi un fardeau 😁: [ce sont les propriétaires qui financent arten-fördern.app](/docs/pricing).

## Rôles

Les rôles sont listés du plus élevé au plus bas:

1. **Propriétaire**: peut attribuer des rôles Designer
2. **Designer**: peut configurer des projets, créer et configurer des sous-projets, attribuer des rôles Rédacteur et Lecteur
3. **Rédacteur**: peut modifier toutes les données
4. **Rédacteur (spécifique)**: peut modifier les données pour lesquelles ce rôle lui a été attribué
5. **Lecteur**: peut synchroniser et lire toutes les données
6. **Lecteur (spécifique)**: peut synchroniser et lire les données pour lesquelles ce rôle lui a été attribué

La **validation** est une responsabilité du projet, pas un rôle d’accès. Les designers et propriétaires du projet peuvent la confier même à un lecteur. Cette personne peut configurer la [validation](/docs/validation) et valider ou renvoyer les fiches qu’elle peut déjà lire, y compris les siennes. Les designers et propriétaires peuvent vérifier les fiches de leur périmètre sans désignation. Quiconque peut écrire dans le sous-projet d’un import peut aussi vérifier ses observations visibles, même avant leur attribution.

Un rôle inclut toujours tous les rôles inférieurs. Ils ne sont pas définis séparément — un seul rôle doit être défini par niveau.

Il existe des rôles _spécifiques_. Les autres s'appliquent _généralement_. Plus de détails ci-dessous.

## Où les rôles sont attribués

Les rôles sont attribués à quatre niveaux:

1. Projets
2. Sous-projets (espèces ou biotopes)
3. Lieux niveau 1, par ex. populations
4. Lieux niveau 2, par ex. sous-populations

## Comment fonctionnent les rôles généraux

Lorsqu'un rôle général est défini, son effet s'étend à tous les niveaux inférieurs. L'app définit automatiquement tous les rôles des niveaux inférieurs.

Par exemple, une personne peut être **Lecteur (spécifique)** pour le projet et l’espèce, mais **Rédacteur** pour la population 2. Elle peut alors aussi modifier toutes les sous-populations de la population 2, même celles ajoutées plus tard. Cela ne lui donne pas accès aux autres populations.

Des droits supérieurs peuvent être accordés à des niveaux inférieurs, leur effet s'étendant également vers le bas. La définition de droits inférieurs à des niveaux inférieurs n'est prise en charge que pour les rôles spécifiques.

Il est important de savoir que lors de la définition de rôles généraux, l'app copie automatiquement ce rôle à tous les niveaux inférieurs. Ainsi, **les rôles généraux doivent être attribués de haut en bas (projets → sous-projets → lieux niveau 1 → lieux niveau 2)**.

Exemple: si tu donnes à test@test.ch le rôle Lecteur sur le projet, l'app lui attribue automatiquement des rôles Lecteur dans tous les sous-projets et lieux. Tu peux en outre lui accorder des droits d'écriture sur des sous-projets ou lieux spécifiques.

## Comment fonctionnent les rôles spécifiques

Les rôles spécifiques permettent d'accorder à un utilisateur des droits uniquement sur une partie des données. Lorsqu'un rôle spécifique est choisi, les rôles au niveau immédiatement inférieur doivent donc être attribués manuellement (ils ne sont pas définis automatiquement).

Exemple: tu donnes à test@test.ch le rôle `Lecteur (spécifique)` sur un projet. Tu peux ensuite lui accorder des droits différenciés au niveau des sous-projets: Rédacteur, Lecteur — ou aucun. Si tu ne lui accordes aucun droit sur un sous-projet, il ne verra pas ce sous-projet.

## Les utilisateurs ont besoin de droits jusqu'au sommet

Il ne suffit pas de donner à un utilisateur qui doit travailler sur un sous-projet des droits d'écriture sur ce sous-projet uniquement. Il a besoin du rôle Lecteur sur le projet parent pour synchroniser les données parentes, sans lesquelles il ne pourrait pas travailler.

Donne-lui donc 'Lecteur (spécifique)' sur le projet s'il ne doit voir que ce sous-projet. Ou 'Lecteur' s'il doit voir tous les sous-projets.
