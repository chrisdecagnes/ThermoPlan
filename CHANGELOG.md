# Historique des versions

Format : version — description (français). Le fichier `.homeychangelog.json` contient les textes du store en fr/en/nl/de.

## 3.1.2

Corrections demandées par la certification Homey (refus de la 2.16.1). Aucun changement de fonctionnement.

- **Descriptions du store** (`README.txt`, `README.fr.txt`, `README.nl.txt`, `README.de.txt`) : deux paragraphes en texte simple, sans liste, sans cartes Flow ni jetons, sans ligne de crédit (Markus Kling reste dans `contributors` d’`app.json` et dans `README.md`).
- **Cartes Flow** (titres sans parenthèses, explications dans le champ Hint, 4 langues) : déclencheurs « Le mode absence a commencé » / « Le mode absence est terminé », condition « Le mode absence est / n’est pas actif », action « Régler le mode absence sur [[state]] » ; condition « Le mode est / n’est pas » corrigée en anglais (`The mode !{{is|is not}}...`). Identifiants des cartes inchangés : les Flows existants continuent de fonctionner.
- **Images** générées par `scripts/store-images.py` (rsvg-convert) : image de l’app (maison en coupe, pièce chauffée en hiver et pièce rafraîchie en été), image du thermostat virtuel sur fond transparent et icône vue de trois quarts depuis la droite, aperçus du widget en formes seules sans texte, fonds transparents, versions claire et sombre.
- `package.json` : `engines.node` passé à `>=22` (homey-api 3.21.x exige Node 22).

## 3.1.1

- **Invitation à installer UserPlan et SeasonPlan** : carte « 💡 Allez plus loin avec deux applications gratuites » dans l’Aperçu tant que l’une des deux manque (aucun habitant UserPlan / aucun appareil Saison), avec un bouton « Installer » qui ouvre la page de l’app sur le store (`https://homey.app/a/<id>`, `Homey.openURL`) et « Ne plus afficher » (mémorisé sur l’appareil, `tp.companionsHint`). Les mêmes boutons apparaissent dans Réglages › SeasonPlan et UserPlan. ThermoPlan fonctionne sans elles (options ignorées, repli sur les dates). Textes : `settings.companions.*`.

## 3.1.0

Intégration des applications compagnons UserPlan et SeasonPlan (`lib/companions.js`).

- **Habitants (UserPlan)** — nouvelle carte « 👥 Habitants (UserPlan) » dans l’éditeur (`plan.occupants = { enabled, users, state, match, value }`) : les plages ne s’appliquent que si tout le monde / certains habitants (« au moins un » ou « tous ») sont en télétravail, présents, absents, endormis, réveillés ou en congés ; sinon la valeur choisie (consigne, arrêt, vitesse). Priorité : après l’absence, le mode manuel, la saison et les exceptions de mode ; avant les plages. Sans UserPlan (ou habitants introuvables) l’option est ignorée. Les états UserPlan sont suivis en direct (`userplan_*`) : un changement relance le calcul aussitôt. Journal : raison « habitants (UserPlan) ». Pas de démarrage anticipé ni de « pièce vide » pendant que la condition n’est pas remplie.
- **Saison « SeasonPlan »** (réglage de saison et carte Flow « Changer la saison ») : hiver → chauffage, été ou canicule → climatisation / ventilation, printemps et automne → mi-saison ou chauffage (Réglages › SeasonPlan et UserPlan, `seasonplan_mid`). Sans SeasonPlan, repli sur les dates.
- **Canicule** (`plan.heat = 'only' | 'never'`, climatisation et ventilation) dans « Période de validité » : seulement / jamais pendant une canicule annoncée par SeasonPlan, même pour un programme « toute l’année ». Journal « 🔥 canicule annoncée / fin de la canicule ».
- Aperçu, cartes, widget et état de l’éditeur : « 👥 Habitants : condition non remplie », « 🔥 Hors canicule / Canicule : programme suspendu », saison SeasonPlan à côté de la saison.
- Réglages : nouvelle carte « SeasonPlan et UserPlan » (choix du printemps / automne, saison SeasonPlan et habitants trouvés).
- **Correctif** : l’option « Clim d’abord, radiateurs en renfort » utilisait les mêmes identifiants que « Personne à la maison » (`pr-enabled`, `pr-body`) : son interrupteur ne marchait pas et activer « Personne à la maison » l’activait aussi. Identifiants renommés (`pi-enabled`, `pi-body`).

