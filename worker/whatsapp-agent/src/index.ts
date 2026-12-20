// Worker entrypoint: reads configuration, checks PostgreSQL, starts the HTTP
// webhook server and the background loops, and shuts down cleanly.
import { readWorkerConfig, VERSION } from "./config.ts";
import { createPool } from "./db.ts";
import { startHttpServer } from "./server.ts";
import { storeInbound } from "./intake.ts";
import { logFailure, logInfo } from "./log.ts";
import { initWorkerState, startWorker } from "./worker.ts";

async function main(): Promise<void> {
  const loaded = readWorkerConfig(process.env);
  if (!loaded.ok) {
    console.error("Configuration errors:");
    for (const error of loaded.errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }
  const config = loaded.value;
  const pool = createPool(config);

  try {
    await pool.query("SELECT 1 FROM whatsapp_agent.settings LIMIT 1");
  } catch (error) {
    logFailure("startup database check", error);
    console.error(
      "Could not read the whatsapp_agent schema. Check DATABASE_URL, DATABASE_CA_CERT and the worker role grants.",
    );
    await pool.end().catch(() => undefined);
    process.exitCode = 1;
    return;
  }

  try {
    await initWorkerState(pool, config);
  } catch (error) {
    logFailure("startup worker state", error);
    await pool.end().catch(() => undefined);
    process.exitCode = 1;
    return;
  }

  const server = await startHttpServer(config, {
    storeInbound: (message) => storeInbound(pool, config, message),
    checkDb: async () => {
      try {
        await pool.query("SELECT 1");
        return true;
      } catch {
        return false;
      }
    },
  });
  const worker = startWorker(pool, config);
  logInfo(`worker ${VERSION} started on ${config.host}:${config.port} for instance ${config.evolutionInstance}`);

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    logInfo(`shutting down (${signal})`);
    const force = setTimeout(() => process.exit(0), 15_000);
    force.unref();
    await server.close().catch(() => undefined);
    await worker.stop();
    await pool.end().catch(() => undefined);
    clearTimeout(force);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

void main();
