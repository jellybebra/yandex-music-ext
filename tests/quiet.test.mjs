import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

const background = await readFile(new URL('../background.js', import.meta.url), 'utf8');
const engine = await readFile(new URL('../audio-engine.js', import.meta.url), 'utf8');

function setup(stored = {}) {
    const scripts = new Map();
    const reloads = [];
    const injections = [];
    let receive;
    const chrome = {
        runtime: {
            onMessage: { addListener(listener) { receive = listener; } },
            onInstalled: { addListener() {} },
            onStartup: { addListener() {} },
        },
        storage: { local: {
            get: async () => ({ ...stored }),
            set: async values => Object.assign(stored, values),
        } },
        action: { setTitle() {} },
        scripting: {
            executeScript: async options => injections.push(options),
            getRegisteredContentScripts: ({ ids }) => [...scripts.values()].filter(s => ids.includes(s.id)),
            registerContentScripts(entries) {
                for (const script of entries) {
                    assert(!scripts.has(script.id));
                    scripts.set(script.id, script);
                }
            },
            unregisterContentScripts({ ids }) {
                for (const id of ids) assert(scripts.delete(id));
            },
        },
        tabs: {
            query: async () => [{ id: 7 }, { id: 8, discarded: true }],
            reload: async id => reloads.push(id),
        },
    };
    vm.runInNewContext(background, { chrome, console });
    const send = (type, enabled) => new Promise(resolve => {
        assert.equal(receive({ type, enabled }, {}, resolve), true);
    });
    return { send, scripts, stored, reloads, injections };
}

test('quiet mode stays off on install and upgrade without changing the wave preference', async () => {
    for (const stored of [{}, { designEnabled: false }, { quietEnabled: 'true' }]) {
        const { send, scripts, reloads } = setup(stored);
        const settings = await send('get-settings');
        assert.equal(settings.quietEnabled, false);
        assert.deepEqual([...scripts.keys()], settings.designEnabled ? ['classic-yandex-music-design'] : []);
        assert.deepEqual(reloads, []);
    }
});

test('volume switches live in existing tabs and only design changes reload them', async () => {
    const { send, scripts, stored, reloads, injections } = setup({ designEnabled: false });
    await send('get-settings');
    assert.equal((await send('set-quiet-enabled', true)).enabled, true);
    assert.equal(stored.quietEnabled, true);
    assert.equal(stored.designEnabled, false);
    const restarted = setup(stored);
    assert.equal((await restarted.send('get-settings')).quietEnabled, true);
    assert.deepEqual([...restarted.scripts.keys()], ['quiet-audio']);
    assert.equal(injections[0].target.tabId, 7);
    assert.equal(injections[0].world, 'MAIN');
    assert.equal(injections[0].files[0], 'audio-engine.js');
    assert.deepEqual(reloads, []);
    assert.equal(scripts.get('quiet-audio').world, 'MAIN');
    assert.equal(scripts.get('quiet-audio').runAt, 'document_start');
    await send('set-design-enabled', true);
    assert.equal(scripts.size, 2);
    assert.equal((await send('set-quiet-enabled', false)).enabled, false);
    assert.deepEqual([...scripts.keys()], ['classic-yandex-music-design']);
    assert.equal((await send('get-settings')).quietEnabled, false);
    assert.deepEqual(reloads, [7]);
    assert.equal(injections.length, 2);
    assert.equal(typeof injections[1].func, 'function');
});

function player(position, { loaded = true } = {}) {
    class Media {
        localName = 'audio';
        output = 1;
        get volume() { return this.output; }
        set volume(value) {
            if (!(value >= 0 && value <= 1)) throw new RangeError();
            this.output = value;
        }
    }
    const audio = new Media();
    const native = Object.getOwnPropertyDescriptor(Media.prototype, 'volume');
    class Slider {
        step = '0.01';
        valueAsNumber = position;
        matches() { return true; }
        querySelectorAll() { return []; }
        set value(x) { this.valueAsNumber = x; }
        getAttribute(name) { return this[name]; }
        setAttribute(name, value) { this[name] = value; }
        dispatchEvent(event) {
            if (event.type !== 'input') return;
            const x = this.valueAsNumber;
            audio.volume = x === 0 ? 0 : 10 ** (2 * (x - 1));
        }
    }
    const slider = new Slider();
    const sliders = [];
    let observe;
    function mount() {
        sliders.push(slider);
        slider.dispatchEvent(new Event('input'));
        observe?.([{ type: 'childList', addedNodes: [slider] }]);
    }
    if (loaded) mount();
    const window = {};
    window.top = window;
    const context = vm.createContext({
        window, HTMLMediaElement: Media, HTMLInputElement: Slider, Event,
        Element: Slider,
        document: { querySelector: () => sliders[0], querySelectorAll: () => sliders },
        MutationObserver: class {
            constructor(callback) { observe = callback; }
            observe() {}
            disconnect() { observe = null; }
        },
    });
    const enable = () => vm.runInContext(engine, context);
    const disable = () => window[Symbol.for('ym-classic.volume')]();
    return { audio, slider, enable, disable, native, Media, mount };
}

