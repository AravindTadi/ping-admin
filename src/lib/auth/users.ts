import "server-only";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { ROLES } from "./roles";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

const UserRecord = z.object({
  email: z.string().email(),
  name: z.string(),
  role: z.enum(ROLES),
  /** Restaurant the user belongs to. null for platform admins. */
  restaurantSlug: z.string().nullable(),
  /** "scrypt$<salt b64>$<hash b64>" */
  passwordHash: z.string(),
  /** Disabled accounts cannot sign in and their open sessions stop working at once. */
  status: z.enum(["active", "disabled"]).default("active"),
  /**
   * Sessions carry the value this had at sign-in and stop working when it changes. It only
   * ever moves forward (see nextSessionEpoch) and starts from the clock, so a cookie from a
   * deleted or disabled account can never match a re-created or re-enabled one.
   */
  sessionEpoch: z.number().int().nonnegative().default(0),
  createdAt: z.string().nullable().default(null),
  /** Set while the password is a one-time one from an admin; the user must replace it first. */
  mustChangePassword: z.boolean().default(false),
});
export type UserRecord = z.infer<typeof UserRecord>;

/** A session epoch later than `current` and than any value handed out before now. */
export const nextSessionEpoch = (current = 0) => Math.max(Date.now(), current + 1);

export const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Where dashboard users live. The MVP keeps a JSON document (file or env var); Phase 2
 * swaps this for Cognito without touching the rest of the app.
 */
export interface UserStore {
  /** False when the users come from AUTH_USERS_JSON, which the app cannot rewrite. */
  readonly writable: boolean;
  list(): Promise<UserRecord[]>;
  findByEmail(email: string): Promise<UserRecord | null>;
  /**
   * Applies one change to the whole user list atomically: `change` sees the current list and
   * returns the next one (or throws to abort). Rules such as "keep one platform admin" are
   * checked inside it, so two admins acting at once cannot both slip past them.
   */
  mutate<T>(change: (users: UserRecord[]) => { users: UserRecord[]; result: T }): Promise<T>;
}

// One queue for the whole process, even when Next loads this module in several bundles.
const globalLock = globalThis as typeof globalThis & { __pingoraUserStoreLock?: Promise<unknown> };

class JsonUserStore implements UserStore {
  get writable() {
    return !process.env.AUTH_USERS_JSON;
  }

  private get file() {
    return path.resolve(process.cwd(), process.env.AUTH_USERS_FILE || ".data/users.json");
  }

  /**
   * Reads the document. A record that fails validation is skipped and logged rather than
   * taking every account down with it; `invalid` counts them so writes can refuse to drop them.
   */
  private async load(): Promise<{ users: UserRecord[]; invalid: number }> {
    let raw = process.env.AUTH_USERS_JSON;
    if (!raw) {
      try {
        raw = await readFile(this.file, "utf8");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
        console.error(`[auth] No users found. Run \`npm run seed\` or set AUTH_USERS_JSON (looked in ${this.file}).`);
        return { users: [], invalid: 0 };
      }
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    if (!Array.isArray(parsed)) {
      console.error("[auth] The users document is not a valid JSON array. Nobody can sign in until it is fixed.");
      throw new ApiError(500, "USERS_UNREADABLE", "The dashboard's user list can't be read. Ask whoever runs the server to check it.");
    }
    const users: UserRecord[] = [];
    let invalid = 0;
    parsed.forEach((entry, index) => {
      const record = UserRecord.safeParse(entry);
      if (record.success) return void users.push(record.data);
      invalid += 1;
      console.error(`[auth] Skipping user #${index}: ${record.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    });
    return { users, invalid };
  }

  async list() {
    return (await this.load()).users;
  }

  async findByEmail(email: string) {
    return (await this.load()).users.find((u) => sameEmail(u.email, email)) ?? null;
  }

  mutate<T>(change: (users: UserRecord[]) => { users: UserRecord[]; result: T }): Promise<T> {
    if (!this.writable) {
      return Promise.reject(
        new ApiError(409, "USERS_READ_ONLY", "Users are set by AUTH_USERS_JSON in this deployment and can't be changed here."),
      );
    }
    const run = async () => {
      const current = await this.load();
      if (current.invalid) {
        // Rewriting the file now would silently delete the records that failed to parse.
        throw new ApiError(409, "USERS_NEED_REPAIR", "The user list has entries the dashboard can't read. Fix the file before changing users.");
      }
      const { users, result } = change(current.users);
      const next = z.array(UserRecord).parse(users);
      // Write beside the file and rename over it, so a crash never leaves half a file behind.
      await mkdir(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
      try {
        await writeFile(temp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
        await rename(temp, this.file);
      } catch (err) {
        await rm(temp, { force: true }); // it holds password hashes; never leave it behind
        throw err;
      }
      return result;
    };
    const queued = (globalLock.__pingoraUserStoreLock ?? Promise.resolve()).then(run, run);
    globalLock.__pingoraUserStoreLock = queued.catch(() => undefined);
    return queued;
  }
}

export const userStore: UserStore = new JsonUserStore();

const HASH_BYTES = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, HASH_BYTES);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

// No 0/O, 1/l/I: the password is read off a screen and typed by someone else.
const PASSWORD_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A one-time password an admin hands to the user: 16 random characters in four groups. */
export function generateTemporaryPassword(): string {
  const chars = Array.from({ length: 16 }, () => PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]);
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join("")).join("-");
}

// Burned when the email is unknown so response time does not reveal which emails exist.
const DUMMY_HASH = "scrypt$AAAAAAAAAAAAAAAAAAAAAA==$" + Buffer.alloc(64).toString("base64");

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const salt = Buffer.from(saltB64, "base64");
  const expected = Buffer.from(hashB64, "base64");
  // A truncated or hand-mangled hash must fail, not compare two empty buffers as equal.
  if (salt.length < 8 || expected.length !== HASH_BYTES) return false;
  const actual = await scryptAsync(password, salt, HASH_BYTES);
  return timingSafeEqual(actual, expected);
}

export async function verifyCredentials(email: string, password: string): Promise<UserRecord | null> {
  const user = await userStore.findByEmail(email);
  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  return user && ok && user.status === "active" ? user : null;
}
