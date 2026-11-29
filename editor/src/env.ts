import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import type { AuthConfig } from './auth.ts';
import type { UploadConfig } from './direct-upload.ts';
import type { LookupEnv } from './lookup.ts';

export interface Env extends AuthConfig, UploadConfig, LookupEnv {
  DB: D1Database;
  MASTERS: R2Bucket;
  DERIVATIVES?: R2Bucket;
  PUBLICATION_TOKEN?: string;
}
