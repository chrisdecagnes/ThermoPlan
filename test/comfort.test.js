'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { mockHomey, mockApi, makeDevice } = require('./helpers');
const { DeviceManager } = require('../lib/devices');
const { Controller } = require('../lib/controller');
const { PlanRepository, normalizePlan } = require('../lib/repository');
const Comfort = require('../lib/comfort');

// lundi 7 décembre 2026, heure de Paris = UTC + 1
const paris = (hh, mm) => new Date(Date.UTC(2026, 11, 7, hh - 1, mm));
const EVERY = [0, 1, 2, 3, 4, 5, 6];

// ------------------------------------------------------------------ fonctions pures

test('options de confort : nettoyage et bornes', () => {
  const p = normalizePlan({
    type: 'heating', manual: 'respect', preheat: { enabled: true, max: 999 }, boost: { enabled: true, threshold: 0.2 },
  });
  assert.strictEqual(p.manual, 'respect');
  assert.deepStrictEqual(p.preheat, { enabled: true, max: 240 });
  assert.deepStrictEqual(p.boost, { enabled: true, threshold: 1 });
  const fan = normalizePlan({ type: 'fan', preheat: { enabled: true }, boost: { enabled: true } });
  assert.strictEqual(fan.preheat, undefined);
  assert.strictEqual(fan.boost, undefined);
  const plain = normalizePlan({ type: 'cooling', manual: 'n’importe quoi', preheat: { enabled: false } });
  assert.strictEqual(plain.manual, undefined);
  assert.strictEqual(plain.preheat, undefined);
});

test('boost : marche au seuil, arrêt à mi-chemin, état conservé entre les deux', () => {
  assert.strictEqual(Comfort.boostState('heating', 18, 21, 2, false), true); // 3 °C sous la consigne
  assert.strictEqual(Comfort.boostState('heating', 19.6, 21, 2, true), true); // 1,4 °C : on garde
  assert.strictEqual(Comfort.boostState('heating', 19.6, 21, 2, false), false);
  assert.strictEqual(Comfort.boostState('heating', 20, 21, 2, true), false); // 1 °C = mi-chemin
  assert.strictEqual(Comfort.boostState('cooling', 28, 25, 2, false), true);
  assert.strictEqual(Comfort.boostState('cooling', 24, 25, 2, true), false);
  assert.strictEqual(Comfort.boostState('heating', null, 21, 2, true), false);
});

test('minutes nécessaires : écart / vitesse, avec 15 % de marge', () => {
  assert.strictEqual(Comfort.minutesNeeded('heating', 17, 21, 4), 69);
  assert.strictEqual(Comfort.minutesNeeded('cooling', 28, 25, 3), 69);
  assert.strictEqual(Comfort.minutesNeeded('heating', 22, 21, 4), null);
  assert.strictEqual(Comfort.minutesNeeded('heating', 17, 21, null), null);
});

test('apprentissage de la vitesse de la pièce', () => {
  const homey = mockHomey();
  const l = new Comfort.RateLearner({ homey });
  const t0 = paris(6, 0).getTime();
  assert.strictEqual(l.observe('p', 'heating', t0, 19, 21), null); // début : 2 °C d'écart
  assert.strictEqual(l.observe('p', 'heating', t0 + 15 * 60000, 20, 21), null); // en route
  const r = l.observe('p', 'heating', t0 + 30 * 60000, 20.9, 21); // arrivé : 1,9 °C en 30 min
  assert.strictEqual(r, 3.8);
  assert.strictEqual(l.rate('p', 'heating'), 3.8);
  assert.strictEqual(l.rate('p', 'cooling'), null);
  assert.strictEqual(homey._store.preheat_rates.p.n, 1);
  // 2e épisode : moyenne glissante (α = 0,3)
  l.observe('p', 'heating', t0 + 120 * 60000, 19, 21);
  l.observe('p', 'heating', t0 + 180 * 60000, 21, 21); // 2 °C en 60 min
  assert.strictEqual(l.rate('p', 'heating'), Math.round((3.8 * 0.7 + 2 * 0.3) * 100) / 100);
  // épisode trop court, ou consigne changée en route : ignoré
  l.observe('q', 'heating', t0, 19, 21);
  assert.strictEqual(l.observe('q', 'heating', t0 + 5 * 60000, 21, 21), null);
  l.observe('q', 'heating', t0, 19, 21);
  l.observe('q', 'heating', t0 + 20 * 60000, 20, 22);
  assert.strictEqual(l.rate('q', 'heating'), null);
});

// ------------------------------------------------------------------ contrôleur

