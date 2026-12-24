/**
 * Who may do what. Roles are bundles of permissions; every API route names the
 * one permission it needs, here, in one table. A route missing from the table
 * is refused (fail closed), and a test checks the table covers every route.
 */
export const ROLES = {
  owner: { label: 'Owner', rank: 5, description: 'Everything, including managing other admins and owners.' },
  admin: { label: 'Admin', rank: 4, description: 'Everything except managing owners: users, audit log, operations.' },
  analyst: { label: 'Analyst', rank: 3, description: 'Search and compare products, import and export files.' },
  reviewer: { label: 'Reviewer', rank: 2, description: 'Decide review pairs; read reports and export them.' },
  viewer: { label: 'Viewer', rank: 1, description: 'Read reports and export them. Changes nothing.' },
};

const GRANTS = {
  viewer: ['catalog:read', 'review:read', 'export:run'],
  reviewer: ['catalog:read', 'review:read', 'review:decide', 'export:run', 'import:read'],
  analyst: ['catalog:read', 'catalog:compare', 'review:read', 'export:run', 'import:read', 'import:run'],
  admin: ['catalog:read', 'catalog:compare', 'review:read', 'review:decide', 'export:run', 'import:read', 'import:run',
    'import:all', 'system:read', 'system:run', 'users:manage', 'audit:read'],
};
GRANTS.owner = [...GRANTS.admin, 'owners:manage'];

export const can = (user, permission) => Boolean(user && user.status === 'active' && GRANTS[user.role]?.includes(permission));
export const permissionsOf = (role) => [...(GRANTS[role] || [])];
/** An admin may manage anyone below their rank; managing owners needs an owner. */
export const mayManage = (actor, targetRole) => can(actor, 'users:manage')
  && (ROLES[targetRole]?.rank ?? 99) <= ROLES[actor.role].rank && (targetRole !== 'owner' || can(actor, 'owners:manage'));

// `${METHOD} ${route}` → permission. 'public' needs no sign-in; 'self' needs any
// signed-in user (their own account).
export const ROUTE_PERMISSIONS = {
  'GET /': 'public',
  // CORS preflight (the plugin's catch-all): headers only, still behind the server token.
  'OPTIONS *': 'public',
  'GET /api/health': 'public',
  'GET /api/auth/status': 'public',
  'POST /api/auth/setup': 'public',
  'POST /api/auth/login': 'public',
  'POST /api/auth/mfa': 'public',
  'POST /api/auth/reset': 'public',
  'POST /api/auth/logout': 'self',
  'GET /api/auth/me': 'self',
  'POST /api/auth/password': 'self',
  'POST /api/auth/mfa/enroll': 'self',
  'POST /api/auth/mfa/confirm': 'self',
  'POST /api/auth/mfa/disable': 'self',
  'GET /api/auth/sessions': 'self',
  'DELETE /api/auth/sessions/:id': 'self',
  'DELETE /api/auth/sessions': 'self',

  'GET /api/admin/users': 'users:manage',
  'POST /api/admin/users': 'users:manage',
  'PATCH /api/admin/users/:id': 'users:manage',
  'POST /api/admin/users/:id/reset': 'users:manage',
  'POST /api/admin/users/:id/unlock': 'users:manage',
  'DELETE /api/admin/users/:id/sessions': 'users:manage',
  'GET /api/admin/roles': 'users:manage',
  'GET /api/admin/scopes': 'users:manage',
  'GET /api/admin/audit': 'audit:read',
  'GET /api/admin/audit/verify': 'audit:read',

  'GET /api/resolve': 'catalog:compare',
  'GET /api/recent': 'catalog:read',
  'DELETE /api/recent/:id': 'catalog:read',
  'GET /api/products': 'catalog:read',
  'POST /api/products/:id/prefetch': 'catalog:compare',
  'GET /api/products/:id': 'catalog:read',
  'GET /api/products/:id/report': 'catalog:read',
  'POST /api/products/:id/suggest': 'catalog:compare',
  'POST /api/products/:id/match': 'catalog:compare',
  'POST /api/listings/:platform/:id/sizes': 'catalog:compare',
  'GET /api/products/:id/size-chart': 'catalog:read',
  'GET /api/data-files/template.xlsx': 'import:run',
  'GET /api/data-files': 'import:read',
  'GET /api/data-files/conflicts': 'catalog:read',
  'POST /api/data-files': 'import:run',
  'DELETE /api/data-files/:id': 'import:run',
  'GET /api/automation': 'catalog:read',
  'GET /api/size-charts': 'catalog:read',
  'GET /api/size-charts/missing': 'catalog:read',
  'POST /api/size-charts/preview': 'catalog:compare',
  'POST /api/size-charts': 'catalog:compare',
  'DELETE /api/size-charts/:id': 'catalog:compare',
  'GET /api/reports': 'catalog:read',
  'GET /api/browse': 'catalog:read',
  'GET /api/brands': 'catalog:read',
  'GET /api/stats': 'catalog:read',
  'GET /api/insights': 'catalog:read',
  'GET /api/cache': 'system:read',
  'GET /api/telemetry': 'system:read',
  'POST /api/charts/harvest': 'system:run',

  'GET /api/export/facets': 'export:run',
  'GET /api/export/preview': 'export:run',
  'GET /api/export/comparisons.xlsx': 'export:run',
  'GET /api/export/comparisons.pdf': 'export:run',

  'GET /api/import/template.xlsx': 'import:run',
  'POST /api/import': 'import:run',
  'GET /api/import': 'import:read',
  'GET /api/import/:id': 'import:read',
  'POST /api/import/:id/cancel': 'import:run',
  'POST /api/import/:id/resume': 'import:run',
  'GET /api/import/:id/export.xlsx': 'export:run',

  'GET /api/review/items': 'review:read',
  'POST /api/review/items/answer': 'review:decide',
  'GET /api/review': 'review:read',
  'POST /api/review/verdict': 'review:decide',
  'GET /api/review/verdicts': 'review:read',
};
