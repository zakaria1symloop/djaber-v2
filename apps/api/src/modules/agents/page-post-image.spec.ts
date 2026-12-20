// Client list L82 (02/12): « Extraire le catalogue de la page » ended on AI_PROVIDER_ERROR — a post picture went to the provider as
// Facebook served it, and one picture the provider refused stopped the whole analysis.
import sharp from 'sharp';
import { AiProviderError } from '../ai/provider/ai.gateway';
import { postImage, postRefused } from './page.service';

describe('client list L82 — the post pictures of a page analysis', () => {
  it('every picture is sent as a JPEG of at most 1568 px, whatever Facebook served', async () => {
    const webp = await sharp({ create: { width: 3000, height: 2000, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 0.5 } } }).webp().toBuffer();
    const out = await postImage(webp);
    expect(out?.mime).toBe('image/jpeg');
    const meta = await sharp(out!.body).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 1568, 1045]);
    // a small picture is not enlarged
    const small = await postImage(await sharp({ create: { width: 400, height: 300, channels: 3, background: '#2e7d5a' } }).png().toBuffer());
    expect(await sharp(small!.body).metadata()).toMatchObject({ format: 'jpeg', width: 400, height: 300 });
  });

  it('something that is not a picture is left out (the caption is still analysed)', async () => {
    expect(await postImage(Buffer.from('<!doctype html><title>login</title>'))).toBeNull();
  });

  it('only a provider answer about the input skips the post; an outage, a timeout or a rejected key still stop the run', () => {
    expect(postRefused(new AiProviderError('provider_error', 'anthropic', 'anthropic 400', 400))).toBe(true);
    expect(postRefused(new AiProviderError('provider_error', 'openai', 'openai 413', 413))).toBe(true);
    expect(postRefused(new AiProviderError('provider_error', 'google', 'google 422', 422))).toBe(true);
    expect(postRefused(new AiProviderError('provider_error', 'anthropic', 'anthropic 500', 500))).toBe(false);
    expect(postRefused(new AiProviderError('provider_error', 'anthropic', 'anthropic network'))).toBe(false);
    expect(postRefused(new AiProviderError('timeout', 'anthropic', 'anthropic timeout'))).toBe(false);
    expect(postRefused(new AiProviderError('provider_rejected', 'anthropic', 'anthropic 401', 401))).toBe(false);
  });
});
