import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { drizzle } from "drizzle-orm/d1";
import type { AppEnv } from "../../types";
import { cartCount, CART_COOKIE, CART_TTL_S, createCart, findCartId } from "./service";

/**
 * كوكي السلة: رمز عشوائي (القاعدة فيها الـ hash بس). SameSite=Lax عشان السلة تفضل لما العميل
 * يرجع من رابط خارجي (إعلان/واتساب). HttpOnly وSecure دايماً.
 */
export const dbOf = (c: Context<AppEnv>) => drizzle(c.env.DB);

export async function currentCartId(c: Context<AppEnv>): Promise<string | null> {
  return findCartId(dbOf(c), getCookie(c, CART_COOKIE));
}

export async function ensureCartId(c: Context<AppEnv>): Promise<string> {
  const existing = await currentCartId(c);
  if (existing) return existing;
  const { id, token } = await createCart(dbOf(c));
  setCookie(c, CART_COOKIE, token, {
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "Lax",
    maxAge: CART_TTL_S,
  });
  return id;
}

export function clearCartCookie(c: Context<AppEnv>): void {
  deleteCookie(c, CART_COOKIE, { path: "/", secure: true });
}

/** عدد القطع في السلة للهيدر (من غير أي استعلام لو مفيش كوكي). */
export async function cartCountFromCookie(c: Context<AppEnv>): Promise<number> {
  if (!getCookie(c, CART_COOKIE)) return 0;
  return cartCount(dbOf(c), await currentCartId(c));
}
