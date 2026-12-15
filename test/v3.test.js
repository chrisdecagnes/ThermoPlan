'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { mockHomey, mockApi, makeDevice } = require('./helpers');
const { DeviceManager } = require('../lib/devices');
const { Controller } = require('../lib/controller');
const { PlanRepository, normalizePlan } = require('../lib/repository');
const Comfort = require('../lib/comfort');
const { EnergyMeter, shiftDay } = require('../lib/energy');

// lundi 7 décembre 2026, heure de Paris = UTC + 1
const paris = (hh, mm) => new Date(Date.UTC(2026, 11, 7, hh - 1, mm));
const EVERY = [0, 1, 2, 3, 4, 5, 6];

test('3.0 : options priorité et pièce vide, nettoyage et bornes', () => {
  const p = normalizePlan({
    type: 'heating', priority: { enabled: true, outdoor: 40, backup: 0 }, vacancy: { enabled: true, delay: 1, reduction: 9, sensors: ['a', 'a', 'b'] },
  });
  assert.deepStrictEqual(p.priority, { enabled: true, outdoor: 20, backup: 0.5 });
  assert.deepStrictEqual(p.vacancy, {
    enabled: true, delay: 5, reduction: 5, sensors: ['a', 'b'],
  });
  const cool = normalizePlan({ type: 'cooling', priority: { enabled: true }, vacancy: { enabled: true } });
  assert.strictEqual(cool.priority, undefined); // priorité : chauffage seulement
  assert.deepStrictEqual(cool.vacancy, { enabled: true, delay: 30, reduction: 2 });
  assert.strictEqual(Comfort.vacancyValue('heating', 21, 2), 19);
  assert.strictEqual(Comfort.vacancyValue('cooling', 25, 2), 27);
  assert.strictEqual(Comfort.backupState(2, 1.5, false), true);
  assert.strictEqual(Comfort.backupState(1, 1.5, true), true);
  assert.strictEqual(Comfort.backupState(1, 1.5, false), false);
  assert.strictEqual(Comfort.backupState(0.1, 1.5, true), false);
  assert.strictEqual(Comfort.backupState(null, 1.5, false), true);
});

test('3.0 : compteur d’énergie (hausses cumulées, remise à zéro ignorée, totaux)', () => {
  const homey = mockHomey();
  homey.setTimeout = () => ({});
  const m = new EnergyMeter({ homey });
  m.sample('2026-12-06', { a: 100, b: 50 });
  m.sample('2026-12-06', { a: 102.5, b: 50.5 });
  m.sample('2026-12-07', { a: 104, b: 0 }); // b remis à zéro
  m.sample('2026-12-07', { a: 104.5, b: 1 });
  assert.strictEqual(m.total(['a'], '2026-12-07', 1), 2);
  assert.strictEqual(m.total(['a', 'b'], '2026-12-07', 7), 6);
  assert.deepStrictEqual(m.series(['a'], '2026-12-07', 2), [{ day: '2026-12-06', kwh: 2.5 }, { day: '2026-12-07', kwh: 2 }]);
  assert.strictEqual(m.summary([], '2026-12-07'), null);
  m.flush();
  assert.strictEqual(new EnergyMeter({ homey }).total(['a'], '2026-12-07', 7), 4.5);
  m.sample(shiftDay('2026-12-07', 40), { a: 105 });
  assert.ok(!m.days['2026-12-06']); // plus de 31 jours : oublié
});

test('3.0 : ajout de programmes sans remplacer (nouveaux ids, noms uniques)', () => {
  const homey = mockHomey();
  const repo = new PlanRepository(homey, () => {});
  repo.init();
  repo.replaceAll([{ id: 'x', name: 'Clim salon été', type: 'cooling' }]);
  const added = repo.addMany([{ id: 'x', name: 'Clim salon été', type: 'cooling' }, { name: 'Clim nuit été', type: 'cooling' }]);
  assert.strictEqual(repo.getAll().length, 3);
  assert.deepStrictEqual(added.map((p) => p.name), ['Clim salon été (2)', 'Clim nuit été']);
  assert.notStrictEqual(added[0].id, 'x');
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
    id: 'p1', name: 'Salon', type: 'heating', enabled: true, zones: [],
    slots: [{ days: EVERY, start: '06:00', end: '22:00', value: { targetTemperature: 21 } }],
    base: { targetTemperature: 17 },
    ...plan,
  }]);
  return { ctl, api, homey };
}

test('3.0 : pièce vide → consigne réduite, retour dès qu’on entre', async () => {
  const t0 = paris(9, 0);
  const pir = makeDevice('pir', {
    name: 'Multisensor salon', class: 'sensor', zone: 'z1', capabilities: ['alarm_presence'],
    obj: { alarm_presence: { value: false, lastUpdated: new Date(t0.getTime() - 2 * 3600000).toISOString() } },
  });
  const rad = makeDevice('rad', {
    name: 'Radiateur salon', class: 'thermostat', zone: 'z1', capabilities: ['target_temperature'], obj: { target_temperature: { value: 17 } },
  });
  const { ctl } = await setup({ plan: { devices: ['rad'], vacancy: { enabled: true, delay: 30, reduction: 2 } }, devices: [pir, rad] });
  await ctl.runOnce(t0); // début d'observation : le délai compte d'ici
  assert.strictEqual(rad.capabilitiesObj.target_temperature.value, 21);
  await ctl.runOnce(new Date(t0.getTime() + 20 * 60000));
  assert.strictEqual(rad.capabilitiesObj.target_temperature.value, 21);
  await ctl.runOnce(new Date(t0.getTime() + 31 * 60000));
  assert.strictEqual(rad.capabilitiesObj.target_temperature.value, 19);
  assert.strictEqual(ctl.journal.list().find((e) => e.type === 'set').reason, 'vacancy');
  pir.capabilitiesObj.alarm_presence.value = true;
  await ctl.runOnce(new Date(t0.getTime() + 35 * 60000));
  assert.strictEqual(rad.capabilitiesObj.target_temperature.value, 21);
  assert.deepStrictEqual(ctl.journal.list().filter((e) => e.type === 'vacancy').map((e) => e.on), [false, true]);
});

