// 04 §15 `limits.maxDevices` (ADM-13): the devices one account may register come from the platform setting.
import { PLATFORM_LIMITS_DEFAULTS, PLATFORM_LIMITS_RANGES } from '@djaber/shared';
import { MAX_DEVICES, maxDevicesOf } from './devices.controller';

describe('maxDevicesOf — the device limit of the platform setting `limits`', () => {
  it('the default is the one of the setting (20)', () => {
    expect(MAX_DEVICES).toBe(PLATFORM_LIMITS_DEFAULTS.maxDevices);
    expect(MAX_DEVICES).toBe(20);
  });
  it('reads the saved value', () => {
    expect(maxDevicesOf({ ...PLATFORM_LIMITS_DEFAULTS, maxDevices: 3 })).toBe(3);
    expect(maxDevicesOf({ maxDevices: PLATFORM_LIMITS_RANGES.maxDevices[0] })).toBe(1);
    expect(maxDevicesOf({ maxDevices: PLATFORM_LIMITS_RANGES.maxDevices[1] })).toBe(100);
  });
  it('falls back to the default when the setting was never saved, has no such key or holds a value outside 1–100', () => {
    expect(maxDevicesOf(undefined)).toBe(20);
    expect(maxDevicesOf(null)).toBe(20);
    expect(maxDevicesOf({ trialDays: 14 })).toBe(20); // saved before the key existed
    for (const bad of [0, 101, -1, 2.5, '5', null]) expect(maxDevicesOf({ maxDevices: bad })).toBe(20);
  });
});
