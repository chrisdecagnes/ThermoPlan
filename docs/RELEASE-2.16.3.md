# ThermoPlan 2.16.3

Fiabilité de la climatisation et visibilité sur ce que fait l'app.

- **Climatiseurs remis en état** : un climatiseur éteint ou changé de mode en dehors de ThermoPlan (Flow, télécommande, autre application) alors que son programme le demande est remis en état au bout de 30 secondes. Au plus 4 fois par heure et par appareil : au-delà, ThermoPlan laisse faire jusqu'au prochain changement et envoie une notification qui cite les Flows en cause s'il en connaît.
- **Flows en conflit** : l'onglet Réglages liste les Flows actifs (standard et avancés) qui pilotent aussi un appareil d'un programme ThermoPlan, avec les actions concernées (éteindre, régler la consigne…). Un bandeau le signale dans l'Aperçu, et une notification prévient quand un nouveau Flow de ce type apparaît.
- **Journal d'activité** : nouvel onglet « Journal » avec les consignes envoyées et leur raison (régulation, attente, fenêtre, absence, mode…), les échecs, les changements faits hors ThermoPlan, le garde-fou, la régulation, le mode, la saison et l'absence. Filtres par appareil, par programme ou « Alertes seulement ».
- Nouvelle option de notification « Appareil changé hors ThermoPlan, Flow en conflit » (activée par défaut).

## Prérequis

Homey Pro (2023 ou plus récent), Homey 12.3.0 ou plus.

Historique complet : [CHANGELOG.md](../CHANGELOG.md).
