// 14-mobile-app §6 — POST /me/devices (upsert on token, ≤ `limits.maxDevices` per user: platform setting of ADM-13,
// 20 by default) · DELETE /me/devices/:token
import { Body, Controller, Delete, HttpCode, Param, Post } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { prisma } from '@djaber/db';
import { localeSchema, PLATFORM_LIMITS_DEFAULTS, PLATFORM_LIMITS_RANGES } from '@djaber/shared';
import { Authenticated, CurrentUser, type AuthUser } from '../../core/auth/decorators';
import { AppException } from '../../core/errors/app.exception';

/** Default of the platform setting `limits.maxDevices` (04 §15, 1–100). */
export const MAX_DEVICES = PLATFORM_LIMITS_DEFAULTS.maxDevices;

/**
 * Devices one account may register: the value of the platform setting `limits` (ADM-13 « Limites & valeurs par défaut »),
 * the default when it was never saved or holds something outside its range. 21/12: the limit was a constant, the setting
 * was never read.
 */
export const maxDevicesOf = (limits: unknown): number => {
  const [min, max] = PLATFORM_LIMITS_RANGES.maxDevices;
  const n = (limits as { maxDevices?: unknown } | null | undefined)?.maxDevices;
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : MAX_DEVICES;
};

const RegisterDevice = z.object({
  token: z.string().trim().min(8).max(4096),
  platform: z.enum(['android', 'ios', 'web']),
  appVersion: z.string().trim().max(30).optional(),
  deviceName: z.string().trim().max(120).nullish(),
  locale: localeSchema.optional(),
});
class RegisterDeviceDto extends createZodDto(RegisterDevice) {}

@Controller('me/devices')
export class DevicesController {
  @Post()
  @Authenticated()
  @HttpCode(200)
  async register(@CurrentUser() user: AuthUser, @Body() dto: RegisterDeviceDto) {
    const existing = await prisma.deviceToken.findUnique({ where: { token: dto.token } });
    if (!existing) {
      const max = maxDevicesOf((await prisma.platformSetting.findUnique({ where: { key: 'limits' } }))?.value);
      // the error tells the maximum in force (the platform setting), not a fixed 20
      if ((await prisma.deviceToken.count({ where: { userId: user.id } })) >= max) throw new AppException('DEVICE_LIMIT', { max });
    }
    const data = {
      userId: user.id, // a token re-registered by another account moves to that account
      platform: dto.platform,
      appVersion: dto.appVersion ?? null,
      deviceName: dto.deviceName ?? null,
      locale: dto.locale ?? null,
      lastSeenAt: new Date(),
    };
    const row = await prisma.deviceToken.upsert({ where: { token: dto.token }, create: { token: dto.token, ...data }, update: data });
    return {
      token: row.token,
      platform: row.platform,
      appVersion: row.appVersion ?? '',
      deviceName: row.deviceName,
      locale: row.locale ?? 'fr',
      lastSeenAt: row.lastSeenAt.toISOString(),
    };
  }

  @Delete(':token')
  @Authenticated()
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('token') token: string) {
    await prisma.deviceToken.deleteMany({ where: { token, userId: user.id } });
  }
}
