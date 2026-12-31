'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { mockHomey, mockApi, makeDevice } = require('./helpers');
const { DeviceManager } = require('../lib/devices');
const { Controller } = require('../lib/controller');
const { PlanRepository, normalizePlan } = require('../lib/repository');
const calc = require('../lib/calculator');
const C = require('../lib/companions');

// lundi 7 décembre 2026, heure de Paris = UTC + 1
const paris = (hh, mm) => new Date(Date.UTC(2026, 11, 7, hh - 1, mm));
const EVERY = [0, 1, 2, 3, 4, 5, 6];

/** Appareil UserPlan / SeasonPlan dont on peut changer les valeurs en direct. */
function liveDevice(id, name, values) {
  const listeners = {};
  const capabilitiesObj = {};
  Object.entries(values).forEach(([c, v]) => { capabilitiesObj[c] = { value: v }; });
  return {
    id, name, class: 'other', zone: 'z1', available: true,
    capabilities: Object.keys(values), capabilitiesObj,
    makeCapabilityInstance: (cap, fn) => { listeners[cap] = fn; return { destroy() {} }; },
    set(cap, v) { capabilitiesObj[cap].value = v; if (listeners[cap]) listeners[cap](v); },
  };
}
const user = (id, name, v = {}) => liveDevice(id, name, {
  userplan_telework: false, userplan_present: true, userplan_asleep: false, userplan_holiday: false, ...v,
});

test('3.1 : normalisation des options habitants et canicule', () => {
  const p = normalizePlan({
    type: 'heating', occupants: { enabled: true, users: ['a', 'a'], state: 'bad', value: { targetTemperature: 16.3 } }, heat: 'only',
  });
  assert.deepStrictEqual(p.occupants, {
    enabled: true, users: ['a'], state: 'telework', match: 'any', value: { targetTemperature: 16.5 },
  });
  assert.strictEqual(p.heat, undefined); // canicule : climatisation / ventilation seulement
  const fan = normalizePlan({ type: 'fan', occupants: { enabled: true, state: 'present', match: 'all', value: { fanSpeed: 3 } }, heat: 'never' });
  assert.deepStrictEqual(fan.occupants.value, { fanSpeed: 1 });
  assert.strictEqual(fan.heat, 'never');
  assert.strictEqual(normalizePlan({ type: 'cooling', occupants: { enabled: false } }).occupants, undefined);
  assert.deepStrictEqual(normalizePlan({ type: 'cooling', occupants: { enabled: true } }).occupants.value, { off: true });
});

test('3.1 : condition habitants et saison SeasonPlan', () => {
  const users = [
    { id: 'a', name: 'A', telework: true, present: true, asleep: false, holiday: false },
    { id: 'b', name: 'B', telework: false, present: false, asleep: false, holiday: true },
  ];
  const o = C.normalizeOccupants({ enabled: true, state: 'telework' }, 'heating');
  assert.strictEqual(C.occupantsMet(o, users), true);
  assert.strictEqual(C.occupantsMet({ ...o, match: 'all' }, users), false);
  assert.strictEqual(C.occupantsMet({ ...o, users: ['b'] }, users), false);
  assert.strictEqual(C.occupantsMet({ ...o, users: ['b'], state: 'away' }, users), true);
  assert.strictEqual(C.occupantsMet(o, null), null);
  assert.strictEqual(C.seasonFromSeasonPlan({ season: 'winter' }), 'heating');
  assert.strictEqual(C.seasonFromSeasonPlan({ season: 'spring' }), 'off');
  assert.strictEqual(C.seasonFromSeasonPlan({ season: 'autumn' }, 'heating'), 'heating');
  assert.strictEqual(C.seasonFromSeasonPlan({ season: 'spring', heatwave: true }), 'cooling');
  assert.strictEqual(C.seasonFromSeasonPlan(null), null);
  const local = calc.localParts(paris(9, 0), 'Europe/Paris');
  assert.strictEqual(calc.getEffectiveSeason('seasonplan', local, '06-01', '09-15', null, 'off'), 'off');
  assert.strictEqual(calc.getEffectiveSeason('seasonplan', local, '06-01', '09-15', null, null), 'heating'); // repli : dates
  const fan = { type: 'fan', season: 'always', heat: 'only' };
  assert.strictEqual(calc.isPlanInSeason(fan, 'heating', true), true);
  assert.strictEqual(calc.isPlanInSeason(fan, 'heating', false), false);
  assert.strictEqual(calc.isPlanInSeason(fan, 'heating', null), false);
  assert.strictEqual(calc.isPlanInSeason({ type: 'cooling', heat: 'never' }, 'cooling', true), false);
});

