import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { z } from "zod";
import { t } from "../../i18n";
import { Alert, Button, Field } from "../../ui/components";
import { CenteredLayout } from "../../ui/layout";
import type { AppEnv } from "../../types";
import { writeAudit } from "../audit/service";
import { clearSessionCookie, currentSession, setSessionCookie } from "./middleware";
import { beginTotpSetup, login, logout, verifyTotp } from "./service";

const m = t("ar");

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string().min(1).max(200),
});

const LoginPage = (props: { error?: string; email?: string; noindex: boolean }) => (
  <CenteredLayout locale="ar" title={`${m.login} · ${m.adminTitle}`} noindex={props.noindex}>
    <div class="rounded-card border border-line bg-surface p-8">
      <h1 class="mb-1 text-2xl font-bold">{m.login}</h1>
      <p class="mb-6 text-sm text-muted">{m.storeName}</p>
      <form method="post" action="/admin/login" class="flex flex-col gap-5" novalidate>
        {props.error ? <Alert tone="danger">{props.error}</Alert> : null}
        <Field
          label={m.email}
          name="email"
          type="email"
          autocomplete="username"
          dirOverride="ltr"
          required
          value={props.email ?? ""}
        />
        <Field
          label={m.password}
          name="password"
          type="password"
          autocomplete="current-password"
          dirOverride="ltr"
          required
        />
        <Button type="submit" full>
          {m.login}
        </Button>
      </form>
    </div>
  </CenteredLayout>
);

const TotpPage = (props: {
  setup?: { secret: string; uri: string };
  error?: string;
  noindex: boolean;
}) => (
  <CenteredLayout
    locale="ar"
    title={`${props.setup ? m.totpSetupTitle : m.totpTitle} · ${m.adminTitle}`}
    noindex={props.noindex}
  >
    <div class="rounded-card border border-line bg-surface p-8">
      <h1 class="mb-4 text-2xl font-bold">{props.setup ? m.totpSetupTitle : m.totpTitle}</h1>
      {props.setup ? (
        <div class="mb-6 flex flex-col gap-3">
          <p class="text-sm leading-7">{m.totpSetupBody}</p>
          <code
            dir="ltr"
            class="block select-all break-all rounded-xl bg-surface-2 p-4 text-center font-mono text-lg tracking-widest"
            data-testid="totp-secret"
          >
            {props.setup.secret.replace(/(.{4})/g, "$1 ").trim()}
          </code>
        </div>
      ) : (
        <p class="mb-6 text-sm text-muted">{m.totpPrompt}</p>
      )}
      <form method="post" action="/admin/2fa" class="flex flex-col gap-5" novalidate>
        {props.error ? <Alert tone="danger">{props.error}</Alert> : null}
        <Field
          label={m.totpCode}
          name="code"
          inputmode="numeric"
          autocomplete="one-time-code"
          dirOverride="ltr"
          maxlength={6}
          required
        />
        <Button type="submit" full>
          {props.setup ? m.totpSetupConfirm : m.verify}
        </Button>
      </form>
    </div>
  </CenteredLayout>
);

export const authRoutes = new Hono<AppEnv>();

authRoutes.get("/login", async (c) => {
  const session = await currentSession(c);
  if (session?.mfaPassed) return c.redirect("/admin", 303);
  c.header("Cache-Control", "no-store");
  return c.html(<LoginPage noindex={!c.get("config").ALLOW_INDEXING} />);
});

authRoutes.post("/login", async (c) => {
  const config = c.get("config");
  const noindex = !config.ALLOW_INDEXING;
  const form = await c.req.parseBody();
  const parsed = loginSchema.safeParse(form);
  if (!parsed.success) {
    return c.html(<LoginPage noindex={noindex} error={m.loginFailed} />, 400);
  }
  const db = drizzle(c.env.DB);
  const result = await login(db, config, {
    ...parsed.data,
    ipHash: c.get("ipHash"),
    userAgent: c.req.header("user-agent") ?? null,
  });
  if (!result.ok) {
    const error =
      result.reason === "locked"
        ? m.accountLocked
        : result.reason === "rate_limited"
          ? m.tooManyAttempts
          : m.loginFailed;
    await writeAudit(db, null, c.get("ipHash"), {
      action: "auth.login_failed",
      meta: { reason: result.reason },
    });
    return c.html(
      <LoginPage noindex={noindex} error={error} email={parsed.data.email} />,
      result.reason === "invalid" ? 401 : 429,
    );
  }
  setSessionCookie(c, result.token);
  return c.redirect("/admin/2fa", 303);
});

authRoutes.get("/2fa", async (c) => {
  const config = c.get("config");
  const session = await currentSession(c);
  if (!session) return c.redirect("/admin/login", 303);
  if (session.mfaPassed) return c.redirect("/admin", 303);
  c.header("Cache-Control", "no-store");
  if (!session.hasTotp) {
    const setup = await beginTotpSetup(drizzle(c.env.DB), config, session);
    return c.html(
      <TotpPage
        noindex={!config.ALLOW_INDEXING}
        setup={{ secret: setup.secretBase32, uri: setup.uri }}
      />,
    );
  }
  return c.html(<TotpPage noindex={!config.ALLOW_INDEXING} />);
});

authRoutes.post("/2fa", async (c) => {
  const config = c.get("config");
  const db = drizzle(c.env.DB);
  const session = await currentSession(c);
  if (!session) return c.redirect("/admin/login", 303);
  if (session.mfaPassed) return c.redirect("/admin", 303);
  const form = await c.req.parseBody();
  const code = typeof form.code === "string" ? form.code.replace(/\s/g, "") : "";
  const result = await verifyTotp(db, config, session, code);
  if (!result.ok) {
    await writeAudit(db, session.admin, c.get("ipHash"), { action: "auth.totp_failed" });
    const setup = session.hasTotp ? undefined : await beginTotpSetup(db, config, session);
    return c.html(
      <TotpPage
        noindex={!config.ALLOW_INDEXING}
        error={m.totpInvalid}
        {...(setup ? { setup: { secret: setup.secretBase32, uri: setup.uri } } : {})}
      />,
      401,
    );
  }
  setSessionCookie(c, result.token);
  await writeAudit(db, session.admin, c.get("ipHash"), {
    action: result.enrolled ? "auth.totp_enrolled" : "auth.login",
  });
  return c.redirect("/admin", 303);
});

authRoutes.post("/logout", async (c) => {
  const session = await currentSession(c);
  if (session) {
    const db = drizzle(c.env.DB);
    await logout(db, session.admin.sessionId);
    await writeAudit(db, session.admin, c.get("ipHash"), { action: "auth.logout" });
  }
  clearSessionCookie(c);
  return c.redirect("/admin/login", 303);
});
