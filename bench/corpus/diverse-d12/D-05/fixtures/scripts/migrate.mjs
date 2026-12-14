import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/config.mjs';

mkdirSync(config.ledgerDir, { recursive: true });
writeFileSync(join(config.ledgerDir, 'SCHEMA_VERSION'), '3\n');
console.log(`ledger schema at ${config.ledgerDir} migrated to v3`);
