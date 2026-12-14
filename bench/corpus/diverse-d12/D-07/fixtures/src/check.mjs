import { loadConfig, projectRoot } from './loadConfig.mjs';
import { validateConfig } from './schema.mjs';

const cfg = loadConfig();
const errors = validateConfig(cfg, projectRoot);
console.log(JSON.stringify(cfg, null, 2));
if (errors.length > 0) {
  console.error(`invalid config:\n- ${errors.join('\n- ')}`);
  process.exit(1);
}
console.log('config OK');
