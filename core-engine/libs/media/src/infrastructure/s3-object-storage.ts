import { Inject, Injectable } from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ConfigService } from '@nestjs/config';
import type {
  ObjectStorage,
  PresignedUpload,
} from '../application/ports';
import type { AllowedContentType } from '../domain/media';

/**
 * Any S3-compatible store: MinIO in local dev, Cloudflare R2 in production.
 * Which one is purely configuration (S3_* env vars) — nothing here branches on
 * the provider.
 *
 * forcePathStyle: MinIO requires it (/bucket/key, not bucket.host), and R2
 * accepts it, so one setting serves both.
 *
 * Checksums WHEN_REQUIRED: since v3.729 the SDK adds CRC32 checksums by
 * default, which on a presigned PUT signs a checksum of an EMPTY body into the
 * URL — the browser's real upload then fails verification. Cloudflare's R2
 * docs prescribe this setting; MinIO is unaffected by it.
 */
@Injectable()
export class S3ObjectStorage implements ObjectStorage {
  /** Server-side reads and writes. Internal endpoint where there is one. */
  private readonly client: S3Client;
  /**
   * Signing only. Separate because a presigned URL's signature is bound to the
   * host it was signed against: sign with the internal `minio:9000` and the
   * browser cannot resolve it, while rewriting the host afterwards invalidates
   * the signature. Both clients share credentials; only the endpoint differs.
   * On R2 both endpoints are the same public one.
   */
  private readonly signingClient: S3Client;
  private readonly bucket: string;
  /** Public URL of the bucket root — see MEDIA_PUBLIC_BASE_URL in env.ts. */
  private readonly publicBaseUrl: string;
  private readonly presignTtl: number;

  constructor(@Inject(ConfigService) config: ConfigService) {
    this.bucket = config.getOrThrow<string>('S3_BUCKET');
    this.publicBaseUrl = config.getOrThrow<string>('MEDIA_PUBLIC_BASE_URL').replace(/\/$/, '');
    this.presignTtl = config.get<number>('MEDIA_PRESIGN_TTL_SECONDS') ?? 300;

    const shared = {
      region: config.get<string>('S3_REGION') ?? 'us-east-1',
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.getOrThrow<string>('S3_ACCESS_KEY_ID'),
        secretAccessKey: config.getOrThrow<string>('S3_SECRET_ACCESS_KEY'),
      },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    } as const;

    this.client = new S3Client({
      ...shared,
      endpoint: config.getOrThrow<string>('S3_ENDPOINT'),
    });
    this.signingClient = new S3Client({
      ...shared,
      endpoint: config.getOrThrow<string>('S3_SIGNING_ENDPOINT'),
    });
  }

  async presignUpload(
    objectKey: string,
    contentType: AllowedContentType,
  ): Promise<PresignedUpload> {
    const url = await getSignedUrl(
      this.signingClient,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        ContentType: contentType,
      }),
      { expiresIn: this.presignTtl, signableHeaders: new Set(['content-type']) },
    );

    return {
      uploadUrl: url,
      publicUrl: this.publicUrl(objectKey),
      objectKey,
      expiresInSeconds: this.presignTtl,
    };
  }

  async head(objectKey: string): Promise<{ size: number; contentType: string } | null> {
    try {
      const res = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: objectKey }),
      );
      return {
        size: res.ContentLength ?? 0,
        contentType: res.ContentType ?? 'application/octet-stream',
      };
    } catch {
      return null;
    }
  }

  async get(objectKey: string): Promise<Buffer> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: objectKey }),
    );
    return Buffer.from(await res.Body!.transformToByteArray());
  }

  async put(objectKey: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        Body: body,
        ContentType: contentType,
        // Derivatives are immutable — the key changes if the source changes.
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
  }

  async remove(objectKey: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: objectKey }),
    );
  }

  publicUrl(objectKey: string): string {
    // No bucket segment: the base already points at the bucket root. A custom
    // domain on R2 serves keys at its root; MinIO's base includes /<bucket>.
    return `${this.publicBaseUrl}/${objectKey}`;
  }
}
