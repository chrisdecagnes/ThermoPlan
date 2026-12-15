'use strict';

/**
 * Options de confort par programme (2.17.0) :
 *
 *  - plan.manual  : 'resume' (défaut) | 'respect'
 *      appareil éteint ou changé de mode hors de ThermoPlan : le remettre en état
 *      au bout de 30 s, ou le laisser tel quel jusqu'au prochain changement du programme ;
 *  - plan.preheat : { enabled, max }  démarrage anticipé (chauffage / climatisation),
 *      au plus `max` minutes avant la plage, d'après la vitesse apprise de la pièce ;
 *  - plan.boost   : { enabled, threshold }  mode puissant des climatiseurs quand la
 *      pièce est à `threshold` °C ou plus de la consigne, coupé à mi-chemin.
 *
 * 3.0.0 :
 *  - plan.priority : { enabled, outdoor, backup }  chauffage : au-dessus de `outdoor` °C
 *      dehors, les climatiseurs / PAC chauffent seuls ; les autres appareils ne
 *      viennent en renfort que si la pièce est à `backup` °C ou plus sous la consigne ;
 *  - plan.vacancy  : { enabled, delay, reduction, sensors? }  pièce vide depuis `delay`
 *      minutes (détecteurs de présence des zones, ou choisis) : consigne réduite de
 *      `reduction` °C (baissée en chauffage, montée en climatisation).
 */
const { PlanType } = require('./model');

const PREHEAT_MAX = [15, 240]; // minutes
const PREHEAT_DEFAULT = 60;
const BOOST_THRESHOLD = [1, 5]; // °C
const BOOST_DEFAULT = 2;

const clamp = (v, [lo, hi]) => Math.min(Math.max(v, lo), hi);

const PRIORITY_OUTDOOR = [-15, 20];
const PRIORITY_BACKUP = [0.5, 5];
const VACANCY_DELAY = [5, 240];
const VACANCY_REDUCTION = [0.5, 5];

function normalizePriority(input, type) {
  if (!input || typeof input !== 'object' || input.enabled !== true || type !== PlanType.Heating) return null;
  const o = Math.round(Number(input.outdoor) * 2) / 2;
  const b = Math.round(Number(input.backup) * 2) / 2;
  return {
    enabled: true,
    outdoor: Number.isFinite(o) ? clamp(o, PRIORITY_OUTDOOR) : 5,
    backup: Number.isFinite(b) ? clamp(b, PRIORITY_BACKUP) : 1.5,
  };
}

function normalizeVacancy(input, type) {
  if (!input || typeof input !== 'object' || input.enabled !== true) return null;
  if (type !== PlanType.Heating && type !== PlanType.Cooling) return null;
  const d = Math.round(Number(input.delay));
  const r = Math.round(Number(input.reduction) * 2) / 2;
  const out = {
    enabled: true,
    delay: Number.isFinite(d) ? clamp(d, VACANCY_DELAY) : 30,
    reduction: Number.isFinite(r) ? clamp(r, VACANCY_REDUCTION) : 2,
  };
  if (Array.isArray(input.sensors) && input.sensors.length) out.sensors = [...new Set(input.sensors.map(String))].slice(0, 20);
  return out;
}

/** Renfort (priorité clim) : marche au-delà de l'écart, arrêt à la consigne (0,2 °C), état conservé entre les deux. */
function backupState(gapValue, threshold, previous) {
  if (gapValue == null) return true; // pas de mesure : tout le monde chauffe
  if (gapValue >= threshold) return true;
  if (gapValue <= 0.2) return false;
  return previous === true;
}

/** Consigne réduite d'une pièce vide. */
function vacancyValue(type, value, reduction) {
  return type === PlanType.Cooling ? value + reduction : value - reduction;
}

function normalizeManual(v) {
  return v === 'respect' ? 'respect' : 'resume';
}

function normalizePreheat(input, type) {
  if (!input || typeof input !== 'object' || input.enabled !== true) return null;
  if (type !== PlanType.Heating && type !== PlanType.Cooling) return null;
  const max = Math.round(Number(input.max));
  return { enabled: true, max: Number.isFinite(max) ? clamp(max, PREHEAT_MAX) : PREHEAT_DEFAULT };
}

function normalizeBoost(input, type) {
  if (!input || typeof input !== 'object' || input.enabled !== true) return null;
  if (type !== PlanType.Heating && type !== PlanType.Cooling) return null;
  const t = Math.round(Number(input.threshold) * 2) / 2;
  return { enabled: true, threshold: Number.isFinite(t) ? clamp(t, BOOST_THRESHOLD) : BOOST_DEFAULT };
}

/**
 * Écart « à rattraper » entre la pièce et la consigne (positif si l'appareil doit
 * travailler : pièce trop froide en chauffage, trop chaude en climatisation).
 */
