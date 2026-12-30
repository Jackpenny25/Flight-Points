// Run from the project root with node --import tsx --test tests/security.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { getEffectivePermissions } from '../src/utils/permissions.ts';
import { createDemoSession } from '../src/app/components/demoSession.ts';

const enabled = flags => Object.keys(flags).filter(key => flags[key]).sort();

for (const [role, actions] of Object.entries({
  cadet: [],
  presentation: [],
  staff: ['givePoints'],
  pointgiver: ['editAttendance', 'givePoints', 'markAttendance'],
})) {
  test(role + ' has only the expected default actions and no account tabs', () => {
    const p = getEffectivePermissions(role);
    assert.deepEqual(enabled(p.actions), actions);
    assert.equal(p.tabs.admin, false);
    assert.equal(p.tabs.signups, false);
  });
}

test('account overrides are scoped to one permission calculation', () => {
  const p = getEffectivePermissions('staff', { actions: { givePoints: false } });
  assert.equal(p.actions.givePoints, false);
  assert.equal(getEffectivePermissions('staff').actions.givePoints, true);
});

test('demo roles use sample identities and do not fetch live data', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Unexpected network call');
  });
  const session = createDemoSession();
  for (const role of ['cadet', 'staff', 'pointgiver']) {
    const view = session(role);
    assert.equal(view.preview, true);
    assert.equal(view.user.role, role);
    assert.equal(view.getToken(), 'demo');
    assert.equal(view.user.email, '');
    await view.api.getLeaderboards();
    await view.api.getRewards();
  }
  const cadet = session('cadet');
  const before = (await cadet.api.getMyPoints()).total;
  await session('pointgiver').api.createPoint({
    cadetName: cadet.user.name, flight: '1', points: 3, reason: 'Demo drill',
    date: new Date().toISOString(), type: 'general',
  });
  assert.equal((await cadet.api.getMyPoints()).total, before + 3);
  const fresh = createDemoSession()('cadet');
  assert.equal((await fresh.api.getMyPoints()).total, before);
  assert.equal(network.mock.callCount(), 0);
});
