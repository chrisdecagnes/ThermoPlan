'use strict';

/**
 * 3.1.0 — Applications compagnons :
 *  - UserPlan   : état de chaque habitant (télétravail, présent, endormi, congés) ;
 *  - SeasonPlan : saison réelle (dates météo + températures) et canicule.
 *
 * Options d'un programme :
 *  plan.occupants = { enabled: true, users: [ids appareils UserPlan] (vide = tout le monde),
 *                     state: 'telework'|'present'|'away'|'asleep'|'awake'|'holiday',
 *                     match: 'any'|'all', value: valeur de plage (consigne, arrêt, vitesse) }
 *     → les plages ne s'appliquent que si la condition est remplie ; sinon « value ».
 *  plan.heat      = 'only' | 'never' (climatisation / ventilation) : seulement / jamais en canicule.
 *
 * Réglage global « Saison : SeasonPlan » : hiver → chauffage, été → climatisation,
 * printemps / automne → mi-saison (ou chauffage, au choix), canicule → climatisation.
 */
const { EventEmitter } = require('events');

const OCC_STATES = ['telework', 'present', 'away', 'asleep', 'awake', 'holiday'];
const USER_CAPS = ['userplan_telework', 'userplan_present', 'userplan_asleep', 'userplan_holiday'];
const SEASON_CAPS = ['seasonplan_season', 'seasonplan_heatwave'];

function defaultOccupantValue(type) {
  return type === 'heating' ? { targetTemperature: 17 } : { off: true };
}

/** Normalise plan.occupants ; null si l'option est désactivée. */
function normalizeOccupants(o, type) {
  if (!o || typeof o !== 'object' || !o.enabled) return null;
  let value = o.value && typeof o.value === 'object' ? o.value : defaultOccupantValue(type);
  if (value.off === true) value = { off: true };
  else if (type === 'fan') {
    const s = Number(value.fanSpeed);
    value = Number.isFinite(s) ? { fanSpeed: Math.min(1, Math.max(0, s)) } : { off: true };
  } else {
    const t = Number(value.targetTemperature);
    value = Number.isFinite(t) ? { targetTemperature: Math.round(t * 2) / 2 } : defaultOccupantValue(type);
  }
  return {
    enabled: true,
    users: Array.isArray(o.users) ? [...new Set(o.users.map(String))] : [],
    state: OCC_STATES.includes(o.state) ? o.state : 'telework',
    match: o.match === 'all' ? 'all' : 'any',
    value,
  };
}

/** plan.heat : 'only' | 'never' pour la climatisation et la ventilation, sinon null. */
function normalizeHeat(h, type) {
  if (type === 'heating') return null;
  return h === 'only' || h === 'never' ? h : null;
}

/** Un habitant est-il dans l'état demandé ? (u = { telework, present, asleep, holiday }) */
function userIs(u, state) {
  switch (state) {
    case 'telework': return !!u.telework;
    case 'present': return u.present !== false;
    case 'away': return u.present === false;
    case 'asleep': return !!u.asleep;
    case 'awake': return u.present !== false && !u.asleep;
    case 'holiday': return !!u.holiday;
    default: return false;
  }
}

/**
 * Condition « habitants » remplie ?
 * @returns {boolean|null} null = impossible à évaluer (UserPlan absent, habitants introuvables) :
 *   le programme suit alors ses plages normalement.
 */
function occupantsMet(occ, users) {
  if (!occ || !occ.enabled) return true;
  if (!Array.isArray(users) || !users.length) return null;
  const list = occ.users.length ? users.filter((u) => occ.users.includes(u.id)) : users;
  if (!list.length) return null;
  return occ.match === 'all' ? list.every((u) => userIs(u, occ.state)) : list.some((u) => userIs(u, occ.state));
}

/** Option canicule respectée ? (heatwave null = SeasonPlan absent = pas de canicule) */
function heatOk(plan, heatwave) {
  if (plan.heat === 'only') return heatwave === true;
  if (plan.heat === 'never') return heatwave !== true;
  return true;
}

/**
 * Saison ThermoPlan d'après SeasonPlan, ou null si SeasonPlan n'est pas disponible.
 * @param {{season: string, heatwave: boolean}|null} sp
 * @param {'off'|'heating'} mid printemps / automne
 */
function seasonFromSeasonPlan(sp, mid = 'off') {
  if (!sp || !sp.season) return null;
  if (sp.heatwave) return 'cooling';
  switch (sp.season) {
    case 'winter': return 'heating';
    case 'summer': return 'cooling';
    case 'spring':
    case 'autumn': return mid === 'heating' ? 'heating' : 'off';
    default: return null;
  }
}

