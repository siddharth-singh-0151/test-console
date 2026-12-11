import type { Env } from "../../../env";

/** Deletes every R2 object under a prefix (1,000 keys per list call). */
export async function deletePrefix(env: Env, prefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await env.BUCKET.list({ prefix, cursor });
    if (page.objects.length) await env.BUCKET.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

/**
 * Deletes several prefixes, retrying each a few times so a transient R2 error does not leave
 * orphaned objects. Returns the prefixes still not cleaned, for the caller to retry or background.
 */
export async function deletePrefixes(env: Env, prefixes: string[], attempts = 3): Promise<string[]> {
  const failed: string[] = [];
  for (const prefix of prefixes) {
    let done = false;
    for (let i = 0; i < attempts && !done; i++) {
      try {
        await deletePrefix(env, prefix);
        done = true;
      } catch {
        // transient R2 error: fall through and retry
      }
    }
    if (!done) failed.push(prefix);
  }
  return failed;
}
