const MATCHES = [
    '*://music.yandex.ru/*',
    '*://music.yandex.by/*',
    '*://music.yandex.kz/*',
    '*://music.yandex.uz/*',
    '*://music.yandex.com/*',
];
const SCRIPTS = {
    designEnabled: { id: 'classic-yandex-music-design', js: ['inject.js'] },
    quietEnabled: { id: 'quiet-audio', js: ['audio-engine.js'], matchOriginAsFallback: true },
};
let stateOperation = Promise.resolve();

function queueStateOperation(operation) {
    const result = stateOperation.then(operation, operation);
    stateOperation = result.catch(() => {});
    return result;
}

async function updateActionTitle(enabled) {
    await chrome.action.setTitle({
        title: enabled ? 'Классическая «Моя волна» включена' : 'Классическая «Моя волна» выключена',
    });
}

async function applyScript(script, enabled) {
    const ids = [script.id];
    const registered = await chrome.scripting.getRegisteredContentScripts({ ids });
    if (enabled && !registered.length) {
        await chrome.scripting.registerContentScripts([{
            ...script,
            matches: MATCHES,
            runAt: 'document_start',
            world: 'MAIN',
            allFrames: true,
            persistAcrossSessions: true,
        }]);
    } else if (!enabled && registered.length) {
        await chrome.scripting.unregisterContentScripts({ ids });
    }
}

async function initialize() {
    const stored = await chrome.storage.local.get(['designEnabled', 'quietEnabled']);
    const designEnabled = stored.designEnabled !== false;
    const quietEnabled = stored.quietEnabled === true;

    if (typeof stored.designEnabled !== 'boolean') {
        await chrome.storage.local.set({ designEnabled: true });
    }

    await applyScript(SCRIPTS.designEnabled, designEnabled);
    await applyScript(SCRIPTS.quietEnabled, quietEnabled);
    await updateActionTitle(designEnabled);
    return { designEnabled, quietEnabled };
}

async function updateYandexMusicTabs(key, enabled) {
    const tabs = await chrome.tabs.query({ url: MATCHES });
    await Promise.all(tabs.map(async (tab) => {
        if (typeof tab.id !== 'number' || tab.discarded) return;

        try {
            if (key === 'designEnabled') {
                await chrome.tabs.reload(tab.id);
                return;
            }
            // Registration covers future loads. Apply the same change to
            // existing players without interrupting playback.
            await chrome.scripting.executeScript({
                target: { tabId: tab.id, allFrames: true },
                world: 'MAIN',
                ...(enabled
                    ? { files: SCRIPTS.quietEnabled.js }
                    : { func: () => { window[Symbol.for('ym-classic.volume')]?.(); } }),
            });
        } catch (error) {
            console.error(error);
        }
    }));
}

async function setEnabled(key, enabled) {
    await applyScript(SCRIPTS[key], enabled);
    try {
        await chrome.storage.local.set({ [key]: enabled });
    } catch (error) {
        await initialize();
        throw error;
    }
    if (key === 'designEnabled') await updateActionTitle(enabled);
    await updateYandexMusicTabs(key, enabled).catch(console.error);
    return { enabled };
}

chrome.runtime.onInstalled.addListener(() => {
    queueStateOperation(async () => {
        // Earlier test builds registered the slider separately.
        await applyScript({ id: 'quiet-slider' }, false);
        await initialize();
    }).catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
    queueStateOperation(initialize).catch(console.error);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    let operation;
    if (message?.type === 'get-settings') {
        operation = initialize;
    } else if (message?.type === 'set-design-enabled') {
        operation = () => setEnabled('designEnabled', message.enabled === true);
    } else if (message?.type === 'set-quiet-enabled') {
        operation = () => setEnabled('quietEnabled', message.enabled === true);
    } else {
        return false;
    }

    queueStateOperation(operation)
        .then(sendResponse)
        .catch((error) => sendResponse({ error: error.message }));
    return true;
});
