export function parseArgs(argv) {
  return {
    quiet: argv.includes('--quiet'),
    env: process.env.APP_ENV || 'local',
  };
}
