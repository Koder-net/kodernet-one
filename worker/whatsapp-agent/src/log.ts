// Small, safe logger for the worker. Never pass phone numbers, message text,
// tokens or raw database error messages (they can include parameter values).

export function logInfo(message: string): void {
  console.log(`${new Date().toISOString()} [whatsapp-agent] ${message}`);
}

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" || typeof code === "number") return String(code);
  }
  if (error instanceof Error) return error.name || "Error";
  return "unknown";
}

/** Logs only the error class/code, never its message. */
export function logFailure(context: string, error: unknown): void {
  console.error(`${new Date().toISOString()} [whatsapp-agent] ${context} failed (${errorCode(error)})`);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}
