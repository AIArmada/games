import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectPosition } from './motion.ts';

await test('fractional movement stays inside the last confirmed steering lease and target', () => {
    const player = { position: 100, target: 0, lease_until: 16 };
    assert.equal(projectPosition(player, 10, 9), 100);
    assert.equal(projectPosition(player, 10, 10.5), 87.5);
    assert.equal(projectPosition(player, 10, 12), 50);
    assert.equal(projectPosition(player, 10, 30), 0);
    assert.equal(projectPosition({ ...player, lease_until: 11 }, 10, 30), 75);
    assert.equal(projectPosition({ ...player, lease_until: 9 }, 10, 30), 100);
    assert.equal(projectPosition({ ...player, target: 2 }, 10, 10.5), 112.5);
    assert.equal(projectPosition({ ...player, target: 2 }, 10, 30), 200);
    assert.equal(projectPosition({ ...player, target: 3 }, 10, 30), 100);
});
