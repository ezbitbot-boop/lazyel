import { readFileSync } from 'node:fs';

// Options for the nightly order export to object storage.
export function exportOptions(config) {
  const storage = JSON.parse(readFileSync(new URL('../config/storage.json', import.meta.url), 'utf8'));
  return {
    bucket: storage.bucket,
    region: storage.region,
    prefix: storage.prefix,
    credentials: { accessKeyId: config.storageAccessKeyId, secretAccessKey: config.storageSecretAccessKey },
  };
}