Tests : `test/v31.test.js` (5 tests). Banc d’essai : habitants Christophe et Corinne, appareil Saison, programme « Bureau télétravail », ventilation « seulement en canicule ».

## 3.0.1

- **Filtre et tri des programmes** (onglets Aperçu et Programmes, comme dans Global Scheduler) : liste « 🔎 Tous les programmes · n » avec un groupe Type (🔥 Chauffage, ❄️ Climatisation, 🌀 Ventilation, avec le nombre de programmes) et un groupe Appareil (appareils choisis + appareils compatibles des zones cochées), bouton ✕ pour retirer le filtre ; tri « Type puis nom » (ordre d’avant), « Ordre de création », « Nom (A → Z) », « Appareil », « Actifs d’abord ». Le choix est commun aux deux onglets et mémorisé sur l’appareil (localStorage `tp.filter` / `tp.sort`). Textes : `settings.filter.*`.

## 3.0.0

Trois nouvelles options dans la carte « ⚡ Confort » et la consommation par programme.

- **Clim d’abord, radiateurs en renfort** (programmes de chauffage qui ont au moins un climatiseur / PAC et un autre appareil ; `plan.priority = { outdoor, backup }`) : à `outdoor` °C ou plus dehors (5 °C par défaut), les climatiseurs chauffent seuls et les autres appareils restent en attente (arrêt, ou 7 °C pour une tête thermostatique sans arrêt) ; ils viennent en renfort quand la pièce est à `backup` °C ou plus sous la consigne (1,5 °C par défaut) et jusqu’à ce qu’elle l’atteigne. En dessous du seuil, ou sans mesure extérieure, tout le monde chauffe. Mesure extérieure : sonde extérieure de l’app, sinon sonde extérieure d’un climatiseur (`measure_temperature.outdoorTemperature` des Daikin). Journal : « ⚖️ la clim chauffe seule / radiateurs en renfort / clim et radiateurs chauffent » ; raison « en attente : la clim chauffe seule » sur les consignes des radiateurs.
- **Réduire quand la pièce est vide** (chauffage et climatisation ; `plan.vacancy = { delay, reduction, sensors? }`) : détecteurs `alarm_presence` (ou `alarm_motion`) des zones du programme, ou choisis ; aucune présence depuis `delay` minutes (15 à 120, 30 par défaut), comptées au plus tôt depuis le début de la plage en cours → consigne baissée (chauffage) ou montée (climatisation) de `reduction` °C (2 °C par défaut). Retour immédiat à la première détection (passage déclenché par l’événement du détecteur). Sans effet pendant un démarrage anticipé, une absence, une exception de mode ou sans détecteur. Journal « 🚪 pièce vide / de nouveau quelqu’un ».
- **Consommation par programme** (`lib/energy.js`) : compteurs `meter_power` des appareils pilotés suivis en direct, hausses cumulées par jour (fuseau de Homey ; baisse = remise à zéro ignorée), 31 jours conservés (réglage `energy`). Ligne « ⚡ 2,4 kWh auj. · 15 kWh / 7 j · 61 kWh / 31 j » sur les cartes de l’Aperçu et dans l’éditeur. Un appareil partagé par plusieurs programmes compte dans chacun ; les appareils sans compteur (radiateurs on/off…) ne comptent pas.
- **Ajouter des programmes** : nouveau bouton « Ajouter » dans Sauvegarde et restauration — les programmes collés sont ajoutés (nouveaux identifiants, « (2) » si le nom existe déjà) sans toucher aux existants. Route `POST /plans/import`.
- Correctif : les boutons-pastilles longs (« Respecter jusqu’à la plage suivante ») passent à la ligne au lieu d’être coupés sur les écrans étroits.

Tests : `test/v3.test.js` (8 tests). Banc d’essai : détecteur de présence au salon, compteur sur la clim, option « pièce vide » sur le programme Salon.

## 2.17.0

Nouvelle carte **« ⚡ Confort »** dans l’éditeur des programmes de chauffage et de climatisation (`lib/comfort.js`).

