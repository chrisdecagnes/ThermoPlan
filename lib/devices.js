'use strict';

const { EventEmitter } = require('events');
const { ActionKind, PlanType } = require('./model');
const { ZONES_SENSOR } = require('./room');
const { Companions } = require('./companions');

const CAP = Object.freeze({
  Target: 'target_temperature',
  Measure: 'measure_temperature',
  Contact: 'alarm_contact',
  OnOff: 'onoff',
  Dim: 'dim',
  ThermostatMode: 'thermostat_mode',
});

const AC_CLASSES = ['airconditioning', 'heatpump'];
// 3.0.0 : capacités de détection de présence, par ordre de préférence
const OCCUPANCY_CAPS = ['alarm_presence', 'alarm_motion'];
// capacités d'état des climatiseurs surveillées (changement hors ThermoPlan)
const STATE_CAPS = [CAP.OnOff, CAP.ThermostatMode];

// valeurs de ventilation selon les marques
const FAN_AUTO = /auto/i;
const FAN_QUIET = /quiet|silen|night|nuit|sleep|calme|low_noise/i;
const FAN_MANUAL = /manual|fixed|fixe|manuel|level|speed|normal/i;

/**
 * Noms possibles des modes de `thermostat_mode` selon les fabricants
 * (Homey standard : heat/cool/auto/off ; Daikin : heating/cooling/auto/fanonly/dry...).
 */
const MODE_ALIASES = Object.freeze({
  cool: ['cool', 'cooling', 'cold', 'froid', 'refroidissement'],
  heat: ['heat', 'heating', 'hot', 'chaud', 'chauffage'],
  off: ['off', 'stop', 'arret', 'arrêt'],
});

/** Valeur réelle d'un mode pour un appareil (insensible à la casse), ou null. */
function findModeValue(values, wanted) {
  const aliases = MODE_ALIASES[wanted] || [wanted];
  for (const alias of aliases) {
    const hit = values.find((v) => String(v).toLowerCase() === alias);
    if (hit != null) return hit;
  }
  return null;
}
const FAN_CLASSES = ['fan'];
// radiateurs pilotés par un module tout-ou-rien (prise / relais « Branché : Radiateur »)
const HEATER_CLASSES = ['heater'];
const SWITCH_FROST_LIMIT = 7; // consigne ≤ 7 °C (hors-gel, fenêtre ouverte) : radiateur on/off éteint

function hasCap(device, cap) {
  return Array.isArray(device.capabilities) && device.capabilities.includes(cap);
}

function deviceClass(device) {
  return device.virtualClass || device.class;
}

/** Classification d'un appareil Homey pour l'interface et le pilotage. */
function describe(device) {
  const cls = deviceClass(device);
  const thermostat = hasCap(device, CAP.Target);
  const ac = thermostat && (AC_CLASSES.includes(cls) || hasCap(device, CAP.ThermostatMode));
  const fanSpeedCap = (device.capabilities || []).find((c) => c === CAP.Dim || c.startsWith('fan_speed'));
  const fan = FAN_CLASSES.includes(cls) && (hasCap(device, CAP.OnOff) || !!fanSpeedCap);
  // radiateur sans consigne, seulement marche / arrêt : ThermoPlan régule lui-même d'après la pièce
  const switchHeater = !thermostat && hasCap(device, CAP.OnOff) && HEATER_CLASSES.includes(cls);
  return {
    thermostat, ac, fan, switchHeater, fanSpeedCap: fanSpeedCap || null, cls,
  };
}

function isOwnDevice(device, appId) {
  const s = `${device.driverId || ''} ${device.driverUri || ''} ${device.ownerUri || ''}`;
  return s.includes(appId);
}

/**
 * Gestion des appareils Homey via l'API Web (homey-api, permission homey:manager:api).
 * Événement « measure » : (deviceId, valeur) quand une température mesurée change.
 *
 * - `devices` : appareils pilotables (thermostats, climatiseurs, ventilateurs) ;
 * - `sensors` : tous les appareils qui mesurent une température (choix de la
 *   sonde extérieure pour la saison automatique).
 */
class DeviceManager extends EventEmitter {

  constructor(homey, api, log) {
    super();
    this.homey = homey;
    this.api = api;
    this.log = log || (() => {});
    this.devices = {};
    this.contacts = {}; // capteurs d'ouverture : id -> { id, name, zone, device }
    this.contactInst = {};
    this.roomInst = {}; // sondes de pièce suivies : clé -> instance
    this.roomSeen = {}; // 2.17.0 : clé -> horodatage de la dernière mesure reçue
    // 3.0.0 : détecteurs de présence (pièce vide) et compteurs d'énergie
    this.occupancy = {}; // id -> { device, cap }
    this.occInst = {}; // id -> instance
    this.occActive = {}; // id -> horodatage de la dernière présence vue
    this.meterInst = {}; // id appareil -> instance meter_power
    this.offByUs = new Set(); // appareils éteints par ThermoPlan (fenêtre, attente, arrêt programmé)
    this.sensors = {}; // clé -> { device, cap } (clé = id de l'appareil, ou id:sous-capacité)
    this.zones = {};
    this.instances = {};
    // 2.16.3 : suivi en temps réel de l'état (marche / mode) des climatiseurs pilotés,
    // pour repérer un arrêt ou un changement de mode fait hors de ThermoPlan
    this.stateInst = {}; // id appareil -> { capacité: instance }
    this.expected = {}; // id appareil -> { capacité: dernière valeur envoyée par ThermoPlan }
    this.sensorWatch = null; // { key, inst } : sonde extérieure suivie
    this.appId = homey.manifest ? homey.manifest.id : '';
    // 3.1.0 : habitants UserPlan et saison SeasonPlan, suivis en direct
    this.companions = new Companions(this.log);
  }

