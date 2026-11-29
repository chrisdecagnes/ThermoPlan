# ThermoPlan 2.16.1

Version de nouvelle soumission au Homey App Store. **Aucun changement de fonctionnement** par rapport à 2.16.0.

- Descriptions du store (français, anglais, néerlandais, allemand) réécrites : ThermoPlan **pilote directement** le chauffage, la climatisation et la ventilation, **sans Flow**, avec saisons (dates ou température extérieure) et régulation par la pièce.
- README : section « ThermoPlan et Heating Controller » et liste des fonctions à jour (2.13 à 2.16).
- `docs/RESOUMISSION-HOMEY.md` : justification pour Athom et message à l'auteur de Heating Controller.
- **Langue** (règle 1.11 des consignes du store) : toute la page de réglages suit la langue de Homey, y compris les infobulles des boutons 💾 / 🗑️ et le libellé du nom du programme, ainsi que les messages d'erreur (fr, en, nl, de).
- **`.homeyignore`** : exclut du paquet du store les fichiers de développement et tout fichier d'installation depuis un ordinateur (`*.bat`, `*.ps1`, `*.cmd`, `*.sh`, `INSTALLER*`, `LISEZMOI*`, archives `.zip`, journaux).

## Rappel des versions précédentes non publiées

- **2.16.0** : radiateurs pilotés par un module on/off (« Branché : Radiateur »), régulés par ThermoPlan d'après la pièce.
- **2.15.0** : régulation par la moyenne des sondes des zones du programme, choix manuel des sondes.
- **2.14.1** : « Désactivé » sur la carte du thermostat virtuel.
- **2.14.0** : arrêt d'un programme quand personne n'est à la maison.
- **2.13.0** : cartes Flow sur la température d'un programme.

## Prérequis

Homey Pro (2023 ou plus récent), Homey 12.3.0 ou plus.

Historique complet : [CHANGELOG.md](../CHANGELOG.md).