test('3.0 : pièce vide sans détecteur → rien ne change', async () => {
  const rad = makeDevice('rad', {
    name: 'Radiateur', class: 'thermostat', zone: 'z1', capabilities: ['target_temperature'], obj: { target_temperature: { value: 17 } },
  });
  const { ctl } = await setup({ plan: { devices: ['rad'], vacancy: { enabled: true, delay: 5, reduction: 2 } }, devices: [rad] });
  await ctl.runOnce(paris(9, 0));
  await ctl.runOnce(paris(10, 0));
  assert.strictEqual(rad.capabilitiesObj.target_temperature.value, 21);
});

function acAndRadiator({ outdoor, room }) {
  const ac = makeDevice('ac', {
    name: 'Clim jour', class: 'airconditioning', zone: 'z1',
    capabilities: ['onoff', 'thermostat_mode', 'target_temperature', 'measure_temperature', 'measure_temperature.outdoorTemperature', 'meter_power'],
    obj: {
      onoff: { value: true },
      thermostat_mode: { value: 'heating', values: [{ id: 'heating' }, { id: 'cooling' }] },
      target_temperature: { value: 17, min: 10, max: 31, step: 0.5 },
      measure_temperature: { value: room },
      'measure_temperature.outdoorTemperature': { value: outdoor },
      meter_power: { value: 100 },
    },
  });
  const rad = makeDevice('rad', {
    name: 'Radiateur salon', class: 'thermostat', zone: 'z1',
    capabilities: ['target_temperature', 'measure_temperature'],
    obj: { target_temperature: { value: 17 }, measure_temperature: { value: room } },
  });
  return { ac, rad };
}

test('3.0 : priorité — temps doux : clim seule, radiateur en renfort si la pièce est loin', async () => {
  const { ac, rad } = acAndRadiator({ outdoor: 10, room: 20.5 });
  const { ctl } = await setup({ plan: { devices: ['ac', 'rad'], priority: { enabled: true, outdoor: 5, backup: 1.5 } }, devices: [ac, rad] });
  await ctl.runOnce(paris(9, 0));
  assert.strictEqual(ac.capabilitiesObj.target_temperature.value, 21);
  assert.strictEqual(rad.capabilitiesObj.target_temperature.value, 7); // en attente (hors-gel)
  const set = ctl.journal.list().find((e) => e.type === 'set' && e.device.id === 'rad');
  assert.strictEqual(set.reason, 'priority');
  // la pièce se refroidit : 2 °C sous la consigne → renfort
  ac.capabilitiesObj.measure_temperature.value = 19;
  rad.capabilitiesObj.measure_temperature.value = 19;
  await ctl.runOnce(paris(9, 10));
  assert.strictEqual(rad.capabilitiesObj.target_temperature.value, 21);
  // 20,5 °C : on garde le renfort jusqu'à la consigne
  ac.capabilitiesObj.measure_temperature.value = 20.5;
  rad.capabilitiesObj.measure_temperature.value = 20.5;
  await ctl.runOnce(paris(9, 20));
  assert.strictEqual(rad.capabilitiesObj.target_temperature.value, 21);
  ac.capabilitiesObj.measure_temperature.value = 21;
  rad.capabilitiesObj.measure_temperature.value = 21;
  await ctl.runOnce(paris(9, 30));
  assert.strictEqual(rad.capabilitiesObj.target_temperature.value, 7);
  assert.deepStrictEqual(ctl.journal.list().filter((e) => e.type === 'priority').map((e) => e.state).reverse(), ['ac', 'backup', 'ac']);
});

test('3.0 : priorité — par temps froid, tout le monde chauffe', async () => {
  const { ac, rad } = acAndRadiator({ outdoor: 2, room: 20.5 });
  const { ctl } = await setup({ plan: { devices: ['ac', 'rad'], priority: { enabled: true, outdoor: 5, backup: 1.5 } }, devices: [ac, rad] });
  await ctl.runOnce(paris(9, 0));
  assert.strictEqual(ac.capabilitiesObj.target_temperature.value, 21);
  assert.strictEqual(rad.capabilitiesObj.target_temperature.value, 21);
  assert.strictEqual(ctl.backupStates.get('p1'), 'all');
});

test('3.0 : consommation du programme (compteur de la clim)', async () => {
  const { ac, rad } = acAndRadiator({ outdoor: 2, room: 20 });
  const { ctl } = await setup({ plan: { devices: ['ac', 'rad'] }, devices: [ac, rad] });
  await ctl.runOnce(paris(9, 0));
  ac.capabilitiesObj.meter_power.value = 101.5;
  await ctl.runOnce(paris(9, 10));
  const st = ctl.planStatus(ctl.repo.find('p1'), ctl.context(paris(9, 10)));
  assert.strictEqual(st.energy.today, 1.5);
  assert.strictEqual(st.energy.week, 1.5);
  assert.strictEqual(st.energy.days.length, 7);
});