- **Démarrage anticipé** (option par programme, 30 à 180 min au plus tôt) : ThermoPlan apprend la vitesse à laquelle la pièce chauffe (ou se refroidit) — un épisode commence quand la pièce est à 0,5 °C ou plus de la consigne demandée, se termine quand elle l’atteint (épisodes valides : ≥ 10 min et ≥ 0,5 °C ; moyenne glissante α = 0,3 ; réglage `preheat_rates`). Quand la plage suivante demande plus chaud (plus frais en climatisation) et que le temps nécessaire, avec 15 % de marge, dépasse le temps restant, la consigne de la plage suivante est envoyée tout de suite et tient jusqu’au début de la plage. Rien tant qu’aucune vitesse n’est apprise ; seulement pour une plage du programme hebdomadaire (pas pendant une absence, une exception de mode ou un thermostat en manuel). Statut « démarrage anticipé : 21° à 06:00 » dans l’éditeur, entrées « ⏰ » et « 📈 vitesse apprise » au journal.
- **Mode puissant** (option par programme, seuil 1 à 5 °C, 2 °C par défaut) : capacité powerful / boost / turbo des climatiseurs (Daikin `fan_mode.powerful`, énumération on/off ou booléen) activée quand la pièce est au seuil ou plus loin de la consigne, coupée à la moitié du seuil, état conservé entre les deux ; coupée en attente de régulation. Proposé seulement si un climatiseur du programme a cette capacité.
- **Clim éteinte ou changée à la main** (option par programme) : « La rallumer » (comportement de la 2.16.3) ou « Respecter jusqu’à la plage suivante » : l’appareil n’est plus touché jusqu’au prochain changement d’un des programmes concernés (« Revenir au programme » et « Appliquer maintenant » reprennent tout de suite). Statut dans l’éditeur, entrées « laissé tel quel » / « ThermoPlan reprend la main » au journal.
- **Sondes muettes** (réglage global, onglet Réglages : jamais, 2, 3 — par défaut —, 6, 12 ou 24 h) : une sonde de pièce sans nouvelle mesure depuis cette durée est écartée de la moyenne des zones (ou, sonde unique, le programme s’applique sans régulation par la pièce). Date de dernière mesure : `lastUpdated` de Homey et mesures reçues en direct. Signalée dans l’éditeur (« muette depuis 5 h ») et au journal (« 📵 sonde muette » / « 📶 de nouveau active », dans les alertes).

Tests : `test/comfort.test.js` (11 tests). Banc d’essai : clim Daikin avec mode puissant et programme « Salon » avec les trois options.

## 2.16.3

**Correction — climatiseurs éteints derrière ThermoPlan.** Un climatiseur éteint (ou changé de mode) en dehors de ThermoPlan — Flow, télécommande, autre application — restait éteint jusqu’au prochain changement de plage ou de régulation, même si son programme demandait du chauffage ou du froid. Cas constaté : d’anciens Flows d’été coupaient la clim dès que la sonde du salon changeait (« extérieur plus froid que l’intérieur », toujours vrai en hiver), quelques minutes après chaque démarrage par ThermoPlan. ThermoPlan suit maintenant en temps réel la marche/arrêt et le mode des climatiseurs qu’il pilote : si l’un d’eux s’écarte de ce que ThermoPlan a envoyé, les programmes concernés sont réappliqués au bout de 30 s. La valeur lue pour ces capacités est celle de l’appareil en direct, et non plus la copie de l’API qui pouvait être périmée.

**Garde-fou et notification.** Au plus 4 remises en état par heure et par appareil ; au-delà, ThermoPlan laisse faire jusqu’au prochain changement et envoie une notification (une par heure et par appareil) qui cite les Flows en cause s’il en connaît. Nouvelle option « Appareil changé hors ThermoPlan, Flow en conflit » dans les notifications (activée par défaut).

**Flows en conflit.** ThermoPlan lit les Flows actifs, standard et avancés, et repère les cartes d’action qui pilotent un appareil d’un programme actif (au démarrage, à chaque modification d’un Flow ou d’un programme, et toutes les heures). Liste dans l’onglet Réglages (Flow, appareils, programmes, actions : éteindre, régler la consigne…) avec un bouton « Vérifier », bandeau d’alerte dans l’Aperçu, notification quand un nouveau Flow en conflit apparaît (pas au démarrage de l’app). Nouveau `lib/flows.js`.

