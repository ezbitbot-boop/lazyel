// Input is verified history from distillRecords. Recognize a closed POSIX word grammar;
// never interpret shell, run a check, or copy a history operand into the proposal.
import { sha256 } from './util.mjs';

const RUN_ID = /^\d{8}-\d{6}-[a-f\d]{4}$/;
const MASK = /^(?:redacted|masked|hidden|changeme|undefined|null|your_[a-z0-9_]+|\.{3})$/i;

function words(command) {
  // A word can be bare or entirely quoted; no expansion, escape, quote splicing,
  // shell operators or comments, even inside quotes. Spaces inside quotes are data.
  const token = /'([^']+)'|"([^"]+)"|([^ \t'"]+)/y;
  const out = [];
  let at = 0;
  while (at < command.length) {
    if (command[at] === ' ' || command[at] === '\t') { at++; continue; }
    token.lastIndex = at;
    const match = token.exec(command);
    if (!match) return null;
    const value = match[1] ?? match[2] ?? match[3];
    if (!/^[\p{L}\p{N}._/@:,=+ -]+$/u.test(value) || MASK.test(value)) return null;
    out.push(value);
    at = token.lastIndex;
    if (at < command.length && ![' ','\t'].includes(command[at])) return null;
  }
  return out;
}

function template(commands) {
  const slots = { ABS: new Map(), REL: new Map(), TEXT: new Map() }, names = [], lines = [];
  function bind(kind, value) {
    const map = slots[kind];
    if (!map.has(value)) {
      const name = `LZ_${kind}_${map.size+1}`;
      map.set(value,name);
      names.push({kind,name});
    }
    // A relative operand always starts with ./, including when a fresh input starts with '-'.
    return `"${kind === 'REL' ? './' : ''}$${map.get(value)}"`;
  }
  function pathArg(value) {
    if (!/^[\p{L}\p{N}._/+ -]+$/u.test(value) || value.startsWith('-')) return null;
    const absolute = value.startsWith('/');
    const tail = absolute ? value.slice(1) : value.replace(/^\.\//,'');
    if (tail.split('/').some(p => !p.trim() || p === '.' || p === '..' || MASK.test(p))) return null;
    return bind(absolute ? 'ABS' : 'REL',tail);
  }
  for (const command of commands) {
    const argv = words(command);
    if (!argv) return null;
    const [tool, flag] = argv;
    if (argv.length === 3 && ((tool === 'node' && ['--check','--test'].includes(flag)) ||
                              (tool === 'test' && ['-f','-d','-e'].includes(flag)))) {
      const path = pathArg(argv[2]);
      if (!path) return null;
      lines.push(`${tool} ${flag} ${path}`);
    } else if (argv.length === 5 && tool === 'grep' && flag === '-Fq' && argv[2] === '--') {
      const path = pathArg(argv[4]);
      if (!path) return null;
      // A fixed, quiet search. Supply opaque text on stdin rather than grep's argument list.
      lines.push(`printf '%s\\n' ${bind('TEXT',argv[3])} | grep -Fq -f - ${path}`);
    } else return null;
  }
  const header = ['#!/bin/sh','# Review each step and obtain current permission before manual use.','set -eu'];
  for (const {kind,name} of names) {
    header.push(`: "\${${name}:?supply a fresh ${kind === 'TEXT' ? 'search value' : kind === 'ABS' ? 'absolute path' : 'relative path'}}"`);
    if (kind === 'ABS') header.push(`case "$${name}" in /*) ;; *) exit 2 ;; esac`);
    if (kind === 'REL') header.push(`case "$${name}" in /*) exit 2 ;; esac`);
  }
  return {body:[...header,...lines,''].join('\n'), inputs:names.map(s => s.name).join(', ')};
}

export function makeProposals(records) {
  if (!Array.isArray(records)) return [];
  const runs = new Map();
  for (const record of records) {
    const id = record?.id;
    if (typeof id !== 'string' || !RUN_ID.test(id)) continue;
    const cmds = record.commands;
    const valid = Object.keys(record).length === 2 && Object.hasOwn(record,'id') && Object.hasOwn(record,'commands') &&
      Array.isArray(cmds) && cmds.length >= 1 && cmds.length <= 64 &&
      Array.from(cmds).every(c => typeof c === 'string' && c.length >= 1 && c.length <= 8192);
    const prev = runs.get(id);
    // Never let conflicting copies vote, even if they would generalize to the same template.
    if (!valid || (prev !== undefined && (!prev || cmds.length !== prev.length || cmds.some((c,i) => c !== prev[i])))) runs.set(id,null);
    else if (prev === undefined) runs.set(id,cmds);
  }
  const groups = new Map();
  for (const cmds of runs.values()) {
    const t = cmds && template(cmds);
    if (!t) continue;
    const group = groups.get(t.body);
    if (group) group.count++;
    else groups.set(t.body,{...t,count:1});
  }
  const proposals = [];
  for (const {body,inputs,count} of groups.values()) {
    if (count < 3) continue;
    const digest = sha256(body), path = `scripts/lz-${digest}.sh`;
    const usage = `Review each step and obtain current permission. Export fresh inputs (${inputs}), then manually run: sh ${path}`;
    proposals.push({digest,path,body,usage,count});
  }
  return proposals.sort((a,b) => a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0);
}
