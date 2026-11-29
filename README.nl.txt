ThermoPlan stuurt je verwarming, airconditioning en ventilatoren rechtstreeks aan, op basis van weekschema's, seizoen na seizoen. Geen Flows nodig: een schema richt zich op Homey-zones en -apparaten, en ThermoPlan stelt ze zelf in.

Wat een schema doet:
- Verwarming: stelt de doeltemperatuur van thermostaten en radiatorkranen in, en zet aan/uit-radiatoren (stekkers of relais ingesteld als "Verwarming") aan of uit op basis van de kamertemperatuur.
- Airconditioning: zet airco's en warmtepompen aan in de stand "koelen" met een doeltemperatuur en ventilatorsnelheid, of zet ze uit.
- Ventilatie: zet ventilatoren aan of uit en stelt hun snelheid in.

Seizoenen: in de winter lopen de verwarmingsschema's, in de zomer de koel- en ventilatieschema's. Het seizoen volgt instelbare datums, of het voortschrijdend gemiddelde van een buitensensor (zomer boven een drempel, winter onder een andere, tussenseizoen daartussen), of wordt met de hand of via een Flow ingesteld. Een schema kan ook het hele jaar lopen.

Regeling per kamer: ThermoPlan kan zelf beslissen wanneer er verwarmd of gekoeld wordt op basis van een kamersensor, of het gemiddelde van de temperatuursensoren in de zones van het schema (sensoren met de hand aan of uit te vinken), met een marge rond de doeltemperatuur.

Modi met uitzonderingen per schema: Automatisch, Een dag thuis, Een dag van huis, Nacht, Vakantie, Buiten seizoen. Tijdelijke modi gaan om middernacht terug naar Automatisch.

Ook: stoppen bij een open raam, pauze als niemand thuis is (alle schema's, of alleen de schema's die je kiest), afhandeling van conflicten als een apparaat bij meerdere schema's hoort, grafiek van de afgelopen 24 uur en een dashboardwidget.

Elk verwarmings- of koelschema kan worden toegevoegd als virtuele thermostaat om de temperatuur tot middernacht of permanent met de hand te forceren, of om het uit te schakelen.

Flow-kaarten: schema's toepassen, modus of seizoen wijzigen, een schema in- of uitschakelen, voorwaarden op modus, seizoen, schema en schematemperatuur, trigger wanneer de temperatuur van een schema verandert. Tokens: modus, seizoen, volgende wijziging, gemiddelde buitentemperatuur.

ThermoPlan is de opvolger voor Homey Pro (SDK 3) van Heating Scheduler van Markus Kling (GPL-3.0).