**Journal d’activité.** Nouvel onglet « Journal » : consignes envoyées (avec la raison : régulation, attente, fenêtre, absence, mode, hors saison), échecs, changements faits hors ThermoPlan (avec les Flows possibles), garde-fou, changements d’état de la régulation, mode, saison, absence, fenêtres, Flows en conflit. Filtre par appareil, par programme ou « Alertes seulement » ; bouton « Vider ». 300 dernières entrées, enregistrées dans le réglage `journal` (écriture groupée toutes les 60 s). Nouveau `lib/journal.js`, routes API `GET /journal`, `DELETE /journal`, `GET /flows`.

Tests : `test/external.test.js`, `test/flows-journal.test.js` ; banc d’essai : Flow de démonstration en conflit et capture de l’onglet Journal (`bench/check.js`).

## 2.16.2

Correction : la tuile du thermostat virtuel n’était pas grisée quand son programme était désactivé (contrairement aux autres appareils éteints). L’appareil a maintenant une capacité marche/arrêt « Programme actif », synchronisée avec l’interrupteur Actif du programme et le mode « Désactivé » : tuile grisée si le programme est désactivé, et un appui sur la tuile active ou désactive le programme (réactivé en « Programme (automatique) »). Ajoutée automatiquement aux thermostats virtuels existants au démarrage de l’app.

## 2.16.1

Nouvelle soumission au Homey App Store après le refus de certification (rapprochement avec Heating Controller) : descriptions du store en 4 langues réécrites pour montrer ce qui distingue ThermoPlan (pilotage direct, sans Flow, du chauffage, de la climatisation et de la ventilation ; saisons ; régulation par la pièce), section « ThermoPlan et Heating Controller » dans le README, `docs/RESOUMISSION-HOMEY.md` (justification et message à l’auteur de Heating Controller). Remarques de certification appliquées : infobulles « Enregistrer » / « Supprimer » et libellé « Nom » de l’éditeur traduits (fr, en, nl, de), messages d’erreur (programme ou valeur invalide, mode ou saison inconnus, appareil indisponible) dans la langue de Homey, `.homeyignore` complété (scripts d’installation *.bat / *.ps1, INSTALLER*, LISEZMOI*, archives, journaux). Aucun changement de fonctionnement.

## 2.16.0

Radiateurs pilotés par un module on/off (prise ou relais dont l’appareil branché est « Radiateur » dans Homey) : ils sont maintenant proposés dans les programmes de chauffage (mention « radiateur on/off »). N’ayant pas de consigne, ThermoPlan les allume sous « consigne − marge » et les éteint au-dessus de « consigne + marge », d’après la sonde de la pièce choisie ou, à défaut, la moyenne des sondes des zones du programme. Consigne ≤ 7 °C (hors-gel, fenêtre ouverte) ou aucune mesure : éteints. L’éditeur indique la moyenne utilisée, ou prévient s’il n’y a aucune sonde.

## 2.15.0

Sonde de la pièce : nouveau choix « 📍 Moyenne des sondes des zones du programme ». ThermoPlan calcule la moyenne des sondes de température des zones cochées (et des zones des appareils choisis un par un) et décide lui-même de chauffer ou de mettre en attente (régulation avec marge, activée par défaut pour ce choix). Les sondes intégrées aux appareils pilotés (radiateurs, têtes, clims) ne servent que s’il n’y a aucune autre sonde ; les sous-capacités comme la température extérieure d’une clim sont ignorées. L’éditeur affiche la moyenne actuelle et la liste des sondes, à cocher ou décocher à la main (bouton « Choix automatique » pour revenir à la sélection automatique). Libellé « Aucune » clarifié : chaque appareil régule avec sa propre sonde.

## 2.14.1

Thermostat virtuel : nouveau choix « Désactivé » sur la carte de l’appareil (et dans les cartes Flow « Changer le mode du thermostat » / « Le mode du thermostat est… »). Un programme désactivé affiche maintenant « Désactivé » au lieu de « Entièrement manuel ». Choisir un autre mode le réactive ; changer la consigne d’un programme désactivé le réactive en « Manuel jusqu’à minuit ».

## 2.14.0