  async init() {
    await this.refresh();
    try {
      await this.api.devices.connect();
      this.api.devices.on('device.create', () => this.refreshSoon());
      this.api.devices.on('device.update', () => this.refreshSoon());
      this.api.devices.on('device.delete', () => this.refreshSoon());
      await this.api.zones.connect();
      this.api.zones.on('zone.create', () => this.refreshSoon());
      this.api.zones.on('zone.update', () => this.refreshSoon());
      this.api.zones.on('zone.delete', () => this.refreshSoon());
    } catch (e) {
      this.log('Abonnement aux événements impossible', e.message);
    }
    // filet de sécurité : rafraîchissement complet toutes les heures
    this.homey.setInterval(() => this.refresh().catch((e) => this.log('refresh', e.message)), 60 * 60 * 1000);
  }

  refreshSoon() {
    if (this.refreshTimer) return;
    this.refreshTimer = this.homey.setTimeout(() => {
      this.refreshTimer = null;
      this.refresh().catch((e) => this.log('refresh', e.message));
    }, 5000);
  }

  async refresh() {
    const all = await this.api.devices.getDevices();
    try {
      this.companions.sync(all);
    } catch (e) {
      this.log('UserPlan / SeasonPlan', e.message);
    }
    const next = {};
    const sensors = {};
    const contacts = {};
    const occupancy = {};
    for (const d of Object.values(all || {})) {
      if (isOwnDevice(d, this.appId)) continue;
      // 3.0.0 : détecteurs de présence / de mouvement (pièce vide)
      const occCap = OCCUPANCY_CAPS.find((c) => hasCap(d, c));
      if (occCap) occupancy[d.id] = { device: d, cap: occCap };
      if (hasCap(d, CAP.Contact)) {
        contacts[d.id] = {
          id: d.id, name: d.name, zone: d.zone, device: d,
        };
      }
      for (const cap of d.capabilities || []) {
        // measure_temperature et ses sous-capacités (ex. measure_temperature.outdoorTemperature des clims Daikin)
        if (cap === CAP.Measure) sensors[d.id] = { device: d, cap };
        else if (cap.startsWith(`${CAP.Measure}.`)) sensors[`${d.id}:${cap}`] = { device: d, cap };
      }
      const info = describe(d);
      if (!info.thermostat && !info.fan && !info.switchHeater) continue;
      next[d.id] = d;
    }

    // détacher les écouteurs des appareils disparus
    for (const id of Object.keys(this.instances)) {
      if (!next[id]) this.detach(id);
    }
    for (const id of Object.keys(this.stateInst)) {
      if (!next[id]) this.detachState(id);
    }
    this.devices = next;
    this.sensors = sensors;
    for (const id of Object.keys(this.contactInst)) {
      if (!contacts[id]) this.detachContact(id);
    }
    this.contacts = contacts;
    for (const id of Object.keys(this.occInst)) {
      if (!occupancy[id]) this.detachOccupancy(id);
    }
    this.occupancy = occupancy;
    for (const id of Object.keys(this.meterInst)) {
      if (!next[id]) this.detachMeter(id);
    }
    for (const c of Object.values(contacts)) this.attachContact(c.device);
    for (const d of Object.values(next)) {
      this.attach(d);
      this.attachState(d);
    }
    if (this.sensorWatch && !sensors[this.sensorWatch.key]) this.unwatch();
    for (const key of Object.keys(this.roomInst)) {
      if (!sensors[key]) this.unwatchRoom(key);
    }

    this.zones = (await this.api.zones.getZones()) || {};
    this.log(`${Object.keys(this.devices).length} appareils pilotables, ${Object.keys(this.sensors).length} sondes, ${Object.keys(this.zones).length} zones`);
  }

  attach(device) {
    if (this.instances[device.id] || !hasCap(device, CAP.Measure)) return;
    try {
      this.instances[device.id] = device.makeCapabilityInstance(CAP.Measure, (value) => {
        this.emit('measure', device.id, value);
      });
    } catch (e) {
      this.log(`Écoute impossible sur ${device.name}`, e.message);
    }
  }

