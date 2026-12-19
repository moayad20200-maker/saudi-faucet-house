import type { Context } from "hono";
import type { Child } from "hono/jsx";
import { t } from "../../i18n";
import { AdminLayout } from "../../ui/layout";
import type { AdminContext, AppEnv } from "../../types";
import { can, type Permission } from "./rbac";

const m = t("ar");

const NAV: readonly { href: string; label: string; permission: Permission }[] = [
  { href: "/admin", label: m.dashboard, permission: "dashboard.view" },
  { href: "/admin/orders", label: "الطلبات", permission: "orders.view" },
  { href: "/admin/products", label: "المنتجات", permission: "products.view" },
  { href: "/admin/categories", label: "الأقسام", permission: "products.manage" },
  { href: "/admin/brands", label: "البراندات", permission: "products.manage" },
  { href: "/admin/shipping", label: "الشحن", permission: "settings.manage" },
  { href: "/admin/coupons", label: "الكوبونات", permission: "settings.manage" },
  { href: "/admin/settings", label: "الإعدادات", permission: "settings.manage" },
  { href: "/admin/activity", label: m.activity, permission: "activity.view" },
  { href: "/admin/styleguide", label: m.styleguide, permission: "styleguide.view" },
];

export function page(c: Context<AppEnv>, title: string, content: Child) {
  const admin = c.get("admin") as AdminContext;
  const path = c.req.path;
  return c.html(
    <AdminLayout
      locale="ar"
      title={`${title} · ${m.adminTitle}`}
      noindex
      userName={admin.name}
      roleLabel={m.roles[admin.role]}
      nav={NAV.filter((n) => can(admin.role, n.permission)).map((n) => ({
        href: n.href,
        label: n.label,
        active: n.href === "/admin" ? path === "/admin" : path.startsWith(n.href),
      }))}
    >
      <h1 class="mb-6 text-2xl font-bold">{title}</h1>
      {content}
    </AdminLayout>,
  );
}
