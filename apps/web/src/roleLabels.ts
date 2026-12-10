import type { Role } from "@platform/shared";

// The legacy names of the roles, in the order of the legacy role select (legacy line 3090).
export const roleLabels: Record<Role, string> = { member: "Member", ops: "Operations", admin: "Admin" };
