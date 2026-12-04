// Local process protocol for the Laravel crawler. No listener, shell interpolation or URL endpoint.
import { createInterface } from 'node:readline';
import { discover } from './discovery.mjs';
import { auditPage } from './page.mjs';
import { auditSite, failedTransport } from './site.mjs';
const operations = {
  discover: ({ root, homeOnly }) => discover(root, undefined, { homeOnly }),
  page: auditPage,
  site: auditSite,
  failedTransport: ({ root }) => failedTransport(root),
};
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  try {
    const { op, input } = JSON.parse(line);
    if (!Object.hasOwn(operations, op)) throw Error('Unknown audit operation');
    const data = await operations[op](input);
    process.stdout.write(JSON.stringify({ data }) + '\n');
  } catch (e) {
    process.stdout.write(JSON.stringify({ error: String(e.message).slice(0, 300) }) + '\n');
  }
}