async function setup({ plan, devices, settings = {} }) {
  const homey = mockHomey({ season: 'heating', ...settings });
  homey.setTimeout = () => ({});
  const api = mockApi(devices);
  const repo = new PlanRepository(homey, () => {});
  repo.init();
  const dm = new DeviceManager(homey, api, () => {});
  await dm.init();
  const presence = Object.assign(new EventEmitter(), {
    status: () => ({ active: false }), config: null, override: 'auto', users: [],
  });
  const ctl = new Controller({ homey, repository: repo, devices: dm, log: () => {}, presence });
  repo.replaceAll([{
    id: 'p1', name: 'Bureau', type: 'heating', enabled: true, zones: [],
    slots: [{ days: EVERY, start: '08:00', end: '18:00', value: { targetTemperature: 20 } }],
    base: { targetTemperature: 17 },
    ...plan,
  }]);
  return { ctl, api, homey };
}

const lastTemp = (api, id) => {
  const w = api.writes.filter(([d, c]) => d === id && c === 'target_temperature');
  return w.length ? w[w.length - 1][2] : null;
};

test('3.1 : bureau chauffé seulement en télétravail (UserPlan), réaction immédiate', async () => {
  const chris = user('u1', 'Christophe');
  const rad = makeDevice('rad', { name: 'Radiateur bureau', capabilities: ['target_temperature'], obj: { target_temperature: { value: 17 } } });
  const { ctl, api } = await setup({
    plan: { devices: ['rad'], occupants: { enabled: true, users: ['u1'], state: 'telework', value: { targetTemperature: 16 } } },
    devices: [chris, rad],
  });
  await ctl.runOnce(paris(9, 0));
  assert.strictEqual(lastTemp(api, 'rad'), 16);
  const st = ctl.planStatus(ctl.repo.getAll()[0], ctl.context(paris(9, 0)));
  assert.strictEqual(st.source, 'occupants');
  assert.strictEqual(st.occupants, false);

  let ticked = 0;
  ctl.tick = async () => { ticked += 1; };
  chris.set('userplan_telework', true);
  assert.strictEqual(ticked, 1); // un changement UserPlan relance le calcul
  await ctl.runOnce(paris(9, 1));
  assert.strictEqual(lastTemp(api, 'rad'), 20);
  assert.ok(ctl.journal.list().some((e) => e.type === 'set' && e.reason === 'occupants'));
  assert.deepStrictEqual(ctl.state().companions.users.map((u) => u.name), ['Christophe']);
});

test('3.1 : sans UserPlan, l’option habitants est ignorée', async () => {
  const rad = makeDevice('rad', { name: 'Radiateur bureau', capabilities: ['target_temperature'], obj: { target_temperature: { value: 17 } } });
  const { ctl, api } = await setup({
    plan: { devices: ['rad'], occupants: { enabled: true, state: 'telework', value: { off: true } } },
    devices: [rad],
  });
  await ctl.runOnce(paris(9, 0));
  assert.strictEqual(lastTemp(api, 'rad'), 20);
});

test('3.1 : saison SeasonPlan et ventilateur « seulement en canicule »', async () => {
  const season = liveDevice('s', 'Saison', { seasonplan_season: 'autumn', seasonplan_heatwave: false });
  const fan = makeDevice('fan', { name: 'Ventilateur', class: 'fan', capabilities: ['onoff', 'dim'], obj: { onoff: { value: false } } });
  const { ctl, api } = await setup({
    plan: {
      type: 'fan', devices: ['fan'], season: 'always', heat: 'only',
      slots: [{ days: EVERY, start: '00:00', end: '23:59', value: { fanSpeed: 1 } }], base: { fanSpeed: 0 },
    },
    devices: [season, fan],
    settings: { season: 'seasonplan' },
  });
  await ctl.runOnce(paris(9, 0));
  assert.strictEqual(ctl.context(paris(9, 0)).season, 'off'); // automne → mi-saison
  assert.ok(!api.writes.some(([d, c, v]) => d === 'fan' && c === 'onoff' && v === true));
  assert.strictEqual(ctl.state().plans[0].outOfHeat, true);

  season.set('seasonplan_heatwave', true);
  await ctl.runOnce(paris(9, 5));
  assert.strictEqual(ctl.context(paris(9, 5)).season, 'cooling');
  assert.ok(api.writes.some(([d, c, v]) => d === 'fan' && c === 'onoff' && v === true));
  assert.ok(ctl.journal.list().some((e) => e.type === 'heatwave' && e.on === true));

  ctl.homey.settings.set('seasonplan_mid', 'heating');
  season.set('seasonplan_heatwave', false);
  assert.strictEqual(ctl.context(paris(9, 10)).season, 'heating');
});
