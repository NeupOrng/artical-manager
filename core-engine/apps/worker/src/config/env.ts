import { z } from 'zod';

/** Worker env. Narrower than the API's — no HTTP port, no Swagger. */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  /**
   * The runtime connects as the RLS-bound `app_tenant` role, plus `app_system`
   * for the few documented cross-tenant reads. NOT the migration user
   * (`DATABASE_URL`), which owns the tables and would bypass Row-Level
   * Security. See core-engine/docs/tenant-isolation.md.
   */
  APP_DATABASE_URL: z.string().url(),
  SYSTEM_DATABASE_URL: z.string().url(),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(5),

  // No Redis here: there is no queue. Background work is polled from Postgres.

  /**
   * Object storage — any S3-compatible service. MinIO in local dev, Cloudflare
   * R2 in production; the code is identical, only these values differ. See
   * docs/media-and-uploads.md.
   *
   * Server-side reads and writes (minio:9000 in Docker; for R2,
   * https://<account-id>.r2.cloudflarestorage.com).
   */
  S3_ENDPOINT: z.string().url(),
  /**
   * Browser-reachable endpoint used ONLY for signing upload URLs. A presigned
   * signature is bound to the host it was signed against, so signing with the
   * internal hostname produces a URL no browser can use. Same as S3_ENDPOINT
   * on R2, where there is no internal hostname.
   */
  S3_SIGNING_ENDPOINT: z.string().url(),
  S3_ACCESS_KEY_ID: z.string(),
  S3_SECRET_ACCESS_KEY: z.string(),
  S3_BUCKET: z.string().default('media'),
  /** `auto` on R2. */
  S3_REGION: z.string().default('us-east-1'),
  /**
   * Public base URL of the BUCKET ROOT — an object is served at
   * `${MEDIA_PUBLIC_BASE_URL}/${objectKey}`. MinIO: http://localhost:9000/media
   * (path-style, bucket included). R2: the bucket's custom domain, e.g.
   * https://media.example.com (no bucket segment). og:image is built from this,
   * so it must be an absolute URL a crawler on the public internet can fetch.
   */
  MEDIA_PUBLIC_BASE_URL: z.string().url(),
  MEDIA_PRESIGN_TTL_SECONDS: z.coerce.number().int().positive().default(300),


  /** Health endpoint so Uptime Kuma can watch the worker too. */
  WORKER_PORT: z.coerce.number().int().positive().default(3001),
});

export type Env = z.infer<typeof envSchema>;

export const validateEnv = (raw: Record<string, unknown>): Env => {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return result.data;
};
