ThermoPlan steuert deine Heizung, Klimaanlage und Ventilatoren direkt, anhand von Wochenplänen, Jahreszeit für Jahreszeit. Keine Flows nötig: Ein Zeitplan richtet sich an Homey-Zonen und -Geräte, und ThermoPlan stellt sie selbst ein.

Was ein Zeitplan macht:
- Heizung: setzt die Solltemperatur von Thermostaten und Heizkörperventilen und schaltet Ein/Aus-Heizkörper (Stecker oder Relais, als „Heizung“ eingestellt) anhand der Raumtemperatur ein oder aus.
- Klimaanlage: schaltet Klimaanlagen und Wärmepumpen im Modus „Kühlen“ mit Solltemperatur und Lüftergeschwindigkeit ein oder schaltet sie aus.
- Ventilatoren: schaltet Ventilatoren ein oder aus und stellt ihre Geschwindigkeit ein.

Jahreszeiten: Im Winter laufen die Heizzeitpläne, im Sommer die Kühl- und Lüftungszeitpläne. Die Jahreszeit folgt einstellbaren Daten oder dem gleitenden Durchschnitt eines Außensensors (Sommer über einer Schwelle, Winter unter einer anderen, Übergangszeit dazwischen), oder wird von Hand bzw. per Flow eingestellt. Ein Zeitplan kann auch ganzjährig laufen.

Raumregelung: ThermoPlan kann selbst entscheiden, wann geheizt oder gekühlt wird, anhand eines Raumsensors oder des Durchschnitts der Temperatursensoren in den Zonen des Zeitplans (Sensoren von Hand an- oder abwählbar), mit einer Spanne um die Solltemperatur.

Modi mit Ausnahmen pro Zeitplan: Automatisch, Ein Tag zu Hause, Ein Tag außer Haus, Nacht, Urlaub, Außerhalb der Saison. Temporäre Modi kehren um Mitternacht zu Automatisch zurück.

Außerdem: Stopp bei offenem Fenster, Pause, wenn niemand zu Hause ist (alle Zeitpläne oder nur die gewählten), Konfliktbehandlung, wenn ein Gerät zu mehreren Zeitplänen gehört, Diagramm der letzten 24 Stunden und ein Dashboard-Widget.

Jeder Heiz- oder Kühlzeitplan kann als virtueller Thermostat hinzugefügt werden, um seine Temperatur bis Mitternacht oder dauerhaft von Hand vorzugeben oder ihn zu deaktivieren.

Flow-Karten: Zeitpläne anwenden, Modus oder Jahreszeit ändern, einen Zeitplan aktivieren oder deaktivieren, Bedingungen zu Modus, Jahreszeit, Zeitplan und Zeitplantemperatur, Auslöser, wenn sich die Temperatur eines Zeitplans ändert. Tokens: Modus, Jahreszeit, nächste Änderung, durchschnittliche Außentemperatur.

ThermoPlan ist der Nachfolger für Homey Pro (SDK 3) von Heating Scheduler von Markus Kling (GPL-3.0).