async function setup({ plan, acCaps = [], room = 17, settings = {} } = {}) {
  const homey = mockHomey({ season: 'heating', ...settings });
  const timers = [];
  homey.setTimeout = (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; };
  homey.clearTimeout = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
  const obj = {
    onoff: { value: true },
    thermostat_mode: { value: 'heating', values: [{ id: 'heating' }, { id: 'cooling' }] },
    target_temperature: { value: 17, min: 10, max: 31, step: 0.5 },
    measure_temperature: { value: room },
    'fan_mode.powerful': { value: 'off', values: [{ id: 'on' }, { id: 'off' }] },
  };
  const ac = makeDevice('ac1', {
    name: 'Clim jour', class: 'airconditioning',
    capabilities: ['onoff', 'thermostat_mode', 'target_temperature', 'measure_temperature', ...acCaps],
    obj,
  });
  const listeners = {};
  ac.makeCapabilityInstance = (cap, cb) => {
    const inst = {
      get value() { return ac.capabilitiesObj[cap].value; }, destroy() {},
    };
    (listeners[cap] = listeners[cap] || []).push((v) => { ac.capabilitiesObj[cap].value = v; if (cb) cb(v); });
    return inst;
  };
  const external = (cap, v) => (listeners[cap] || []).forEach((f) => f(v));
  const api = mockApi([ac]);
  const set = api.devices.setCapabilityValue;
  api.devices.setCapabilityValue = async (a) => { await set(a); external(a.capabilityId, a.value); };
  const repo = new PlanRepository(homey, () => {});
  repo.init();
  const devices = new DeviceManager(homey, api, () => {});
  await devices.init();
  const presence = Object.assign(new EventEmitter(), {
    status: () => ({ active: false }), config: null, override: 'auto', users: [],
  });
  const ctl = new Controller({ homey, repository: repo, devices, log: () => {}, presence });
  repo.replaceAll([{
    id: 'p1', name: 'Salon-chaud', type: 'heating', enabled: true, devices: ['ac1'], zones: [],
    slots: [{ days: EVERY, start: '06:00', end: '08:00', value: { targetTemperature: 21 } }],
    base: { targetTemperature: 17 },
    ...plan,
  }]);
  return {
    homey, ctl, ac, api, external, timers,
  };
}

test('démarrage anticipé : consigne de la plage envoyée à temps, pas trop tôt', async () => {
  const { ctl, ac } = await setup({ plan: { preheat: { enabled: true, max: 60 } }, room: 17 });
  ctl.learner.rates.p1 = { rate: 4, n: 3, type: 'heating' }; // 4 °C/h → 69 min pour 17 → 21
  await ctl.runOnce(paris(4, 50)); // plage dans 70 min > 60 min max
  assert.strictEqual(ac.capabilitiesObj.target_temperature.value, 17);
  await ctl.runOnce(paris(5, 0)); // 60 min avant, il en faut 69 : on démarre
  assert.strictEqual(ac.capabilitiesObj.target_temperature.value, 21);
  assert.strictEqual(ctl.journal.list()[0].type, 'set');
  assert.strictEqual(ctl.journal.list()[0].reason, 'preheat');
  assert.ok(ctl.journal.list().some((e) => e.type === 'preheat'));
  // la pièce chauffe vite : le démarrage anticipé tient jusqu'à la plage
  ac.capabilitiesObj.measure_temperature.value = 21;
  await ctl.runOnce(paris(5, 30));
  assert.strictEqual(ac.capabilitiesObj.target_temperature.value, 21);
  assert.ok(ctl.planStatus(ctl.repo.find('p1'), ctl.context(paris(5, 30))).preheat);
});

test('démarrage anticipé : rien sans vitesse apprise, ni pour une plage plus basse', async () => {
  const { ctl, ac } = await setup({ plan: { preheat: { enabled: true, max: 60 } }, room: 17 });
  await ctl.runOnce(paris(5, 30));
  assert.strictEqual(ac.capabilitiesObj.target_temperature.value, 17);
  ctl.learner.rates.p1 = { rate: 4, n: 1, type: 'heating' };
  await ctl.runOnce(paris(7, 30)); // plage en cours, la suivante (17°) est plus basse
  assert.strictEqual(ac.capabilitiesObj.target_temperature.value, 21);
});

test('boost : mode puissant loin de la consigne, coupé à mi-chemin', async () => {
  const { ctl, ac } = await setup({ plan: { boost: { enabled: true, threshold: 2 } }, acCaps: ['fan_mode.powerful'], room: 18 });
  await ctl.runOnce(paris(6, 10));
  assert.strictEqual(ac.capabilitiesObj['fan_mode.powerful'].value, 'on');
  ac.capabilitiesObj.measure_temperature.value = 19.5; // 1,5 °C : on garde
  await ctl.runOnce(paris(6, 20));
  assert.strictEqual(ac.capabilitiesObj['fan_mode.powerful'].value, 'on');
  ac.capabilitiesObj.measure_temperature.value = 20; // 1 °C : arrêt
  await ctl.runOnce(paris(6, 30));
  assert.strictEqual(ac.capabilitiesObj['fan_mode.powerful'].value, 'off');
  assert.deepStrictEqual(ctl.journal.list().filter((e) => e.type === 'boost').map((e) => e.on), [false, true]);
});

