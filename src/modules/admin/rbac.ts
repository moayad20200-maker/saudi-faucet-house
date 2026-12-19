import type { AdminRole } from "../../db/schema";

/**
 * مصفوفة الصلاحيات (docs/phase-0/03-review-ar.md، القرار 10).
 * كل صلاحية جديدة بتتضاف هنا، وكل route في لوحة التحكم لازم يطلب صلاحية (deny by default).
 */
export const PERMISSIONS = [
  "dashboard.view",
  "activity.view",
  "styleguide.view",
  "settings.manage",
  "users.manage",
  "products.view",
  "products.manage",
  "inventory.manage",
  "orders.view",
  "orders.update",
  "customers.view_full",
  "finance.view",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL: readonly Permission[] = PERMISSIONS;

export const ROLE_PERMISSIONS: Record<AdminRole, readonly Permission[]> = {
  owner: ALL,
  manager: [
    "dashboard.view",
    "activity.view",
    "styleguide.view",
    "products.view",
    "products.manage",
    "inventory.manage",
    "orders.view",
    "orders.update",
    "customers.view_full",
  ],
  support: [
    "dashboard.view",
    "products.view",
    "orders.view",
    "orders.update",
    "customers.view_full",
  ],
  // المورّد: طلباته بس (التصفية بتحصل في طبقة البيانات) والمخزون، ومن غير بيانات العميل الكاملة.
  supplier: ["dashboard.view", "orders.view", "orders.update", "inventory.manage"],
  accountant: ["dashboard.view", "orders.view", "finance.view"],
};

export function can(role: AdminRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
