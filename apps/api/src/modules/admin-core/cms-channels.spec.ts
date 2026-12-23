// ADM-08 channels of an announcement (fix 22/12, workflow case CMS-006): an announcement published for « in-app + bandeau »
// still sent an e-mail. The boxes are a ceiling: a channel not ticked is closed for that event; a ticked one still follows
// the owner's own preference (03 §15 `platform.announcement` e-mail / push = « pref »).
import { NOTIFICATION_CHANNELS, notificationChannelOn } from '@djaber/shared';
import { channelMuted } from '../notifications/notification.producer';
import { announcementMutedChannels } from './cms.service';

describe('announcement channels', () => {
  it('a box not ticked closes its delivery channel', () => {
    expect(announcementMutedChannels(['in_app', 'banner'])).toEqual(['email', 'push']);
    expect(announcementMutedChannels(['banner', 'email'])).toEqual(['push']);
    expect(announcementMutedChannels(['in_app', 'push', 'web'])).toEqual(['email']);
    expect(announcementMutedChannels(['banner', 'in_app', 'email', 'push', 'web'])).toEqual([]);
  });

  it('an entry saved without any channel keeps them all (entries older than the boxes)', () => {
    expect(announcementMutedChannels([])).toEqual([]);
  });

  it('the producer skips a muted channel and only that one', () => {
    const n = { mute: announcementMutedChannels(['in_app', 'banner', 'push']) };
    expect(channelMuted(n, 'email')).toBe(true);
    expect(channelMuted(n, 'push')).toBe(false);
    expect(channelMuted({}, 'email')).toBe(false);
    expect(channelMuted({ mute: [] }, 'email')).toBe(false);
  });

  it('a ticked box never forces the channel: the owner who turned the e-mail off still gets none', () => {
    const mode = NOTIFICATION_CHANNELS.platform_announcement.email;
    expect(mode).toBe('pref');
    const sent = (channels: string[], preference: boolean | undefined) => !channelMuted({ mute: announcementMutedChannels(channels) }, 'email') && notificationChannelOn(mode, preference);
    expect(sent(['in_app', 'email'], undefined)).toBe(true); // ticked, no stored preference ⇒ default on
    expect(sent(['in_app', 'email'], true)).toBe(true);
    expect(sent(['in_app', 'email'], false)).toBe(false); // ticked, the owner refused
    expect(sent(['in_app', 'banner'], true)).toBe(false); // not ticked, whatever the owner accepts
    expect(sent(['in_app', 'banner'], undefined)).toBe(false);
  });
});
