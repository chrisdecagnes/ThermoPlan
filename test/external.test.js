'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { mockHomey, mockApi, makeDevice } = require('./helpers');
const { DeviceManager } = require('../lib/devices');
const { Controller } = require('../lib/controller');
const { PlanRepository } = require('../lib/repository');

/**
 * 2.16.3 : climatiseur éteint hors ThermoPlan (Flow, télécommande…) alors que son
 * programme le demande : ThermoPlan le rallume après REASSERT_DELAY.
 */
async function setup() {
  const homey = mockHomey({ season: 'heating' });
  const timers = [];
  homey.setTimeout = (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; };
  homey.clearTimeout = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
  const ac = makeDevice('ac1', {
    name: 'Clim jour',
    class: 'airconditioning',
    capabilities: ['onoff', 'thermostat_mode', 'target_temperature', 'measure_temperature'],
    obj: {
      onoff: { value: false },
      thermostat_mode: { value: 'heating', values: [{ id: 'heating' }, { id: 'cooling' }, { id: 'auto' }] },
      target_temperature: { value: 18, min: 10, max: 31, step: 0.5 },
      measure_temperature: { value: 19 },
    },
  });
  // instances « temps réel » : l'appareil peut changer sans passer par ThermoPlan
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
  homey.app.dryRun = false;
  const repo = new PlanRepository(homey, () => {});
  repo.init();
  const devices = new DeviceManager(homey, api, () => {});
  homey.setInterval = () => null;
  await devices.init();
  const presence = Object.assign(new EventEmitter(), {
    status: () => ({ active: false }), config: null, override: 'auto', users: [],
  });
  const ctl = new Controller({ homey, repository: repo, devices, log: process.env.DBG ? console.log : () => {}, presence });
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
  return { ac, ctl, external, fire, timers };
}

test('clim éteinte par un Flow : rallumée après le délai', async () => {
  const { ac, ctl, external, fire } = await setup();
  assert.strictEqual(ac.capabilitiesObj.onoff.value, true);
  external('onoff', false);
  await ctl.tick(); // passage de la minute avant l'échéance : rien
  assert.strictEqual(ac.capabilitiesObj.onoff.value, false);
  assert.ok(await fire());
  assert.strictEqual(ac.capabilitiesObj.onoff.value, true);
});

test('les ordres de ThermoPlan lui-même ne déclenchent rien', async () => {
  const { timers } = await setup();
  assert.strictEqual(timers.filter((x) => x.ms === 30000).length, 0);
});

test('mode changé hors ThermoPlan : remis en chauffage', async () => {
  const { ac, external, fire } = await setup();
  external('thermostat_mode', 'cooling');
  assert.ok(await fire());
  assert.strictEqual(ac.capabilitiesObj.thermostat_mode.value, 'heating');
});

test('garde-fou : 4 remises en état par heure au plus', async () => {
  const { ac, external, fire } = await setup();
  for (let i = 0; i < 4; i++) {
    external('onoff', false);
    assert.ok(await fire());
    assert.strictEqual(ac.capabilitiesObj.onoff.value, true);
  }
  external('onoff', false);
  assert.strictEqual(await fire(), false);
  assert.strictEqual(ac.capabilitiesObj.onoff.value, false);
});
