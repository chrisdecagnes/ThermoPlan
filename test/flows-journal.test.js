'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { mockHomey, mockApi, makeDevice } = require('./helpers');
const { DeviceManager } = require('../lib/devices');
const { Controller } = require('../lib/controller');
const { PlanRepository } = require('../lib/repository');
const { Journal } = require('../lib/journal');
const { FlowWatcher, findConflicts, cardTarget } = require('../lib/flows');

const AC = '23262685-9927-4cc7-a9f5-b07f39c9479d';
const OTHER = '6ee0daee-5f2a-4c57-ab84-f581673958e2';

// ------------------------------------------------------------------ Flows en conflit

test('cartes de Flow : formats reconnus', () => {
  assert.deepStrictEqual(cardTarget({ id: `homey:device:${AC}:off` }), { deviceId: AC, card: 'off' });
  assert.deepStrictEqual(cardTarget({ ownerUri: `homey:device:${AC}`, id: `homey:device:${AC}:target_temperature_set` }),
    { deviceId: AC, card: 'target_temperature_set' });
  assert.deepStrictEqual(cardTarget({ uri: `homey:device:${AC}`, id: 'on' }), { deviceId: AC, card: 'on' });
  assert.strictEqual(cardTarget({ id: 'homey:manager:notifications:create_notification' }), null);
  assert.strictEqual(cardTarget(null), null);
});

test('Flows en conflit : actions sur un appareil piloté, Flows actifs seulement', () => {
  const controlled = new Map([[AC, { name: 'Clim jour', plans: ['Salon-chaud'] }]]);
  const advanced = {
    a1: {
      id: 'a1',
      name: 'clim-jour',
      enabled: true,
      cards: {
        c1: { type: 'trigger', id: `homey:device:${AC}:onoff_true` }, // déclencheur : ignoré
        c2: { type: 'condition', id: `homey:device:${AC}:on` }, // condition : ignorée
        c3: { type: 'action', id: `homey:device:${AC}:off` },
        c4: { type: 'action', ownerUri: `homey:device:${AC}`, id: `homey:device:${AC}:off` },
        c5: { type: 'action', id: `homey:device:${OTHER}:off` }, // appareil non piloté
      },
    },
    a2: {
      id: 'a2', name: 'désactivé', enabled: false, cards: { c: { type: 'action', id: `homey:device:${AC}:on` } },
    },
  };
  const flows = {
    f1: { id: 'f1', name: 'Standard', enabled: true, actions: [{ id: `homey:device:${AC}:target_temperature_set` }] },
    f2: { id: 'f2', name: 'Sans rapport', enabled: true, actions: [{ id: `homey:device:${OTHER}:on` }] },
  };
  const list = findConflicts(flows, advanced, controlled);
  assert.deepStrictEqual(list.map((f) => [f.name, f.advanced]), [['clim-jour', true], ['Standard', false]]);
  assert.deepStrictEqual(list[0].devices, [{
    id: AC, name: 'Clim jour', plans: ['Salon-chaud'], cards: ['off'],
  }]);
});

test('FlowWatcher : lecture, événement au changement, Flows d’un appareil', async () => {
  const homey = mockHomey();
  let advanced = { a1: { id: 'a1', name: 'clim-jour', enabled: true, cards: { c: { type: 'action', id: `homey:device:${AC}:off` } } } };
  const api = {
    flow: {
      getFlows: async () => ({}),
      getAdvancedFlows: async () => advanced,
      connect: async () => {},
      on: () => {},
    },
  };
  const w = new FlowWatcher({ homey, api, controlled: () => new Map([[AC, { name: 'Clim jour', plans: ['P'] }]]) });
  const events = [];
  w.on('change', (list, prev) => events.push([list.length, prev]));
  await w.scan();
  assert.deepStrictEqual(events, [[1, null]]); // premier passage : précédent = null
  assert.deepStrictEqual(w.flowsFor(AC), ['clim-jour']);
  await w.scan();
  assert.strictEqual(events.length, 1); // rien n'a changé
  advanced = { a1: { ...advanced.a1, enabled: false } };
  await w.scan();
  assert.strictEqual(events.length, 2);
  assert.strictEqual(events[1][0], 0);
  assert.strictEqual(events[1][1].length, 1);
  assert.deepStrictEqual(w.flowsFor(AC), []);
});

// ------------------------------------------------------------------ Journal

test('journal : plus récent d’abord, filtre, limite, sauvegarde groupée', () => {
  const homey = mockHomey();
  const timers = [];
  homey.setTimeout = (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; };
  homey.clearTimeout = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
  const j = new Journal({ homey, max: 3 });
  j.add('mode', { value: 1 });
  j.add('set', { device: { id: 'd1', name: 'A' } });
  j.add('set', { device: { id: 'd2', name: 'B' } });
  j.add('fail', { device: { id: 'd1', name: 'A' } });
  assert.deepStrictEqual(j.list().map((e) => e.type), ['fail', 'set', 'set']);
  assert.deepStrictEqual(j.list({ device: 'd1' }).map((e) => e.type), ['fail', 'set']);
  assert.deepStrictEqual(j.list({ limit: 1 }).map((e) => e.type), ['fail']);
  assert.strictEqual(timers.length, 1); // une seule écriture programmée
  assert.strictEqual(homey._store.journal, undefined);
  timers[0].fn();
  assert.strictEqual(homey._store.journal.length, 3);
  const reloaded = new Journal({ homey });
  assert.strictEqual(reloaded.list().length, 3);
});

