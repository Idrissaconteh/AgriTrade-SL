// RF-45: no secrets in NEXT_PUBLIC_ / EXPO_PUBLIC_ names, .env is ignored, .env.example holds placeholders only.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const webRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(webRoot, '..', '..');

function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.next' || e.name === '.expo') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js|mjs|json|md|env|example)$/.test(e.name) || e.name.startsWith('.env')) out.push(full);
  }
  return out;
}

describe('secrets stay on the server (RF-45)', () => {
  it('no public env variable name looks like a secret', () => {
    const files = [
      ...walk(path.join(webRoot, 'src')), ...walk(path.join(repoRoot, 'apps', 'mobile', 'src')),
      path.join(webRoot, '.env.example'), path.join(repoRoot, 'apps', 'mobile', '.env'),
    ].filter((f) => fs.existsSync(f));
    const bad: string[] = [];
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      for (const m of text.matchAll(/\b(NEXT_PUBLIC|EXPO_PUBLIC)_[A-Z0-9_]*(SECRET|KEY|TOKEN|PASSWORD|PEPPER|SALT)[A-Z0-9_]*/g)) bad.push(`${path.relative(repoRoot, f)}: ${m[0]}`);
    }
    expect(bad).toEqual([]);
  });

  it('.env is git-ignored and .env.example has empty placeholders', () => {
    const ignore = fs.readFileSync(path.join(webRoot, '.gitignore'), 'utf8');
    expect(ignore).toMatch(/^\.env\*?$/m);
    const example = fs.readFileSync(path.join(webRoot, '.env.example'), 'utf8').split('\n').filter((l) => l.trim());
    expect(example.length).toBeGreaterThan(5);
    for (const line of example) expect(line).toMatch(/^[A-Z0-9_]+=$/);
  });
});
