import { forwardedClientIp } from './bootstrap';

const run = (secret: string | undefined, headers: Record<string, string>) => {
  const req: any = { ip: '10.0.0.1', headers: { ...headers } };
  forwardedClientIp(secret)(req, {}, () => undefined);
  return req;
};
const S = 'x'.repeat(40);

describe('forwarded client IP of the auth handler (client row 3)', () => {
  it('the right secret ⇒ the visitor IP; the secret never stays on the request', () => {
    const req = run(S, { 'x-djaber-proxy-secret': S, 'x-djaber-client-ip': '41.100.1.2' });
    expect(req.ip).toBe('41.100.1.2');
    expect(req.headers['x-djaber-proxy-secret']).toBeUndefined();
  });
  it('no secret configured, a wrong secret or a bad IP ⇒ unchanged (no spoofing)', () => {
    expect(run(undefined, { 'x-djaber-proxy-secret': S, 'x-djaber-client-ip': '41.100.1.2' }).ip).toBe('10.0.0.1');
    expect(run('', { 'x-djaber-proxy-secret': '', 'x-djaber-client-ip': '41.100.1.2' }).ip).toBe('10.0.0.1');
    expect(run(S, { 'x-djaber-proxy-secret': 'wrong', 'x-djaber-client-ip': '41.100.1.2' }).ip).toBe('10.0.0.1');
    expect(run(S, { 'x-djaber-proxy-secret': S, 'x-djaber-client-ip': 'not-an-ip' }).ip).toBe('10.0.0.1');
  });
});
