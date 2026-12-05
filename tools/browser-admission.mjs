import assert from 'node:assert/strict';

export async function verifyAdmissionCookie({ context, page, response, channel, base }) {
    const origin = new URL(base);
    const secure = origin.protocol === 'https:';
    const name = (secure ? '__Host-party-' : 'party-') + channel;
    const cookie = (await context.cookies(base)).find((candidate) => candidate.name === name);
    assert.ok(cookie, 'Admission cookie is missing');
    assert.equal(cookie.httpOnly, true);
    assert.equal(cookie.secure, secure);
    assert.equal(cookie.sameSite, 'Strict');
    assert.equal(cookie.path, '/');
    assert.equal(cookie.domain, origin.hostname);
    const headers = await response.headersArray();
    const header = headers.find(
        (entry) => entry.name.toLowerCase() === 'set-cookie' && entry.value.startsWith(name + '='),
    );
    assert.ok(header, 'Admission Set-Cookie header is missing');
    assert.ok(!/;\s*domain\s*=/i.test(header.value), 'Admission cookie must be host-only');
    assert.ok(
        !(await page.evaluate(() => document.cookie)).includes(name + '='),
        'Admission secret must not be accessible to JavaScript',
    );
    return cookie;
}
