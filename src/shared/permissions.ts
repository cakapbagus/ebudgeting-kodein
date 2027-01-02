export const PERMISSIONS = [
  'request.goods.create',
  'request.funds.create',
  'request.capex.create',
  'budget.increase.request',
  'request.own.manage',
  'request.cancel',
  'goods.technical.review',
  'operating.approve.school',
  'operating.approve.foundation',
  'receipt.exception.approve',
  'capex.approve',
  'budget.increase.approve',
  'approval.automation.configure',
  'payment.execute',
  'purchase.execute',
  'receipt.confirm',
  'capex.physical.confirm',
  'lpj.submit',
  'refund.submit',
  'refund.verify',
  'payment.personal.verify',
  'budget.read',
  'budget.plan.manage',
  'budget.adjust',
  'cash.manage',
  'inventory.manage',
  'inventory.lookup',
  'period.close',
  'journal.correct',
  'report.read',
  'report.export',
  'delegation.manage',
  'identity.manage',
  'notification.configure',
  'api.keys.manage',
  'audit.read',
] as const;

export type PermissionCode = (typeof PERMISSIONS)[number];

export const PRIMARY_ROLES = ['staff', 'sarpras', 'finance', 'kepsek', 'yayasan'] as const;
export type PrimaryRoleCode = (typeof PRIMARY_ROLES)[number];

export const ADDON_ROLES = ['admin', 'pic_project', 'api_manager'] as const;
export type AddonRoleCode = (typeof ADDON_ROLES)[number];

export const ROLES = [
  'staff',
  'finance',
  'sarpras',
  'kepsek',
  'yayasan',
  'pic_project',
  'admin',
  'api_manager',
] as const;

export type RoleCode = (typeof ROLES)[number];

const PRIMARY_ROLE_SET: ReadonlySet<RoleCode> = new Set<RoleCode>(PRIMARY_ROLES);

export function isPrimaryRole(role: RoleCode): role is PrimaryRoleCode {
  return PRIMARY_ROLE_SET.has(role);
}

export function validateRoleSelection(
  roles: readonly RoleCode[],
): { ok: true } | { ok: false; message: string } {
  const uniqueRoles = Array.from(new Set(roles));
  const primaryRoles = uniqueRoles.filter((role) => PRIMARY_ROLE_SET.has(role));

  if (primaryRoles.length === 0) {
    return {
      ok: false,
      message: 'Wajib memilih tepat satu peran utama (Staf, Sarpras, Finance, Kepsek, atau Yayasan).',
    };
  }
  if (primaryRoles.length > 1) {
    return {
      ok: false,
      message: 'Hanya boleh memilih satu peran utama (Staf, Sarpras, Finance, Kepsek, atau Yayasan).',
    };
  }
  return { ok: true };
}

export const SUPERADMIN_ROLE = 'superadmin' as const;
export type SuperadminRoleCode = typeof SUPERADMIN_ROLE;
export type AllRoleCode = RoleCode | SuperadminRoleCode;

export const SUPERADMIN_PERMISSIONS: readonly PermissionCode[] = [
  'identity.manage',
  'audit.read',
] as const;

export const MFA_REQUIRED_ROLES: ReadonlySet<AllRoleCode> = new Set<AllRoleCode>([
  'finance',
  'kepsek',
  'yayasan',
  'admin',
  SUPERADMIN_ROLE,
]);

export const ROLE_PERMISSIONS: Record<RoleCode, readonly PermissionCode[]> = {
  staff: [
    'request.goods.create',
    'request.funds.create',
    'request.own.manage',
    'request.cancel',
    'receipt.confirm',
    'lpj.submit',
    'refund.submit',
    'inventory.lookup',
  ],
  finance: [
    'request.goods.create',
    'request.funds.create',
    'request.capex.create',
    'request.own.manage',
    'request.cancel',
    'payment.execute',
    'receipt.confirm',
    'lpj.submit',
    'refund.submit',
    'refund.verify',
    'budget.read',
    'budget.plan.manage',
    'cash.manage',
    'inventory.lookup',
    'period.close',
    'journal.correct',
    'report.read',
    'report.export',
    'audit.read',
  ],
  sarpras: [
    'request.goods.create',
    'request.funds.create',
    'request.own.manage',
    'request.cancel',
    'goods.technical.review',
    'approval.automation.configure',
    'purchase.execute',
    'receipt.confirm',
    'capex.physical.confirm',
    'refund.submit',
    'inventory.manage',
    'inventory.lookup',
    'report.read',
    'delegation.manage',
  ],
  kepsek: [
    'budget.increase.request',
    'request.own.manage',
    'request.cancel',
    'operating.approve.school',
    'receipt.exception.approve',
    'approval.automation.configure',
    'payment.personal.verify',
    'budget.read',
    'inventory.lookup',
    'report.read',
    'report.export',
    'delegation.manage',
  ],
  yayasan: [
    'operating.approve.foundation',
    'capex.approve',
    'budget.increase.approve',
    'approval.automation.configure',
    'payment.personal.verify',
    'budget.read',
    'budget.adjust',
    'inventory.lookup',
    'report.read',
    'report.export',
    'delegation.manage',
    'audit.read',
  ],
  pic_project: ['capex.physical.confirm'],
  admin: ['identity.manage', 'notification.configure', 'audit.read'],
  api_manager: ['api.keys.manage', 'audit.read'],
};

export function hasRolePermission(role: AllRoleCode, permission: PermissionCode): boolean {
  if (role === SUPERADMIN_ROLE) {
    return SUPERADMIN_PERMISSIONS.includes(permission);
  }
  return ROLE_PERMISSIONS[role].includes(permission);
}
