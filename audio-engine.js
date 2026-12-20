(() => {
    'use strict';

    const key = Symbol.for('ym-classic.volume');
    if (window[key]) return;

    const prototype = HTMLMediaElement.prototype;
    const volume = Object.getOwnPropertyDescriptor(prototype, 'volume');
    const requested = new WeakMap();
    let enabled = true;
    let lastGain;

    // Yandex already maps the slider to -40..0 dB. Squaring the gain doubles
    // that range in dB. Even detached Audio instances use this setter.
    function getVolume() {
        const actual = volume.get.call(this);
        return enabled && requested.has(this) ? requested.get(this) : actual;
    }

    function setVolume(value) {
        volume.get.call(this); // Preserve native illegal-receiver errors.
        const gain = +value;
        if (!enabled || !(gain >= 0 && gain <= 1)) {
            volume.set.call(this, gain);
            return;
        }
        volume.set.call(this, gain * gain);
        requested.set(this, gain);
        if (this.localName === 'audio') lastGain = gain;
    }

    Object.defineProperty(prototype, 'volume', { ...volume, get: getVolume, set: setVolume });

    const selector = 'input[type="range"][class*="ChangeVolume_slider"][max="1"]';
    const steps = new WeakMap();
    function refine(input) {
        if (input.step === '0.001') return;
        steps.set(input, input.getAttribute('step'));
        input.step = '0.001';
    }

    const observer = new MutationObserver(records => {
        for (const record of records) {
            if (record.type === 'attributes') {
                if (record.target.matches(selector)) refine(record.target);
                continue;
            }
            for (const node of record.addedNodes) {
                if (!(node instanceof Element)) continue;
                if (node.matches(selector)) refine(node);
                node.querySelectorAll(selector).forEach(refine);
            }
        }
    });

    // Use the native setter so React sees the input event and updates the player.
    function move(input, position) {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        set.call(input, position);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function disable() {
        observer.disconnect();
        enabled = false;
        // Don't remove a wrapper another extension may have installed later.
        if (Object.getOwnPropertyDescriptor(prototype, 'volume').set === setVolume) {
            Object.defineProperty(prototype, 'volume', volume);
        }
        delete window[key];

        const input = document.querySelector(selector);
        if (!input) return;
        // The player can round the displayed position to a whole percent.
        // Prefer its precise gain only if it matches the displayed tick.
        const displayed = input.valueAsNumber;
        const exact = lastGain > 0 ? 1 + Math.log10(lastGain) / 2 : 0;
        const position = Math.abs(displayed - exact) <= 0.005 + Number.EPSILON ? exact : displayed;

        // Round down to a stock tick. If even the first tick would raise
        // the volume, use silence. Allow for floating-point error at ticks.
        // Send the change before restoring step so React sees even 0.001 -> 0.
        const step = Number(steps.get(input)) || 0.01;
        const ticks = Math.floor((2 * position - 1) / step + 1e-9);
        move(input, Math.max(0, ticks) * step);
        for (const slider of document.querySelectorAll(selector)) {
            if (!steps.has(slider)) continue;
            const step = steps.get(slider);
            if (step === null) slider.removeAttribute('step');
            else slider.setAttribute('step', step);
        }
    }

    window[key] = disable;
    if (window !== window.top) return;
    observer.observe(document, {
        subtree: true, childList: true, attributes: true, attributeFilter: ['step'],
    });

    // At document_start the site will restore its saved slider position.
    // Only rescale a player already on screen when the user turns this on.
    const input = document.querySelector(selector);
    if (input) {
        const position = input.valueAsNumber;
        document.querySelectorAll(selector).forEach(refine);
        if (position > 0) move(input, (1 + position) / 2);
    }
})();
