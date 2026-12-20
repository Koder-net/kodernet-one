// Background loops: AI jobs, outbox sending, heartbeat and Evolution health.
import type { Pool } from "pg";
import { defaultSettings, readSettingsJson } from "../../../lib/whatsapp-agent/settings.ts";
import { createAlert } from "./alerts.ts";
import { VERSION, type WorkerConfig } from "./config.ts";
import { firstRow, withTransaction } from "./db.ts";
import { connectionState } from "./evolution.ts";
import { logFailure, logInfo, sleep } from "./log.ts";
import { claimNextJob, processJob } from "./pipeline.ts";
import { recoverStaleOutbox, sendNextOutbox, type OutboxDeps } from "./outbox.ts";

export type WorkerHandle = { stop: () => Promise<void> };

const HEARTBEAT_EVERY_MS = 10_000;
const RECOVER_EVERY_MS = 15_000;
const STALE_JOB_MINUTES = 10;

/** Marks this worker start in worker_state (used for the admin "worker online" indicator). */
export async function initWorkerState(pool: Pool, config: WorkerConfig): Promise<void> {
  await pool.query(
    `INSERT INTO whatsapp_agent.worker_state (id, instance_name, version, heartbeat_at, started_at, updated_at)
     VALUES ('default', $1, $2, NOW(), NOW(), NOW())
     ON CONFLICT (id) DO UPDATE
     SET instance_name = EXCLUDED.instance_name,
         version = EXCLUDED.version,
         heartbeat_at = NOW(),
         started_at = NOW(),
         updated_at = NOW()`,
    [config.evolutionInstance, VERSION],
  );
}

export async function heartbeat(pool: Pool, config: WorkerConfig): Promise<void> {
  await pool.query(
    `INSERT INTO whatsapp_agent.worker_state (id, instance_name, version, heartbeat_at, updated_at)
     VALUES ('default', $1, $2, NOW(), NOW())
     ON CONFLICT (id) DO UPDATE
     SET instance_name = EXCLUDED.instance_name,
         version = EXCLUDED.version,
         heartbeat_at = NOW(),
         updated_at = NOW()`,
    [config.evolutionInstance, VERSION],
  );
}

/** Jobs left in `processing` by a crashed worker become pending again, then failed. */
export async function recoverStaleJobs(pool: Pool): Promise<void> {
  await pool.query(
    `UPDATE whatsapp_agent.jobs
     SET status = 'pending', locked_at = NULL, run_after = NOW(), last_error = 'recovered after a stuck claim'
     WHERE kind = 'ai_reply' AND status = 'processing'
       AND locked_at < NOW() - ($1::int * INTERVAL '1 minute')
       AND attempts < 3`,
    [STALE_JOB_MINUTES],
  );
  await pool.query(
    `UPDATE whatsapp_agent.jobs
     SET status = 'failed', locked_at = NULL, finished_at = NOW(), last_error = 'timed out while processing'
     WHERE kind = 'ai_reply' AND status = 'processing'
       AND locked_at < NOW() - ($1::int * INTERVAL '1 minute')
       AND attempts >= 3`,
    [STALE_JOB_MINUTES],
  );
}

async function raiseHealthAlert(
  pool: Pool,
  input: { kind: "failure" | "info"; title: string; detail: string },
): Promise<void> {
  await withTransaction(pool, async (client) => {
    const row = await firstRow<{ published?: unknown }>(
      client,
      `SELECT published FROM whatsapp_agent.settings WHERE id = 'default'`,
    );
    const parsed = readSettingsJson(row?.published);
    const settings = parsed.ok ? parsed.value : defaultSettings();
    await createAlert(
      client,
      {
        contactId: null,
        kind: input.kind,
        title: input.title,
        detail: input.detail,
        // WhatsApp is down this time, so the alert is for the Kodernet One inbox.
        allowWhatsapp: false,
      },
      settings,
      null,
    );
  });
}

/**
 * Polls the Evolution connection state and records it in worker_state. Raises
 * one inbox alert when the connection drops (or is down at first check) and a
 * small notice when it comes back.
 */
