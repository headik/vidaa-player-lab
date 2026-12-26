const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'stage-b.js'), 'utf8');
const LICENSE = 'https://cwip-shaka-proxy.appspot.com/no_auth';

class Element {
  constructor(id = '') { this.id = id; this.children = []; this.handlers = {}; this.hidden = false; this.disabled = false; this.textContent = ''; this.className = ''; this.scrollHeight = 0; this.currentTime = 0; this.videoWidth = 0; this.videoHeight = 0; this.paused = true; this.currentSrc = ''; this.src = ''; }
  addEventListener(name, fn) { (this.handlers[name] ||= []).push(fn); }
  dispatch(name, event = {}) { for (const fn of [...(this.handlers[name] || [])]) fn(event); }
  appendChild(child) { this.children.push(child); return child; }
  setAttribute() {}
  removeAttribute(name) { if (name === 'src') this.src = ''; }
  pause() { this.paused = true; this.dispatch('pause'); }
  load() {}
  play() { this.paused = false; this.dispatch('play'); this.dispatch('playing'); return Promise.resolve(); }
  scrollIntoView() {}
}

function makeError(code, data = [], message = 'mock failure') { return { name: 'ShakaError', code, category: 6, severity: 2, message, data }; }

function setup(scenario) {
  const ids = ['stage-b-video', 'stage-b', 'stage-b-status', 'run-playback', 'stage-b-play', 'stage-b-drm', 'stage-b-stop', 'stage-b-event-log', 'stage-b-steps', 'report-mode', 'results'];
  const elements = Object.fromEntries(ids.map((id) => [id, new Element(id)]));
  const players = [];
  class Player {
    static version = 'v4.16.61';
    static isBrowserSupported() { return true; }
    constructor() {
      this.handlers = {}; this.requestFilters = []; this.responseFilters = []; this.destroyed = false; this._keySystem = '';
      if (scenario.missingPublicKeySystem) this.keySystem = undefined;
      this.engine = { registerRequestFilter: (fn) => this.requestFilters.push(fn), registerResponseFilter: (fn) => this.responseFilters.push(fn) };
      players.push(this);
    }
    addEventListener(name, fn) { (this.handlers[name] ||= []).push(fn); }
    emit(name, event = {}) { for (const fn of [...(this.handlers[name] || [])]) fn(event); }
    attach() { return Promise.resolve(); }
    configure() {}
    getNetworkingEngine() { return this.engine; }
    keySystem() { return this._keySystem; }
    destroy() { this.destroyed = true; return Promise.resolve(); }
    async load(url) {
      if (url.includes('angel-one')) { this._keySystem = ''; return; }
      if (scenario.beforeManifest) throw makeError(1001, [], 'manifest failure');
      if (scenario.beforeKeySystem) { this._keySystem = ''; throw makeError(6007, [], 'key system selection failure'); }
      this._keySystem = 'com.widevine.alpha';
      const request = { method: 'POST', uris: [LICENSE + '?secret=hidden'], body: new Uint8Array([1, 2, 3]) };
      try { for (const filter of this.requestFilters) await filter(2, request); }
      catch (cause) { throw makeError(6007, [makeError(1006, [cause], 'request filter failed'), { sessionId: 'secret-session', initData: new Uint8Array([9]) }], 'license request failed'); }
      if (scenario.filterError) throw makeError(6007, [makeError(1006, [new TypeError('mock filter rejected request')], 'request filter failed'), { sessionId: 'secret-session', initData: 'secret-init' }], 'license request failed');
      if (scenario.hold) return new Promise((resolve, reject) => { scenario.release = { resolve, reject, player: this, request }; });
      if (scenario.status === 403 || scenario.status === 500) {
        const error = makeError(6007, [makeError(1001, [LICENSE, scenario.status, 'private response text', { authorization: 'secret' }, 2], 'bad status'), { sessionId: 'secret-session', initData: 'secret-init' }], 'license request failed');
        this.emit('downloadfailed', { request, requestType: 2, error, httpResponseCode: scenario.status, aborted: false });
        throw error;
      }
      if (scenario.network || scenario.timeout) {
        const nested = scenario.timeout ? makeError(1003, [LICENSE, null, 2], 'Timed out') : makeError(1002, [LICENSE, new TypeError('Failed to fetch'), 2], 'Network failure');
        const error = makeError(6007, [nested, { sessionId: 'secret-session', initData: 'secret-init' }], 'license request failed');
        this.emit('downloadfailed', { request, requestType: 2, error, httpResponseCode: 0, aborted: false });
        throw error;
      }
      const response = { status: 200, headers: { 'content-type': 'application/octet-stream' }, data: new Uint8Array([4, 5]) };
      this.emit('downloadheadersreceived', { request, requestType: 2, headers: response.headers });
      this.emit('downloadcompleted', { request, requestType: 2, response });
      for (const filter of this.responseFilters) await filter(2, response);
      if (scenario.cdmReject) throw makeError(6008, [], 'CDM rejected license response');
      if (scenario.postResponseTypeError) throw new TypeError('mock diagnostic TypeError after HTTP response');
      this.emit('drmsessionupdate');
    }
  }
  const video = elements['stage-b-video'];
  const window = { shaka: { Player, polyfill: { installAll() {} }, util: { Error: { Severity: { CRITICAL: 2 } } }, net: { NetworkingEngine: { RequestType: { LICENSE: 2 } } } }, MediaSource: { isTypeSupported: () => true } };
  const document = { getElementById: (id) => elements[id] || (elements[id] = new Element(id)), createElement: () => new Element(), head: new Element() };
  const context = vm.createContext({ window, document, URL, Promise, Date, Array, Uint8Array, TypeError, Error, console, setTimeout, clearTimeout });
  vm.runInContext(source, context, { filename: 'stage-b.js' });
  return { elements, players, video };
}

