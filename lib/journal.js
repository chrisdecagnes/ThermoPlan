'use strict';

/**
 * Journal d'activité (2.16.3) : ce que ThermoPlan a fait, et pourquoi.
 *
 * Chaque entrée est une donnée brute, mise en forme dans la langue de Homey
 * par la page de réglages (clés settings.journal.*) :
 *   { t: horodatage (ms), type, plan?, device?, ... }
 *
 * Types :
 *  - set      : consigne envoyée  { device, plan, action, reason }
 *  - fail     : échec d'envoi      { device, error }
 *  - external : changement hors ThermoPlan { device, cap, value }
 *  - guard    : garde-fou atteint  { device, count }
 *  - reg      : régulation par la pièce { plan, state, temperature, target }
 *  - mode, season : changement global { value }
 *  - away     : absence / retour   { value: true | false }
 *  - window   : fenêtre ouverte / fermée { plan, devices, open }
 *
 * Conservé dans le réglage « journal » (au plus MAX entrées, écriture groupée).
 */
const SETTING = 'journal';
const MAX = 300;
const FLUSH_DELAY = 60000;

class Journal {

  constructor({ homey, log, max = MAX }) {
    this.homey = homey;
    this.log = log || (() => {});
    this.max = max;
    this.timer = null;
    let saved = null;
    try { saved = homey.settings.get(SETTING); } catch (e) { /* réglage illisible */ }
    this.entries = Array.isArray(saved) ? saved.filter((x) => x && typeof x.t === 'number' && x.type) : [];
  }

  /** Ajoute une entrée (horodatée maintenant si `t` est absent). */
  add(type, data = {}) {
    const entry = { t: Date.now(), type, ...data };
    this.entries.push(entry);
    if (this.entries.length > this.max) this.entries.splice(0, this.entries.length - this.max);
    this.scheduleFlush();
    return entry;
  }

  /** Entrées, les plus récentes d'abord. Filtre facultatif sur un appareil ou un programme. */
  list({ limit = this.max, device = null, plan = null } = {}) {
    let out = this.entries;
    if (device) out = out.filter((e) => e.device && e.device.id === device);
    if (plan) out = out.filter((e) => e.plan && e.plan.id === plan);
    return out.slice(-limit).reverse();
  }

  clear() {
    this.entries = [];
    this.flush();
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
      this.homey.settings.set(SETTING, this.entries);
    } catch (e) {
      this.log('Journal', e.message);
    }
  }

}

/** Référence courte vers un appareil ou un programme, pour le journal. */
const ref = (o) => (o ? { id: o.id, name: o.name } : undefined);

module.exports = { Journal, ref, JOURNAL_SETTING: SETTING };
