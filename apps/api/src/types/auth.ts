export type RoleScope = 'company' | 'branch';

export interface AuthRole {
  id: string;
  code: string;
  name: string;
  scope: RoleScope;
  level: number;
}

export interface AuthBranch {
  id: string;
  name: string;
  code: string;
  status: string;
}

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  username: string;
  phone: string | null;
  avatarUrl: string | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  role: AuthRole;
}

export interface AuthContext {
  user: AuthUser;
  sessionId: string;
  permissions: Set<string>;
  /** Branches the user may access. For company-wide roles this is every branch. */
  branches: AuthBranch[];
  isCompanyWide: boolean;
}
