import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { stat, readFile } from 'node:fs/promises';
export const reportPath = (dir, url) =>
  join(dir, createHash('sha256').update(new URL(url).href).digest('hex') + '.json');
// A report is only reusable for its requested URL, a mobile run, and for 24 hours.
export async function localLab(url, dir, now = Date.now()) {
  if (!dir) return null;
  try {
    const path = reportPath(dir, url);
    if ((await stat(path)).size > 12 * 1024 * 1024) return null;
    const lhr = JSON.parse(await readFile(path, 'utf8'));
    const at = Date.parse(lhr.fetchTime);
    if (
      !Number.isFinite(at) ||
      at > now + 60000 ||
      now - at > 86400e3 ||
      lhr.requestedUrl !== new URL(url).href ||
      lhr.configSettings?.formFactor !== 'mobile' ||
      lhr.runtimeError
    )
      return null;
    return lhr;
  } catch {
    return null;
  }
}
