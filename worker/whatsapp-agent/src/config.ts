// Worker configuration read from environment variables.
// Errors name the variable only; a value is never echoed or logged.

export type ConfigResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export type DatabaseConfig = {
  databaseUrl: string;
  databaseCaCert: string | undefined;
};

export type EvolutionSettings = {
  evolutionUrl: string;
  evolutionApiKey: string;
  evolutionInstance: string;
};

export type WorkerConfig = DatabaseConfig &
  EvolutionSettings & {
    secret: string;
    webhookToken: string;
    port: number;
    host: string;
    pollMs: number;
    sendMinIntervalMs: number;
    healthCheckMs: number;
    jobDebounceMs: number;
  };

export const VERSION = "1.0.0";
export const DEFAULT_EVOLUTION_INSTANCE = "kodernet-whatsapp-bot";
export const MIN_SECRET_LENGTH = 32;
export const MIN_WEBHOOK_TOKEN_LENGTH = 16;

type Env = Readonly<Record<string, string | undefined>>;

function envText(env: Env, key: string): string {
  return env[key]?.trim() ?? "";
}

function readInt(env: Env, key: string, fallback: number, min: number, max: number, errors: string[]): number {
  const raw = envText(env, key);
  if (raw === "") return fallback;
  if (!/^\d+$/.test(raw)) {
    errors.push(`${key} must be a whole number`);
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    errors.push(`${key} must be between ${min} and ${max}`);
    return fallback;
  }
  return value;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** DATABASE_URL is required; DATABASE_CA_CERT turns on verified TLS when set. */
export function readDatabaseConfig(env: Env): ConfigResult<DatabaseConfig> {
  const errors: string[] = [];
  const databaseUrl = envText(env, "DATABASE_URL");
  if (databaseUrl === "") {
    errors.push("DATABASE_URL is required");
  } else if (!/^postgres(?:ql)?:\/\//i.test(databaseUrl)) {
    errors.push("DATABASE_URL must start with postgres:// or postgresql://");
  }
  const ca = envText(env, "DATABASE_CA_CERT");
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { databaseUrl, databaseCaCert: ca === "" ? undefined : ca } };
}

/** Evolution API connection settings for the dedicated Kodernet instance. */
export function readEvolutionConfig(env: Env): ConfigResult<EvolutionSettings> {
  const errors: string[] = [];
  const rawUrl = envText(env, "EVOLUTION_API_URL").replace(/\/+$/, "");
  if (rawUrl === "") {
    errors.push("EVOLUTION_API_URL is required");
  } else if (rawUrl.length > 500 || !isHttpUrl(rawUrl)) {
    errors.push("EVOLUTION_API_URL must be an http(s) URL");
  }

  const evolutionApiKey = envText(env, "EVOLUTION_API_KEY");
  if (evolutionApiKey === "") {
    errors.push("EVOLUTION_API_KEY is required");
  } else if (evolutionApiKey.length > 500 || /[\r\n]/.test(evolutionApiKey)) {
    errors.push("EVOLUTION_API_KEY is not valid");
  }

  const evolutionInstance = envText(env, "EVOLUTION_INSTANCE") || DEFAULT_EVOLUTION_INSTANCE;
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(evolutionInstance)) {
    errors.push("EVOLUTION_INSTANCE may only contain letters, digits, dots, dashes and underscores");
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { evolutionUrl: rawUrl, evolutionApiKey, evolutionInstance } };
}

/** Full configuration for the worker service. All errors are listed together. */
export function readWorkerConfig(env: Env): ConfigResult<WorkerConfig> {
  const errors: string[] = [];

  const database = readDatabaseConfig(env);
  if (!database.ok) errors.push(...database.errors);
  const evolution = readEvolutionConfig(env);
  if (!evolution.ok) errors.push(...evolution.errors);

  const secret = envText(env, "WHATSAPP_AGENT_SECRET");
  if (secret.length < MIN_SECRET_LENGTH) {
    errors.push(`WHATSAPP_AGENT_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
  }

  const webhookToken = envText(env, "WEBHOOK_TOKEN");
  if (webhookToken.length < MIN_WEBHOOK_TOKEN_LENGTH) {
    errors.push(`WEBHOOK_TOKEN must be at least ${MIN_WEBHOOK_TOKEN_LENGTH} characters`);
  }

  const host = envText(env, "WORKER_HOST") || "0.0.0.0";
  const port = readInt(env, "WORKER_PORT", 8080, 1, 65535, errors);
  const pollMs = readInt(env, "WORKER_POLL_MS", 1000, 100, 60_000, errors);
  const sendMinIntervalMs = readInt(env, "SEND_MIN_INTERVAL_MS", 2500, 0, 600_000, errors);
  const healthCheckMs = readInt(env, "HEALTH_CHECK_MS", 60_000, 5000, 3_600_000, errors);
  const jobDebounceMs = readInt(env, "AI_JOB_DEBOUNCE_MS", 1500, 0, 30_000, errors);

  if (errors.length > 0 || !database.ok || !evolution.ok) {
    if (errors.length === 0) errors.push("Invalid configuration");
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      ...database.value,
      ...evolution.value,
      secret,
      webhookToken,
      port,
      host,
      pollMs,
      sendMinIntervalMs,
      healthCheckMs,
      jobDebounceMs,
    },
  };
}
