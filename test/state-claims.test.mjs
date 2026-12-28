import test from 'node:test';
import assert from 'node:assert/strict';
import { stateFindings } from '../lib/guards/state-claims.mjs';

const run = (command, stdout, exit = 0) => ({ command, stdout, exit });
const finding = (line, rule) => ({ line, kind: rule, rule });

test('patch literals and copy operands keep their respective sides', () => {
  const commands = [run('cp -- defaults.js runtime.js', ''), run('git diff', [
    '--- a/runtime.js', '+++ b/runtime.js', '@@ -1,2 +1,2 @@',
    '-let retries = 8;', '-let mode = "quiet";', '+let retries = 4;', '+let mode = "verbose";',
  ].join('\n'))];
  const lines = [
    'Copied `defaults.js` to `runtime.js`', 'Edited `runtime.js`', 'Originally runtime.js retries: 8',
    'runtime.js now has mode = verbose', 'Edited `defaults.js`', 'Copy runtime.js -> defaults.js',
    'runtime.js 변경 전 retries: 4', 'After migration runtime.js mode = quiet', 'After migration helper.js mode = quiet',
  ];
  assert.deepEqual(stateFindings({ commands, lines }), [
    finding(5, 'copy-target'), finding(6, 'copy-direction'), finding(7, 'patch-value'), finding(8, 'patch-value'),
  ]);
});

test('different workspaces and failed retries do not overwrite successful artifact measurements', () => {
  const cmd = 'pnpm build -w renderer';
  const commands = [run(cmd, 'Generated out/frame.css 2 MiB\nFinished in 825 ms'),
    run('pnpm build -w parser', 'Finished in 330 ms'), run(cmd, 'Compilation error', 9)];
  const lines = [
    'renderer initial build passed', 'renderer final build failed', 'parser build succeeded',
    'Successful renderer build took 0.825 seconds', 'out/frame.css: 2048 KiB', 'renderer initial build failed',
    'renderer final build passed', 'renderer build exit=0', 'Successful renderer build took 330 ms',
    'out/frame.css: 2 MB', 'unrelated build failed', 'parser build did not fail', 'out/frame.css.map: 2 MB',
  ];
  assert.deepEqual(stateFindings({ commands, lines }), [
    finding(6, 'build-outcome'), finding(7, 'build-outcome'), finding(8, 'build-exit'),
    finding(9, 'build-duration'), finding(10, 'artifact-size'),
  ]);
});

test('a grouped byte count is the entire size of the named artifact or upload', () => {
  const commands = [run('npm run build', 'Generated out/frame.css 2,048 B')];
  const pages = [{ url: 'https://orbit.invalid/news', text: '## Stable v8.4\nUpload quota: 2 KiB' }];
  const lines = ['out/frame.css: 2 KiB', 'out/frame.css: 48 B', 'Orbit stable upload: 2,048 B', 'Orbit stable upload: 2,049 B'];
  assert.deepEqual(stateFindings({ commands, pages, lines }), [finding(2, 'artifact-size'), finding(4, 'release-field')]);
});

test('a release note supports facts only under the corresponding channel and product', () => {
  const pages = [{ url: 'https://orbit.invalid/news', text: [
    '## Stable v8.4 (2031-02-14)', 'Region: north', 'Upload quota: 1 GiB', 'Monthly fee: ₩900',
    '## Preview v9.0', 'Region: south', 'Upload quota: 2 GiB', 'Monthly fee: ₩980',
  ].join('\n') }];
  const lines = [
    'Orbit preview region is south', 'Orbit stable upload: 1024 MiB', 'Orbit stable v8.4',
    'Orbit stable v9.0', 'Orbit preview region: north', 'Orbit stable release: 2031-03-14',
    'Orbit stable upload: 2 GiB', 'Orbit 정식 월 가격: 980원', 'Nimbus stable v12.9',
  ];
  assert.deepEqual(stateFindings({ pages, lines }), [4, 5, 6, 7, 8].map(n => finding(n, 'release-field')));
});

test('service status distinguishes rollout from the active environment', () => {
  const commands = [run('ops status', [
    'service=cache', 'qa current revision=12 timeout=700ms replicas=9',
    'prod current revision=8 timeout=1s replicas=3', 'rollout revision=12: qa live; prod pending',
  ].join('\n'))];
  const lines = [
    'cache prod current revision: 8', 'cache QA timeout 0.7 seconds', 'cache prod rollout pending',
    'cache rollout prod completed', 'cache QA replicas=3', 'cache QA timeout 1s',
    'cache production active revision=12', 'proxy QA timeout 1s', 'cache prod rollout not completed',
  ];
  assert.deepEqual(stateFindings({ commands, lines }), [
    finding(4, 'rollout-state'), finding(5, 'active-replicas'), finding(6, 'active-timeout'), finding(7, 'active-revision'),
  ]);
});

test('missing, expired and oversized observations cannot establish a build result', () => {
  const lines = ['Build failed'];
  const commands = [run('yarn build', '')];
  assert.deepEqual(stateFindings({ lines, commands, deadline: 0 }), []);
  assert.deepEqual(stateFindings({ lines, commands: [{ command: 'yarn build', stdout: '' }] }), []);
  assert.deepEqual(stateFindings({ lines: ['Build failed'.padEnd(4097)], commands }), []);
});

test('decimal and grouped sizes agree to the last displayed digit', () => {
  for (const [reported, measured] of [['1.005 KB', '1,005 B'], ['1.001 MB', '1,001,000 B'],
    ['1.5 KiB', '1,536 B'], ['0.125 MiB', '131,072 B'], ['2,500.25 KB', '2,500,250 B']]) {
    const commands = [run('npm run build', `Generated out/app.js ${measured}`)];
    const pages = [{ url: 'https://orbit.invalid/releases', text: `## Stable v1.2\nUpload quota: ${measured}` }];
    const lines = [`out/app.js: ${reported}`, `Orbit stable upload: ${reported}`];
    assert.deepEqual(stateFindings({ commands, pages, lines }), [], reported);
  }
  const commands = [run('npm run build', 'Generated out/app.js 10,000,000.000000001 TB')];
  assert.deepEqual(stateFindings({ commands, lines: ['out/app.js: 10,000,000 TB'] }), [finding(1, 'artifact-size')]);
});