  /**
   * Écoute marche / arrêt et mode des climatiseurs : garde la valeur à jour (la copie
   * renvoyée par l'API n'est pas mise à jour quand l'appareil change) et signale par
   * l'événement « external » un changement qui ne vient pas de ThermoPlan.
   */
  attachState(device) {
    if (!describe(device).ac) return;
    const watched = this.stateInst[device.id] || (this.stateInst[device.id] = {});
    for (const cap of STATE_CAPS) {
      if (watched[cap] || !hasCap(device, cap)) continue;
      try {
        watched[cap] = device.makeCapabilityInstance(cap, (value) => {
          const d = this.devices[device.id] || device;
          if (d.capabilitiesObj && d.capabilitiesObj[cap]) d.capabilitiesObj[cap].value = value;
          const exp = this.expected[device.id];
          if (exp && Object.prototype.hasOwnProperty.call(exp, cap) && exp[cap] !== value) {
            this.emit('external', device.id, cap, value, exp[cap]);
          }
        });
      } catch (e) {
        this.log(`Écoute impossible sur ${device.name} (${cap})`, e.message);
      }
    }
  }

  detachState(id) {
    for (const inst of Object.values(this.stateInst[id] || {})) {
      if (inst && typeof inst.destroy === 'function') {
        try { inst.destroy(); } catch (e) { /* ignoré */ }
      }
    }
    delete this.stateInst[id];
    delete this.expected[id];
  }

  attachContact(device) {
    if (this.contactInst[device.id]) return;
    try {
      this.contactInst[device.id] = device.makeCapabilityInstance(CAP.Contact, (value) => {
        this.emit('contact', device.id, value);
      });
    } catch (e) {
      this.log(`Écoute impossible sur ${device.name}`, e.message);
    }
  }

  detachContact(id) {
    const inst = this.contactInst[id];
    if (inst && typeof inst.destroy === 'function') {
      try { inst.destroy(); } catch (e) { /* ignoré */ }
    }
    delete this.contactInst[id];
  }

  /** État d'un capteur d'ouverture : true = ouvert. */
  contactValue(id) {
    const c = this.contacts[id];
    if (!c) return null;
    const inst = this.contactInst[id];
    if (inst && inst.value != null) return inst.value === true;
    const o = c.device.capabilitiesObj && c.device.capabilitiesObj[CAP.Contact];
    return o ? o.value === true : null;
  }

  /** Capteurs d'ouverture, pour l'interface. */
  listContacts() {
    return Object.values(this.contacts).map((c) => ({
      id: c.id,
      name: c.name,
      zone: c.zone,
      zoneName: this.zones[c.zone] ? this.zones[c.zone].name : '',
      open: this.contactValue(c.id),
    })).sort((a, b) => a.zoneName.localeCompare(b.zoneName) || a.name.localeCompare(b.name));
  }

  detach(id) {
    const inst = this.instances[id];
    if (inst && typeof inst.destroy === 'function') {
      try { inst.destroy(); } catch (e) { /* ignoré */ }
    }
    delete this.instances[id];
  }

  getDevice(id) {
    return this.devices[id];
  }

  sensorName(key) {
    const s = this.sensors[key];
    if (!s) return null;
    if (s.cap === CAP.Measure) return s.device.name;
    const c = s.device.capabilitiesObj && s.device.capabilitiesObj[s.cap];
    return `${s.device.name} – ${(c && c.title) || s.cap.slice(CAP.Measure.length + 1)}`;
  }

  getSensor(key) {
    return this.sensors[key] ? { id: key, name: this.sensorName(key) } : null;
  }

  unwatch() {
    if (this.sensorWatch && this.sensorWatch.inst && typeof this.sensorWatch.inst.destroy === 'function') {
      try { this.sensorWatch.inst.destroy(); } catch (e) { /* ignoré */ }
    }
    this.sensorWatch = null;
  }

  /** Suit en temps réel la sonde extérieure (une seule à la fois). */
  watch(key) {
    if (this.sensorWatch && this.sensorWatch.key === key) return;
    this.unwatch();
    const s = this.sensors[key];
    if (!s) return;
    let inst = null;
    try {
      inst = s.device.makeCapabilityInstance(s.cap, () => {});
    } catch (e) {
      this.log(`Écoute impossible sur ${this.sensorName(key)}`, e.message);
    }
    this.sensorWatch = { key, inst };
  }

  /**
   * 2.17.0 : durée sans nouvelle mesure au-delà de laquelle une sonde de pièce est
   * écartée (réglage « sensor_stale_hours », 0 = jamais). 3 h par défaut.
   */
  staleLimitMs() {
    let h = null;
    try { h = this.homey.settings.get('sensor_stale_hours'); } catch (e) { /* réglage illisible */ }
    const n = Number(h == null ? 3 : h);
    return Number.isFinite(n) && n > 0 ? n * 3600000 : null;
  }

  /** Horodatage (ms) de la dernière mesure connue d'une sonde, ou null. */
  sensorLastUpdate(key) {
    const s = this.sensors[key];
    if (!s) return null;
    const c = s.device.capabilitiesObj && s.device.capabilitiesObj[s.cap];
    const api = c && c.lastUpdated ? new Date(c.lastUpdated).getTime() : null;
    const seen = this.roomSeen[key] || null;
    const t = Math.max(Number.isFinite(api) ? api : 0, seen || 0);
    return t > 0 ? t : null;
  }

