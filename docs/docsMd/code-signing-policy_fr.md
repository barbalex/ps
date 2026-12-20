# Politique de signature du code

_Dernière mise à jour : 21 décembre 2026_

---

Cette page décrit la signature du **PS GIS companion**. Les notes sur la [page des versions](https://github.com/barbalex/ps/releases) indiquent si chaque version est signée.

## Qui signe quoi

- **Windows :** l'installateur n'est actuellement pas signé.
- **macOS :** depuis la version 0.1.12 (20 décembre 2026), le workflow signe l'installateur et l'app qu'il contient avec le certificat Developer ID d'Alexander Gabriel et les soumet à Apple pour notarisation. Les versions antérieures ne sont pas signées.
- **Linux :** les paquets ne sont pas signés.

## Comment une signature arrive

1. Une version est un tag dans le [dépôt](https://github.com/barbalex/ps). GitHub Actions en construit les installateurs, sur les propres ordinateurs de GitHub et nulle part ailleurs.
2. Le workflow indique l'état de la signature dans les notes de version.

## Confidentialité

Le compagnon synchronise tes données avec promote-species.app une fois que tu t'es connecté. Ce qu'il enregistre et ce qu'il envoie figure dans la [politique de confidentialité](/docs/privacy-policy).

## Ce que la signature change pour toi

- **Windows :** SmartScreen peut avertir que l'installateur n'est pas signé. Sous **Informations complémentaires**, tu peux choisir **Exécuter quand même**.
- **macOS :** un installateur signé et notarisé s'ouvre sans avertissement de Gatekeeper. Une version antérieure à la 0.1.12 n'est pas signée, Gatekeeper peut la bloquer ; voir les [instructions d'installation](/docs/desktop-gis).
