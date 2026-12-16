import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { API_URL, BACKEND_DIR, BACKEND_LOG, BACKEND_PORT, BACKEND_PYTHON, DATA_DIR, HELPERS_DIR, backendEnv } from "./env";

function py(args: string[], what: string) {
  try {
    execFileSync(BACKEND_PYTHON, args, { cwd: BACKEND_DIR, env: backendEnv(), stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    const e = err as { stdout?: Buffer; stderr?: Buffer };
    throw new Error(`${what} failed:\n${e.stdout?.toString() ?? ""}\n${e.stderr?.toString() ?? ""}`);
  }
}

async function healthy(): Promise<boolean> {
  try {
    return (await fetch(`${API_URL}/healthz`, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}

/**
 * A fresh database "restaurant_integration", migrated and seeded, and the real FastAPI app on
 * port 8013 with sending and the model switched off. Returns the teardown: stop the API, drop
 * the database. The API's output (including tracebacks) goes to .data/real-backend.log.
 */
export default async function globalSetup() {
  if (!existsSync(BACKEND_PYTHON)) throw new Error(`No backend Python at ${BACKEND_PYTHON}. Set PINGORA_BACKEND_PYTHON.`);
  if (await healthy()) throw new Error(`Something already answers on port ${BACKEND_PORT}. Stop it first.`);
  mkdirSync(DATA_DIR, { recursive: true });

  py([path.join(HELPERS_DIR, "db_admin.py"), "create"], "Creating the integration database");
  py(["-m", "alembic", "upgrade", "head"], "alembic upgrade head");
  py(["-m", "scripts.seed"], "scripts.seed");

  const log = openSync(BACKEND_LOG, "w");
  const backend = spawn(BACKEND_PYTHON, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(BACKEND_PORT)], {
    cwd: BACKEND_DIR,
    env: backendEnv(),
    stdio: ["ignore", log, log],
  });
  closeSync(log);

  const stop = async () => {
    if (backend.exitCode !== null) return;
    backend.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      const hard = setTimeout(() => backend.kill("SIGKILL"), 5000);
      backend.once("exit", () => {
        clearTimeout(hard);
        resolve();
      });
    });
  };

  const deadline = Date.now() + 30_000;
  while (!(await healthy())) {
    if (backend.exitCode !== null || Date.now() > deadline) {
      await stop();
      throw new Error(`The backend did not start. Its log:\n${readFileSync(BACKEND_LOG, "utf8").slice(-4000)}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  return async () => {
    await stop();
    py([path.join(HELPERS_DIR, "db_admin.py"), "drop"], "Dropping the integration database");
  };
}
