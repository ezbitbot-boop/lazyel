#!/usr/bin/env node
// Started by a hook, with nobody to tell: reads a project once so that the pictures the hooks take are quick, and
// clears away old ones. Writes only below the Lazyel home.
import { clearOld, warm } from '../lib/undo.mjs';
import { lazyelHome } from '../lib/util.mjs';

const roots = process.argv.slice(2);
try { if (roots[0] === '--clear') clearOld(lazyelHome()); else warm(roots, { home: lazyelHome() }); } catch { process.exitCode = 1; }
