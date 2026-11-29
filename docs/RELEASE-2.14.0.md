# ThermoPlan 2.14.0

## Nouveautés

- **Arrêter un programme quand personne n’est à la maison** : nouvelle carte « 🏠 Personne à la maison » dans l’éditeur de chaque programme.
  - Fonctionne même si la pause générale (onglet Réglages › Personne à la maison) est désactivée : seuls les programmes choisis s’arrêtent.
  - Arrêt **tout de suite** (par défaut) ou après un délai propre au programme (5, 15, 30, 60 min… jusqu’à 4 h).
  - Pendant l’absence : chauffage arrêté (hors-gel 7 °C pour les têtes thermostatiques), climatisation et ventilation arrêtées.
  - Au retour de quelqu’un : **Reprendre le programme** (par défaut), ou **Laisser désactivé** — le programme passe à « Désactivé » et attend d’être réactivé (interrupteur Actif, widget ou carte Flow « Activer ou désactiver un programme ») ; une notification le signale (réglage « Absence / retour »).
  - Présence : utilisateurs Homey ayant la présence activée, ou carte Flow « Absence : personne à la maison » (arrêt immédiat).

Exemple : la clim du bureau s’arrête dès que tout le monde est parti, le chauffage du salon continue normalement.

## Prérequis

Homey Pro (2023 ou plus récent), Homey 12.3.0 ou plus.

Historique complet : [CHANGELOG.md](../CHANGELOG.md).
