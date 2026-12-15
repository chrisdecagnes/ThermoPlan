'use strict';

const { EventEmitter } = require('events');
const {
  ActionKind, Mode, ModeName, PlanType, Settings, DEFAULTS, TEMPORARY_MODES, ThermostatMode, SeasonSetting,
} = require('./model');
const calc = require('./calculator');
const { OutdoorTracker } = require('./outdoor');
const { WindowWatcher, windowAction } = require('./windows');
const Room = require('./room');
const { PresenceWatcher } = require('./presence');
const { HistoryRecorder, setpointOf } = require('./history');
const { Journal, ref } = require('./journal');
const Comfort = require('./comfort');
const { EnergyMeter } = require('./energy');
const { occupantsMet, seasonFromSeasonPlan } = require('./companions');

const MAX_RETRIES = 3;
const REASSERT_DELAY = 30000; // délai avant de remettre un climatiseur dans l'état voulu
const REASSERT_MAX = 4; // remises en état maximum par heure et par appareil
const HOUR = 3600000;

/** Raison d'une action, pour le journal. */
function reasonOf(e, window, switchHeater) {
  if (window) return 'window';
  if (e.preheat) return 'preheat';
  if (e.secondaryIdle && e.secondaryDevice) return 'priority';
  if (e.vacant) return 'vacancy';
  if (e.regIdle || (e.switchIdle && switchHeater)) return 'standby';
  if (e.source === 'away') return 'away';
  if (e.source === 'season') return 'season';
  if (typeof e.source === 'string' && e.source.startsWith('mode:')) return e.source;
  if (e.source === 'schedule' && (e.regStateOn || e.switchOn)) return 'regulation';
  return e.source || null;
}

/**
 * Cœur de l'application : évalue les plans chaque minute et n'écrit sur les
 * appareils que lorsque l'état calculé d'un plan change (nouveau point de
 * consigne, changement de mode, de saison, modification du plan...).
 * Ainsi, un réglage manuel fait directement sur un thermostat est conservé
 * jusqu'au point de consigne suivant, comme dans l'application d'origine.
 *
 * Événements :
 *  - 'applied'  ({ plans, evaluations })
 *  - 'mode'     (mode)
 *  - 'season'   (season)
 *  - 'outdoor'  (status) : nouvelle mesure de la sonde extérieure
 *  - 'outdoor_average' (valeur, précédente) : la moyenne extérieure (arrondie à 0,5 °C) a changé
 *  - 'plan_temperature' ({ planId, name, temperature, previous }) : la température d'un programme
 *    (sonde de la pièce ou moyenne de ses appareils, au dixième) a changé
 */
class Controller extends EventEmitter {

  constructor({
    homey, repository, devices, log, outdoor, presence, journal, flows,
  }) {
    super();
    this.homey = homey;
    this.journal = journal || new Journal({ homey, log });
    this.flows = flows || null; // FlowWatcher (Flows en conflit), attaché par l'app
    // 2.17.0 : arrêt manuel respecté, démarrage anticipé, boost, sondes muettes
    this.holds = new Map(); // id appareil -> { until (ms), plans: [ids] }
    this.learner = new Comfort.RateLearner({ homey, log });
    this.preheating = new Map(); // id programme -> { at (ms), target }
    this.boostStates = new Map(); // id programme -> true | false
    this.staleKeys = new Set(); // sondes muettes déjà signalées
    // 3.0.0 : priorité clim / radiateurs, pièce vide, consommation
    this.backupStates = new Map(); // id programme -> 'ac' | 'backup' | 'all'
    this.vacant = new Map(); // id programme -> true | false
    this.slotStarts = new Map(); // id programme -> { key, t } (début de la plage en cours)
    this.energy = new EnergyMeter({ homey, log });
    this.repo = repository;
    this.devices = devices;
    this.log = log || (() => {});
    this.outdoor = outdoor || new OutdoorTracker({ homey, devices, log: this.log });
    this.outdoorSeason = null;
    this.windows = new WindowWatcher({ homey, devices, log: this.log });
    this.lastStopped = new Map(); // id du programme -> ids des appareils coupés par une fenêtre
    this.windowTimer = null;
    this.presence = presence || new PresenceWatcher({ homey, api: null, log: this.log });
    this.awayState = { active: false };
    this.awayTimer = null;
    this.presence.on('users', () => this.tick().catch((e) => this.log('tick', e.message)));
    this.presence.on('change', (active) => {
      this.log(active ? 'Personne à la maison : pause' : 'Retour à la maison : reprise');
      this.journal.add('away', { value: active });
      this.emit('away', active);
      if (this.setting(Settings.NotifyAway)) {
        this.notify(this.homey.__(active ? 'notification.away_on' : 'notification.away_off')).catch(() => {});
      }
    });
    this.regStates = new Map(); // id du programme -> 'on' | 'idle' (régulation par sonde de pièce)
    this.switchStates = new Map(); // id du programme -> 'on' | 'idle' | 'nodata' (radiateurs on/off)
    this.history = new HistoryRecorder({ homey, log: this.log });
    // 3.1.0 : UserPlan / SeasonPlan — un changement d'état relance le calcul tout de suite
    this.lastHeatwave = null;
    if (devices.companions && typeof devices.companions.on === 'function') {
      devices.companions.on('change', () => this.tick().catch((e) => this.log('tick', e.message)));
    }
    if (typeof devices.on === 'function') {
      devices.on('contact', () => this.tick().catch((e) => this.log('tick', e.message)));
      devices.on('room', () => this.tick().catch((e) => this.log('tick', e.message)));
      devices.on('external', (id, cap, value, expected) => this.onExternalChange(id, cap, value, expected));
      // 3.0.0 : quelqu'un revient dans une pièce « vide » : on réagit tout de suite
      devices.on('occupancy', (id, value) => {
        if (value === true && [...this.vacant.values()].some(Boolean)) this.tick().catch((e) => this.log('tick', e.message));
      });
    }
    this.externalTimer = null;
    this.externalPlans = new Set();
    this.guardNotified = new Map(); // id appareil -> horodatage de la dernière notification du garde-fou
    this.reasserts = new Map(); // id appareil -> horodatages des remises en état récentes
    this.lastKeys = new Map();
    this.retries = new Map();
    this.lastDateKey = null;
    this.lastSeason = null;
    this.running = false;
    this.pending = false;
  }

  setting(key) {
    const v = this.homey.settings.get(key);
    return v == null ? DEFAULTS[key] : v;
  }

  get mode() {
    const m = Number(this.setting(Settings.Mode));
    return Number.isInteger(m) && ModeName[m] ? m : Mode.Automatic;
  }