  /** Sonde muette : aucune mesure depuis plus longtemps que la limite. */
  isStale(key, now = Date.now()) {
    const limit = this.staleLimitMs();
    if (!limit) return false;
    const t = this.sensorLastUpdate(key);
    return t != null && now - t > limit;
  }

  // ------------------------------------------------------------------ 3.0.0 : pièce vide

  /** Zones d'un programme : zones cochées et zones de ses appareils. */
  planZones(plan) {
    const zones = new Set(plan.zones || []);
    for (const id of plan.devices || []) {
      const d = this.devices[id] || (this.sensors[id] && this.sensors[id].device);
      if (d && d.zone) zones.add(d.zone);
    }
    return zones;
  }

  /** Détecteurs de présence d'un programme : choisis, sinon ceux de ses zones. */
  occupancySensors(plan) {
    const picked = plan.vacancy && Array.isArray(plan.vacancy.sensors) && plan.vacancy.sensors.length ? plan.vacancy.sensors : null;
    const zones = this.planZones(plan);
    return Object.values(this.occupancy)
      .filter((o) => (picked ? picked.includes(o.device.id) : zones.has(o.device.zone)) && o.device.available !== false)
      .map((o) => ({ id: o.device.id, name: o.device.name, cap: o.cap }));
  }

  watchOccupancy(id) {
    const o = this.occupancy[id];
    if (!o || this.occInst[id]) return;
    try {
      this.occInst[id] = o.device.makeCapabilityInstance(o.cap, (value) => {
        // présence vue (ou fin de présence : la pièce était occupée jusqu'à maintenant)
        this.occActive[id] = Date.now();
        if (o.device.capabilitiesObj && o.device.capabilitiesObj[o.cap]) o.device.capabilitiesObj[o.cap].value = value;
        this.emit('occupancy', id, value);
      });
    } catch (e) {
      this.log(`Présence impossible à suivre : ${o.device.name}`, e.message);
    }
  }

  detachOccupancy(id) {
    const inst = this.occInst[id];
    if (inst && typeof inst.destroy === 'function') {
      try { inst.destroy(); } catch (e) { /* ignoré */ }
    }
    delete this.occInst[id];
  }

  /**
   * Dernière présence d'un détecteur (ms) : maintenant s'il détecte, sinon la
   * dernière fin de détection connue (mesure en direct ou lastUpdated de Homey).
   */
  occupancyLastActive(id, now = Date.now()) {
    const o = this.occupancy[id];
    if (!o) return null;
    this.watchOccupancy(id);
    const inst = this.occInst[id];
    const c = o.device.capabilitiesObj && o.device.capabilitiesObj[o.cap];
    const value = inst && inst.value != null ? inst.value : (c ? c.value : null);
    if (value === true) return now;
    const api = c && c.lastUpdated ? new Date(c.lastUpdated).getTime() : null;
    const t = Math.max(Number.isFinite(api) ? api : 0, this.occActive[id] || 0);
    return t > 0 ? t : null;
  }

  // ------------------------------------------------------------------ 3.0.0 : énergie

  /** Compteur d'énergie (kWh) d'un appareil, suivi en direct, ou null. */
  readMeter(device) {
    if (!hasCap(device, 'meter_power')) return null;
    if (!this.meterInst[device.id]) {
      try {
        this.meterInst[device.id] = device.makeCapabilityInstance('meter_power', (value) => {
          if (device.capabilitiesObj && device.capabilitiesObj.meter_power) device.capabilitiesObj.meter_power.value = value;
        });
      } catch (e) {
        this.meterInst[device.id] = { value: null };
      }
    }
    const inst = this.meterInst[device.id];
    const c = device.capabilitiesObj && device.capabilitiesObj.meter_power;
    const v = inst && inst.value != null ? inst.value : (c ? c.value : null);
    return typeof v === 'number' ? v : null;
  }

  detachMeter(id) {
    const inst = this.meterInst[id];
    if (inst && typeof inst.destroy === 'function') {
      try { inst.destroy(); } catch (e) { /* ignoré */ }
    }
    delete this.meterInst[id];
  }

  /** Température d'une sonde de pièce (suivie en temps réel, plusieurs à la fois). */
  readSensor(key, { allowStale = false } = {}) {
    const s = this.sensors[key];
    if (!s || s.device.available === false) return null;
    if (!this.roomInst[key]) {
      try {
        this.roomInst[key] = s.device.makeCapabilityInstance(s.cap, (value) => {
          this.roomSeen[key] = Date.now();
          this.emit('room', key, value);
        });
      } catch (e) {
        this.roomInst[key] = { value: null, destroy() {} };
        this.log(`Écoute impossible sur ${this.sensorName(key)}`, e.message);
      }
    }
    const inst = this.roomInst[key];
    let v = inst && inst.value != null ? inst.value : null;
    if (v == null) {
      const c = s.device.capabilitiesObj && s.device.capabilitiesObj[s.cap];
      v = c ? c.value : null;
    }
    if (!allowStale && this.isStale(key)) return null;
    return typeof v === 'number' ? v : null;
  }

