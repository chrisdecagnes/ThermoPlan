'use strict';

/**
 * Consommation (3.0.0) : énergie (kWh) consommée chaque jour par les appareils
 * pilotés qui ont un compteur (meter_power), et total par programme.
 *
 * Le compteur d'un appareil est cumulé : on additionne les hausses entre deux
 * relevés (une baisse = compteur remis à zéro, ignorée). Les jours sont ceux du
 * fuseau de Homey (clé AAAA-MM-JJ). Réglage « energy » :
 *   { last: { idAppareil: valeur }, days: { 'AAAA-MM-JJ': { idAppareil: kWh } } }
 * 31 jours conservés.
 *
 * Un appareil partagé par plusieurs programmes compte dans chacun d'eux.
 */
const SETTING = 'energy';
const KEEP_DAYS = 31;
const FLUSH_DELAY = 10 * 60000;
const MAX_STEP = 50; // kWh : au-delà, saut de compteur (changement d'appareil…) ignoré

class EnergyMeter {

  constructor({ homey, log }) {
    this.homey = homey;
    this.log = log || (() => {});
    this.timer = null;
    let saved = null;
    try { saved = homey.settings.get(SETTING); } catch (e) { /* illisible */ }
    this.last = saved && saved.last && typeof saved.last === 'object' ? { ...saved.last } : {};
    this.days = saved && saved.days && typeof saved.days === 'object' ? { ...saved.days } : {};
  }

  /**
   * Relevé des compteurs.
   * @param {string} day jour local AAAA-MM-JJ
   * @param {Object<string, number>} readings id appareil -> valeur du compteur (kWh)
   */
  sample(day, readings) {
    let changed = false;
    for (const [id, value] of Object.entries(readings)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const prev = this.last[id];
      this.last[id] = value;
      if (typeof prev !== 'number') { changed = true; continue; }
      const delta = value - prev;
      if (delta <= 0 || delta > MAX_STEP) { changed = changed || delta !== 0; continue; }
      const d = this.days[day] || (this.days[day] = {});
      d[id] = Math.round(((d[id] || 0) + delta) * 1000) / 1000;
      changed = true;
    }
    this.prune(day);
    if (changed) this.scheduleFlush();
  }

  prune(today) {
    const keys = Object.keys(this.days).sort();
    const limit = shiftDay(today, -(KEEP_DAYS - 1));
    for (const k of keys) if (k < limit) delete this.days[k];
  }

  /** kWh consommés par un ensemble d'appareils sur les `n` derniers jours (aujourd'hui compris). */
  total(ids, today, n = 1) {
    const from = shiftDay(today, -(n - 1));
    let sum = 0;
    for (const [day, per] of Object.entries(this.days)) {
      if (day < from || day > today) continue;
      for (const id of ids) sum += per[id] || 0;
    }
    return Math.round(sum * 100) / 100;
  }

  /** kWh par jour sur les `n` derniers jours (du plus ancien au plus récent). */
  series(ids, today, n = 7) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const day = shiftDay(today, -i);
      const per = this.days[day] || {};
      out.push({ day, kwh: Math.round(ids.reduce((a, id) => a + (per[id] || 0), 0) * 100) / 100 });
    }
    return out;
  }

  /** Résumé d'un programme : aujourd'hui, 7 jours, 31 jours, détail sur 7 jours. */
  summary(ids, today) {
    if (!ids.length) return null;
    return {
      today: this.total(ids, today, 1),
      week: this.total(ids, today, 7),
      month: this.total(ids, today, 31),
      days: this.series(ids, today, 7),
    };
  }

  scheduleFlush() {
    if (this.timer) return;
    this.timer = this.homey.setTimeout(() => {
      this.timer = null;
      this.flush();
    }, FLUSH_DELAY);
  }

  flush() {
    if (this.timer) {
      this.homey.clearTimeout(this.timer);
      this.timer = null;
    }
    try {
      this.homey.settings.set(SETTING, { last: this.last, days: this.days });
    } catch (e) {
      this.log('Énergie', e.message);
    }
  }

}

/** Jour AAAA-MM-JJ décalé de `n` jours. */
function shiftDay(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

module.exports = {
  EnergyMeter, shiftDay, ENERGY_SETTING: SETTING,
};