test('boost : sans l’option, le mode puissant n’est pas touché', async () => {
  const { ctl, ac, api } = await setup({ acCaps: ['fan_mode.powerful'], room: 15 });
  await ctl.runOnce(paris(6, 10));
  assert.ok(!api.writes.some((w) => w[1] === 'fan_mode.powerful'));
  assert.strictEqual(ac.capabilitiesObj['fan_mode.powerful'].value, 'off');
});

test('arrêt manuel respecté : pas de rallumage, reprise au prochain changement', async () => {
  const { ctl, ac, external, timers } = await setup({ plan: { manual: 'respect' }, room: 19 });
  await ctl.tick();
  assert.strictEqual(ac.capabilitiesObj.onoff.value, true);
  external('onoff', false);
  assert.strictEqual(timers.filter((t) => t.ms === 30000).length, 0);
  const hold = ctl.journal.list().find((e) => e.type === 'hold');
  assert.ok(hold && hold.until > Date.now());
  ctl.lastKeys.clear();
  await ctl.tick(); // toujours dans la période respectée : rien n'est envoyé
  assert.strictEqual(ac.capabilitiesObj.onoff.value, false);
  ctl.releaseHolds(hold.until + 1);
  await ctl.tick();
  assert.strictEqual(ac.capabilitiesObj.onoff.value, true);
  assert.ok(ctl.journal.list().some((e) => e.type === 'release'));
});

test('arrêt manuel respecté : « Revenir au programme » reprend tout de suite', async () => {
  const { ctl, ac, external } = await setup({ plan: { manual: 'respect' }, room: 19 });
  await ctl.tick();
  external('onoff', false);
  assert.ok(ctl.isHeld('ac1'));
  await ctl.applyPlan('p1');
  assert.ok(!ctl.isHeld('ac1'));
  assert.strictEqual(ac.capabilitiesObj.onoff.value, true);
});

// ------------------------------------------------------------------ sondes muettes

test('sondes muettes : écartées de la moyenne des zones, signalées au journal', async () => {
  const homey = mockHomey({ season: 'heating', sensor_stale_hours: 3 });
  const old = new Date(Date.now() - 5 * 3600000).toISOString();
  const fresh = new Date(Date.now() - 10 * 60000).toISOString();
  const s1 = makeDevice('s1', {
    name: 'Multisensor salon', class: 'sensor', capabilities: ['measure_temperature'], obj: { measure_temperature: { value: 21, lastUpdated: fresh } },
  });
  const s2 = makeDevice('s2', {
    name: 'St meteo salon', class: 'sensor', capabilities: ['measure_temperature'], obj: { measure_temperature: { value: 15, lastUpdated: old } },
  });
  const rad = makeDevice('r1', {
    name: 'Radiateur', class: 'thermostat', capabilities: ['target_temperature'], obj: { target_temperature: { value: 17 } },
  });
  const api = mockApi([s1, s2, rad]);
  const devices = new DeviceManager(homey, api, () => {});
  await devices.init();
  const plan = normalizePlan({
    id: 'p', type: 'heating', zones: ['z1'], devices: [], room: { sensor: 'zones', mode: 'regulate' },
  });
  const z = devices.readZones(plan);
  assert.strictEqual(z.value, 21);
  assert.deepStrictEqual(z.stale.map((s) => s.name), ['St meteo salon']);
  assert.strictEqual(devices.readSensor('s2'), null);
  assert.strictEqual(devices.readSensor('s2', { allowStale: true }), 15);
  assert.strictEqual(devices.listSensors().find((s) => s.id === 's2').stale, true);
  // réglage « jamais »
  homey._store.sensor_stale_hours = 0;
  assert.strictEqual(devices.readZones(plan).value, 18);
  homey._store.sensor_stale_hours = 3;
  // journal du contrôleur
  const repo = new PlanRepository(homey, () => {});
  repo.init();
  repo.replaceAll([{ ...plan, name: 'Salon', enabled: true }]);
  const presence = Object.assign(new EventEmitter(), {
    status: () => ({ active: false }), config: null, override: 'auto', users: [],
  });
  const ctl = new Controller({ homey, repository: repo, devices, log: () => {}, presence });
  await ctl.tick();
  await ctl.tick();
  assert.deepStrictEqual(ctl.journal.list().filter((e) => e.type === 'stale').map((e) => e.sensor.name), ['St meteo salon']);
  s2.capabilitiesObj.measure_temperature.lastUpdated = new Date().toISOString();
  await ctl.tick();
  assert.deepStrictEqual(ctl.journal.list().filter((e) => e.type === 'fresh').map((e) => e.sensor.name), ['St meteo salon']);
});