  unwatchRoom(key) {
    const inst = this.roomInst[key];
    if (inst && typeof inst.destroy === 'function') {
      try { inst.destroy(); } catch (e) { /* ignoré */ }
    }
    delete this.roomInst[key];
    delete this.roomSeen[key];
  }

  /** Température mesurée par une sonde (null si inconnue ou indisponible). */
  sensorValue(key) {
    const s = this.sensors[key];
    if (!s || s.device.available === false) return null;
    this.watch(key);
    const inst = this.sensorWatch && this.sensorWatch.inst;
    let v = inst && inst.value != null ? inst.value : null;
    if (v == null) {
      const c = s.device.capabilitiesObj && s.device.capabilitiesObj[s.cap];
      v = c ? c.value : null;
    }
    return typeof v === 'number' ? v : null;
  }

  /**
   * Sondes utilisées pour « Moyenne des sondes des zones du programme » :
   * capacité measure_temperature principale (pas les sous-capacités, ex. température
   * extérieure d'une clim) des appareils situés dans les zones du programme
   * (zones cochées + zones des appareils choisis un par un).
   * Les sondes intégrées aux appareils pilotés (têtes thermostatiques, clims…) mesurent
   * près de la source de chaleur : elles ne sont retenues que s'il n'y a aucune autre sonde.
   * Si des sondes ont été cochées à la main (`plan.room.zoneSensors`), seules celles-ci comptent.
   */
  zoneSensors(plan) {
    const picked = plan.room && Array.isArray(plan.room.zoneSensors) ? plan.room.zoneSensors : null;
    if (picked) {
      return picked
        .filter((key) => this.sensors[key] && this.sensors[key].device.available !== false)
        .map((key) => ({ key, name: this.sensorName(key) }));
    }
    const zones = new Set(plan.zones || []);
    for (const id of plan.devices || []) {
      const d = this.devices[id] || (this.sensors[id] && this.sensors[id].device);
      if (d && d.zone) zones.add(d.zone);
    }
    const controlled = new Set(this.expandPlan(plan).map((d) => d.id));
    const all = Object.entries(this.sensors)
      .filter(([, s]) => s.cap === CAP.Measure && zones.has(s.device.zone) && s.device.available !== false)
      .map(([key, s]) => ({ key, name: s.device.name, own: controlled.has(s.device.id) }));
    const others = all.filter((s) => !s.own);
    return (others.length ? others : all).map(({ key, name }) => ({ key, name }));
  }

  /**
   * Moyenne (au dixième) des sondes des zones du programme, et détail des mesures.
   * Les sondes muettes (2.17.0) sont écartées et listées dans `stale`.
   */
  readZones(plan) {
    const now = Date.now();
    const all = this.zoneSensors(plan);
    const stale = all.filter((s) => this.isStale(s.key, now))
      .map((s) => ({ ...s, value: this.readSensor(s.key, { allowStale: true }), lastUpdate: this.sensorLastUpdate(s.key) }));
    const staleKeys = new Set(stale.map((s) => s.key));
    const sensors = all.filter((s) => !staleKeys.has(s.key)).map((s) => ({ ...s, value: this.readSensor(s.key) }))
      .filter((s) => typeof s.value === 'number');
    const value = sensors.length
      ? Math.round((sensors.reduce((a, s) => a + s.value, 0) / sensors.length) * 10) / 10 : null;
    return { value, sensors, stale };
  }

  /** Température de la pièce d'un programme : sonde choisie ou moyenne des zones (null si aucune). */
  readRoom(plan) {
    if (!plan || !plan.room || !plan.room.sensor) return null;
    if (plan.room.sensor === ZONES_SENSOR) return this.readZones(plan).value;
    return this.readSensor(plan.room.sensor);
  }

  /** Appareils d'un plan (appareils explicites + appareils de ses zones), filtrés par type. */
  expandPlan(plan) {
    const ids = new Set(plan.devices || []);
    const zones = new Set(plan.zones || []);
    const out = [];
    for (const d of Object.values(this.devices)) {
      if (!ids.has(d.id) && !zones.has(d.zone)) continue;
      if (!this.supports(d, plan.type)) continue;
      out.push(d);
    }
    return out;
  }

  supports(device, type) {
    const info = describe(device);
    if (type === PlanType.Fan) return info.fan;
    if (type === PlanType.Cooling) return info.ac || (info.thermostat && deviceClass(device) !== 'heater');
    return info.thermostat || info.switchHeater;
  }

  /** 3.0.0 : climatiseur / pompe à chaleur ? */
  isAc(device) {
    return describe(device).ac;
  }

  /** Radiateur tout-ou-rien (module on/off) ? */
  isSwitchHeater(device) {
    return describe(device).switchHeater;
  }

