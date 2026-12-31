'use strict';

/* Régulation par la moyenne des sondes des zones du programme (2.15.0). */

const test = require('node:test');
const assert = require('node:assert');
const { PlanRepository } = require('../lib/repository');
const { DeviceManager } = require('../lib/devices');
const { Controller } = require('../lib/controller');
const { mockHomey, mockApi, makeDevice } = require('./helpers');

const ZONES = {
  salon: { id: 'salon', name: 'Salon' },
  couloir: { id: 'couloir', name: 'Couloir nuit' },
  cuisine: { id: 'cuisine', name: 'Cuisine' },
};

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

const allDays = (hour, minute, v) => [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, hour, minute, ...v }));
const sensor = (id, zone, value) => makeDevice(id, {
  name: id, class: 'sensor', zone, capabilities: ['measure_temperature'], obj: { measure_temperature: { value } },
});

function devices() {
  // radiateur du salon avec sa propre sonde (près de la source de chaleur : 25 °C)
  const rad = makeDevice('rad', {
    class: 'heater', zone: 'salon', capabilities: ['onoff', 'target_temperature', 'measure_temperature'],
    obj: { onoff: { value: true }, target_temperature: { value: 15 }, measure_temperature: { value: 25 } },
  });
  const s1 = sensor('capteur-salon', 'salon', 18);
  const s2 = sensor('capteur-salon-2', 'salon', 19);
  const other = sensor('capteur-cuisine', 'cuisine', 23); // hors des zones du programme
  // clim : sous-capacité de température extérieure à ignorer
  const ac = makeDevice('clim', {
    class: 'airconditioning', zone: 'salon', capabilities: ['measure_temperature.outdoor'],
    obj: { 'measure_temperature.outdoor': { value: 2 } },
  });
  return { rad, s1, s2, other, ac };
}

const PLAN = {
  id: 'h', name: 'Salon', enabled: true, type: 'heating', zones: ['salon'],
  schedule: allDays(0, 0, { targetTemperature: 20 }),
  room: { sensor: 'zones', mode: 'regulate', hysteresis: 0.5 },
};

test('zones : moyenne des sondes des zones cochées, sans la sonde du radiateur ni les autres zones', async () => {
  const d = devices();
  const { dm, controller, repository } = await setup([PLAN], Object.values(d));
  const plan = repository.find('h');
  assert.deepStrictEqual(dm.zoneSensors(plan).map((s) => s.key).sort(), ['capteur-salon', 'capteur-salon-2']);
  assert.strictEqual(dm.readRoom(plan), 18.5);
  const st = controller.planStatus(plan);
  assert.strictEqual(st.temperature, 18.5);
  assert.strictEqual(st.room.name, 'Moyenne des zones');
  assert.deepStrictEqual(st.room.sensors.map((s) => s.temperature).sort(), [18, 19]);
});

test('zones : ThermoPlan chauffe sous consigne − marge et met en attente au-dessus de consigne + marge', async () => {
  const d = devices();
  const { api, controller, repository } = await setup([PLAN], Object.values(d));
  await controller.tick(); // moyenne 18,5 < 19,5 : chauffe
  assert.deepStrictEqual(api.writes, [['rad', 'target_temperature', 20]]);
  api.writes.length = 0;

  d.s1.capabilitiesObj.measure_temperature.value = 20.4;
  d.s2.capabilitiesObj.measure_temperature.value = 20.8; // moyenne 20,6 ≥ 20,5 : attente
  await controller.tick();
  assert.deepStrictEqual(api.writes, [['rad', 'onoff', false]]);
  assert.strictEqual(controller.planStatus(repository.find('h')).room.regulation, 'idle');
  api.writes.length = 0;

  d.s1.capabilitiesObj.measure_temperature.value = 19;
  d.s2.capabilitiesObj.measure_temperature.value = 19.8; // moyenne 19,4 : relance
  await controller.tick();
  assert.deepStrictEqual(api.writes, [['rad', 'onoff', true]]); // consigne 20 déjà en place : rallumage seul
});

test('zones : sans autre sonde, la sonde de l’appareil piloté est utilisée', async () => {
  const d = devices();
  const { dm, repository } = await setup([PLAN], [d.rad, d.other]);
  assert.deepStrictEqual(dm.zoneSensors(repository.find('h')).map((s) => s.key), ['rad']);
  assert.strictEqual(dm.readRoom(repository.find('h')), 25);
});

test('zones : la zone d’un appareil choisi un par un compte aussi', async () => {
  const d = devices();
  const plan = { ...PLAN, zones: [], devices: ['rad'] };
  const { dm, repository } = await setup([plan], Object.values(d));
  assert.strictEqual(dm.readRoom(repository.find('h')), 18.5);
});

test('zones : sondes cochées à la main (seules celles-ci comptent, [] = aucune)', async () => {
  const d = devices();
  const picked = { ...PLAN, room: { ...PLAN.room, zoneSensors: ['capteur-salon-2', 'rad', 'inconnue'] } };
  const { dm, repository } = await setup([picked], Object.values(d));
  const plan = repository.find('h');
  assert.deepStrictEqual(plan.room.zoneSensors, ['capteur-salon-2', 'rad', 'inconnue']); // conservé par normalizeRoom
  assert.deepStrictEqual(dm.zoneSensors(plan).map((s) => s.key), ['capteur-salon-2', 'rad']);
  assert.strictEqual(dm.readRoom(plan), 22); // (19 + 25) / 2

  const none = { ...PLAN, id: 'h3', room: { ...PLAN.room, zoneSensors: [] } };
  const s = await setup([none], Object.values(d));
  assert.strictEqual(s.dm.readRoom(s.repository.find('h3')), null);
  await s.controller.tick();
  assert.deepStrictEqual(s.api.writes, [['rad', 'target_temperature', 20]]); // programme appliqué sans régulation
});

test('zones : la liste manuelle est ignorée pour une sonde unique', () => {
  const { normalizeRoom } = require('../lib/room');
  assert.strictEqual(normalizeRoom({ sensor: 'abc', zoneSensors: ['x'] }, 'heating').zoneSensors, undefined);
  assert.strictEqual(normalizeRoom({ sensor: 'zones' }, 'heating').zoneSensors, undefined);
});

test('zones : aucune sonde dans les zones → programme appliqué normalement', async () => {
  const d = devices();
  const plan = { ...PLAN, zones: ['couloir'], devices: ['rad'] };
  const { dm, repository } = await setup([plan], [d.rad, d.other]);
  // la zone du radiateur (salon) compte : sa propre sonde sert de repli
  assert.strictEqual(dm.readRoom(repository.find('h')), 25);
  const p2 = { ...PLAN, id: 'h2', zones: ['couloir'] };
  const s = await setup([p2], [d.other]);
  assert.strictEqual(s.dm.readRoom(s.repository.find('h2')), null);
  await s.controller.tick();
  assert.strictEqual(s.controller.planStatus(s.repository.find('h2')).room.regulation, null);
});
