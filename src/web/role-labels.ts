import { ROLES, type RoleCode } from '@shared/permissions';

export const ROLE_LABELS: Record<RoleCode, string> = {
  staff: 'Staf',
  finance: 'Keuangan',
  sarpras: 'Sarpras',
  kepsek: 'Kepsek',
  yayasan: 'Yayasan',
  pic_project: 'PJ Proyek',
  admin: 'Admin',
  api_manager: 'API Manager',
};

export function getRoleLabel(code: string): string {
  const role = ROLES.find((role) => role === code);
  return role ? ROLE_LABELS[role] : code;
}
