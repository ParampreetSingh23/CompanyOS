/** Module-level permission keys. Resource-level rules (membership, ownership, department) live in the API. */
export const PERMISSIONS = {
  'chat.use': 'Read and send messages in conversations and channels you belong to',
  'chat.channels': 'Browse, join and create channels',
  'chat.manage': 'Manage any channel in the organization',
  'meetings.use': 'Join meetings',
  'meetings.host': 'Create and host meetings',
  'documents.read': 'Browse the company library and your department library',
  'documents.write': 'Upload and edit documents',
  'documents.manage': 'Access and manage every document library',
  'projects.read': 'View organization-visible projects',
  'projects.write': 'Create projects and tasks',
  'projects.manage': 'Manage every project',
  'calendar.use': 'Use the calendar',
  'directory.read': 'Browse the company directory',
  'ai.use': 'Use the AI assistant',
  'announcements.manage': 'Publish company announcements',
  'admin.users': 'Invite and manage employees and departments',
  'admin.roles': 'Manage roles and access control',
  'admin.org': 'Manage organization and security settings',
  'admin.audit': 'View activity and audit logs',
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

export const SYSTEM_ROLES = ['Super Admin', 'Admin', 'Manager', 'Employee', 'Guest'] as const;
export type SystemRole = (typeof SYSTEM_ROLES)[number];

const employee: PermissionKey[] = [
  'chat.use', 'chat.channels', 'meetings.use', 'meetings.host', 'documents.read', 'documents.write',
  'projects.read', 'projects.write', 'calendar.use', 'directory.read', 'ai.use',
];

export const DEFAULT_ROLE_PERMISSIONS: Record<SystemRole, PermissionKey[]> = {
  'Super Admin': PERMISSION_KEYS,
  Admin: PERMISSION_KEYS.filter((k) => k !== 'admin.roles' && k !== 'admin.org'),
  Manager: [...employee, 'announcements.manage'],
  Employee: employee,
  // Guests only reach what is explicitly shared with them: channels, meetings, documents and projects they were added to.
  Guest: ['chat.use', 'meetings.use', 'calendar.use'],
};

export const ROLE_DESCRIPTIONS: Record<SystemRole, string> = {
  'Super Admin': 'Full control, including roles and organization security',
  Admin: 'Manages employees, content and audit logs',
  Manager: 'Employee access plus announcements',
  Employee: 'Standard access to every workspace module',
  Guest: 'Limited to items explicitly shared with them',
};
