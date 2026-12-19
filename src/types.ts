import type { AdminRole } from "./db/schema";
import type { AppConfig, Bindings } from "./env";
import type { Locale } from "./lib/dates";

export interface AdminContext {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: AdminRole;
  readonly sessionId: string;
}

export interface AppEnv {
  Bindings: Bindings;
  Variables: {
    config: AppConfig;
    locale: Locale;
    ipHash: string;
    admin?: AdminContext;
    /** الصفحة فيها ويدجت Turnstile (بيوسّع الـ CSP لدومينه بس). */
    turnstile?: boolean;
  };
}
