export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  /** Local development and tests only: treat console calls as signed in as this user. */
  DEV_CONSOLE_USER?: string;
}
