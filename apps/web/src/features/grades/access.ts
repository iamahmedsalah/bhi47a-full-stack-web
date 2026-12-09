import { PERMISSIONS, type Permission } from "@student-portal/shared";

export function getGradeAccess(
  user: { role: string; permissions?: readonly string[] } | null | undefined,
) {
  const isAdmin = user?.role === "admin";
  const has = (permission: Permission) =>
    isAdmin || (user?.role === "staff" && Boolean(user.permissions?.includes(permission)));
  const scopeAll = has(PERMISSIONS.CONTROL_SCOPE_ALL);
  const read = has(PERMISSIONS.GRADES_READ);
  const write = has(PERMISSIONS.GRADES_WRITE);
  const remove = has(PERMISSIONS.GRADES_DELETE);
  const publish = has(PERMISSIONS.GRADES_PUBLISH) &&
    has(PERMISSIONS.CONTROL_ACCESS) && has(PERMISSIONS.CONTROL_SHEETS_VIEW);
  const historical = scopeAll && has(PERMISSIONS.GRADES_HISTORICAL_PUBLISH);
  const visibility = scopeAll && has(PERMISSIONS.GRADES_VISIBILITY_MANAGE);
  const academicProgress = scopeAll && write;
  return {
    read,
    write,
    remove,
    publish,
    historical,
    visibility,
    academicProgress,
    exportRows: read && has(PERMISSIONS.GRADES_EXPORT),
    canOpen: read || (write && has(PERMISSIONS.COURSES_READ)) || publish ||
      historical || visibility || academicProgress,
  };
}
