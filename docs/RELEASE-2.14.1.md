# ThermoPlan 2.14.1

## Nouveautés

- **« Désactivé » sur la carte du thermostat virtuel** : le sélecteur de mode de l’appareil propose maintenant 4 choix — *Programme (automatique)*, *Manuel jusqu’à minuit*, *Entièrement manuel* et **Désactivé**.
  - **Désactivé** = le programme ne pilote plus ses appareils, exactement comme l’interrupteur « Actif » de l’éditeur, le widget ou la carte Flow « Activer ou désactiver un programme ».
  - Un programme désactivé (par n’importe lequel de ces moyens, ou par l’option « Personne à la maison › Laisser désactivé ») affiche désormais **Désactivé** au lieu de « Entièrement manuel ».
  - Choisir un autre mode réactive le programme dans ce mode. Changer la consigne d’un programme désactivé le réactive en « Manuel jusqu’à minuit ».
- Les cartes Flow du thermostat virtuel (« Changer le mode du thermostat », « Le mode du thermostat est / n’est pas… », jeton du déclencheur « Le mode du thermostat a changé ») connaissent aussi la valeur « Désactivé ».

## Prérequis

Homey Pro (2023 ou plus récent), Homey 12.3.0 ou plus.

Historique complet : [CHANGELOG.md](../CHANGELOG.md).
