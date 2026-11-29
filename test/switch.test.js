'use strict';

/* Radiateurs tout-ou-rien (modules on/off « Branché : Radiateur ») — 2.16.0. */

const test = require('node:test');
const assert = require('node:assert');
const { PlanRepository } = require('../lib/repository');
const { DeviceManager, describe } = require('../lib/devices');
const { Controller } = require('../lib/controller');
const { mockHomey, mockApi, makeDevice } = require('./helpers');

const ZONES = { parents: { id: 'parents', name: 'Chambre parents' }, salon: { id: 'salon', name: 'Salon' } };
const allDays = (hour, minute, v) => [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, hour, minute, ...v }));

function radiator(id, zone) {
  // module on/off dont l'appareil branché est déclaré « Radiateur » dans Homey
  const d = makeDevice(id, { class: 'socket', zone, capabilities: ['onoff', 'measure_power'], obj: { onoff: { value: false } } });
  d.virtualClass = 'heater';
  return d;
}
const sensor = (id, zone, value) => makeDevice(id, {
  class: 'sensor', zone, capabilities: ['measure_temperature'], obj: { measure_temperature: { value } },
});

async function setup(plans, devices) {
  const homey = mockHomey({ plans: JSON.stringify(plans), season: 'heating' });
  const api = mockApi(devices, ZONES);
  const repository = new PlanRepository(homey);
  repository.init();
  const dm = new DeviceManager(homey, api);
  await dm.init();
  const controller = new Controller({ homey, repository, devices: dm });
  return { api, repository, dm, controller };
}

const PLAN = {
  id: 'p', name: 'Parents', enabled: true, type: 'heating', zones: ['parents'],
  schedule: allDays(0, 0, { targetTemperature: 19 }),
};

test('on/off : un module « Branché : Radiateur » est un appareil de chauffage, pas une prise ordinaire', async () => {
  assert.strictEqual(describe(radiator('r', 'parents')).switchHeater, true);
  const lamp = makeDevice('lampe', { class: 'socket', capabilities: ['onoff'] });
  assert.strictEqual(describe(lamp).switchHeater, false);
  const { dm, repository } = await setup([PLAN], [radiator('r', 'parents'), lamp]);
  assert.deepStrictEqual(dm.expandPlan(repository.find('p')).map((d) => d.id), ['r']);
  assert.strictEqual(dm.list().find((d) => d.id === 'r').switchHeater, true);
  assert.strictEqual(dm.list().some((d) => d.id === 'lampe'), false);
});

test('on/off : allumé sous consigne − marge, éteint au-dessus de consigne + marge (moyenne des zones)', async () => {
  const r = radiator('r', 'parents');
  const s = sensor('s', 'parents', 18);
  const { api, controller, repository } = await setup([PLAN], [r, s]);
  await controller.tick();
  assert.deepStrictEqual(api.writes, [['r', 'onoff', true]]);
  assert.strictEqual(controller.planStatus(repository.find('p')).temperature, 18);
  assert.strictEqual(controller.planStatus(repository.find('p')).switches.regulation, 'on');
  api.writes.length = 0;

  s.capabilitiesObj.measure_temperature.value = 19.2; // dans la marge : reste allumé
  await controller.tick();
  assert.deepStrictEqual(api.writes, []);

  s.capabilitiesObj.measure_temperature.value = 19.6;
  await controller.tick();
  assert.deepStrictEqual(api.writes, [['r', 'onoff', false]]);
});

test('on/off : sans aucune sonde, le radiateur reste éteint', async () => {
  const r = radiator('r', 'parents');
  r.capabilitiesObj.onoff.value = true;
  const { api, controller, repository } = await setup([PLAN], [r, sensor('s', 'salon', 15)]);
  await controller.tick();
  assert.deepStrictEqual(api.writes, [['r', 'onoff', false]]);
  assert.strictEqual(controller.planStatus(repository.find('p')).switches.regulation, 'nodata');
});

test('on/off : consigne hors-gel (≤ 7 °C) → éteint ; sonde de pièce choisie utilisée', async () => {
  const r = radiator('r', 'parents');
  const plan = { ...PLAN, room: { sensor: 'salon-s', mode: 'display' }, schedule: allDays(0, 0, { targetTemperature: 7 }) };
  const { api, controller } = await setup([plan], [r, sensor('salon-s', 'salon', 5)]);
  await controller.tick(); // 5° < 7 − 0,5 : demande de chauffe, mais 7 °C = hors-gel → arrêt
  assert.deepStrictEqual(api.writes, []); // déjà éteint
  r.capabilitiesObj.onoff.value = true;
  await controller.applyAll();
  assert.deepStrictEqual(api.writes, [['r', 'onoff', false]]);
});

test('on/off : avec la régulation par ThermoPlan, la même logique s’applique', async () => {
  const r = radiator('r', 'parents');
  const s = sensor('s', 'parents', 20);
  r.capabilitiesObj.onoff.value = true;
  const plan = { ...PLAN, room: { sensor: 'zones', mode: 'regulate', hysteresis: 0.5 } };
  const { api, controller } = await setup([plan], [r, s]);
  await controller.tick(); // 20 ≥ 19,5 : attente → arrêt
  assert.deepStrictEqual(api.writes, [['r', 'onoff', false]]);
  api.writes.length = 0;
  s.capabilitiesObj.measure_temperature.value = 18;
  await controller.tick();
  assert.deepStrictEqual(api.writes, [['r', 'onoff', true]]);
});
