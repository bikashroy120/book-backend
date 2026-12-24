import { UserRole } from '@prisma/client';

/** Authenticated user attached to the request by AuthGuard (no Passport). */
export type AuthUser = {
  id: string;
  /** Null for a reader who signed up with only a phone number. */
  email: string | null;
  role: UserRole;
};

/** JWT access-token payload we sign / verify. */
export type JwtPayload = {
  sub: string;
  email: string | null;
  role: UserRole;
};
