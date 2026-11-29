import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { describe, expect, it } from 'vitest';
import { r2StorageConfig } from './r2';

const credentials = {
  R2_ACCESS_KEY_ID: 'key',
  R2_SECRET_ACCESS_KEY: 'secret',
  R2_TASK_MEDIA_BUCKET: 'media',
};

async function signedUrl(env: NodeJS.ProcessEnv): Promise<URL> {
  const storage = r2StorageConfig(env);
  if (!storage) throw new Error('storage not configured');
  const url = await getSignedUrl(
    storage.client,
    new GetObjectCommand({ Bucket: storage.bucket, Key: 'task-media/x' }),
  );
  return new URL(url);
}

describe('r2StorageConfig', () => {
  it('signs URLs for the R2 account endpoint by default', async () => {
    const url = await signedUrl({ ...credentials, R2_ACCOUNT_ID: 'acct' });
    expect(url.origin).toBe('https://media.acct.r2.cloudflarestorage.com');
    expect(url.pathname).toBe('/task-media/x');
  });

  it('uses R2_ENDPOINT with path-style URLs for a local S3 server', async () => {
    const url = await signedUrl({ ...credentials, R2_ENDPOINT: 'http://localhost:3900' });
    expect(url.origin).toBe('http://localhost:3900');
    expect(url.pathname).toBe('/media/task-media/x');
  });

  it('treats an empty R2_ENDPOINT as unset', async () => {
    const url = await signedUrl({ ...credentials, R2_ACCOUNT_ID: 'acct', R2_ENDPOINT: '' });
    expect(url.origin).toBe('https://media.acct.r2.cloudflarestorage.com');
  });

  it('is disabled without an account id or endpoint, or without credentials', () => {
    expect(r2StorageConfig(credentials)).toBeNull();
    expect(r2StorageConfig({ R2_ENDPOINT: 'http://localhost:3900' })).toBeNull();
  });
});
