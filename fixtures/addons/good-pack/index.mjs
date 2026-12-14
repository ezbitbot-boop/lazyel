// The registry must never import add-on code. If it did, this file would leave a marker behind.
import { writeFileSync } from 'node:fs';

writeFileSync(new URL('./IMPORTED', import.meta.url), 'an add-on module was executed\n');
