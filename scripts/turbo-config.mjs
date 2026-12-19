import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * `turbo.json`, which carries `//` comments on their own lines.
 *
 * @returns {Record<string, any>} The parsed configuration.
 */
export function turboConfig() {
    const text = readFileSync(path.join(ROOT, 'turbo.json'), 'utf8');
    return JSON.parse(text.replaceAll(/^\s*\/\/.*$/gm, ''));
}
