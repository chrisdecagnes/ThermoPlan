'use strict';

/* Thermostat virtuel : mode « Désactivé » (2.14.1), tuile grisée via onoff (2.16.2). */

const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const { EventEmitter } = require('events');
const { ThermostatMode } = require('../lib/model');

// module « homey » minimal pour charger device.js hors du Homey
const origLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return { Device: class {}, Driver: class {} };
  return origLoad.call(this, request, parent, isMain);
};
const VirtualThermostatDevice = require('../drivers/virtual-thermostat/device');
const compose = require('../.homeycompose/capabilities/thermostat_override.json');
const driverCompose = require('../drivers/virtual-thermostat/driver.compose.json');
const fr = require('../locales/fr.json');
const en = require('../locales/en.json');

Module._load = origLoad;

function makeDevice(plan) {
  const repo = new EventEmitter();
  repo.plan = { ...plan };
  repo.patches = [];
  repo.find = () => repo.plan;
  repo.patch = (id, changes) => { repo.patches.push(changes); Object.assign(repo.plan, changes); };
  const controller = new EventEmitter();
  controller.planStatus = () => ({ action: null, temperature: 20 });
  controller.manual = [];
  controller.setManualTemperature = async (p, v) => { controller.manual.push(v); };
  const triggered = [];
  const caps = { onoff: true, thermostat_override: '0' };
  const dev = new VirtualThermostatDevice();
  Object.assign(dev, {
    planId: plan.id,
    repository: repo,
    controller,
    caps,
    triggered,
    driver: { triggerOverrideChanged: async (d, m) => { triggered.push(m); } },
    homey: { __: (k) => k },
    hasCapability: (c) => c in caps || c === 'target_temperature' || c === 'measure_temperature',
    getCapabilityValue: (c) => caps[c],
    setCapabilityValue: async (c, v) => { caps[c] = v; },
    getAvailable: () => true,
    log: () => {},
    error: () => {},
  });
  return dev;
}

test('la carte propose « Désactivé » (valeur 8) traduite', () => {
  const v = compose.values.find((x) => x.id === '8');
  assert.ok(v, 'valeur 8 absente de thermostat_override');
  assert.strictEqual(v.title.fr, 'Désactivé');
  assert.strictEqual(v.title.en, 'Disabled');
  assert.strictEqual(fr.thermostat_mode['8'], 'Désactivé');
  assert.strictEqual(en.thermostat_mode['8'], 'Disabled');
});

test('un programme désactivé s’affiche « Désactivé » (et non plus « Entièrement manuel »)', async () => {
  const dev = makeDevice({ id: 'p1', enabled: false, thermostatMode: ThermostatMode.Automatic });
  await dev.refresh();
  assert.strictEqual(dev.caps.thermostat_override, String(ThermostatMode.Disabled));
  assert.deepStrictEqual(dev.triggered, [ThermostatMode.Disabled]);
});

test('choisir « Désactivé » désactive le programme', async () => {
  const dev = makeDevice({ id: 'p1', enabled: true, thermostatMode: ThermostatMode.FullManual });
  await dev.changeThermostatMode(ThermostatMode.Disabled);
  assert.strictEqual(dev.repository.plan.enabled, false);
  assert.strictEqual(dev.repository.plan.thermostatMode, ThermostatMode.Automatic);
  assert.strictEqual(dev.caps.thermostat_override, '8');
});

test('tout autre mode réactive un programme désactivé', async () => {
  for (const mode of [ThermostatMode.Automatic, ThermostatMode.OverrideDay, ThermostatMode.FullManual]) {
    const dev = makeDevice({ id: 'p1', enabled: false });
    await dev.changeThermostatMode(mode);
    assert.strictEqual(dev.repository.plan.enabled, true, `mode ${mode}`);
    assert.strictEqual(dev.repository.plan.thermostatMode, mode);
  }
});

test('régler la consigne d’un programme désactivé le réactive en « Manuel jusqu’à minuit »', async () => {
  const dev = makeDevice({ id: 'p1', enabled: false });
  await dev.onTargetTemperature(21);
  assert.strictEqual(dev.repository.plan.enabled, true);
  assert.strictEqual(dev.repository.plan.thermostatMode, ThermostatMode.OverrideDay);
  assert.strictEqual(dev.caps.thermostat_override, '6');
  assert.deepStrictEqual(dev.controller.manual, [21]);
});

test('un mode inconnu est refusé', async () => {
  const dev = makeDevice({ id: 'p1', enabled: true });
  await assert.rejects(() => dev.changeThermostatMode(9));
});

test('le thermostat virtuel a la capacité onoff (tuile grisée quand le programme est désactivé)', () => {
  assert.ok(driverCompose.capabilities.includes('onoff'));
  assert.strictEqual(driverCompose.capabilitiesOptions.onoff.title.fr, 'Programme actif');
});

test('onoff suit l’état du programme', async () => {
  const off = makeDevice({ id: 'p1', enabled: false });
  await off.refresh();
  assert.strictEqual(off.caps.onoff, false);
  const on = makeDevice({ id: 'p1', enabled: true });
  on.caps.onoff = false;
  await on.refresh();
  assert.strictEqual(on.caps.onoff, true);
});

test('« Désactivé » éteint la tuile, un autre mode la rallume', async () => {
  const dev = makeDevice({ id: 'p1', enabled: true });
  await dev.changeThermostatMode(ThermostatMode.Disabled);
  assert.strictEqual(dev.caps.onoff, false);
  await dev.changeThermostatMode(ThermostatMode.FullManual);
  assert.strictEqual(dev.caps.onoff, true);
});

test('régler la consigne d’un programme désactivé rallume la tuile', async () => {
  const dev = makeDevice({ id: 'p1', enabled: false });
  dev.caps.onoff = false;
  await dev.onTargetTemperature(20);
  assert.strictEqual(dev.caps.onoff, true);
});
