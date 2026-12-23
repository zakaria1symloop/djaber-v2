// 09-code-conventions §2.3 / 01-nest-module-map §3.1
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TenantContext, type TenantInfo } from '@djaber/db';
import { AppException } from '../errors/app.exception';
import { IS_AUTHENTICATED_ONLY, IS_PLATFORM, IS_PUBLIC, PERMISSION } from '../auth/decorators';
import { TenantResolver } from './tenant.resolver';

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly resolver: TenantResolver,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    const req = ctx.switchToHttp().getRequest();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets);
    if (isPublic && !req.user) return true;

    let info: TenantInfo | null;
    const isPlatform = this.reflector.getAllAndOverride<boolean>(IS_PLATFORM, targets);
    // 06 §5: an API key reaches only workspace routes of its whitelist — never account (`/me`, `/legal`) or platform routes
    if (req.apiKey && (isPlatform || this.reflector.getAllAndOverride<boolean>(IS_AUTHENTICATED_ONLY, targets))) {
      throw new AppException('API_SCOPE_FORBIDDEN', { scope: '—' });
    }
    const imp = req.headers['x-impersonation-session'] ?? req.claims?.imp;
    if (imp && req.user && !isPlatform) {
      // Administrator session inside a shop (D21-bis; specs 15 §4) — audited, then refused before the handler when a rule says
      // so: a read session changes nothing and exports nothing (04 §17: the file holds names and phones in clear); a write
      // session acts as the owner except on the owner's own account, the shop's money, its existence, and what Djaber left off.
      const permission = this.reflector.getAllAndOverride<string>(PERMISSION, targets) ?? null;
      const session = await this.resolver.forImpersonation(req.user, String(imp), req.claims, {
        method: req.method,
        path: req.path,
        ip: req.ip ?? null,
        userAgent: req.headers['user-agent'] ?? null,
        permission,
        accountRoute: !permission,
      });
      if (session.refused) throw new AppException('ADMIN_IMPERSONATION_FORBIDDEN_ACTION', {}, undefined, { rule: session.refused, mode: session.info.impersonation?.mode ?? 'read' });
      info = session.info;
      const s = TenantContext.get();
      const requestLocale = s.requestLocale;
      for (const k of Object.keys(s)) delete (s as Record<string, unknown>)[k];
      Object.assign(s, info, { requestLocale });
      req.tenant = s;
      return true;
    }
    if (
      isPublic ||
      isPlatform ||
      this.reflector.getAllAndOverride<boolean>(IS_AUTHENTICATED_ONLY, targets)
    ) {
      info = await this.resolver.forAccount(req.user);
    } else if (req.apiKey) {
      info = await this.resolver.forApiKey(req.apiKey);
    } else {
      info = await this.resolver.forUser(req.user, req.headers['x-workspace-id']);
    }
    if (!info) throw new AppException('NOT_FOUND');

    if (info.workspaceId) {
      if (info.suspended && !this.resolver.isSuspendedAllowed(req.path)) {
        throw new AppException('WORKSPACE_SUSPENDED');
      }
      if (info.deletionScheduledAt && req.method !== 'GET' && !/\/workspace\/deletion\/cancel$/.test(req.path)) {
        throw new AppException('WORKSPACE_DELETION_SCHEDULED', { at: info.deletionScheduledAt.toISOString() });
      }
    }
    // Fill the store opened by RequestContextMiddleware so the whole request runs with this tenant.
    const store = TenantContext.get();
    // the request's language (middleware) outlives the reset: admin names are shown in the language the page is viewed in
    const requestLocale = store.requestLocale;
    for (const k of Object.keys(store)) delete (store as Record<string, unknown>)[k];
    Object.assign(store, info, { requestLocale });
    // M11 (M2 carry-over): the session of the request tags the WS events it causes (`originSessionId`)
    if (req.user?.sessionId) (store as TenantInfo & { sessionId?: string }).sessionId = String(req.user.sessionId);
    req.tenant = store;
    return true;
  }
}

/** Session id (JWT `sid`) of the HTTP request being served, null in workers / API-key calls (WS `originSessionId`). */
export const originSessionId = (): string | null => (TenantContext.maybe() as (TenantInfo & { sessionId?: string }) | undefined)?.sessionId ?? null;
