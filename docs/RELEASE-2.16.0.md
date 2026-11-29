# ThermoPlan 2.16.0

## Nouveautés

- **Radiateurs pilotés par un module on/off** : une prise ou un relais dont l’appareil branché est déclaré « Radiateur » dans Homey (Paramètres de l’appareil › Branché : Radiateur) apparaît maintenant dans les programmes de **chauffage**, avec la mention « radiateur on/off ». Une prise ordinaire (lampe, TV…) n’est pas proposée.
- Ces radiateurs n’ont pas de consigne : **ThermoPlan les régule lui-même** d’après la température de la pièce.
  - Allumés sous « consigne − marge », éteints au-dessus de « consigne + marge » (marge 0,5 °C par défaut, réglable dans « Sonde de la pièce »).
  - Température utilisée : la sonde de la pièce choisie dans le programme, sinon **la moyenne des sondes des zones du programme** (même règle que l’option « Moyenne des sondes des zones »).
  - Consigne ≤ 7 °C (hors-gel, fenêtre ouverte, absence) : éteints.
  - Aucune sonde disponible : éteints, et l’éditeur l’indique (« ⚠️ … aucune sonde de température dans les zones de ce programme »).
- Les thermostats et têtes thermostatiques d’un même programme continuent de recevoir la consigne comme avant.

## Pour l’utiliser

1. Dans Homey, vérifiez que le module du radiateur a bien « Branché : Radiateur ».
2. Dans ThermoPlan, ouvrez un programme de chauffage › « Zones et appareils » : cochez la pièce du radiateur (ou le radiateur lui-même).
3. Vérifiez sous « Sonde de la pièce » la moyenne utilisée ; s’il n’y a pas de sonde dans cette pièce, choisissez-en une.

## Prérequis

Homey Pro (2023 ou plus récent), Homey 12.3.0 ou plus.

Historique complet : [CHANGELOG.md](../CHANGELOG.md).
