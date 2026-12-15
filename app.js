'use strict';

const Homey = require('homey');
const { HomeyAPI } = require('homey-api');
const { PlanRepository, normalizePlan } = require('./lib/repository');
const { DeviceManager } = require('./lib/devices');
const { Controller } = require('./lib/controller');
const { PresenceWatcher } = require('./lib/presence');
const { FlowWatcher } = require('./lib/flows');
const { Journal } = require('./lib/journal');
const { Mode, SeasonSetting, ThermostatMode } = require('./lib/model');
const Slots = require('./settings/slots');

/**
 * ThermoPlan : planificateur chauffage, climatisation et ventilation pour Homey (SDK 3).
 * Réécriture de « Homey Heating Scheduler » (M. Kling, GPL-3.0)
 * avec gestion de la climatisation et des ventilateurs.
 */
class ThermoPlanApp extends Homey.App {

  async onInit() {
    this.log(`Démarrage v${this.homey.manifest.version}`);
    // mode simulation : n'écrit rien sur les appareils (développement)
    this.dryRun = process.env.DRY_RUN === '1';

    const log = (...args) => this.log(...args);

    this.api = await HomeyAPI.createAppAPI({ homey: this.homey });
    this.repository = new PlanRepository(this.homey, log);
    this.repository.init();

    this.devices = new DeviceManager(this.homey, this.api, log);
    await this.devices.init();

    this.presence = new PresenceWatcher({ homey: this.homey, api: this.api, log });
    await this.presence.init();

    this.journal = new Journal({ homey: this.homey, log });
    this.controller = new Controller({
      homey: this.homey, repository: this.repository, devices: this.devices, log, presence: this.presence, journal: this.journal,
    });

    // Flows qui pilotent aussi les appareils de ThermoPlan (avertissement dans les réglages)
    this.flows = new FlowWatcher({
      homey: this.homey, api: this.api, log, controlled: () => this.controller.controlledDevices(),
    });
    this.controller.flows = this.flows;
    this.flows.on('change', (list, previous) => {
      this.controller.onFlowConflicts(list, previous).catch((e) => this.log('Flows', e.message));
    });
    this.repository.on('changed', () => this.flows.scanSoon());

    this.registerFlow();
    this.registerTokens();
    this.registerWidget();

    await this.controller.start();
    this.flows.init().catch((e) => this.log('Flows', e.message));
    this.log('Prêt');
  }

  async onUninit() {
    if (this.controller) this.controller.destroy();
    if (this.flows) this.flows.destroy();
    if (this.devices) this.devices.destroy();
  }

  async registerTokens() {
    try {
      this.modeToken = await this.homey.flow.createToken('heating_mode', {
        type: 'string', title: this.homey.__('tokens.mode'),
      });
      this.seasonToken = await this.homey.flow.createToken('season', {
        type: 'string', title: this.homey.__('tokens.season'),
      });
      this.nextToken = await this.homey.flow.createToken('next_change', {
        type: 'string', title: this.homey.__('tokens.next'),
      });
      this.outdoorToken = await this.homey.flow.createToken('outdoor_average', {
        type: 'number', title: this.homey.__('tokens.outdoor'),
      });
      const update = async () => {
        const s = this.controller.state();
        await this.modeToken.setValue(this.homey.__(`modes.${s.mode}`));
        await this.seasonToken.setValue(this.homey.__(`seasons.${s.season}`));
        await this.nextToken.setValue(s.nextChange ? this.formatDate(s.nextChange) : '-');
        if (s.outdoor && typeof s.outdoor.average === 'number') await this.outdoorToken.setValue(s.outdoor.average);
      };
      this.controller.on('mode', () => update().catch(this.error));
      this.controller.on('season', () => update().catch(this.error));
      this.controller.on('applied', () => update().catch(this.error));
      this.controller.on('outdoor', () => update().catch(this.error));
      await update();
    } catch (e) {
      this.error('Jetons', e);
    }
  }

  /** Widget de tableau de bord (Homey ≥ 12.3) : autocomplétion + rafraîchissement en temps réel. */
  registerWidget() {
    try {
      const widget = this.homey.dashboards.getWidget('thermoplan');
      widget.registerSettingAutocompleteListener('plan', async (query) => this.planAutocomplete(query));
    } catch (e) {
      this.log('Widget non disponible sur ce Homey', e.message);
    }
    const push = () => {
      try {
        this.homey.api.realtime('thermoplan.state', { at: Date.now() });
      } catch (e) { /* aucune page ouverte */ }
    };
    ['applied', 'mode', 'season', 'thermostat', 'window', 'plan_disabled'].forEach((ev) => this.controller.on(ev, push));
    this.repository.on('changed', push);
  }

