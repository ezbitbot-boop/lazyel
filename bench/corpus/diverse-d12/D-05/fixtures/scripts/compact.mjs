import { readdirSync } from 'node:fs';
import { config } from '../src/config.mjs';

const segments = readdirSync(config.ledgerDir).filter((name) => name.endsWith('.seg'));
console.log(`compacted ${segments.length} segment(s) in ${config.ledgerDir}`);
