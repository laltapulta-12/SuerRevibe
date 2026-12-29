import type { Role } from '../generated/prisma/enums.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  roles: Role[];
  instructorProfileId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export {};