  /** Données compactes pour le widget (un programme ou tous). */
  widgetState(planId) {
    const s = this.controller.state();
    const plans = this.repository.getAll()
      .filter((p) => !planId || p.id === planId)
      .map((p) => {
        const st = s.plans.find((x) => x.id === p.id) || {};
        const sb = Array.isArray(p.slots) ? { slots: p.slots, base: p.base } : Slots.fromSchedule(p.type, p.schedule);
        const runs = Slots.dayRuns(p.type, sb.slots, sb.base);
        const today = runs.filter((r) => r.day === s.localDay)
          .map((r) => ({ start: r.start, end: r.end, value: r.value }));
        const current = today.find((r) => r.start <= s.localMinutes && s.localMinutes < r.end);
        return {
          id: p.id,
          name: p.name,
          type: p.type,
          heat: p.heat || null,
          enabled: p.enabled,
          inSeason: st.inSeason,
          windowStopped: st.windowStopped || [],
          room: st.room || null,
          away: st.source === 'away',
          occupants: st.source === 'occupants', // 3.1.0 : condition UserPlan non remplie
          outOfHeat: !!st.outOfHeat,
          manual: p.thermostatMode === ThermostatMode.OverrideDay || p.thermostatMode === ThermostatMode.FullManual,
          action: st.action || null,
          nextChange: st.nextChange || null,
          today,
          base: sb.base,
          testValue: (current && current.value) || (sb.slots[0] && sb.slots[0].value) || null,
        };
      });
    return {
      mode: s.mode,
      season: s.season,
      seasonSetting: s.seasonSetting,
      outdoor: s.outdoor && typeof s.outdoor.average === 'number' ? s.outdoor.average : null,
      timezone: s.timezone,
      localDay: s.localDay,
      localMinutes: s.localMinutes,
      plans,
    };
  }

  apiSetPlanEnabled(id, enabled) {
    const p = this.repository.find(id);
    if (!p) throw new Error(this.homey.__('errors.plan_not_found'));
    const changes = { enabled: enabled === true };
    if (!changes.enabled) changes.thermostatMode = ThermostatMode.Automatic;
    this.repository.patch(id, changes);
    return { id, enabled: changes.enabled };
  }

  formatDate(iso) {
    try {
      return new Date(iso).toLocaleString(this.homey.i18n.getLanguage() === 'fr' ? 'fr-FR' : 'en-GB', {
        timeZone: this.homey.clock.getTimezone(), weekday: 'short', hour: '2-digit', minute: '2-digit',
      });
    } catch (e) {
      return iso;
    }
  }

  planAutocomplete(query) {
    const q = String(query || '').toLowerCase();
    return this.repository.getAll()
      .filter((p) => (p.name || '').toLowerCase().includes(q))
      .map((p) => ({
        id: p.id,
        name: p.name,
        description: this.homey.__(`types.${p.type}`),
      }));
  }

  resolvePlan(arg) {
    const plan = arg && (this.repository.find(arg.id) || this.repository.findByName(arg.name));
    if (!plan) throw new Error(this.homey.__('errors.plan_not_found'));
    return plan;
  }

  registerFlow() {
    const { flow } = this.homey;
    const c = this.controller;

    // --- Déclencheurs
    this.modeChangedTrigger = flow.getTriggerCard('mode_changed');
    this.seasonChangedTrigger = flow.getTriggerCard('season_changed');
    c.on('mode', (m) => this.modeChangedTrigger
      .trigger({ mode: this.homey.__(`modes.${m}`) }).catch(this.error));
    c.on('season', (s) => this.seasonChangedTrigger
      .trigger({ season: this.homey.__(`seasons.${s}`) }).catch(this.error));
    const outdoorAvgTrigger = flow.getTriggerCard('outdoor_average_changed');
    c.on('outdoor_average', (value, previous) => outdoorAvgTrigger
      .trigger({ average: value, previous }).catch(this.error));

    // --- Actions
    flow.getActionCard('apply_all').registerRunListener(async () => {
      await c.applyAll();
    });

    const applyPlan = flow.getActionCard('apply_plan');
    applyPlan.registerArgumentAutocompleteListener('plan', async (q) => this.planAutocomplete(q));
    applyPlan.registerRunListener(async ({ plan }) => {
      await c.applyPlan(this.resolvePlan(plan).id);
    });

    flow.getActionCard('set_mode').registerRunListener(async ({ mode }) => {
      await c.setMode(Number(mode));
    });

    flow.getActionCard('set_season').registerRunListener(async ({ season }) => {
      await c.setSeason(season);
    });

    const setPlanState = flow.getActionCard('set_plan_state');
    setPlanState.registerArgumentAutocompleteListener('plan', async (q) => this.planAutocomplete(q));
    setPlanState.registerRunListener(async ({ plan, state }) => {
      const p = this.resolvePlan(plan);
      const enabled = state === 'true';
      const changes = { enabled };
      if (!enabled) changes.thermostatMode = 0;
      this.repository.patch(p.id, changes);
    });

    // --- Conditions
    flow.getConditionCard('mode_is').registerRunListener(async ({ mode }) => Number(mode) === c.mode);
    flow.getConditionCard('season_is').registerRunListener(async ({ season }) => c.context().season === season);
    flow.getConditionCard('away_active').registerRunListener(async () => c.awayState.active === true);
    flow.getActionCard('set_away').registerRunListener(async ({ state }) => {
      await c.setAwayOverride(state);
    });
    const awayOn = flow.getTriggerCard('away_started');
    const awayOff = flow.getTriggerCard('away_ended');
    c.on('away', (active) => (active ? awayOn : awayOff).trigger().catch(this.error));
    const planEnabled = flow.getConditionCard('plan_enabled');
    planEnabled.registerArgumentAutocompleteListener('plan', async (q) => this.planAutocomplete(q));
    planEnabled.registerRunListener(async ({ plan }) => this.resolvePlan(plan).enabled === true);

    // --- Température d'un programme (sonde de la pièce ou moyenne de ses appareils)
    const tempAbove = flow.getConditionCard('plan_temperature_above');
    tempAbove.registerArgumentAutocompleteListener('plan', async (q) => this.planAutocomplete(q));
    tempAbove.registerRunListener(async ({ plan, temperature }) => {
      const value = c.planTemperature(this.resolvePlan(plan));
      if (typeof value !== 'number') throw new Error(this.homey.__('errors.no_temperature'));
      return value > Number(temperature);
    });
    const tempChanged = flow.getTriggerCard('plan_temperature_changed');
    tempChanged.registerArgumentAutocompleteListener('plan', async (q) => this.planAutocomplete(q));
    tempChanged.registerRunListener(async ({ plan }, state) => !!plan && (plan.id === state.planId
      || (!this.repository.find(plan.id) && plan.name === state.name)));
    c.on('plan_temperature', (e) => tempChanged
      .trigger({ temperature: e.temperature, previous: e.previous, plan_name: e.name }, e)
      .catch(this.error));
  }