function gap(type, room, target) {
  if (typeof room !== 'number' || typeof target !== 'number') return null;
  return type === PlanType.Cooling ? room - target : target - room;
}

/**
 * Boost : marche au-delà du seuil, arrêt sous la moitié du seuil, état précédent
 * conservé entre les deux (évite les bascules).
 */
function boostState(type, room, target, threshold, previous) {
  const g = gap(type, room, target);
  if (g == null) return false;
  if (g >= threshold) return true;
  if (g <= threshold / 2) return false;
  return previous === true;
}

/**
 * Minutes nécessaires pour amener la pièce à la consigne, d'après la vitesse
 * apprise (°C/h), avec 15 % de marge. null si rien à rattraper ou vitesse inconnue.
 */
function minutesNeeded(type, room, target, rate) {
  const g = gap(type, room, target);
  if (g == null || g <= 0 || !(rate > 0)) return null;
  return Math.ceil((g / rate) * 60 * 1.15);
}

/**
 * Apprentissage de la vitesse de montée (chauffage) ou de descente (climatisation)
 * de la température d'un programme. Un épisode commence quand la pièce est à au
 * moins MIN_GAP de la consigne et que le programme la demande ; il se termine quand
 * la consigne est atteinte (à 0,2 °C près). La vitesse retenue est une moyenne
 * glissante (α = 0,3) des épisodes valides (≥ 10 min, ≥ 0,5 °C).
 * Réglage « preheat_rates » : { idProgramme: { rate, n, type } }.
 */
const SETTING = 'preheat_rates';
const MIN_GAP = 0.5;
const MIN_MINUTES = 10;
const MAX_MINUTES = 6 * 60;
const RATE_LIMITS = [0.2, 15]; // °C/h
const ALPHA = 0.3;

class RateLearner {

  constructor({ homey, log }) {
    this.homey = homey;
    this.log = log || (() => {});
    let saved = null;
    try { saved = homey.settings.get(SETTING); } catch (e) { /* illisible */ }
    this.rates = saved && typeof saved === 'object' ? saved : {};
    this.episodes = new Map(); // id programme -> { t, room, target, type }
  }

  rate(planId, type) {
    const r = this.rates[planId];
    return r && r.type === type && r.rate > 0 ? r.rate : null;
  }

  info(planId, type) {
    const r = this.rates[planId];
    return r && r.type === type ? { rate: r.rate, n: r.n } : null;
  }

  /**
   * Un relevé : la pièce, la consigne demandée (null si le programme ne demande rien,
   * attente, arrêt…). Renvoie la nouvelle vitesse quand un épisode se termine.
   */
  observe(planId, type, now, room, target) {
    const ms = now instanceof Date ? now.getTime() : now;
    const ep = this.episodes.get(planId);
    const g = gap(type, room, target);
    if (g == null || (ep && (ep.target !== target || ep.type !== type))) {
      this.episodes.delete(planId); // plus de demande, ou consigne changée : épisode abandonné
      if (g == null) return null;
    }
    const cur = this.episodes.get(planId);
    if (!cur) {
      if (g >= MIN_GAP) this.episodes.set(planId, { t: ms, room, target, type });
      return null;
    }
    const minutes = (ms - cur.t) / 60000;
    if (minutes > MAX_MINUTES) { // trop long : l'appareil ne suit pas, on recommence
      this.episodes.delete(planId);
      return null;
    }
    if (g > 0.2) return null; // pas encore arrivé
    this.episodes.delete(planId);
    const delta = Math.abs(room - cur.room);
    if (minutes < MIN_MINUTES || delta < MIN_GAP) return null;
    const measured = clamp((delta / minutes) * 60, RATE_LIMITS);
    const prev = this.rates[planId];
    const rate = prev && prev.type === type && prev.rate > 0 ? prev.rate * (1 - ALPHA) + measured * ALPHA : measured;
    this.rates[planId] = { rate: Math.round(rate * 100) / 100, n: (prev && prev.type === type ? prev.n : 0) + 1, type };
    this.save();
    return this.rates[planId].rate;
  }

  forget(planId) {
    delete this.rates[planId];
    this.episodes.delete(planId);
    this.save();
  }

  prune(ids) {
    const keep = new Set(ids);
    let changed = false;
    for (const id of Object.keys(this.rates)) {
      if (!keep.has(id)) { delete this.rates[id]; changed = true; }
    }
    if (changed) this.save();
  }

  save() {
    try { this.homey.settings.set(SETTING, this.rates); } catch (e) { this.log('Vitesses', e.message); }
  }

}

module.exports = {
  normalizeManual, normalizePreheat, normalizeBoost, gap, boostState, minutesNeeded, RateLearner,
  normalizePriority, normalizeVacancy, backupState, vacancyValue,
  PREHEAT_DEFAULT, BOOST_DEFAULT,
};
