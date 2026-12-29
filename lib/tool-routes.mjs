// Host tool names and the policy each enters. hooks.json is a static host artifact;
// doctor and the manifest test keep it in sync without a runtime build step.
const ROUTES = Object.freeze({
  run_command: 'command',
  view_file: 'read',
  read_file: 'read',
  grep_search: 'search',
  write_file: 'write',
  edit_file: 'write',
  write_to_file: 'write',
  replace_file_content: 'write',
  multi_replace_file_content: 'multiWrite',
  invoke_subagent: 'delegate',
  swarm: 'delegate',
  run_workflow: 'delegate',
  define_subagent: 'delegate',
  manage_subagents: 'delegate',
  schedule: 'schedule',
  manage_task: 'task',
  call_mcp_tool: 'mcp',
});

export const GUARDED_TOOLS = Object.freeze(Object.keys(ROUTES));
// The matcher part for an MCP server set to `"eager": true`, whose tools come as `mcp_<server>_<tool>`.
export const EAGER_MCP = 'mcp_.*';
export const isWriteTool = name => ROUTES[name] === 'write' || ROUTES[name] === 'multiWrite';
export const isReadTool = name => ROUTES[name] === 'read';

export function bindToolGuards(handlers) {
  return Object.freeze(Object.fromEntries(Object.entries(ROUTES).map(([name, route]) => {
    const guard = handlers[route];
    if (typeof guard !== 'function') throw new TypeError(`Missing guard for ${route}`);
    return [name, guard];
  })));
}