const hasCap = (d, c) => Array.isArray(d.capabilities) && d.capabilities.includes(c);

/**
 * Suivi en direct des appareils UserPlan (habitants) et SeasonPlan (saison).
 * sync(devices) est appelé à chaque rafraîchissement de la liste des appareils ;
 * l'événement « change » est émis quand un état change.
 */
class Companions extends EventEmitter {
  constructor(log) {
    super();
    this.log = log || (() => {});
    this.users = {}; // id -> { id, name, telework, present, asleep, holiday }
    this.seasonDevice = null; // { id, name, season, heatwave }
    this.inst = {}; // `${id}:${cap}` -> instance
  }

  sync(all) {
    const seen = new Set();
    const users = {};
    let season = null;
    for (const d of Object.values(all || {})) {
      if (!d) continue;
      const v = (cap) => (d.capabilitiesObj && d.capabilitiesObj[cap] ? d.capabilitiesObj[cap].value : null);
      if (hasCap(d, 'userplan_present')) {
        const prev = this.users[d.id];
        users[d.id] = prev ? { ...prev, name: d.name } : {
          id: d.id, name: d.name,
          telework: v('userplan_telework') === true,
          present: v('userplan_present') !== false,
          asleep: v('userplan_asleep') === true,
          holiday: v('userplan_holiday') === true,
        };
        USER_CAPS.filter((c) => hasCap(d, c)).forEach((c) => { seen.add(`${d.id}:${c}`); this.watch(d, c); });
      } else if (!season && hasCap(d, 'seasonplan_season')) {
        const prev = this.seasonDevice && this.seasonDevice.id === d.id ? this.seasonDevice : null;
        season = prev ? { ...prev, name: d.name } : {
          id: d.id, name: d.name, season: v('seasonplan_season'), heatwave: v('seasonplan_heatwave') === true,
        };
        SEASON_CAPS.filter((c) => hasCap(d, c)).forEach((c) => { seen.add(`${d.id}:${c}`); this.watch(d, c); });
      }
    }
    for (const key of Object.keys(this.inst)) if (!seen.has(key)) this.unwatch(key);
    const changed = JSON.stringify(users) !== JSON.stringify(this.users)
      || JSON.stringify(season) !== JSON.stringify(this.seasonDevice);
    this.users = users;
    this.seasonDevice = season;
    if (changed) this.emit('change');
  }

  watch(device, cap) {
    const key = `${device.id}:${cap}`;
    if (this.inst[key] || typeof device.makeCapabilityInstance !== 'function') return;
    try {
      this.inst[key] = device.makeCapabilityInstance(cap, (value) => this.onValue(device.id, cap, value));
    } catch (e) {
      this.log(`Suivi ${device.name} ${cap} impossible`, e.message);
    }
  }

  unwatch(key) {
    const inst = this.inst[key];
    if (inst && typeof inst.destroy === 'function') {
      try { inst.destroy(); } catch (e) { /* ignoré */ }
    }
    delete this.inst[key];
  }

  onValue(id, cap, value) {
    if (cap.startsWith('userplan_')) {
      const u = this.users[id];
      if (!u) return;
      const field = cap.slice('userplan_'.length);
      const next = field === 'present' ? value !== false : value === true;
      if (u[field] === next) return;
      u[field] = next;
    } else {
      const s = this.seasonDevice;
      if (!s || s.id !== id) return;
      if (cap === 'seasonplan_season') {
        if (s.season === value) return;
        s.season = value;
      } else {
        if (s.heatwave === (value === true)) return;
        s.heatwave = value === true;
      }
    }
    this.emit('change');
  }

  /** Habitants UserPlan triés par nom, ou null si aucun. */
  listUsers() {
    const list = Object.values(this.users).sort((a, b) => a.name.localeCompare(b.name));
    return list.length ? list : null;
  }

  /** { season: 'winter'|…, heatwave, name } ou null. */
  season() {
    return this.seasonDevice ? { ...this.seasonDevice } : null;
  }

  destroy() {
    for (const key of Object.keys(this.inst)) this.unwatch(key);
  }
}

module.exports = {
  OCC_STATES,
  normalizeOccupants,
  normalizeHeat,
  userIs,
  occupantsMet,
  heatOk,
  seasonFromSeasonPlan,
  defaultOccupantValue,
  Companions,
};