export async function checkEvolutionHealth(pool: Pool, config: WorkerConfig): Promise<void> {
  const state = await connectionState(config);
  const connected = state.ok && state.connected;
  const label = state.ok ? state.state : "unreachable";
  const previous = await firstRow<{ evolution_connected: boolean | null }>(
    pool,
    `SELECT evolution_connected FROM whatsapp_agent.worker_state WHERE id = 'default'`,
  );
  const before = previous?.evolution_connected ?? null;

  await pool.query(
    `INSERT INTO whatsapp_agent.worker_state (id, evolution_connected, evolution_checked_at, updated_at)
     VALUES ('default', $1, NOW(), NOW())
     ON CONFLICT (id) DO UPDATE
     SET evolution_connected = $1, evolution_checked_at = NOW(), updated_at = NOW()`,
    [connected],
  );

  if (before === connected) return;
  if (connected) {
    if (before === false) {
      await raiseHealthAlert(pool, {
        kind: "info",
        title: "WhatsApp connection restored",
        detail: "Evolution API reports the Kodernet WhatsApp instance is connected again.",
      });
    }
    logInfo("[health] Evolution instance is connected");
    return;
  }
  if (before === true || before === null) {
    const detail =
      label === "unreachable"
        ? "Evolution API could not be reached for the connection state. Check the EVOLUTION_API_URL/EVOLUTION_API_KEY settings on the worker."
        : `Evolution API reports the instance state is "${label}". Reconnect the WhatsApp number from Evolution/Dokploy.`;
    await raiseHealthAlert(pool, { kind: "failure", title: "WhatsApp is not connected", detail });
  }
}

/** Starts the three background loops. Safe to call once per process. */
export function startWorker(
  pool: Pool,
  config: WorkerConfig,
  deps: { sendDeps?: OutboxDeps } = {},
): WorkerHandle {
  let stopping = false;

  // Outbound sends are spaced out so the dedicated SIM stays at low volume.
  let lastSendStartedAt = 0;
  const pace = async (): Promise<void> => {
    if (config.sendMinIntervalMs <= 0) return;
    const wait = lastSendStartedAt + config.sendMinIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastSendStartedAt = Date.now();
  };

  const jobLoop = async (): Promise<void> => {
    while (!stopping) {
      let worked = false;
      try {
        const job = await claimNextJob(pool);
        if (job) {
          worked = true;
          await processJob(pool, job);
        }
      } catch (error) {
        logFailure("job loop", error);
        await sleep(1000);
      }
      if (!worked && !stopping) await sleep(config.pollMs);
    }
  };

  const outboxLoop = async (): Promise<void> => {
    while (!stopping) {
      let outcome = "none";
      try {
        outcome = await sendNextOutbox(pool, config, pace, deps.sendDeps);
      } catch (error) {
        logFailure("outbox loop", error);
        await sleep(1000);
        continue;
      }
      if (outcome === "none" && !stopping) await sleep(config.pollMs);
    }
  };

  const maintenanceLoop = async (): Promise<void> => {
    let lastHeartbeat = 0;
    let lastRecover = 0;
    let lastHealth = 0;
    while (!stopping) {
      const now = Date.now();
      try {
        if (now - lastHeartbeat >= HEARTBEAT_EVERY_MS) {
          await heartbeat(pool, config);
          lastHeartbeat = now;
        }
        if (now - lastRecover >= RECOVER_EVERY_MS) {
          await recoverStaleJobs(pool);
          await recoverStaleOutbox(pool);
          lastRecover = now;
        }
        if (now - lastHealth >= config.healthCheckMs) {
          lastHealth = now;
          await checkEvolutionHealth(pool, config);
        }
      } catch (error) {
        logFailure("maintenance loop", error);
      }
      if (!stopping) await sleep(Math.min(1000, config.pollMs));
    }
  };

  const loops = [jobLoop(), outboxLoop(), maintenanceLoop()];
  return {
    stop: async () => {
      stopping = true;
      await Promise.allSettled(loops);
    },
  };
}
