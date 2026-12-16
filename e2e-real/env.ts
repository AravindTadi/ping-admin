/**
 * Where the integration run lives. Everything here is separate from the developer's own stack
 * (database "restaurant", API on 8000, dashboard on 3100) and from the mock suite (8787, 3101).
 *
 * Override with environment variables when the backend checkout or its virtualenv is elsewhere:
 *   PINGORA_BACKEND_DIR     the backend repository (default: ../pingora next to this project)
 *   PINGORA_BACKEND_PYTHON  a Python with the backend's requirements installed
 *   PINGORA_PG              host:port of the Postgres the backend's docker-compose starts
 */
import path from "node:path";

export const BACKEND_DIR = process.env.PINGORA_BACKEND_DIR || path.resolve(__dirname, "../../pingora");
export const BACKEND_PYTHON = process.env.PINGORA_BACKEND_PYTHON || path.join(BACKEND_DIR, ".venv/bin/python");
export const BACKEND_PORT = 8013;
export const DASHBOARD_PORT = 3103;
export const API_URL = `http://127.0.0.1:${BACKEND_PORT}`;
export const ADMIN_KEY = "integration-key";
export const DB_NAME = "restaurant_integration";
export const SEED_SLUG = "maple-street-grill";

export const DATA_DIR = path.resolve(__dirname, "../.data");
export const USERS_FILE = path.join(DATA_DIR, "real-users.json");
export const BACKEND_LOG = path.join(DATA_DIR, "real-backend.log");
export const HELPERS_DIR = path.join(__dirname, "helpers");

const PG = process.env.PINGORA_PG || "localhost:5432";
// The development roles and passwords from the backend's docker-compose.yml / tests/conftest.py.
const OWNER = process.env.PINGORA_PG_OWNER || "restaurant_owner:owner_password";
const APP = process.env.PINGORA_PG_APP || "restaurant_app:app_password";

/** The backend's environment: tests/conftest.py, pointed at the integration database. */
export function backendEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ENVIRONMENT: "test",
    DATABASE_URL: `postgresql+asyncpg://${APP}@${PG}/${DB_NAME}`,
    DATABASE_ADMIN_URL: `postgresql+asyncpg://${OWNER}@${PG}/${DB_NAME}`,
    ADMIN_API_KEY: ADMIN_KEY,
    WHATSAPP_APP_SECRET: "test-app-secret",
    WHATSAPP_VERIFY_TOKEN: "test-verify-token",
    // Never message anyone and never call a model from a test run.
    WHATSAPP_SEND_ENABLED: "false",
    LLM_PROVIDER: "fake",
    RUN_BACKGROUND_WORKERS: "false",
    SEED_WHATSAPP_PHONE_NUMBER_ID: "111222333444555",
    PYTHONUNBUFFERED: "1",
  };
}
