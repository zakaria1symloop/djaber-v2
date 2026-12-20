// Client row 3 (Boutique de Lalla, Safari: « session expirée » in less than 20 min). The web (vercel.app) and the API live on two
// sites, so the refresh cookie was a third-party cookie: Safari refuses it, and the 15 min access token could not be renewed. The
// auth routes go through this handler, on the web's own origin: the API's `Set-Cookie` becomes a first-party cookie (same name, same
// `Path=/api/v1/auth`). Nothing is read or kept here; every other call still goes straight to the API.
import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const API = (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4010').replace(/\/$/, '');
const FORWARDED = ['authorization', 'content-type', 'accept-language', 'cookie', 'origin', 'user-agent', 'x-workspace-id', 'x-impersonation-session', 'idempotency-key', 'x-request-id'];
const RETURNED = ['content-type', 'retry-after', 'x-request-id', 'cache-control'];

async function forward(req: NextRequest, path: string[]): Promise<Response> {
  if (path.some((p) => p === '..' || p === '.' || p.includes('/'))) return new Response(null, { status: 404 });
  const headers = new Headers();
  for (const h of FORWARDED) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  // only the refresh cookie of this path is for the API
  const rt = req.cookies.get('djaber_rt')?.value;
  if (rt) headers.set('cookie', `djaber_rt=${rt}`);
  else headers.delete('cookie');
  const secret = process.env.AUTH_PROXY_SECRET;
  const ip = req.headers.get('x-vercel-forwarded-for') ?? req.headers.get('x-real-ip');
  if (secret && ip) {
    headers.set('x-djaber-proxy-secret', secret);
    headers.set('x-djaber-client-ip', ip.split(',')[0]!.trim());
  }
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();
  let res: Response;
  try {
    res = await fetch(`${API}/api/v1/auth/${path.map(encodeURIComponent).join('/')}${req.nextUrl.search}`, { method: req.method, headers, body, redirect: 'manual', cache: 'no-store' });
  } catch {
    // the client keeps the session on a 5xx and tries again (L03)
    return new Response(null, { status: 502 });
  }
  const out = new Headers();
  for (const h of RETURNED) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  for (const c of res.headers.getSetCookie()) out.append('set-cookie', c);
  out.set('cache-control', 'no-store');
  return new Response(res.status === 204 || res.status === 304 ? null : await res.arrayBuffer(), { status: res.status, headers: out });
}

type Ctx = { params: Promise<{ path: string[] }> };
const handler = async (req: NextRequest, { params }: Ctx) => forward(req, (await params).path);
export { handler as GET, handler as POST, handler as PATCH, handler as DELETE };
