# ThermoPlan 2.13.0

## Nouveautés

- **Déclencheur Flow « La température de [programme] a changé »** : jetons *Température*, *Température précédente* et *Programme*. Vérifié chaque minute, au dixième de degré ; rien à la première mesure ni quand la mesure disparaît.
- **Condition Flow « La température de [programme] est / n'est pas au-dessus de x °C »** (−20 à 50 °C, pas de 0,5). « n'est pas » = en dessous ou égale.
- La température utilisée est celle affichée sur les cartes de l'Aperçu : la sonde de la pièce du programme si elle est choisie, sinon la moyenne des appareils du programme.
- Cartes traduites en français, anglais, néerlandais et allemand.

Exemple : « Quand la température de *Bureau (clim)* a changé — et qu'elle est au-dessus de 27 °C — envoyer une notification ».

## Prérequis

Homey Pro (2023 ou plus récent), Homey 12.3.0 ou plus.

Historique complet : [CHANGELOG.md](../CHANGELOG.md).
