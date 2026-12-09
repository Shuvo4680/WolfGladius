// Role model from the SRS: Admin, QA, Viewer. UI gating is a convenience only;
// the Laravel API MUST enforce the same rules (FR1, FR2).
export const ROLES = ['Admin', 'QA', 'Viewer'];

const PERMS = {
  'project.write': ['Admin', 'QA'],
  'project.delete': ['Admin'],
  'requirement.write': ['Admin', 'QA'],
  'test.write': ['Admin', 'QA'],
  'test.review': ['Admin', 'QA'],
  'link.review': ['Admin', 'QA'],
  'report.generate': ['Admin', 'QA'],
  'audit.view': ['Admin', 'QA'],
  'users.manage': ['Admin'],
  'weights.edit': ['Admin'],
};

export function can(role, perm) {
  return (PERMS[perm] || []).includes(role);
}

/** Navigation items; `perm` hides an item entirely when the role lacks it. */
export const NAV = [
  { id: 'dashboard', label: 'Dashboard', href: '#/dashboard', icon: 'home' },
  { id: 'projects', label: 'Projects', href: '#/projects', icon: 'folder' },
  { id: 'search', label: 'Search', href: '#/search', icon: 'search' },
  { id: 'audit', label: 'Audit log', href: '#/audit', icon: 'list', perm: 'audit.view' },
  { id: 'users', label: 'Users & roles', href: '#/users', icon: 'users', perm: 'users.manage' },
];

export function navFor(role) {
  return NAV.filter((n) => !n.perm || can(role, n.perm));
}
