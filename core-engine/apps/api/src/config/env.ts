import { z } from 'zod';

/**
 * Env schema. Validated at boot — the process refuses to start on a bad config
 * rather than failing at the first request.
 *
 * New variables belong in infrastructure/env/.env.example too. Never hardcode
 * a value in application code.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  /**
   * The runtime connects as the RLS-bound `app_tenant` role, plus `app_system`
   * for the few documented cross-tenant reads. NOT the migration user
   * (`DATABASE_URL`), which owns the tables and would bypass Row-Level
   * Security. See core-engine/docs/tenant-isolation.md.
   */
  APP_DATABASE_URL: z.string().url(),
  SYSTEM_DATABASE_URL: z.string().url(),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),

  /** Keto — the permission authority. Internal addresses; see access.provider.ts. */
  KETO_READ_URL: z.string().url(),
  KETO_WRITE_URL: z.string().url(),
  /** Hydra ADMIN api — internal only. Creates and rotates site API clients. */
  HYDRA_ADMIN_URL: z.string().url(),

  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional(),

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

  /**
   * Kratos' ADMIN api, internal only (kratos:4434) — never routed through Kong.
   *
   * REQUIRED: the API provisions and deactivates authors through it, and a
   * missing value must fail at boot rather than at the moment an admin tries to
   * remove someone who left. Anything that can reach this can create logins.
   */
  KRATOS_ADMIN_URL: z.string().url(),

  /**
   * Readership analytics (Umami). All three OPTIONAL on purpose: without them
   * the API still boots and serves, and the dashboard reports analytics as
   * "not-connected". Internal URL only (umami:3000) — it is never public.
   */
  UMAMI_URL: z.string().url().optional(),
  UMAMI_USERNAME: z.string().optional(),
  UMAMI_PASSWORD: z.string().optional(),

  /** Swagger is served in non-production only. */
  SWAGGER_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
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