  // ---------------------------------------------------------------------------
  // API Web utilisée par la page de réglages (voir api.js)
  // ---------------------------------------------------------------------------

  apiState() {
    return this.controller.state();
  }

  apiHistory(planId) {
    return this.controller.dayHistory(planId);
  }

  apiPlans() {
    return this.repository.getAll();
  }

  apiPlan(id) {
    const p = this.repository.find(id);
    if (!p) throw new Error(this.homey.__('errors.plan_not_found'));
    return p;
  }

  apiJournal(query) {
    const limit = Math.min(Math.max(parseInt(query && query.limit, 10) || 300, 1), 300);
    return this.journal.list({ limit, device: (query && query.device) || null, plan: (query && query.plan) || null });
  }

  apiClearJournal() {
    this.journal.clear();
    return true;
  }

  async apiFlows(refresh) {
    if (refresh) await this.flows.scan();
    return this.flows.status();
  }

  apiNewPlan(type, name) {
    return this.repository.createDefault(type, name);
  }

  apiSavePlan(id, body) {
    const plan = { ...body, id };
    // un plan désactivé repasse en automatique (sortie du mode « entièrement manuel »)
    if (plan.enabled === false) plan.thermostatMode = 0;
    return this.translated(() => this.repository.upsert(plan));
  }

  /** Erreurs de validation des programmes, renvoyées dans la langue de Homey. */
  translated(fn) {
    try {
      return fn();
    } catch (e) {
      if (e && e.code) throw new Error(this.homey.__(`errors.${e.code}`));
      throw e;
    }
  }

  apiDeletePlan(id) {
    return this.repository.remove(id);
  }

  apiAddPlans(list) {
    return this.translated(() => this.repository.addMany(list));
  }

  apiReplacePlans(list) {
    this.translated(() => this.repository.replaceAll(list));
    return this.repository.getAll();
  }

  async apiSetMode(mode) {
    await this.controller.setMode(Number(mode));
    return { mode: this.controller.mode };
  }

  async apiSetSeason(season) {
    if (!Object.values(SeasonSetting).includes(season)) throw new Error(this.homey.__('errors.unknown_season', { value: season }));
    await this.controller.setSeason(season);
    return this.controller.state();
  }

  /** Test immédiat depuis l'éditeur (programme éventuellement non enregistré). */
  async apiTestPlan(id, body) {
    const saved = this.repository.find(id) || {};
    const plan = this.translated(() => normalizePlan({ ...saved, ...((body && body.plan) || {}), id }));
    return this.controller.testPlan(plan, body && body.value);
  }

  /** Revenir au programme : renvoie la consigne prévue maintenant. */
  async apiApplyPlan(id) {
    await this.controller.applyPlan(id);
    return this.controller.state().plans.find((p) => p.id === id) || null;
  }

  async apiApplyAll() {
    await this.controller.applyAll();
    return true;
  }

  devicesPayload() {
    return {
      devices: this.devices.list(),
      zones: this.devices.listZones(),
      sensors: this.devices.listSensors(),
      contacts: this.devices.listContacts(),
      occupancy: this.devices.listOccupancy(),
    };
  }

  async apiRefreshDevices() {
    await this.devices.refresh();
    return this.devicesPayload();
  }

  apiDevices() {
    return this.devicesPayload();
  }

}

ThermoPlanApp.Mode = Mode;
module.exports = ThermoPlanApp;
