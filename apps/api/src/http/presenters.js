// Service results → response bodies (docs/API.md "Common objects"). Only the listed fields are
// sent, so a column added later (or a password hash) can never leak by accident.

export function toUserDto(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    active: user.active,
    createdAt: user.createdAt,
  };
}

export function toTenantDto(tenant) {
  return { id: tenant.id, code: tenant.code, name: tenant.name };
}