  get seasonSetting() {
    const s = this.setting(Settings.Season);
    return Object.values(SeasonSetting).includes(s) ? s : SeasonSetting.Auto;
  }

  timezone() {
    try {
      return this.homey.clock.getTimezone();
    } catch (e) {
      return 'Europe/Paris';
    }
  }

  /** 3.1.0 : état des applications compagnons { users, seasonPlan, heatwave }. */
  companionState() {
    const c = this.devices && this.devices.companions;
    if (!c) return { users: null, seasonPlan: null, heatwave: null };
    const sp = c.season();
    return { users: c.listUsers(), seasonPlan: sp, heatwave: sp ? sp.heatwave === true : null };
  }

  context(now = new Date()) {
    const local = calc.localParts(now, this.timezone());
    const comp = this.companionState();
    const season = calc.getEffectiveSeason(
      this.seasonSetting, local, this.setting(Settings.CoolingStart), this.setting(Settings.CoolingEnd),
      this.outdoorSeason, seasonFromSeasonPlan(comp.seasonPlan, this.setting(Settings.SeasonPlanMid)),
    );
    // durée d'absence (ms) pour l'option « Arrêter ce programme » ; Infinity si forcée par Flow
    let absentMs = null;
    if (this.awayState.nobodyHome) {
      absentMs = this.awayState.nobodySince == null ? Infinity : Math.max(0, now.getTime() - this.awayState.nobodySince);
    }
    return {
      now, local, season, mode: this.mode, away: this.awayState.active ? this.presence.config : null, absentMs,
      users: comp.users, heatwave: comp.heatwave,
    };
  }

  /** Relève la sonde extérieure et recalcule la saison « extérieure ». */
  updateOutdoor(now = new Date()) {
    try {
      const before = this.outdoor.lastValue;
      this.outdoor.sample(now);
      this.outdoorSeason = this.outdoor.update(now);
      if (this.outdoor.lastValue !== before) this.emit('outdoor', this.outdoor.status(now));
      // déclencheur Flow : moyenne arrondie au demi-degré
      const avg = this.outdoor.average(now);
      if (typeof avg === 'number') {
        const r = Math.round(avg * 2) / 2;
        if (this.lastOutdoorAverage != null && r !== this.lastOutdoorAverage) this.emit('outdoor_average', r, this.lastOutdoorAverage);
        this.lastOutdoorAverage = r;
      }
    } catch (e) {
      this.log('Sonde extérieure', e.message);
    }
  }

  async start() {
    this.updateOutdoor();
    const ctx = this.context();
    this.lastDateKey = ctx.local.dateKey;
    this.lastSeason = ctx.season;

    this.repo.on('changed', (plans) => {
      for (const p of plans) this.lastKeys.delete(p.id);
      this.tick().catch((e) => this.log('tick', e.message));
    });

    await this.tick();

    // alignement sur le début de chaque minute
    const delay = 60000 - (Date.now() % 60000) + 500;
    this.homey.setTimeout(() => {
      this.tick().catch((e) => this.log('tick', e.message));
      this.interval = this.homey.setInterval(() => {
        this.tick().catch((e) => this.log('tick', e.message));
      }, 60000);
    }, delay);
  }

