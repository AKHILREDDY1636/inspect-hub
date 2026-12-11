// Every query key, from one place, so invalidations match what the queries use.
export const queryKeys = {
  me: () => ['me'],
  report: (id) => ['report', id],
  reportHistory: (id) => ['report', id, 'history'],
  myReports: (filters) => ['reports', 'mine', filters],
  reviewQueue: (filters) => ['reviewQueue', filters],
  templates: () => ['templates'],
  template: (id) => ['template', id],
  templateVersion: (id, version) => ['templateVersion', id, version],
  users: () => ['users'],
  directory: () => ['users', 'directory'],
  imports: () => ['imports'],
  import: (id) => ['import', id],
  importRows: (id, outcome) => ['import', id, 'rows', outcome],
  auditLog: (filters) => ['audit', filters],
};
