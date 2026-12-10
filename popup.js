const designToggle = document.querySelector('#design-toggle');
const menuToggles = Array.from(document.querySelectorAll('section input'));
const status = document.querySelector('#status');

async function updateDesign(message) {
    const response = await chrome.runtime.sendMessage(message);
    if (typeof response?.enabled !== 'boolean') {
        throw new Error(response?.error ?? 'Нет ответа от расширения');
    }
    return response.enabled;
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
    const [enabled, stored] = await Promise.all([
        updateDesign({ type: 'get-design-enabled' }),
        chrome.storage.local.get(menuToggles.map(input => input.id)),
    ]);
    bindToggle(designToggle, enabled, checked => updateDesign({
        type: 'set-design-enabled', enabled: checked,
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
