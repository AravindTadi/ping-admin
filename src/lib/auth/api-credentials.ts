import "server-only";
import type { Session } from "next-auth";

/**
 * How the dashboard proves itself to the Pingora API. This is the seam for Phase 2:
 * the MVP sends the shared admin key; Cognito will forward the user's own JWT.
 */
export interface ApiCredentialProvider {
  headers(session: Session): Promise<Record<string, string>>;
}

const apiKeyProvider: ApiCredentialProvider = {
  async headers() {
    const key = process.env.PINGORA_ADMIN_API_KEY;
    if (!key) throw new Error("PINGORA_ADMIN_API_KEY is not set");
    return { "X-Admin-Api-Key": key };
  },
};

const cognitoProvider: ApiCredentialProvider = {
  async headers() {
    // Phase 2: put the Cognito access token on the session in the jwt() callback and
    // return { Authorization: `Bearer ${session.accessToken}` } here.
    throw new Error("PINGORA_API_AUTH=cognito is not implemented yet (Phase 2)");
  },
};

export function getApiCredentialProvider(): ApiCredentialProvider {
  return process.env.PINGORA_API_AUTH === "cognito" ? cognitoProvider : apiKeyProvider;
}
