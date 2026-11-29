# ThermoPlan 2.15.0

## Nouveautés

- **Régulation par la moyenne des zones** : dans l’éditeur d’un programme, carte « 🌡️ Sonde de la pièce », nouveau choix **📍 Moyenne des sondes des zones du programme**.
  - ThermoPlan fait la moyenne des sondes de température situées dans les zones cochées (« Zones et appareils »), ainsi que dans les zones des appareils choisis un par un.
  - Il décide alors lui-même de chauffer : consigne envoyée quand la moyenne passe sous « consigne − marge », appareils mis en attente au-dessus de « consigne + marge » (arrêt, ou 7 °C pour les têtes thermostatiques). Marge réglable, 0,5 °C par défaut. Même principe pour la climatisation et la ventilation.
  - Les sondes intégrées aux appareils pilotés (radiateur, tête, clim) mesurent près de la source de chaleur : elles ne comptent que s’il n’y a aucune autre sonde dans ces zones. La température extérieure remontée par une clim n’est jamais prise.
  - **Choix des sondes** : la liste « Sondes utilisées pour la moyenne » permet de cocher ou décocher chaque sonde (par exemple une sonde mal placée, ou exclue du climat dans Homey). Dès qu’on y touche, seules les sondes cochées comptent ; « ↺ Choix automatique » revient à la sélection automatique. Aucune sonde cochée = programme appliqué sans régulation.
  - L’éditeur affiche la moyenne actuelle ; l’aperçu, le widget, le thermostat virtuel, le graphique 24 h et les cartes Flow de température utilisent cette moyenne.
- Libellé du choix « Aucune » clarifié : *chaque appareil régule avec sa propre sonde* (ThermoPlan envoie seulement la consigne).

## Rappel : à quoi servent les zones ?

Les zones cochées désignent **les appareils pilotés** (tous les thermostats, radiateurs, clims ou ventilateurs compatibles de ces pièces — le nombre entre parenthèses) et, avec ce nouveau choix, **les sondes utilisées pour la moyenne**. Elles servent aussi à trouver les capteurs d’ouverture pour l’option « Fenêtre ouverte ».

## Prérequis

Homey Pro (2023 ou plus récent), Homey 12.3.0 ou plus.

Historique complet : [CHANGELOG.md](../CHANGELOG.md).
