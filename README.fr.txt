ThermoPlan pilote directement votre chauffage, votre climatisation et vos ventilateurs, à partir de programmes hebdomadaires, au fil des saisons. Aucun Flow à créer : un programme vise des zones et des appareils Homey, et ThermoPlan les règle lui-même.

Ce que fait un programme :
- Chauffage : règle la consigne des thermostats et têtes thermostatiques, et allume ou éteint les radiateurs on/off (prises ou relais déclarés « Radiateur ») d'après la température de la pièce.
- Climatisation : allume les climatiseurs et pompes à chaleur en mode « froid » avec une consigne et une vitesse de ventilation, ou les éteint.
- Ventilation : allume ou éteint les ventilateurs et règle leur vitesse.

Saisons : en hiver les programmes de chauffage s'exécutent, en été ceux de climatisation et de ventilation. La saison suit des dates configurables, ou la moyenne glissante d'une sonde extérieure (été au-dessus d'un seuil, hiver en dessous d'un autre, mi-saison entre les deux), ou se règle à la main ou par un Flow. Un programme peut aussi tourner toute l'année.

Régulation par pièce : ThermoPlan peut décider lui-même de chauffer ou de refroidir d'après une sonde de la pièce, ou d'après la moyenne des sondes de température des zones du programme (sondes à cocher ou décocher à la main), avec une marge autour de la consigne.

Modes avec exceptions par programme : Automatique, Journée à la maison, Journée d'absence, Nuit, Vacances, Hors saison. Les modes temporaires reviennent en Automatique à minuit.

Aussi : arrêt sur fenêtre ouverte, pause quand personne n'est à la maison (tous les programmes, ou seulement ceux que vous choisissez), gestion des conflits quand un appareil appartient à plusieurs programmes, graphique des dernières 24 heures et widget de tableau de bord.

Chaque programme de chauffage ou de climatisation peut être ajouté comme thermostat virtuel pour forcer sa température jusqu'à minuit ou en permanence, ou pour le désactiver.

Cartes Flow : appliquer les programmes, changer de mode ou de saison, activer ou désactiver un programme, conditions sur le mode, la saison, les programmes et leur température, déclencheur quand la température d'un programme change. Jetons : mode, saison, prochain changement, température extérieure moyenne.

ThermoPlan est le successeur pour Homey Pro (SDK 3) de Heating Scheduler de Markus Kling (GPL-3.0).
