(() => {
    const attributes = {
        showConcerts: 'data-ym-classic-hide-concerts',
        showNonMusic: 'data-ym-classic-hide-non-music',
        showPlus: 'data-ym-classic-hide-plus',
        showDesktopApp: 'data-ym-classic-hide-desktop-app',
    };

    // A change can arrive while the initial storage read is still pending.
    const changed = new Set();
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        for (const [key, attribute] of Object.entries(attributes)) {
            if (!changes[key]) continue;
            changed.add(key);
            document.documentElement.toggleAttribute(attribute, changes[key].newValue === false);
        }
    });

    chrome.storage.local.get(Object.keys(attributes)).then(stored => {
        for (const [key, attribute] of Object.entries(attributes)) {
            if (!changed.has(key)) {
                document.documentElement.toggleAttribute(attribute, stored[key] === false);
            }
        }
    }).catch(console.error);
})();