Nouvelle option par programme (carte « 🏠 Personne à la maison » de l’éditeur) : arrêter ce programme dès que personne n’est à la maison, tout de suite ou après son propre délai, même si la pause générale est désactivée. Chauffage arrêté (hors-gel 7 °C pour les têtes), climatisation et ventilation arrêtées. Au retour de quelqu’un : reprendre le programme, ou le laisser désactivé (notification).

## 2.13.0

Nouvelles cartes Flow sur la température d’un programme (sonde de la pièce si elle est choisie, sinon moyenne de ses appareils) : déclencheur « La température de … a changé » (jetons température, précédente, programme) et condition « La température de … est / n’est pas au-dessus de … °C ».

## 2.12.1

Widget : correction d’un widget pouvant rester vide sur certaines versions de Homey (ajustement de la hauteur). Les initiales des jours des plages suivent la langue de Homey.

## 2.12.0

Traductions néerlandaise et allemande (page de réglages, widget, cartes Flow, description du store). Virgule décimale en français, néerlandais et allemand.

## 2.11.0

Widget du tableau de bord : chaque programme affiche maintenant un mini-graphique « Dernières 24 heures » (température mesurée, consigne, extérieur), désactivable dans les réglages du widget.

## 2.10.0

Aperçu : nouveau graphique « Dernières 24 heures » par programme avec la température mesurée, la consigne et la température extérieure (un point toutes les 10 minutes).

## 2.9.0

Ventilation selon la température de la pièce : un programme de ventilation peut utiliser une sonde pour ne tourner qu'au-dessus d'un seuil choisi (avec marge). Nouveau déclencheur Flow « La température extérieure moyenne a changé ».

## 2.8.1

Fenêtre ouverte : choix entre couper tout le programme quand une porte ou une fenêtre est ouverte dans l'une de ses zones, ou seulement les appareils de la pièce concernée.

## 2.8.0

Personne à la maison : toutes les programmations se mettent en pause quand tous les utilisateurs Homey sont absents (après un délai choisi) et reprennent au retour. Chauffage arrêté ou réduit, clim et ventilation arrêtées. Cartes Flow pour forcer ou suivre la présence.

## 2.7.0

Programmes de ventilation : boutons de vitesse (Arrêt, 1…N, Auto, Silence) lus sur le ventilateur, ou curseur en % pour les ventilateurs à variateur.

## 2.6.0

Ventilation de la clim par plage horaire : inchangée, Auto, Silence ou un niveau fixe (1 à 5 sur les Daikin), appliquée avec la température.

## 2.5.0

Sonde de la pièce par programme : affichage de la vraie température de la pièce, ou régulation par ThermoPlan (chauffage / climatisation en marche ou en attente autour de la consigne, avec une marge réglable).

## 2.4.1

Les interrupteurs et les libellés s'affichent maintenant correctement sur Homey.

## 2.4.0

Fenêtre ouverte : le chauffage ou la climatisation s'arrête quand une fenêtre de la zone reste ouverte plus longtemps que le délai choisi (capteurs de la zone de l'appareil ou capteurs choisis), puis reprend son programme à la fermeture. Notification au choix.

## 2.3.1

Page de réglages revue : l'apparence ne change plus une fois sur Homey (styles isolés), nouvel aperçu avec boutons de mode et de saison et cartes de programmes montrant les plages du jour, style homogène sur tous les onglets.

## 2.3.0

Nouveau widget de tableau de bord : mode et saison en un coup d'œil, chaque programme avec sa valeur actuelle, ses plages du jour, un interrupteur et les boutons Tester / Revenir au programme. Nécessite un Homey Pro (2023) en version 12.3 ou plus.

## 2.2.0

Nouvel éditeur de programme : graphique de la semaine, plages horaires avec boutons de jours (Lun–Ven, week-end, tous les jours), valeur hors plages, boutons +/− pour la température, boutons Tester pour essayer un programme tout de suite, période de validité. Les programmes existants sont convertis automatiquement.

## 2.1.0

Saison selon la température extérieure (toute sonde, y compris la température extérieure remontée par un climatiseur), avec seuils été / mi-saison / hiver. Les climatiseurs aux noms de modes propres à la marque (ex. Daikin « cooling » / « heating ») passent maintenant dans le bon mode. Nouveau jeton Flow : température extérieure moyenne.

## 2.0.0

Réécriture complète pour le SDK 3 de Homey : programmes de climatisation et de ventilation, saisons été/hiver, traduction française.
