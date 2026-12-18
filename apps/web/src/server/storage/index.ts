// server/storage/index.ts
// StorageProvider: local disk in development, an S3-compatible provider later (Q19).
// File names are random and chosen by the server, never by the client (RF-36).
import fs from 'node:fs/promises';
import path from 'node:path';

export interface StorageProvider {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<{ data: Buffer; contentType: string } | null>;
  delete(key: string): Promise<void>;
}

const SAFE_KEY = /^[A-Za-z0-9_-]{16,80}\.(jpg|png|webp)$/;
export const isSafeKey = (key: string) => SAFE_KEY.test(key);

const EXT_TYPE: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export class LocalDiskStorage implements StorageProvider {
  constructor(private dir: string) {}
  private file(key: string) {
    if (!isSafeKey(key)) throw new Error('Unsafe storage key');
    return path.join(this.dir, key);
  }
  async put(key: string, data: Buffer) {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.file(key), data);
  }
  async get(key: string) {
    if (!isSafeKey(key)) return null;
    try {
      return { data: await fs.readFile(this.file(key)), contentType: EXT_TYPE[key.split('.').pop()!] };
    } catch {
      return null;
    }
  }
  async delete(key: string) {
    await fs.rm(this.file(key), { force: true });
  }
}

let provider: StorageProvider | null = null;
export function getStorage(): StorageProvider {
  provider ??= new LocalDiskStorage(process.env.STORAGE_DIR ?? path.resolve(process.cwd(), '.storage'));
  return provider;
}

/** Tests swap in a temporary folder. */
export function setStorage(p: StorageProvider | null) {
  provider = p;
}