async function tick() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
async function launchDrm(scenario) {
  const app = setup(scenario);
  app.elements['run-playback'].dispatch('click'); await tick();
  app.elements['stage-b-play'].dispatch('click');
  app.video.currentTime = 1; app.video.videoWidth = 1920; app.video.videoHeight = 1080; app.video.dispatch('timeupdate');
  app.elements['stage-b-drm'].dispatch('click'); await tick();
  return app;
}
function steps(app) { return app.elements['stage-b-steps'].children.map((el) => el.textContent).join('\n'); }
function logs(app) { return app.elements['stage-b-event-log'].textContent; }

test('HTTP 200 and CDM acceptance are separately reported; sensitive fields stay out', async () => {
  const app = await launchDrm({});
  assert.match(steps(app), /HTTP odpověď licenčního serveru — ověřeno/);
  assert.match(steps(app), /Přijetí licence Widevine CDM — ověřeno/);
  assert.equal(app.elements['stage-b-play'].disabled, false);
  const output = steps(app) + logs(app);
  assert.doesNotMatch(output, /secret-session|secret-init|secret=hidden|authorization/i);
});

for (const status of [403, 500]) test(`HTTP ${status} is reported as an HTTP response failure`, async () => {
  const app = await launchDrm({ status });
  assert.match(steps(app), new RegExp(`HTTP ${status}`));
  assert.match(steps(app), /Příprava a předání license requestu — neprůkazné/);
  assert.equal(app.elements['stage-b-play'].disabled, true);
});

test('network error without status remains an opaque network failure', async () => {
  const app = await launchDrm({ network: true });
  assert.match(steps(app), /HTTP status nebyl zpřístupněn/);
  assert.match(steps(app), /TypeError/);
});

test('timeout without response is distinguished from HTTP failure', async () => {
  const app = await launchDrm({ timeout: true });
  assert.match(steps(app), /Timed out/);
  assert.match(steps(app), /HTTP status nebyl/i);
});

test('HTTP response followed by CDM rejection remains two separate stages', async () => {
  const app = await launchDrm({ cdmReject: true });
  assert.match(steps(app), /HTTP odpověď licenčního serveru — ověřeno/);
  assert.match(steps(app), /Přijetí licence Widevine CDM — chyba.*6008 LICENSE_RESPONSE_REJECTED/);
  assert.equal(app.elements['stage-b-play'].disabled, true);
});

test('failure before license request does not report a challenge failure', async () => {
  const app = await launchDrm({ beforeManifest: true });
  assert.match(steps(app), /Request filter nebyl vyvolán/);
  assert.doesNotMatch(steps(app), /Shaka zahájil LICENSE/);
});

test('key-system selection failure is not misreported as a license request failure', async () => {
  const app = await launchDrm({ beforeKeySystem: true });
  assert.match(steps(app), /Request filter nebyl vyvolán/);
  assert.match(steps(app), /Výběr key systemu se nepodařilo spolehlivě zjistit/);
});

test('public Player without getKeySystem does not throw; missing keySystem is indeterminate', async () => {
  const app = await launchDrm({ missingPublicKeySystem: true });
  assert.equal(typeof app.players.at(-1).getKeySystem, 'undefined');
  assert.equal(typeof app.players.at(-1).keySystem, 'undefined');
  assert.match(steps(app), /Nalezení Widevine key system — neprůkazné/);
  assert.match(steps(app), /Přijetí licence Widevine CDM — ověřeno/);
  assert.doesNotMatch(steps(app), /Fatální chyba/);
});

test('a TypeError after HTTP response is not mislabeled as Shaka 6008', async () => {
  const app = await launchDrm({ postResponseTypeError: true });
  assert.match(steps(app), /HTTP odpověď licenčního serveru — ověřeno/);
  assert.match(steps(app), /Přijetí licence Widevine CDM — neprůkazné/);
  assert.match(steps(app), /mock diagnostic TypeError/);
  assert.doesNotMatch(steps(app), /6008 LICENSE_RESPONSE_REJECTED/);
});

test('Shaka 6007/1006 exposes safe nested cause without session metadata', async () => {
  const app = await launchDrm({ filterError: true });
  const output = steps(app) + logs(app);
  assert.match(output, /"code":1006/);
  assert.match(output, /mock filter rejected request/);
  assert.doesNotMatch(output, /secret-session|secret-init/);
  assert.match(output, /request filter selhal/i);
});

test('stop while the license request is pending cancels UI ownership and destroys player', async () => {
  const scenario = { hold: true };
  const app = await launchDrm(scenario);
  const oldPlayer = scenario.release.player;
  app.elements['stage-b-stop'].dispatch('click'); await tick();
  scenario.release.resolve(); await tick();
  assert.equal(oldPlayer.destroyed, true);
  assert.match(app.elements['stage-b-status'].textContent, /zastaven uživatelem/i);
});

test('stale old run events do not change a later run', async () => {
  const scenario = { hold: true };
  const app = await launchDrm(scenario);
  const oldPlayer = scenario.release.player;
  app.elements['stage-b-stop'].dispatch('click'); await tick();
  app.elements['run-playback'].dispatch('click'); await tick();
  const before = steps(app);
  oldPlayer.emit('drmsessionupdate');
  assert.equal(steps(app), before);
});
