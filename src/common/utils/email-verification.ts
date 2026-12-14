import { UserRole } from '@prisma/client';

/**
 * Which roles must confirm their email address, from the
 * EMAIL_VERIFICATION_ROLES env var (comma-separated, e.g. "AUTHOR" or
 * "USER,AUTHOR"). Empty or unset: nobody is asked. Staff accounts are
 * created already verified by an admin.
 */
export function verificationRolesFrom(value: string | undefined): UserRole[] {
  const roles = new Set(Object.values(UserRole) as string[]);
  return (value ?? '')
    .split(',')
    .map((role) => role.trim().toUpperCase())
    .filter((role): role is UserRole => roles.has(role));
}
