# Politique de signature du code

_Dernière mise à jour : 15 décembre 2026_

---

Les installateurs du **PS GIS companion** pour macOS et Windows sont signés avant la publication d'une version. Cette page dit par qui, et comment. Qu'une version soit signée ou non, ses notes le disent sur la [page des versions](https://github.com/barbalex/ps/releases).

Signature gratuite fournie par [SignPath.io](https://signpath.io), certificat de la [SignPath Foundation](https://signpath.org) (« Free code signing provided by SignPath.io, certificate by SignPath Foundation »).

## Qui signe quoi

- **Windows :** l'installateur est signé par la [SignPath Foundation](https://signpath.org). La Foundation signe gratuitement des projets open source, en son propre nom et non en celui du projet. Elle signe l'installateur lui-même ; les fichiers qu'il installe restent tels que le workflow les a construits.
- **macOS :** l'app est signée avec le certificat Developer ID d'Alexander Gabriel et notariée par Apple.
- **Linux :** les paquets ne sont pas signés.

## Comment une signature arrive

1. Une version est un tag dans le [dépôt](https://github.com/barbalex/ps). GitHub Actions en construit les installateurs, sur les propres ordinateurs de GitHub et nulle part ailleurs.
2. Le workflow remet l'installateur Windows à la Foundation tel qu'il a été construit. La Foundation vérifie que le fichier vient bien de ce workflow.
3. Alexander Gabriel approuve la demande de signature sur signpath.io. Sans cet accord, rien n'est signé et aucune version n'est publiée.

## Rôles

- **Auteurs**, qui peuvent modifier le code : Alexander Gabriel
- **Approbateurs**, qui approuvent chaque demande de signature : Alexander Gabriel

Toute personne ayant accès au dépôt et au projet de signature utilise l'authentification à deux facteurs.

## Confidentialité

Le compagnon synchronise tes données avec promote-species.app une fois que tu t'es connecté. Ce qu'il enregistre et ce qu'il envoie figure dans la [politique de confidentialité](/docs/privacy-policy).

## Ce que la signature change pour toi

- **Windows :** pendant quelques jours après une version, Windows peut encore afficher l'avertissement de SmartScreen. Sous **Informations complémentaires**, l'installateur s'exécute quand même.
- **macOS :** au premier lancement, macOS demande si tu veux ouvrir le compagnon. Choisis **Ouvrir**.
