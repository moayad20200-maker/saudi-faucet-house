import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { drizzle } from "drizzle-orm/d1";
import { t } from "../../i18n";
import type { AppEnv } from "../../types";
import { can, type Permission } from "../admin/rbac";
import { readSession, SESSION_COOKIE, SESSION_TTL_MS, type SessionInfo } from "./service";

export function setSessionCookie(c: Context<AppEnv>, token: string): void {
  setCookie(c, SESSION_COOKIE, token, {
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "Strict",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
}

export async function currentSession(c: Context<AppEnv>): Promise<SessionInfo | null> {
  return readSession(drizzle(c.env.DB), getCookie(c, SESSION_COOKIE));
}

/** كل صفحات الإدارة: لازم جلسة عدّت كلمة السر والـ TOTP، وصلاحية الصفحة. */
export function requireAdmin(permission: Permission): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const session = await currentSession(c);
    if (!session) {
      clearSessionCookie(c);
      return c.redirect("/admin/login", 303);
    }
    if (!session.mfaPassed) return c.redirect("/admin/2fa", 303);
    if (!can(session.admin.role, permission)) {
      return c.text(t("ar").forbidden, 403);
    }
    c.set("admin", session.admin);
    c.header("Cache-Control", "no-store");
    await next();
  };
}
