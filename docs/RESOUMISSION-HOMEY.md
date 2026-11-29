# Nouvelle soumission au Homey App Store (après le refus de certification)

## Ce qu'Athom a demandé

Lors du dernier refus, Athom a estimé que ThermoPlan ressemble à **Heating Controller** de Bjørnar Almli (`no.almli.heatingcontroller`) et souhaite une seule app par concept. Deux possibilités sont proposées :

1. contacter Bjørnar Almli pour intégrer les fonctions de ThermoPlan (climatisation, ventilation, saisons selon les dates ou la température extérieure) dans Heating Controller ;
2. ou, si la collaboration n'aboutit pas ou si une app séparée est vraiment nécessaire, **resoumettre en expliquant pourquoi**.

## Démarche retenue

1. **Écrire d'abord à Bjørnar Almli** (texte en anglais au § « Message à Bjørnar Almli »), par le forum Homey Community (message privé) ou par l'adresse de support indiquée sur la page de l'app. Garder une trace de l'envoi et de la réponse (ou de l'absence de réponse après 2 à 3 semaines).
2. **Resoumettre ThermoPlan 2.16.1** avec la justification ci-dessous dans le champ de commentaire de la soumission (Homey Developer Tools → ThermoPlan → version → « Submit for certification » / message à l'équipe), en précisant la réponse de Bjørnar.
3. Si Athom maintient son refus, proposer la publication sous un autre angle (voir « Plan B »).

## Pourquoi ThermoPlan est une app différente (arguments)

| | Heating Controller | ThermoPlan |
|---|---|---|
| Principe | Un appareil virtuel par planning qui bascule entre **Confort** et **ECO** ; l'utilisateur crée lui-même deux Flows qui contiennent les températures et les modes | Programmes qui **pilotent directement** les thermostats, têtes, climatiseurs, ventilateurs et radiateurs on/off des zones choisies, sans Flow |
| Appareils | Thermostats et prises de chauffage (via les Flows de l'utilisateur) | Thermostats, têtes thermostatiques, **climatiseurs / PAC** (mode froid/chaud, ventilation de la clim), **ventilateurs** (vitesses), **radiateurs on/off** régulés par ThermoPlan |
| Saisons | — | Hiver / été / mi-saison selon des **dates** ou la **moyenne de température extérieure** ; les programmes de chauffage, de clim et de ventilation s'activent selon la saison |
| Régulation par la pièce | — | Sonde de la pièce ou **moyenne des sondes des zones**, avec marge (ThermoPlan décide de chauffer ou de refroidir) |
| Autres | Prix de l'électricité (cartes Flow), jours fériés, Confort/ECO, maison/absent | Fenêtre ouverte, absence (globale ou par programme), modes (journée à la maison, nuit, vacances…), thermostat virtuel par programme, graphique 24 h, widget, éditeur de plages horaires |
| Origine | — | Réécriture SDK 3 de **Homey Heating Scheduler** de Markus Kling (`mskg/homey-heating`, GPL-3.0), app SDK 2 qui ne peut plus être publiée |

Les deux apps reposent sur deux architectures différentes : Heating Controller fournit un **signal de planning** (Confort/ECO, prix) que l'utilisateur traduit en actions par des Flows ; ThermoPlan est un **ordonnanceur qui commande les appareils lui-même** (via l'API Web Homey), avec résolution des conflits entre programmes, saisons et régulation. Intégrer ThermoPlan dans Heating Controller reviendrait à remplacer son modèle (appareils Confort/ECO + Flows) par un autre, ce qui casserait les installations existantes de ses utilisateurs.

## Texte à coller dans la soumission (anglais)

> Thank you for the review and for pointing us to Heating Controller.
>
> I contacted Bjørnar Almli on [date] to discuss a possible integration. [His answer / I have not received an answer so far.]
>
> I believe a separate app is still justified, because the two apps follow different concepts:
>
> - **Heating Controller** provides schedule *signals*: each device switches between Comfort and ECO (plus price, holiday, home/away and night states), and the user builds the Flows that set the actual temperatures. It focuses on heating and electricity prices.
> - **ThermoPlan** is a *direct device scheduler*: a schedule targets Homey zones and devices and ThermoPlan sets thermostats, radiator valves, air conditioners (cool/heat mode, AC fan speed), fans (speed) and on/off heaters itself, without any Flow. It resolves conflicts between schedules, switches heating vs. cooling/fan schedules by **season** (dates or rolling outdoor temperature), can **regulate from a room sensor or the average of the zone sensors**, stops on open windows and when nobody is home, and offers a virtual thermostat per schedule, a 24 h chart and a dashboard widget.
>
> Merging ThermoPlan into Heating Controller would mean replacing its Comfort/ECO + Flows model by a different one, which would break existing setups of its users. ThermoPlan is also the SDK 3 successor of Markus Kling's "Heating Scheduler" (mskg/homey-heating, GPL-3.0), whose SDK 2 version can no longer be published, so its former users have no replacement today.
>
> To make the difference clear for users, the store description now starts with what ThermoPlan does that Heating Controller does not (direct control of heating, air conditioning and fans, seasons). I'm happy to discuss this further.

## Message à Bjørnar Almli (anglais)

> **Subject:** ThermoPlan / Heating Controller – possible collaboration
>
> Hi Bjørnar,
>
> I'm Christophe, the author of ThermoPlan, a Homey Pro app that schedules heating, air conditioning and fans (SDK 3 rewrite of Markus Kling's Heating Scheduler). Athom reviewed it and suggested that we talk, because both apps deal with heating schedules.
>
> ThermoPlan works differently from Heating Controller: its schedules control thermostats, air conditioners, fans and on/off heaters directly (no Flows), switch between heating and cooling by season (dates or outdoor temperature), and can regulate from room sensors. Heating Controller, as I understand it, provides Comfort/ECO, price and holiday signals that users turn into actions with Flows.
>
> Would you be interested in integrating some of these features (air conditioning and fan schedules, seasons) into Heating Controller, or do you think it's better to keep two apps with clearly different descriptions? Either answer is fine with me — Athom just asked us to check with each other before resubmitting.
>
> The source code is on GitHub: https://github.com/chrisdecagnes/ThermoPlan
>
> Best regards,
> Christophe

*Traduction pour vous :* « Bonjour Bjørnar, je suis l'auteur de ThermoPlan, une app Homey Pro qui programme le chauffage, la climatisation et la ventilation (réécriture SDK 3 de Heating Scheduler de Markus Kling). Athom l'a examinée et nous a suggéré d'échanger, car nos deux apps traitent de plannings de chauffage. ThermoPlan fonctionne différemment : ses programmes pilotent directement thermostats, clims, ventilateurs et radiateurs on/off (sans Flow), passent du chauffage à la clim selon la saison (dates ou température extérieure) et peuvent réguler d'après des sondes de pièce. Heating Controller fournit plutôt des signaux Confort/ECO, prix et jours fériés que l'utilisateur transforme en actions avec des Flows. Seriez-vous intéressé par l'intégration de certaines de ces fonctions, ou pensez-vous préférable de garder deux apps aux descriptions bien distinctes ? Les deux réponses me conviennent — Athom nous a simplement demandé d'en parler avant une nouvelle soumission. »

## Plan B (si Athom maintient son refus)

- Publier ThermoPlan en dehors du store public : la version **Test** (installable par lien depuis Homey Developer Tools) reste disponible, et le code est sur GitHub (`homey app install`).
- Ou proposer à Bjørnar une contribution par *pull request* limitée (par exemple une option « appliquer directement aux appareils » ou la gestion des saisons), si son code est ouvert.

## Changements faits dans 2.16.1 pour cette soumission

- Descriptions du store (`README.txt`, `README.fr.txt`, `README.nl.txt`, `README.de.txt`) : première phrase réécrite pour montrer ce qui distingue ThermoPlan (pilotage direct, sans Flow, du chauffage, de la climatisation et de la ventilation ; saisons ; régulation par la pièce).
- `README.md` : section « ThermoPlan et Heating Controller ».
- Remarques déjà formulées par Athom sur un autre projet, vérifiées et appliquées : page de réglages entièrement traduite et affichée dans la langue de l'utilisateur (infobulles et messages d'erreur compris) ; `.homeyignore` excluant les fichiers d'installation depuis un ordinateur (`*.bat`, `*.ps1`, `INSTALLER*`, `LISEZMOI*`…).
- Aucun changement de fonctionnement par rapport à 2.16.0.
