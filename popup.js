const designToggle = document.querySelector('#design-toggle');
const quietToggle = document.querySelector('#quiet-toggle');
const menuToggles = Array.from(document.querySelectorAll('section input'));
const status = document.querySelector('#status');

async function sendMessage(message) {
    const response = await chrome.runtime.sendMessage(message);
    if (!response || response.error) {
        throw new Error(response?.error ?? 'Нет ответа от расширения');
    }
    return response;
}

function bindToggle(input, initialValue, save) {
    input.checked = initialValue;
    input.disabled = false;
    input.addEventListener('change', async () => {
        const checked = input.checked;
        input.disabled = true;
        status.textContent = '';
        try {
            await save(checked);
        } catch (error) {
            input.checked = !checked;
            status.textContent = 'Не удалось сохранить настройку';
            console.error(error);
        } finally {
            input.disabled = false;
        }
    });
}

async function initialize() {
    const [settings, stored] = await Promise.all([
        sendMessage({ type: 'get-settings' }),
        chrome.storage.local.get(menuToggles.map(input => input.id)),
    ]);
    bindToggle(designToggle, settings.designEnabled, checked => sendMessage({
        type: 'set-design-enabled', enabled: checked,
    }));
    bindToggle(quietToggle, settings.quietEnabled, checked => sendMessage({
        type: 'set-quiet-enabled', enabled: checked,
    }));
    for (const input of menuToggles) {
        bindToggle(input, stored[input.id] !== false, checked =>
            chrome.storage.local.set({ [input.id]: checked }));
    }
    status.textContent = '';
}

initialize().catch(error => {
    status.textContent = 'Не удалось загрузить настройки';
    console.error(error);
});