  value(device, cap) {
    const c = device.capabilitiesObj && device.capabilitiesObj[cap];
    if (cap === CAP.Measure && this.instances[device.id] && this.instances[device.id].value != null) {
      return this.instances[device.id].value;
    }
    const st = this.stateInst[device.id] && this.stateInst[device.id][cap];
    if (st && st.value != null) return st.value;
    return c ? c.value : null;
  }

  measured(device) {
    const v = this.value(device, CAP.Measure);
    return typeof v === 'number' ? v : null;
  }

  async setCap(device, capabilityId, value) {
    if (STATE_CAPS.includes(capabilityId) && this.stateInst[device.id]) {
      (this.expected[device.id] || (this.expected[device.id] = {}))[capabilityId] = value;
    }
    const current = this.value(device, capabilityId);
    if (current === value) return false;
    if (this.homey.app.dryRun) {
      this.log(`[simulation] ${device.name}.${capabilityId} = ${value}`);
      return true;
    }
    await this.api.devices.setCapabilityValue({ deviceId: device.id, capabilityId, value });
    if (device.capabilitiesObj && device.capabilitiesObj[capabilityId]) {
      device.capabilitiesObj[capabilityId].value = value;
    }
    return true;
  }

  adjustTemperature(device, target) {
    const c = device.capabilitiesObj && device.capabilitiesObj[CAP.Target];
    let t = target;
    if (c) {
      if (typeof c.max === 'number' && t > c.max) t = c.max;
      if (typeof c.min === 'number' && t < c.min) t = c.min;
      if (typeof c.step === 'number' && c.step > 0) t = Math.round(t / c.step) * c.step;
      t = Math.round(t * 100) / 100;
    }
    return t;
  }

  modeValues(device) {
    const c = device.capabilitiesObj && device.capabilitiesObj[CAP.ThermostatMode];
    return c && Array.isArray(c.values) ? c.values.map((v) => v.id) : [];
  }

  /**
   * Applique une action à un appareil.
   * @param {object} device appareil homey-api
   * @param {object} action { kind, value | speed }
   * @param {string} planType type du plan qui a produit l'action
   * @returns {Promise<{changed:boolean, value?:any}>}
   */
  async apply(device, action, planType) {
    if (!device.available && device.available !== undefined) {
      throw new Error(this.homey.__('errors.device_unavailable'));
    }
    const info = describe(device);
    let changed = false;

    // radiateur tout-ou-rien : marche pour une consigne de confort, arrêt pour le hors-gel (≤ 7 °C)
    if (info.switchHeater && action.kind === ActionKind.Temperature) {
      const on = action.value > SWITCH_FROST_LIMIT;
      changed = await this.setCap(device, CAP.OnOff, on);
      if (on) this.offByUs.delete(device.id); else this.offByUs.add(device.id);
      return { changed, value: on };
    }

    if (action.kind === ActionKind.Temperature) {
      const isAc = info.ac;
      // rallumer les climatiseurs, et tout appareil que ThermoPlan a lui-même éteint
      if ((isAc || this.offByUs.has(device.id)) && hasCap(device, CAP.OnOff)) changed = (await this.setCap(device, CAP.OnOff, true)) || changed;
      this.offByUs.delete(device.id);
      if (hasCap(device, CAP.ThermostatMode)) {
        const values = this.modeValues(device);
        const wanted = findModeValue(values, planType === PlanType.Cooling ? 'cool' : 'heat');
        const offValue = findModeValue(values, 'off');
        const current = this.value(device, CAP.ThermostatMode);
        // On ne force le mode que sur les climatiseurs/PAC, ou si l'appareil était éteint via ce mode
        if (wanted != null && (isAc || (offValue != null && current === offValue))) {
          changed = (await this.setCap(device, CAP.ThermostatMode, wanted)) || changed;
        }
      }
      const t = this.adjustTemperature(device, action.value);
      changed = (await this.setCap(device, CAP.Target, t)) || changed;
      if (action.fan !== undefined) changed = (await this.applyAcFan(device, action.fan)) || changed;
      if (action.boost !== undefined) changed = (await this.applyBoost(device, action.boost)) || changed;
      return { changed, value: t };
    }

    if (action.kind === ActionKind.Off) {
      if (hasCap(device, CAP.OnOff)) {
        changed = await this.setCap(device, CAP.OnOff, false);
        this.offByUs.add(device.id);
      } else if (hasCap(device, CAP.ThermostatMode) && findModeValue(this.modeValues(device), 'off') != null) {
        changed = await this.setCap(device, CAP.ThermostatMode, findModeValue(this.modeValues(device), 'off'));
      } else if (planType === PlanType.Heating && hasCap(device, CAP.Target)) {
        // tête thermostatique sans arrêt possible : hors-gel
        const t = this.adjustTemperature(device, 7);
        changed = await this.setCap(device, CAP.Target, t);
        return { changed, value: t };
      }
      return { changed, value: 'off' };
    }

    if (action.kind === ActionKind.Fan) {
      if (action.speed <= 0) {
        if (hasCap(device, CAP.OnOff)) changed = await this.setCap(device, CAP.OnOff, false);
        else if (info.fanSpeedCap) changed = await this.setCap(device, info.fanSpeedCap, this.scaleSpeed(device, info.fanSpeedCap, 0));
        return { changed, value: 0 };
      }
      if (hasCap(device, CAP.OnOff)) changed = (await this.setCap(device, CAP.OnOff, true)) || changed;
      const fc = this.acFanCaps(device);
      if (action.mode) {
        changed = (await this.applyAcFan(device, action.mode, true)) || changed;
      } else if (fc.speed) {
        // vitesse par niveaux (fan_speed low/medium/high…) : 1/N…1 → niveau 1…N
        changed = (await this.applyAcFan(device, action.speed, true)) || changed;
      } else if (info.fanSpeedCap) {
        changed = (await this.setCap(device, info.fanSpeedCap, this.scaleSpeed(device, info.fanSpeedCap, action.speed))) || changed;
      }
      return { changed, value: action.speed };
    }
    return { changed: false };
  }

