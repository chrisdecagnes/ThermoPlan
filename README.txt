ThermoPlan controls your heating, air conditioning and fans directly, from weekly schedules, season by season. No Flows to build: a schedule targets Homey zones and devices, and ThermoPlan sets them itself.

What a schedule does:
- Heating: sets the target temperature of thermostats and radiator valves, and switches on/off heaters (plugs or relays set to "Heater") from the room temperature.
- Air conditioning: switches air conditioners and heat pumps on in "cool" mode with a target temperature and fan speed, or turns them off.
- Fans: switches fans on or off and sets their speed.

Seasons: in winter the heating schedules run, in summer the cooling and fan schedules run. The season follows configurable dates, or the rolling average of an outdoor sensor (summer above one threshold, winter below another, mid-season in between), or can be set by hand or from a Flow. A schedule can also run all year.

Room regulation: ThermoPlan can decide itself when to heat or cool from a room sensor, or from the average of the temperature sensors in the schedule's zones (sensors can be ticked or unticked by hand), with a margin around the set point.

Modes with per-schedule exceptions: Automatic, One day at home, One day away, Sleeping, Holiday, Out of season. Temporary modes switch back to Automatic at midnight.

Also: stop on open window, pause when nobody is home (every schedule, or only the schedules you choose), conflict handling when a device belongs to several schedules, last 24 hours chart and a dashboard widget.

Every heating or cooling schedule can be added as a virtual thermostat to override its temperature by hand until midnight, permanently, or to disable it.

Flow cards: apply schedules, change mode or season, enable or disable a schedule, conditions on mode, season, schedule and schedule temperature, trigger when the temperature of a schedule changes. Tokens: mode, season, next change, average outdoor temperature.

ThermoPlan is the Homey Pro (SDK 3) successor of Heating Scheduler by Markus Kling (GPL-3.0).
