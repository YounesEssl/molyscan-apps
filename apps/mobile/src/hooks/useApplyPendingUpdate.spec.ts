jest.mock('expo-updates', () => ({}), { virtual: true });
jest.mock('react', () => ({}));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn() } }));
import { shouldApplyUpdateNow, STARTUP_RELOAD_WINDOW_MS } from './useApplyPendingUpdate';

describe('shouldApplyUpdateNow', () => {
  it('does nothing without a downloaded update', () => {
    expect(shouldApplyUpdateNow({ pending: false, sessionReady: false, elapsedMs: 0 })).toBe(false);
  });
  it('applies right after launch', () => {
    expect(shouldApplyUpdateNow({ pending: true, sessionReady: true, elapsedMs: 1000 })).toBe(true);
  });
  it('applies at any time while the session could not be restored', () => {
    expect(shouldApplyUpdateNow({ pending: true, sessionReady: false, elapsedMs: 120000 })).toBe(true);
  });
  it('waits for the next launch once the user is using the app', () => {
    expect(
      shouldApplyUpdateNow({ pending: true, sessionReady: true, elapsedMs: STARTUP_RELOAD_WINDOW_MS }),
    ).toBe(false);
  });
});