// ------------------------------------------------------------------ Contrôleur : journal + garde-fou

async function setup({ notifyExternal = true } = {}) {
  const homey = mockHomey({ season: 'heating', notify_external: notifyExternal });
  const timers = [];
  homey.setTimeout = (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; };
  homey.clearTimeout = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
  const ac = makeDevice('ac1', {
    name: 'Clim jour',
    class: 'airconditioning',
    capabilities: ['onoff', 'thermostat_mode', 'target_temperature'],
    obj: {
      onoff: { value: false },
      thermostat_mode: { value: 'heating', values: [{ id: 'heating' }, { id: 'cooling' }] },
      target_temperature: { value: 18, min: 10, max: 31, step: 0.5 },
    },
  });
  const listeners = {};
  ac.makeCapabilityInstance = (cap, cb) => {
    const inst = { value: ac.capabilitiesObj[cap].value, destroy() {} };
    (listeners[cap] = listeners[cap] || []).push((v) => { inst.value = v; if (cb) cb(v); });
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
  ctl.flows = { flowsFor: (id) => (id === 'ac1' ? ['clim-jour'] : []), status: () => ({ conflicts: [] }) };
  const schedule = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, hour: 0, minute: 0, targetTemperature: 21 }));
  repo.replaceAll([{ id: 'p1', name: 'Salon-chaud', type: 'heating', enabled: true, devices: ['ac1'], zones: [], schedule }]);
  await ctl.tick();
  const fire = async () => {
    const t = timers.find((x) => x.ms === 30000);
    if (!t) return false;
    timers.splice(timers.indexOf(t), 1);
    t.fn();
    await new Promise((r) => setImmediate(r));
    await ctl.tick();
    return true;
  };
  return {
    homey, ctl, external, fire,
  };
}

test('journal du contrôleur : consigne envoyée, changement extérieur avec Flows possibles', async () => {
  const { ctl, external, fire } = await setup();
  const first = ctl.journal.list().find((e) => e.type === 'set');
  assert.ok(first);
  assert.strictEqual(first.device.name, 'Clim jour');
  assert.strictEqual(first.plan.name, 'Salon-chaud');
  assert.strictEqual(first.value, 21);
  external('onoff', false);
  const ext = ctl.journal.list()[0];
  assert.strictEqual(ext.type, 'external');
  assert.strictEqual(ext.cap, 'onoff');
  assert.strictEqual(ext.value, false);
  assert.deepStrictEqual(ext.flows, ['clim-jour']);
  await fire();
  assert.strictEqual(ctl.journal.list()[0].type, 'set');
});

test('garde-fou : une notification par heure, avec les Flows en cause', async () => {
  const { homey, ctl, external, fire } = await setup();
  for (let i = 0; i < 4; i++) {
    external('onoff', false);
    await fire();
  }
  external('onoff', false); // 5e fois : garde-fou
  await new Promise((r) => setImmediate(r));
  external('onoff', true);
  external('onoff', false); // encore : pas de 2e notification dans l'heure
  await new Promise((r) => setImmediate(r));
  const notes = homey._notifications.filter((n) => /Clim jour/.test(n) && /ThermoPlan/.test(n));
  assert.strictEqual(notes.length, 1);
  assert.match(notes[0], /clim-jour/);
  assert.strictEqual(ctl.journal.list().filter((e) => e.type === 'guard').length, 1);
});

test('garde-fou : pas de notification si l’option est coupée (journal quand même)', async () => {
  const { homey, ctl, external, fire } = await setup({ notifyExternal: false });
  for (let i = 0; i < 4; i++) {
    external('onoff', false);
    await fire();
  }
  external('onoff', false);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(homey._notifications.filter((n) => /Clim jour/.test(n)).length, 0);
  assert.strictEqual(ctl.journal.list().filter((e) => e.type === 'guard').length, 1);
});

test('Flows en conflit : notification pour un Flow apparu, pas au démarrage', async () => {
  const { homey, ctl } = await setup();
  const f = { id: 'a1', name: 'clim-jour', devices: [{ id: 'ac1', name: 'Clim jour' }] };
  await ctl.onFlowConflicts([f], null); // premier passage
  assert.strictEqual(homey._notifications.filter((n) => /clim-jour/.test(n)).length, 0);
  await ctl.onFlowConflicts([f], [f]); // inchangé
  const g = { id: 'a2', name: 'clim-nuit', devices: [{ id: 'ac1', name: 'Clim jour' }] };
  await ctl.onFlowConflicts([f, g], [f]); // nouveau Flow
  const notes = homey._notifications.filter((n) => /clim-nuit/.test(n));
  assert.strictEqual(notes.length, 1);
  assert.strictEqual(ctl.journal.list().filter((e) => e.type === 'flow').length, 2);
});

test('appareils pilotés : programmes actifs seulement', async () => {
  const { ctl } = await setup();
  assert.deepStrictEqual([...ctl.controlledDevices().entries()], [['ac1', { name: 'Clim jour', plans: ['Salon-chaud'] }]]);
  ctl.repo.patch('p1', { enabled: false }, { notify: false });
  assert.strictEqual(ctl.controlledDevices().size, 0);
});