  /** 2.17.0 : capacité « mode puissant » d'un climatiseur (powerful, boost, turbo), ou null. */
  boostCap(device) {
    return (device.capabilities || []).find((c) => /powerful|boost|turbo/i.test(c)) || null;
  }

  /** Active ou coupe le mode puissant (booléen, ou énumération on/off). */
  async applyBoost(device, on) {
    const cap = this.boostCap(device);
    if (!cap) return false;
    const c = device.capabilitiesObj && device.capabilitiesObj[cap];
    if (c && Array.isArray(c.values) && c.values.length) {
      const ids = c.values.map((v) => v.id);
      const want = on ? ids.find((v) => /^(on|true|1|enabled?)$/i.test(String(v))) : ids.find((v) => /^(off|false|0|disabled?)$/i.test(String(v)));
      return want != null ? this.setCap(device, cap, want) : false;
    }
    return this.setCap(device, cap, !!on);
  }

  /**
   * Capacités de ventilation d'un climatiseur : « vitesse » (fan_speed, fan_mode.speed,
   * fan_level…) et « mode » (fan_mode, fan_mode.mode, thermostat_fan_mode…).
   */
  acFanCaps(device) {
    const caps = (device.capabilities || []).filter((c) => /fan/i.test(c) && !/powerful|swing|onoff/i.test(c));
    const speed = caps.find((c) => /(speed|level|rate|strength)/i.test(c)) || null;
    const mode = caps.find((c) => c !== speed && /mode/i.test(c)) || null;
    return { speed, mode };
  }

  /** Toutes les valeurs des capacités de ventilation (mode + vitesse). */
  fanValues(device) {
    const { speed, mode } = this.acFanCaps(device);
    return [...(mode ? this.capValues(device, mode) : []), ...(speed ? this.capValues(device, speed) : [])];
  }

  capValues(device, cap) {
    const c = device.capabilitiesObj && device.capabilitiesObj[cap];
    return c && Array.isArray(c.values) ? c.values.map((v) => String(v.id)) : [];
  }

  /** Nombre de niveaux de vitesse réglables (hors auto / silence), 0 si aucun. */
  acFanLevels(device) {
    const { speed, mode } = this.acFanCaps(device);
    if (!speed && !mode) return 0;
    if (speed) {
      const vals = this.capValues(device, speed).filter((v) => !FAN_AUTO.test(v) && !FAN_QUIET.test(v));
      if (vals.length) return vals.length;
      const c = device.capabilitiesObj && device.capabilitiesObj[speed];
      if (c && typeof c.min === 'number' && typeof c.max === 'number' && typeof c.step === 'number' && c.step > 0) {
        return Math.min(10, Math.round((c.max - c.min) / c.step) + 1);
      }
      return 5;
    }
    return 0;
  }

  /** Applique la ventilation d'une plage ('auto', 'quiet' ou niveau 0..1). */
  async applyAcFan(device, fan, fanScale = false) {
    const { speed, mode } = this.acFanCaps(device);
    if (!speed && !mode) return false;
    const modeVals = mode ? this.capValues(device, mode) : [];
    const speedVals = speed ? this.capValues(device, speed) : [];
    const find = (vals, re) => vals.find((v) => re.test(v));
    let changed = false;
    if (fan === 'auto' || fan === 'quiet') {
      const re = fan === 'auto' ? FAN_AUTO : FAN_QUIET;
      const m = find(modeVals, re);
      if (m != null) return this.setCap(device, mode, m);
      const s = find(speedVals, re);
      if (s != null) return this.setCap(device, speed, s);
      if (fan === 'quiet' && speed) return this.applyAcFan(device, fanScale ? 0.01 : 0, fanScale); // à défaut : vitesse minimale
      return false;
    }
    if (typeof fan !== 'number' || !speed) return false;
    // vitesse fixe : sortir du mode auto / silence si le mode est séparé
    if (mode && modeVals.length) {
      const cur = String(this.value(device, mode));
      if (FAN_AUTO.test(cur) || FAN_QUIET.test(cur)) {
        const manual = modeVals.find((v) => FAN_MANUAL.test(v)) || modeVals.find((v) => !FAN_AUTO.test(v) && !FAN_QUIET.test(v));
        if (manual != null) changed = (await this.setCap(device, mode, manual)) || changed;
      }
    }
    const levels = speedVals.filter((v) => !FAN_AUTO.test(v) && !FAN_QUIET.test(v));
    let value;
    const n = levels.length;
    // clim : 0..1 → niveaux 1..N ; ventilateur : 0 = arrêt, donc 1/N..1 → niveaux 1..N
    const idx = fanScale ? Math.max(0, Math.ceil(fan * n - 0.05) - 1) : Math.round(fan * (n - 1));
    if (n) value = levels[Math.min(n - 1, idx)];
    else value = this.scaleSpeed(device, speed, fan);
    const c = device.capabilitiesObj && device.capabilitiesObj[speed];
    if (c && typeof c.value === 'number' && typeof value === 'string') value = Number(value);
    changed = (await this.setCap(device, speed, value)) || changed;
    return changed;
  }

