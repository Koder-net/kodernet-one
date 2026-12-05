// One connection, used for statements that must succeed or fail together.

export type QueryClient = {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
};

export async function inTransaction<T>(client: QueryClient, begin: string, work: () => Promise<T>): Promise<T> {
  await client.query(begin);
  try {
    const result = await work();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    // A broken connection cannot roll back, and PostgreSQL then does it itself.
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}
