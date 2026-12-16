import assert from 'node:assert/strict';

export async function verifyStart({ page, guest, hostRound, guestRound }) {
    assert.equal(hostRound.scores.length, 1);
    assert.equal(guestRound.scores[0].score, 0);
    assert.equal(guestRound.scores[0].sequence, 0);
    await page.getByText('Fast Tap party', { exact: true }).waitFor();
    await guest.getByTestId('party-score-1').filter({ hasText: /^0$/ }).waitFor();
}

export default async function verify({ page, guest, output }) {
    await guest.evaluate(() => {
        const sent = [];
        window.__tapInputs = sent;
        const nativeSend = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'send').value;
        WebSocket.prototype.send = function (data) {
            try {
                const message = JSON.parse(data);
                if (message.t === 'input') sent.push(message);
            } catch {
                // Non-input transport frames are not part of the assertion.
            }
            return nativeSend.call(this, data);
        };
    });
    await guest.getByRole('button', { name: 'TAP!' }).click();
    await guest.waitForFunction(() => Number(document.querySelector('[data-testid="party-score-1"]')?.textContent) > 0);
    await guest.getByRole('button', { name: 'TAP!' }).click();
    await page.getByText('Round results', { exact: true }).waitFor({ timeout: 20000 });
    await guest.getByText('Round results', { exact: true }).waitFor();
    const taps = await guest.evaluate(() => window.__tapInputs);
    assert.ok(taps.length >= 2, 'Taps are sent as discrete WebSocket input frames');
    assert.ok(taps.every((tap) => tap.value === 0));
    assert.ok(taps.every((tap, index) => index === 0 || tap.seq > taps[index - 1].seq));
    assert.ok(Number(await page.getByTestId('party-score-1').textContent()) > 0);
    assert.equal(
        await page.getByTestId('party-score-1').textContent(),
        await guest.getByTestId('party-score-1').textContent(),
    );
    await page.screenshot({ path: output + '/private-party-host.png', fullPage: true });
    await guest.screenshot({ path: output + '/private-party-player.png', fullPage: true });
}
