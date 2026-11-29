import { S3Client } from '@aws-sdk/client-s3';

/**
 * Media storage is Cloudflare R2, reached through its S3 API. `R2_ENDPOINT` points the same
 * client at another S3-compatible server instead (the local load-test stack, `loadtest/`);
 * it is never set in deployed environments, which derive the endpoint from `R2_ACCOUNT_ID`.
 */
export function r2StorageConfig(env: NodeJS.ProcessEnv = process.env) {
  const {
    R2_ACCOUNT_ID,
    R2_ENDPOINT,
    R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY,
    R2_TASK_MEDIA_BUCKET,
    TASK_MEDIA_CDN_ORIGIN,
    TASK_MEDIA_CDN_SECRET,
  } = env;
  if (
    !(R2_ACCOUNT_ID || R2_ENDPOINT) ||
    !R2_ACCESS_KEY_ID ||
    !R2_SECRET_ACCESS_KEY ||
    !R2_TASK_MEDIA_BUCKET
  )
    return null;
  return {
    bucket: R2_TASK_MEDIA_BUCKET,
    cdn:
      TASK_MEDIA_CDN_ORIGIN && TASK_MEDIA_CDN_SECRET
        ? { origin: TASK_MEDIA_CDN_ORIGIN, secret: TASK_MEDIA_CDN_SECRET }
        : null,
    client: new S3Client({
      region: 'auto',
      endpoint: R2_ENDPOINT || `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      // Local S3 servers have no per-bucket hostnames; R2 works either way.
      forcePathStyle: Boolean(R2_ENDPOINT),
      credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
      requestChecksumCalculation: 'WHEN_REQUIRED',
    }),
  };
}