  /** Une itération de l'ordonnanceur. */
  async tick() {
    if (this.running) {
      this.pending = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.pending = false;
        await this.runOnce();
      } while (this.pending);
    } finally {
      this.running = false;
    }
  }

  async runOnce(now = new Date()) {
    this.updateOutdoor(now);
    this.windows.sync(now);
    this.updateAway(now);
    let ctx = this.context(now);

    // Passage à minuit : fin des réglages « jusqu'à minuit » et des modes temporaires
    if (this.lastDateKey && ctx.local.dateKey !== this.lastDateKey) {
      this.lastDateKey = ctx.local.dateKey;
      await this.midnight();
      ctx = this.context(now);
    }
    this.lastDateKey = ctx.local.dateKey;

    // 3.1.0 : canicule SeasonPlan (programmes « seulement / jamais en canicule »)
    if (this.lastHeatwave != null && ctx.heatwave != null && ctx.heatwave !== this.lastHeatwave) {
      this.log(`Canicule : ${ctx.heatwave ? 'oui' : 'non'}`);
      this.journal.add('heatwave', { on: ctx.heatwave });
    }
    if (ctx.heatwave != null) this.lastHeatwave = ctx.heatwave;

    if (this.lastSeason && ctx.season !== this.lastSeason) {
      this.lastSeason = ctx.season;
      await this.onSeasonChanged(ctx.season);
    }
    this.lastSeason = ctx.season;

    this.releaseHolds(now);
    const evaluations = this.evaluateAll(ctx);
    this.trackSlots(evaluations, ctx);
    this.applyPreheat(evaluations, ctx);
    this.applyVacancy(evaluations, ctx);
    this.applyRoomRegulation(evaluations);
    this.applySwitchRegulation(evaluations);
    this.applyPriority(evaluations, ctx);
    this.applyBoost(evaluations, ctx);
    this.learnRates(evaluations, ctx);
    this.checkStaleSensors(evaluations);
    this.sampleEnergy(ctx);
    await this.applyWindows(evaluations, now);
    this.scheduleWindowCheck(now);
    const changed = evaluations.filter((e) => this.lastKeys.get(e.plan.id) !== e.key);
    if (changed.length) await this.applyEvaluations(changed, evaluations, ctx);
    await this.disableAwayPlans(evaluations);
    this.recordHistory(now, ctx);
    this.checkPlanTemperatures(ctx);
  }

  /**
   * Déclencheur Flow « la température d'un programme a changé » : compare, à chaque
   * passage, la température affichée de chaque programme à la précédente.
   * Rien à la première mesure, ni quand la mesure disparaît.
   */
  checkPlanTemperatures(ctx) {
    try {
      if (!this.lastTemps) this.lastTemps = new Map();
      const ids = new Set();
      for (const p of this.repo.getAll()) {
        ids.add(p.id);
        const t = this.planStatus(p, ctx).temperature;
        if (typeof t !== 'number') continue;
        const previous = this.lastTemps.get(p.id);
        this.lastTemps.set(p.id, t);
        if (typeof previous === 'number' && previous !== t) {
          this.emit('plan_temperature', {
            planId: p.id, name: p.name, temperature: t, previous,
          });
        }
      }
      for (const id of [...this.lastTemps.keys()]) if (!ids.has(id)) this.lastTemps.delete(id);
    } catch (e) {
      this.log('Température des programmes', e.message);
    }
  }

  /** Température actuelle d'un programme (sonde de la pièce ou moyenne des appareils), ou null. */
  planTemperature(plan) {
    return this.planStatus(plan).temperature;
  }

  /** Point d'historique (toutes les 10 min) pour le graphique de l'aperçu. */
  recordHistory(now, ctx) {
    try {
      if (!this.history.due(now)) return;
      const plans = this.repo.getAll().map((p) => {
        const st = this.planStatus(p, ctx);
        let setpoint = setpointOf(st);
        // régulation par sonde : en attente, pas de consigne active
        if (setpoint != null && this.regStates.get(p.id) === 'idle') setpoint = null;
        return { id: p.id, temperature: st.temperature, setpoint };
      });
      this.history.prune(plans.map((p) => p.id));
      this.history.record(now, this.outdoor.lastValue, plans);
    } catch (e) {
      this.log('Historique', e.message);
    }
  }

  /** Historique des dernières 24 h (API). */
  dayHistory(planId) {
    return { step: this.history.step, now: Date.now(), points: this.history.get(Date.now(), planId || null) };
  }

  evaluateAll(ctx) {
    return this.repo.getAll().map((plan) => ({ plan, ...calc.evaluatePlan(plan, ctx) }));
  }

  /**
   * Fenêtres ouvertes : marque les appareils à couper dans chaque évaluation
   * (et modifie la clé pour forcer l'écriture au changement), notifie.
   */
  async applyWindows(evaluations, now) {
    for (const e of evaluations) {
      const stopped = e.action ? this.windows.stoppedDevices(e.plan, now).sort() : [];
      e.windowStopped = new Set(stopped);
      if (stopped.length) e.key = `${e.key}|win:${stopped.join(',')}`;
      const before = this.lastStopped.get(e.plan.id) || [];
      const opened = stopped.filter((id) => !before.includes(id));
      const closed = before.filter((id) => !stopped.includes(id));
      this.lastStopped.set(e.plan.id, stopped);
      if ((opened.length || closed.length) && this.setting(Settings.NotifyWindow)) {
        const names = (ids) => ids.map((id) => (this.devices.getDevice(id) || { name: id }).name).join(', ');
        if (opened.length) await this.notify(this.homey.__('notification.window_open', { names: names(opened), plan: e.plan.name }));
        if (closed.length) await this.notify(this.homey.__('notification.window_closed', { names: names(closed), plan: e.plan.name }));
      }
      if (opened.length) this.journal.add('window', { plan: ref(e.plan), open: true, devices: opened.map((id) => ref(this.devices.getDevice(id) || { id, name: id })) });
      if (closed.length) this.journal.add('window', { plan: ref(e.plan), open: false, devices: closed.map((id) => ref(this.devices.getDevice(id) || { id, name: id })) });
      if (opened.length || closed.length) this.emit('window', { planId: e.plan.id, stopped });
    }
  }

  /** Absence : état courant + passage programmé à la fin du délai. */
  updateAway(now = new Date()) {
    const ms = now instanceof Date ? now.getTime() : now;
    this.awayState = this.presence.status(ms);
    if (this.awayTimer) {
      this.homey.clearTimeout(this.awayTimer);
      this.awayTimer = null;
    }
    // prochaine échéance : délai global, ou délai propre d'un programme (option « Arrêter ce programme »)
    const deadlines = [];
    if (this.awayState.pending) deadlines.push(this.awayState.pending);
    if (this.awayState.nobodyHome && this.awayState.nobodySince != null) {
      for (const p of this.repo.getAll()) {
        if (!p.enabled || !p.presence || !p.presence.enabled) continue;
        const at = this.awayState.nobodySince + p.presence.delay * 60000;
        if (at > ms) deadlines.push(at);
      }
    }
    if (deadlines.length) {
      const next = Math.min(...deadlines);
      this.awayTimer = this.homey.setTimeout(() => {
        this.awayTimer = null;
        this.tick().catch((e) => this.log('tick', e.message));
      }, Math.max(0, next - ms) + 500);
    }
  }

  /**
   * Option « Au retour : laisser le programme désactivé » : une fois l'arrêt
   * appliqué aux appareils, le programme est désactivé pour de bon.
   */
  async disableAwayPlans(evaluations) {
    for (const e of evaluations) {
      if (!e.planAway || !e.plan.presence || e.plan.presence.resume !== false) continue;
      if (this.lastKeys.get(e.plan.id) !== e.key) continue; // arrêt pas encore appliqué (échec : on réessaie)
      this.log(`${e.plan.name} : personne à la maison, programme désactivé`);
      this.repo.patch(e.plan.id, { enabled: false, thermostatMode: ThermostatMode.Automatic }, { notify: false });
      this.lastKeys.set(e.plan.id, 'disabled');
      this.emit('plan_disabled', e.plan.id);
      if (this.setting(Settings.NotifyAway)) {
        await this.notify(this.homey.__('notification.plan_away_disabled', { plan: e.plan.name }));
      }
    }
  }

  /** Forçage de l'absence (carte Flow) : 'auto' | 'away' | 'home'. */
  async setAwayOverride(value) {
    if (!['auto', 'away', 'home'].includes(value)) throw new Error(this.homey.__('errors.unknown_value', { value }));
    this.homey.settings.set(Settings.AwayOverride, value);
    await this.tick();
  }

  /**
   * Régulation par sonde de pièce (sonde choisie, ou moyenne des sondes des zones
   * du programme) : marque les programmes « en attente ».
   */
  applyRoomRegulation(evaluations) {
    for (const e of evaluations) {
      const room = e.plan.room;
      const target = room && room.mode === Room.RoomMode.Regulate ? Room.regulationTarget(e.plan, e.action) : null;
      if (target == null) {
        this.regStates.delete(e.plan.id);
        continue;
      }
      const t = this.devices.readRoom(e.plan);
      if (typeof t !== 'number') {
        this.regStates.delete(e.plan.id);
        continue;
      }
      const st = Room.nextState(e.plan.type, t, target, room.hysteresis, this.regStates.get(e.plan.id));
      if (st !== this.regStates.get(e.plan.id)) {
        this.log(`${e.plan.name} : pièce ${t}° / référence ${target}° → ${st}`);
        this.journal.add('reg', {
          plan: ref(e.plan), planType: e.plan.type, state: st, temperature: t, target,
        });
      }
      this.regStates.set(e.plan.id, st);
      e.regIdle = st === 'idle';
      e.regStateOn = st === 'on';
      e.key = `${e.key}|reg:${st}`;
    }
  }

  /** Température utilisée pour les radiateurs on/off : sonde de la pièce choisie, sinon moyenne des zones. */
  switchTemperature(plan) {
    return plan.room ? this.devices.readRoom(plan) : this.devices.readZones(plan).value;
  }

  /**
   * Radiateurs tout-ou-rien (modules on/off) d'un programme de chauffage sans régulation
   * par sonde : ils n'ont pas de consigne, ThermoPlan les allume sous « consigne − marge »
   * et les éteint au-dessus de « consigne + marge » d'après la température de la pièce
   * (sonde choisie, ou moyenne des sondes des zones). Sans mesure : éteints.
   */
  applySwitchRegulation(evaluations) {
    for (const e of evaluations) {
      const plan = e.plan;
      const regulated = this.regStates.has(plan.id); // régulation par sonde déjà active : elle s'applique aussi aux modules
      const applies = !regulated && plan.type === PlanType.Heating && e.action && e.action.kind === ActionKind.Temperature
        && this.devices.expandPlan(plan).some((d) => this.devices.isSwitchHeater(d));
      if (!applies) {
        this.switchStates.delete(plan.id);
        continue;
      }
      const t = this.switchTemperature(plan);
      const prev = this.switchStates.get(plan.id);
      const h = plan.room && typeof plan.room.hysteresis === 'number' ? plan.room.hysteresis : Room.DEFAULT_HYSTERESIS;
      const st = typeof t === 'number'
        ? Room.nextState(PlanType.Heating, t, e.action.value, h, prev === 'nodata' ? null : prev)
        : 'nodata';
      if (st !== prev) {
        this.log(`${plan.name} : radiateurs on/off, pièce ${t}° / consigne ${e.action.value}° → ${st}`);
        this.journal.add('reg', {
          plan: ref(plan), planType: plan.type, state: st, temperature: typeof t === 'number' ? t : null, target: e.action.value, switches: true,
        });
      }
      this.switchStates.set(plan.id, st);
      e.switchIdle = st !== 'on';
      e.switchOn = st === 'on';
      e.key = `${e.key}|sw:${st}`;
    }
  }

  /** Programme un passage de l'ordonnanceur quand un délai « fenêtre » arrive à échéance. */
  scheduleWindowCheck(now) {
    const ms = now instanceof Date ? now.getTime() : now;
    const next = this.windows.nextDeadline(this.repo.getAll(), ms);
    if (this.windowTimer) {
      this.homey.clearTimeout(this.windowTimer);
      this.windowTimer = null;
    }
    if (next == null) return;
    this.windowTimer = this.homey.setTimeout(() => {
      this.windowTimer = null;
      this.tick().catch((e) => this.log('tick', e.message));
    }, Math.max(0, next - ms) + 300);
  }

  /**
   * Applique les plans « changed » en tenant compte de tous les plans
   * concernant les mêmes appareils (résolution des conflits).
   */
  async applyEvaluations(changed, evaluations, ctx) {
    // appareils touchés -> liste des actions candidates
    const perDevice = new Map();
    const touched = new Set();

    for (const e of changed) {
      if (!e.action) continue;
      for (const d of this.devices.expandPlan(e.plan)) touched.add(d.id);
    }

    for (const e of evaluations) {
      if (!e.action) continue;
      for (const d of this.devices.expandPlan(e.plan)) {
        if (!touched.has(d.id)) continue;
        if (!perDevice.has(d.id)) perDevice.set(d.id, []);
        const win = e.windowStopped && e.windowStopped.has(d.id);
        perDevice.get(d.id).push({
          window: win,
          action: win ? windowAction(e.plan) : (e.regIdle || (e.secondaryIdle && e.secondaryIdle.has(d.id)) ? Room.idleAction(e.plan, d)
            : (e.switchIdle && this.devices.isSwitchHeater(d) ? { kind: ActionKind.Off } : e.action)),
          planId: e.plan.id, planName: e.plan.name, planType: e.plan.type, source: e.source,
          reason: reasonOf({ ...e, secondaryDevice: !!(e.secondaryIdle && e.secondaryIdle.has(d.id)) }, win, this.devices.isSwitchHeater(d)),
        });
      }
    }

    const failedPlans = new Set();
    const policies = {
      heating: this.setting(Settings.HeatingConflict),
      cooling: this.setting(Settings.CoolingConflict),
      season: ctx.season,
    };

    await Promise.all([...perDevice.entries()].map(async ([deviceId, entries]) => {
      const device = this.devices.getDevice(deviceId);
      if (!device) return;
      // 2.17.0 : arrêt manuel respecté jusqu'au prochain changement du programme
      if (this.isHeld(deviceId)) return;
      // une fenêtre ouverte l'emporte sur toute autre consigne
      const winner = entries.find((x) => x.window) || calc.resolveConflict(entries, policies);
      if (!winner) return;
      try {
        const res = await this.devices.apply(device, winner.action, winner.planType);
        if (res.changed) {
          this.log(`${device.name} ← ${JSON.stringify(winner.action)} (${winner.planName})`);
          this.journal.add('set', {
            device: ref(device), plan: { id: winner.planId, name: winner.planName }, planType: winner.planType,
            action: winner.action, value: res.value, reason: winner.reason || null,
          });
          if (this.setting(Settings.NotifySetSuccess)) {
            await this.notify(this.successMessage(device, winner));
          }
        }
      } catch (err) {
        this.log(`Échec sur ${device.name}`, err.message);
        this.journal.add('fail', { device: ref(device), error: err.message });
        entries.forEach((en) => failedPlans.add(en.planId));
        const k = `${deviceId}`;
        const n = (this.retries.get(k) || 0) + 1;
        this.retries.set(k, n);
        if (n === MAX_RETRIES && this.setting(Settings.NotifySetError)) {
          await this.notify(this.homey.__('notification.failed', {
            name: device.name, error: err.message,
          }));
        }
        return;
      }
      this.retries.delete(deviceId);
    }));

    for (const e of changed) {
      // en cas d'échec, on réessaie à la minute suivante (MAX_RETRIES fois)
      const retries = Math.max(0, ...this.devices.expandPlan(e.plan).map((d) => this.retries.get(d.id) || 0));
      if (failedPlans.has(e.plan.id) && retries < MAX_RETRIES) this.lastKeys.delete(e.plan.id);
      else this.lastKeys.set(e.plan.id, e.key);
    }

    this.emit('applied', { plans: changed.map((e) => e.plan), evaluations });
  }

  successMessage(device, winner) {
    const a = winner.action;
    if (a.kind === ActionKind.Temperature) {
      return this.homey.__('notification.set_temperature', { name: device.name, value: a.value, plan: winner.planName });
    }
    if (a.kind === ActionKind.Fan) {
      return a.speed > 0
        ? this.homey.__('notification.set_fan', { name: device.name, value: Math.round(a.speed * 100), plan: winner.planName })
        : this.homey.__('notification.set_off', { name: device.name, plan: winner.planName });
    }
    return this.homey.__('notification.set_off', { name: device.name, plan: winner.planName });
  }

  /**
   * 2.16.3 : un climatiseur piloté a été éteint, allumé ou a changé de mode hors de
   * ThermoPlan (Flow, télécommande, autre application). Les programmes qui le pilotent
   * sont réappliqués après un court délai, pour que la climatisation reprenne quand le
   * programme la demande. Garde-fou : au plus REASSERT_MAX remises en état par heure et
   * par appareil (au-delà, ThermoPlan laisse faire jusqu'au prochain changement).
   */
  onExternalChange(deviceId, cap, value, expected) {
    const device = this.devices.getDevice(deviceId);
    if (!device) return;
    const plans = this.repo.getAll().filter((p) => p.enabled && this.devices.expandPlan(p).some((d) => d.id === deviceId));
    if (!plans.length) return;
    if (this.isHeld(deviceId)) return; // déjà laissé à la main
    this.journal.add('external', {
      device: ref(device), cap, value, expected, flows: this.flows ? this.flows.flowsFor(deviceId) : [],
    });
    // 2.17.0 : option « Respecter l'arrêt manuel » d'un des programmes de l'appareil
    const respecting = plans.filter((p) => p.manual === 'respect');
    if (respecting.length) {
      this.hold(device, respecting);
      return;
    }
    const now = Date.now();
    const recent = (this.reasserts.get(deviceId) || []).filter((t) => now - t < HOUR);
    if (recent.length >= REASSERT_MAX) {
      this.log(`${device.name} : ${cap} = ${value} hors ThermoPlan, déjà ${recent.length} remises en état cette heure, on laisse faire`);
      this.onGuard(device, recent.length + 1).catch((e) => this.log('Garde-fou', e.message));
      return;
    }
    this.log(`${device.name} : ${cap} = ${value} hors ThermoPlan (attendu ${expected}), réapplication dans ${REASSERT_DELAY / 1000} s`);
    recent.push(now);
    this.reasserts.set(deviceId, recent);
    for (const p of plans) this.externalPlans.add(p.id);
    if (this.externalTimer) return;
    this.externalTimer = this.homey.setTimeout(() => {
      this.externalTimer = null;
      for (const id of this.externalPlans) this.lastKeys.delete(id);
      this.externalPlans.clear();
      this.tick().catch((e) => this.log('tick', e.message));
    }, REASSERT_DELAY);
  }

  /**
   * Garde-fou atteint : ThermoPlan cesse de remettre l'appareil en état (jusqu'à la
   * fin de l'heure glissante ou au prochain changement de programme). Une entrée de
   * journal et une notification au plus par appareil et par heure, avec les Flows
   * en conflit connus pour cet appareil.
   */
  async onGuard(device, count) {
    const now = Date.now();
    const last = this.guardNotified.get(device.id);
    if (last && now - last < HOUR) return;
    this.guardNotified.set(device.id, now);
    const flows = this.flows ? this.flows.flowsFor(device.id) : [];
    this.journal.add('guard', { device: ref(device), count, flows });
    if (!this.setting(Settings.NotifyExternal)) return;
    const base = this.homey.__('notification.external_guard', { name: device.name, count });
    const hint = flows.length
      ? this.homey.__('notification.external_flows', { flows: flows.join(', ') })
      : this.homey.__('notification.external_hint');
    await this.notify(`${base} ${hint}`);
  }

  /** Flows en conflit : nouvelle liste (notification pour les Flows apparus). */
  async onFlowConflicts(list, previous) {
    const before = new Set((previous || []).map((f) => f.id));
    const added = list.filter((f) => !before.has(f.id));
    for (const f of added) {
      this.journal.add('flow', { flow: { id: f.id, name: f.name }, devices: f.devices.map((d) => ({ id: d.id, name: d.name })) });
    }
    if (added.length && previous && this.setting(Settings.NotifyExternal)) {
      await this.notify(this.homey.__('notification.flow_conflict', {
        flows: added.map((f) => f.name).join(', '),
        names: [...new Set(added.flatMap((f) => f.devices.map((d) => d.name)))].join(', '),
      }));
    }
  }

  /** Appareils pilotés par les programmes actifs : id -> { name, plans }. */
  controlledDevices() {
    const map = new Map();
    for (const p of this.repo.getAll()) {
      if (!p.enabled) continue;
      for (const d of this.devices.expandPlan(p)) {
        if (!map.has(d.id)) map.set(d.id, { name: d.name, plans: [] });
        map.get(d.id).plans.push(p.name);
      }
    }
    return map;
  }

  // ------------------------------------------------------------------ 2.17.0 : arrêt manuel respecté

  /** Laisse l'appareil tel quel jusqu'au prochain changement d'un des programmes. */
  hold(device, plans, now = new Date()) {
    const ctx = this.context(now);
    const nexts = plans.map((p) => calc.getNextChange(p, ctx.local, ctx.now)).filter(Boolean).map((d) => d.getTime());
    const until = nexts.length ? Math.min(...nexts) : now.getTime() + 12 * HOUR;
    this.holds.set(device.id, { until, plans: plans.map((p) => p.id) });
    this.log(`${device.name} : changé hors ThermoPlan, laissé tel quel jusqu'à ${new Date(until).toISOString()}`);
    this.journal.add('hold', { device: ref(device), until, plans: plans.map((p) => ref(p)) });
  }

  isHeld(deviceId, now = Date.now()) {
    const h = this.holds.get(deviceId);
    return !!h && now < h.until;
  }

  /** Fin des arrêts manuels échus : les programmes concernés sont réappliqués. */
  releaseHolds(now = new Date(), force = null) {
    const ms = now instanceof Date ? now.getTime() : now;
    for (const [id, h] of [...this.holds.entries()]) {
      if (ms < h.until && !(force && force(id, h))) continue;
      this.holds.delete(id);
      h.plans.forEach((pid) => this.lastKeys.delete(pid));
      const device = this.devices.getDevice(id);
      if (device) this.journal.add('release', { device: ref(device) });
    }
  }

  // ------------------------------------------------------------------ 2.17.0 : démarrage anticipé

  /** Température d'un programme (sonde de la pièce, moyenne des zones ou des appareils). */
  roomTemperature(plan, ctx) {
    try {
      return this.planStatus(plan, ctx).temperature;
    } catch (e) {
      return null;
    }
  }

  /**
   * Démarrage anticipé : si la plage suivante demande plus chaud (ou plus frais) et
   * que la vitesse apprise de la pièce montre qu'il faut démarrer maintenant pour y
   * être à l'heure, la consigne de la plage suivante est appliquée tout de suite.
   * Une fois lancé, le démarrage anticipé tient jusqu'au début de la plage.
   */
  applyPreheat(evaluations, ctx) {
    const nowMs = ctx.now.getTime();
    for (const e of evaluations) {
      const plan = e.plan;
      const running = this.preheating.get(plan.id);
      if (running && nowMs >= running.at) this.preheating.delete(plan.id);
      if (!plan.preheat || !plan.enabled || !e.action || e.source !== 'schedule') {
        this.preheating.delete(plan.id);
        continue;
      }
      const next = calc.getNextChange(plan, ctx.local, ctx.now);
      if (!next) continue;
      const minutes = (next.getTime() - nowMs) / 60000;
      if (minutes <= 0 || minutes > plan.preheat.max) continue;
      const nextEval = calc.evaluatePlan(plan, this.context(new Date(next.getTime() + 1000)));
      const na = nextEval.action;
      if (!na || na.kind !== ActionKind.Temperature) continue;
      const cur = e.action.kind === ActionKind.Temperature ? e.action.value : null;
      const better = plan.type === PlanType.Cooling ? (cur == null || na.value < cur) : (cur == null || na.value > cur);
      if (!better) continue;
      const already = this.preheating.get(plan.id);
      if (!(already && already.at === next.getTime())) {
        const room = this.roomTemperature(plan, ctx);
        const rate = this.learner.rate(plan.id, plan.type);
        const need = Comfort.minutesNeeded(plan.type, room, na.value, rate);
        if (need == null || need < minutes) continue;
        this.preheating.set(plan.id, { at: next.getTime(), target: na.value });
        this.log(`${plan.name} : démarrage anticipé (${Math.round(minutes)} min avant, pièce ${room}°, ${rate} °C/h)`);
        this.journal.add('preheat', {
          plan: ref(plan), planType: plan.type, target: na.value, at: next.getTime(), minutes: Math.round(minutes), temperature: room, rate,
        });
      }
      e.action = { ...na };
      e.preheat = true;
      e.key = `${e.key}|pre:${next.getTime()}:${na.value}`;
    }
  }

  /** Apprentissage de la vitesse de chauffe / de refroidissement de chaque programme. */
  learnRates(evaluations, ctx) {
    for (const e of evaluations) {
      const plan = e.plan;
      if (plan.type !== PlanType.Heating && plan.type !== PlanType.Cooling) continue;
      if (!plan.preheat) continue; // on n'apprend que pour les programmes qui s'en servent
      const demanding = plan.enabled && e.action && e.action.kind === ActionKind.Temperature
        && !e.regIdle && !(e.windowStopped && e.windowStopped.size);
      const room = demanding ? this.roomTemperature(plan, ctx) : null;
      const rate = this.learner.observe(plan.id, plan.type, ctx.now, room, demanding ? e.action.value : null);
      if (rate != null) {
        this.log(`${plan.name} : vitesse apprise ${rate} °C/h`);
        this.journal.add('rate', { plan: ref(plan), planType: plan.type, rate });
      }
    }
  }

  // ------------------------------------------------------------------ 2.17.0 : boost

  /** Boost (mode puissant) des climatiseurs : loin de la consigne → marche, à mi-chemin → arrêt. */
  applyBoost(evaluations, ctx) {
    for (const e of evaluations) {
      const plan = e.plan;
      if (!plan.boost || !e.action || e.action.kind !== ActionKind.Temperature) {
        this.boostStates.delete(plan.id);
        continue;
      }
      const prev = this.boostStates.get(plan.id);
      const on = e.regIdle ? false
        : Comfort.boostState(plan.type, this.roomTemperature(plan, ctx), e.action.value, plan.boost.threshold, prev);
      if (on !== (prev === true) && (prev !== undefined || on)) {
        this.journal.add('boost', { plan: ref(plan), on });
      }
      this.boostStates.set(plan.id, on);
      e.action = { ...e.action, boost: on };
      e.key = `${e.key}|boost:${on}`;
    }
  }

  // ------------------------------------------------------------------ 2.17.0 : sondes muettes

  /** Journal : sonde de pièce devenue muette, ou de nouveau active. */
  checkStaleSensors(evaluations) {
    const now = new Set();
    const names = new Map();
    for (const e of evaluations) {
      const room = e.plan.room;
      if (!room || !room.sensor) continue;
      const keys = room.sensor === Room.ZONES_SENSOR
        ? this.devices.zoneSensors(e.plan).map((x) => x.key) : [room.sensor];
      for (const k of keys) {
        if (this.devices.isStale(k)) { now.add(k); names.set(k, this.devices.sensorName(k)); }
      }
    }
    for (const k of now) {
      if (!this.staleKeys.has(k)) {
        this.log(`Sonde muette, écartée : ${names.get(k)}`);
        this.journal.add('stale', { sensor: { id: k, name: names.get(k) }, lastUpdate: this.devices.sensorLastUpdate(k) });
      }
    }
    for (const k of this.staleKeys) {
      if (!now.has(k)) this.journal.add('fresh', { sensor: { id: k, name: this.devices.sensorName(k) || k } });
    }
    this.staleKeys = now;
  }

  // ------------------------------------------------------------------ 3.0.0 : pièce vide

  /** Début de la plage en cours (changement de la clé brute du programme). */
  trackSlots(evaluations, ctx) {
    for (const e of evaluations) {
      const cur = this.slotStarts.get(e.plan.id);
      if (!cur || cur.key !== e.key) this.slotStarts.set(e.plan.id, { key: e.key, t: ctx.now.getTime() });
    }
  }

  /**
   * Pièce vide : aucun détecteur de présence du programme n'a rien vu depuis
   * `delay` minutes (comptées au plus tôt depuis le début de la plage en cours, pour
   * que la pièce soit d'abord à la bonne température) → consigne réduite.
   */
  applyVacancy(evaluations, ctx) {
    const nowMs = ctx.now.getTime();
    for (const e of evaluations) {
      const plan = e.plan;
      const v = plan.vacancy;
      if (!v || !plan.enabled || !e.action || e.action.kind !== ActionKind.Temperature || e.source !== 'schedule' || e.preheat) {
        this.vacant.delete(plan.id);
        continue;
      }
      const sensors = this.devices.occupancySensors(plan);
      if (!sensors.length) { this.vacant.delete(plan.id); continue; }
      const lasts = sensors.map((x) => this.devices.occupancyLastActive(x.id, nowMs));
      const known = lasts.filter((t) => t != null);
      const slot = this.slotStarts.get(plan.id);
      const since = Math.max(known.length ? Math.max(...known) : 0, slot ? slot.t : 0);
      const empty = known.length > 0 && nowMs - since >= v.delay * 60000 && !lasts.includes(nowMs);
      const prev = this.vacant.get(plan.id);
      if (empty !== (prev === true) && (prev !== undefined || empty)) {
        this.log(`${plan.name} : pièce ${empty ? 'vide, consigne réduite' : 'de nouveau occupée'}`);
        this.journal.add('vacancy', {
          plan: ref(plan), planType: plan.type, on: empty, value: empty ? Comfort.vacancyValue(plan.type, e.action.value, v.reduction) : e.action.value,
        });
      }
      this.vacant.set(plan.id, empty);
      if (!empty) continue;
      e.action = { ...e.action, value: Comfort.vacancyValue(plan.type, e.action.value, v.reduction) };
      e.vacant = true;
      e.key = `${e.key}|vac`;
    }
  }

  // ------------------------------------------------------------------ 3.0.0 : priorité clim / radiateurs

  /** Température extérieure : sonde extérieure de l'app, sinon sonde extérieure d'un climatiseur. */
  outdoorTemperature(acs = []) {
    // sonde extérieure de l'app (relevée à chaque passage par updateOutdoor)
    if (this.outdoor && typeof this.outdoor.lastValue === 'number') return this.outdoor.lastValue;
    // sinon sonde extérieure d'un climatiseur (suivie comme une sonde de pièce, sans changer la sonde surveillée)
    for (const d of acs) {
      const key = (d.capabilities || []).find((c) => /^measure_temperature\..*(outdoor|outside)/i.test(c));
      const v = key ? this.devices.readSensor(`${d.id}:${key}`, { allowStale: true }) : null;
      if (typeof v === 'number') return v;
    }
    return null;
  }

  /**
   * Priorité : par temps doux (extérieur ≥ seuil), les climatiseurs / PAC chauffent
   * seuls et les autres appareils du programme restent en attente, sauf si la pièce
   * est à `backup` °C ou plus sous la consigne (renfort jusqu'à la consigne). Par
   * temps froid, ou sans mesure, tout le monde chauffe.
   */
  applyPriority(evaluations, ctx) {
    for (const e of evaluations) {
      const plan = e.plan;
      const pr = plan.priority;
      if (!pr || !plan.enabled || plan.type !== PlanType.Heating || !e.action || e.action.kind !== ActionKind.Temperature || e.regIdle) {
        this.backupStates.delete(plan.id);
        continue;
      }
      const devs = this.devices.expandPlan(plan);
      const acs = devs.filter((d) => this.devices.isAc(d));
      const others = devs.filter((d) => !this.devices.isAc(d));
      if (!acs.length || !others.length) { this.backupStates.delete(plan.id); continue; }
      const outside = this.outdoorTemperature(acs);
      const prev = this.backupStates.get(plan.id);
      let st;
      if (outside == null || outside < pr.outdoor) st = 'all';
      else {
        const g = Comfort.gap(plan.type, this.roomTemperature(plan, ctx), e.action.value);
        st = Comfort.backupState(g, pr.backup, prev === 'backup' || prev === 'all') ? 'backup' : 'ac';
      }
      if (st !== prev) {
        this.log(`${plan.name} : priorité ${st} (extérieur ${outside}°)`);
        this.journal.add('priority', { plan: ref(plan), state: st, outdoor: outside });
      }
      this.backupStates.set(plan.id, st);
      if (st === 'ac') {
        e.secondaryIdle = new Set(others.map((d) => d.id));
        e.key = `${e.key}|prio:ac`;
      } else {
        e.key = `${e.key}|prio:${st}`;
      }
    }
  }

  // ------------------------------------------------------------------ 3.0.0 : consommation

  sampleEnergy(ctx) {
    const readings = {};
    for (const d of Object.values(this.devices.devices || {})) {
      const v = this.devices.readMeter(d);
      if (v != null) readings[d.id] = v;
    }
    this.energy.sample(ctx.local.dateKey, readings);
  }

  /** Consommation d'un programme (appareils avec compteur), ou null. */
  planEnergy(plan, ctx) {
    const ids = this.devices.expandPlan(plan).filter((d) => this.devices.readMeter(d) != null).map((d) => d.id);
    return this.energy.summary(ids, ctx.local.dateKey);
  }

  /** Force la réapplication de tous les plans actifs. */
  async applyAll() {
    this.releaseHolds(new Date(), () => true);
    this.lastKeys.clear();
    await this.tick();
  }

  /** Force la réapplication d'un plan. */
  async applyPlan(planId) {
    this.releaseHolds(new Date(), (id, h) => h.plans.includes(planId));
    this.lastKeys.delete(planId);
    await this.tick();
  }

  async midnight() {
    this.log('Minuit : réinitialisation des réglages temporaires');
    for (const plan of this.repo.getAll()) {
      if (plan.thermostatMode === ThermostatMode.OverrideDay) {
        this.repo.patch(plan.id, { thermostatMode: ThermostatMode.Automatic }, { notify: false });
        this.lastKeys.delete(plan.id);
        this.emit('thermostat', plan.id);
      }
    }
    if (TEMPORARY_MODES.includes(this.mode)) {
      await this.setMode(Mode.Automatic);
    }
  }

  async setMode(mode) {
    const m = Number(mode);
    if (!ModeName[m]) throw new Error(this.homey.__('errors.unknown_mode', { value: mode }));
    if (m === this.mode) return;
    this.homey.settings.set(Settings.Mode, m);
    this.log(`Mode : ${ModeName[m]}`);
    this.journal.add('mode', { value: m });
    this.lastKeys.clear();
    this.emit('mode', m);
    if (this.setting(Settings.NotifyModeChange)) {
      await this.notify(this.homey.__('notification.mode', { mode: this.homey.__(`modes.${m}`) }));
    }
    await this.tick();
  }

  async setSeason(setting) {
    if (!Object.values(SeasonSetting).includes(setting)) throw new Error(this.homey.__('errors.unknown_season', { value: setting }));
    this.homey.settings.set(Settings.Season, setting);
    await this.tick();
  }

  async onSeasonChanged(season) {
    this.log(`Saison : ${season}`);
    this.journal.add('season', { value: season });
    this.lastKeys.clear();
    this.emit('season', season);
    if (this.setting(Settings.NotifySeasonChange)) {
      await this.notify(this.homey.__('notification.season', { season: this.homey.__(`seasons.${season}`) }));
    }
  }

  async notify(excerpt) {
    try {
      await this.homey.notifications.createNotification({ excerpt });
    } catch (e) {
      this.log('Notification impossible', e.message);
    }
  }

  /** État d'un plan, pour l'interface et les thermostats virtuels. */
  planStatus(plan, ctx = this.context()) {
    const evaluation = calc.evaluatePlan(plan, ctx);
    const devices = this.devices.expandPlan(plan);
    const temps = devices.map((d) => this.devices.measured(d)).filter((v) => typeof v === 'number');
    let average = temps.length ? Math.round((temps.reduce((a, b) => a + b, 0) / temps.length) * 10) / 10 : null;
    // sonde de la pièce (ou moyenne des sondes des zones) : sa mesure remplace la moyenne des appareils
    const zonesRoom = plan.room && plan.room.sensor === Room.ZONES_SENSOR;
    const zones = zonesRoom ? this.devices.readZones(plan) : null;
    const roomTemp = zonesRoom ? zones.value : (plan.room ? this.devices.readSensor(plan.room.sensor) : null);
    if (typeof roomTemp === 'number') average = Math.round(roomTemp * 10) / 10;
    // radiateurs on/off sans sonde choisie : température = moyenne des sondes des zones
    const hasSwitches = devices.some((d) => this.devices.isSwitchHeater(d));
    if (!plan.room && hasSwitches) {
      const z = this.devices.readZones(plan).value;
      if (typeof z === 'number') average = z;
    }
    const nextChange = plan.enabled ? calc.getNextChange(plan, ctx.local, ctx.now) : null;
    return {
      id: plan.id,
      name: plan.name,
      type: plan.type,
      enabled: plan.enabled,
      inSeason: calc.isPlanInSeason(plan, ctx.season, ctx.heatwave),
      outOfHeat: !calc.isPlanInSeason({ ...plan, season: 'always' }, ctx.season, ctx.heatwave), // 3.1.0 : écarté par l'option canicule
      occupants: plan.occupants ? occupantsMet(plan.occupants, ctx.users) : undefined, // 3.1.0 : true | false | null
      thermostatMode: plan.thermostatMode || ThermostatMode.Automatic,
      action: evaluation.action,
      source: evaluation.source,
      devices: devices.map((d) => d.id),
      temperature: average,
      room: plan.room ? {
        sensor: plan.room.sensor,
        name: zonesRoom ? this.homey.__('settings.plan.room_zones_short') : this.devices.sensorName(plan.room.sensor),
        mode: plan.room.mode,
        temperature: typeof roomTemp === 'number' ? roomTemp : null,
        sensors: zonesRoom ? zones.sensors.map((s) => ({ name: s.name, temperature: s.value })) : undefined,
        stale: zonesRoom
          ? zones.stale.map((s) => ({ key: s.key, name: s.name, temperature: s.value, lastUpdate: s.lastUpdate }))
          : (this.devices.isStale(plan.room.sensor) ? [{ key: plan.room.sensor, name: this.devices.sensorName(plan.room.sensor), lastUpdate: this.devices.sensorLastUpdate(plan.room.sensor) }] : []),
        regulation: this.regStates.get(plan.id) || null,
      } : null,
      switches: hasSwitches ? { regulation: this.switchStates.get(plan.id) || null } : null,
      preheat: this.preheating.has(plan.id) ? { ...this.preheating.get(plan.id) } : null,
      learnedRate: plan.type === PlanType.Heating || plan.type === PlanType.Cooling ? this.learner.info(plan.id, plan.type) : null,
      boost: this.boostStates.get(plan.id) === true,
      vacant: this.vacant.get(plan.id) === true,
      occupancy: plan.vacancy ? this.devices.occupancySensors(plan).map((x) => x.name) : undefined,
      priority: this.backupStates.get(plan.id) || null,
      energy: this.planEnergy(plan, ctx),
      held: this.devices.expandPlan(plan).filter((d) => this.isHeld(d.id))
        .map((d) => ({ name: d.name, until: this.holds.get(d.id).until })),
      windowStopped: (this.lastStopped.get(plan.id) || [])
        .map((id) => (this.devices.getDevice(id) || { name: id }).name),
      nextChange: nextChange ? nextChange.toISOString() : null,
    };
  }

  state() {
    const ctx = this.context();
    const plans = this.repo.getAll().map((p) => this.planStatus(p, ctx));
    const next = plans.map((p) => p.nextChange).filter(Boolean).sort()[0] || null;
    return {
      mode: ctx.mode,
      seasonSetting: this.seasonSetting,
      season: ctx.season,
      outdoor: this.outdoor.status(ctx.now),
      away: {
        ...this.awayState,
        override: this.presence.override,
        config: this.presence.config,
        users: this.presence.users,
      },
      timezone: this.timezone(),
      flows: this.flows ? this.flows.status() : null,
      companions: { // 3.1.0
        users: ctx.users,
        seasonPlan: this.companionState().seasonPlan,
        seasonPlanMid: this.setting(Settings.SeasonPlanMid),
      },
      version: this.homey.manifest ? this.homey.manifest.version : null,
      localDay: ctx.local.day,
      localMinutes: ctx.local.hour * 60 + ctx.local.minute,
      localTime: `${String(ctx.local.hour).padStart(2, '0')}:${String(ctx.local.minute).padStart(2, '0')}`,
      nextChange: next,
      plans,
      devices: this.devices.list(),
    };
  }

  /** Utilisé par le thermostat virtuel : consigne manuelle sur tous les appareils du plan. */
  async setManualTemperature(plan, value) {
    const action = { kind: ActionKind.Temperature, value: calc.clampTemperature(value) };
    const devices = this.devices.expandPlan(plan);
    await Promise.all(devices.map(async (d) => {
      try {
        await this.devices.apply(d, action, plan.type || PlanType.Heating);
      } catch (e) {
        this.log(`Échec manuel sur ${d.name}`, e.message);
      }
    }));
  }

  /**
   * Bouton « Tester » de l'interface : applique tout de suite une valeur aux
   * appareils d'un programme (enregistré ou non). La consigne reste en place
   * jusqu'au prochain changement du programme, ou jusqu'à « Revenir au programme ».
   */
  async testPlan(plan, value) {
    const action = calc.valueToAction(plan, value);
    if (!action) throw new Error(this.homey.__('errors.invalid_value'));
    const devices = this.devices.expandPlan(plan);
    const results = await Promise.all(devices.map(async (d) => {
      try {
        await this.devices.apply(d, action, plan.type || PlanType.Heating);
        return { id: d.id, name: d.name, ok: true };
      } catch (e) {
        return {
          id: d.id, name: d.name, ok: false, error: e.message,
        };
      }
    }));
    this.log(`Test « ${plan.name} » : ${JSON.stringify(action)} sur ${results.length} appareil(s)`);
    return { action, devices: results };
  }

  destroy() {
    if (this.interval) this.homey.clearInterval(this.interval);
    if (this.windowTimer) this.homey.clearTimeout(this.windowTimer);
    if (this.externalTimer) this.homey.clearTimeout(this.externalTimer);
    if (this.awayTimer) this.homey.clearTimeout(this.awayTimer);
    this.journal.flush();
    this.energy.flush();
  }

}

module.exports = { Controller };