test('opening a new tab keeps the saved position and applies the curve once to each track', () => {
    const { audio, slider, enable, disable, Media, mount } = player(0.75, { loaded: false });
    enable();
    mount();
    assert.equal(slider.step, '0.001');
    assert.equal(slider.valueAsNumber, 0.75);
    assert.ok(Math.abs(audio.output - 0.1) < 1e-12);
    const next = new Media();
    next.volume = audio.volume;
    assert.equal(next.output, audio.output);
    disable();
    assert.equal(slider.valueAsNumber, 0.5);
    assert.equal(slider.step, '0.01');
    assert.equal(audio.output, 0.1);
});

test('80 dB scale preserves page reads, endpoints, repeated writes and native validation', () => {
    const { audio, enable } = player(1);
    enable();
    for (const value of [0, 0.01, 0.1, 0.5, 1]) {
        audio.volume = value;
        audio.volume = audio.volume;
        assert.equal(audio.volume, value);
        assert.equal(audio.output, value ** 2);
    }
    for (const value of [-1, 2, NaN]) {
        assert.throws(() => { audio.volume = value; }, RangeError);
        assert.equal(audio.volume, 1);
    }
});

test('live switching preserves the gain and restores the original slider and descriptor', () => {
    for (let tick = 0; tick <= 100; tick++) {
        const position = tick / 100;
        const { slider, audio, enable, disable, native, Media } = player(position);
        const before = audio.output;
        enable();
        enable();
        assert.equal(slider.step, '0.001');
        assert.equal(slider.valueAsNumber, position ? (1 + position) / 2 : 0);
        assert.ok(Math.abs(audio.output - before) < 1e-12);
        // The UI can round e.g. 70.5% to 71% without changing the actual gain.
        slider.valueAsNumber = Math.round(slider.valueAsNumber * 100) / 100;
        disable();
        assert.equal(slider.step, '0.01');
        assert.ok(Math.abs(slider.valueAsNumber - position) < 1e-12);
        assert.ok(Math.abs(audio.output - before) < 1e-12);
        assert.deepEqual(Object.getOwnPropertyDescriptor(Media.prototype, 'volume'), native);
    }
});

test('switching back never increases gain at any of the 1001 slider positions', () => {
    const { slider, audio, enable, disable } = player(0);
    for (let tick = 0; tick <= 1000; tick++) {
        enable();
        slider.value = tick / 1000;
        slider.dispatchEvent(new Event('input'));
        const before = audio.output;
        slider.valueAsNumber = Math.round(slider.valueAsNumber * 100) / 100;
        disable();
        assert.ok(audio.output <= before + 1e-12, `rise at tick ${tick}`);
        assert.equal(Math.round(slider.valueAsNumber * 100), Math.max(0, Math.floor((tick - 500) / 5)));
    }
});

test('levels below the stock range go silent instead of jumping to a louder value', () => {
    for (const position of [0.001, 0.25, 0.499, 0.5, 0.504, 0.505, 0.75]) {
        const { slider, audio, enable, disable } = player(1);
        enable();
        slider.value = position;
        slider.dispatchEvent(new Event('input'));
        assert.ok(Math.abs(20 * Math.log10(audio.output) - 80 * (position - 1)) < 1e-10);
        disable();
        assert.equal(slider.valueAsNumber, position < 0.505 ? 0 : position === 0.505 ? 0.01 : 0.5);
        assert.equal(audio.output === 0, position < 0.505);
    }
});