  scaleSpeed(device, cap, speed) {
    const c = device.capabilitiesObj && device.capabilitiesObj[cap];
    if (c && Array.isArray(c.values) && c.values.length) {
      // capacité de type « enum » (ex. low/medium/high) : on choisit la valeur la plus proche
      const idx = Math.min(c.values.length - 1, Math.round(speed * (c.values.length - 1)));
      return c.values[idx].id;
    }
    const min = c && typeof c.min === 'number' ? c.min : 0;
    const max = c && typeof c.max === 'number' ? c.max : 1;
    let v = min + (max - min) * speed;
    if (c && typeof c.step === 'number' && c.step > 0) v = Math.round(v / c.step) * c.step;
    return Math.round(v * 100) / 100;
  }

  /** Liste simplifiée pour l'interface de réglages. */
  list() {
    return Object.values(this.devices).map((d) => {
      const info = describe(d);
      return {
        id: d.id,
        name: d.name,
        zone: d.zone,
        zoneName: this.zones[d.zone] ? this.zones[d.zone].name : '',
        class: info.cls,
        thermostat: info.thermostat,
        switchHeater: info.switchHeater,
        ac: info.ac,
        fan: info.fan,
        available: d.available !== false,
        temperature: this.measured(d),
        targetTemperature: this.value(d, CAP.Target),
        onoff: this.value(d, CAP.OnOff),
        thermostatMode: this.value(d, CAP.ThermostatMode),
        acFanLevels: info.ac || info.fan ? this.acFanLevels(d) : 0,
        acFanQuiet: info.ac || info.fan ? this.fanValues(d).some((v) => FAN_QUIET.test(v)) : false,
        acFanAuto: info.ac || info.fan ? this.fanValues(d).some((v) => FAN_AUTO.test(v)) : false,
        boost: info.ac && !!this.boostCap(d),
        meter: hasCap(d, 'meter_power'),
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Sondes de température, pour le choix de la sonde extérieure. */
  listSensors() {
    return Object.entries(this.sensors).map(([key, s]) => {
      const c = s.device.capabilitiesObj && s.device.capabilitiesObj[s.cap];
      const v = s.cap === CAP.Measure ? this.measured(s.device) : (c ? c.value : null);
      return {
        id: key,
        name: this.sensorName(key),
        zone: s.device.zone || null,
        zoneName: this.zones[s.device.zone] ? this.zones[s.device.zone].name : '',
        class: deviceClass(s.device),
        outdoor: /outdoor|outside|exterieur|extérieur/i.test(`${s.cap} ${c && c.title}`),
        temperature: typeof v === 'number' ? v : null,
        stale: s.cap === CAP.Measure ? this.isStale(key) : false,
        lastUpdate: this.sensorLastUpdate(key),
      };
    }).sort((a, b) => (b.outdoor - a.outdoor) || a.name.localeCompare(b.name));
  }

  listZones() {
    return Object.values(this.zones).map((z) => ({ id: z.id, name: z.name, parent: z.parent || null }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  destroy() {
    for (const id of Object.keys(this.instances)) this.detach(id);
    for (const id of Object.keys(this.stateInst)) this.detachState(id);
    for (const id of Object.keys(this.contactInst)) this.detachContact(id);
    for (const key of Object.keys(this.roomInst)) this.unwatchRoom(key);
    for (const id of Object.keys(this.occInst)) this.detachOccupancy(id);
    for (const id of Object.keys(this.meterInst)) this.detachMeter(id);
    this.companions.destroy();
    this.unwatch();
  }

  /** 3.0.0 : détecteurs de présence (choix des détecteurs pour « pièce vide »). */
  listOccupancy() {
    return Object.values(this.occupancy).map((o) => {
      const zone = this.zones[o.device.zone];
      return {
        id: o.device.id, name: o.device.name, zone: o.device.zone, zoneName: zone ? zone.name : '', cap: o.cap,
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

}

module.exports = {
  DeviceManager, describe, findModeValue, CAP,
};
