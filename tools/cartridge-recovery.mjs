import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export async function verifyCartridgeRecovery(browser, base) {
    const manifest = JSON.parse(readFileSync('public/build/manifest.json', 'utf8'));
    const entry = manifest['games/fast-tap/Game.tsx'];
    assert.ok(entry?.file, 'Actual built Fast Tap entry is required for recovery verification');
    const context = await browser.newContext({ locale: 'en-US' });
    try {
        const page = await context.newPage();
        const pattern = '**/build/' + entry.file;
        let blocked = 0;
        await context.route(pattern, (route) => {
            blocked++;
            return route.abort();
        });
        await page.goto(base + '/play/fast-tap');
        await page.getByRole('alert').filter({ hasText: 'This game could not be loaded.' }).waitFor();
        assert.ok(blocked > 0, 'Real cartridge asset request must be blocked');
        await context.unroute(pattern);
        await page.getByRole('button', { name: 'Reload page' }).click();
        await page.getByRole('button', { name: 'Start challenge' }).waitFor();
        console.log('Actual failed cartridge download recovered through explicit reload');
    } finally {
        await context.close();
    }
}
