export function hasMasterAdminRole(appMetadata: unknown): boolean {
  return typeof appMetadata === "object"
    && appMetadata !== null
    && "role" in appMetadata
    && appMetadata.role === "master_admin";
}

export function hasMasterAdminAccess(appMetadata: unknown, _currentLevel: string | null): boolean {
  return hasMasterAdminRole(appMetadata);
}
