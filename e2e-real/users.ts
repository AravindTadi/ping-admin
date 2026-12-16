/** Test-only accounts. They exist only in the users file playwright.real.config.ts writes. */
export const TEST_PASSWORD = "integration-only-password";
export const USERS = {
  owner: "owner@maplestreetgrill.test",
  staff: "staff@maplestreetgrill.test",
  admin: "admin@pingora.test",
} as const;
