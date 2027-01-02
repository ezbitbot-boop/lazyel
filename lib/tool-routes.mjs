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
// Host tools (agy 1.6.7) that change no file, run nothing here and open no file's text: no guard has anything to say of them, and while
// the mask is off they are let through before the guards are loaded. A name that is not here and has no route is judged by its
// arguments (lib/mcp-call.mjs); a tool missing from this list only costs time.
const QUIET = /^(?:ask_(?:custom_permission|permission|question)|finish|wait|wait_5_seconds|list_(?:permissions|plugin_accounts|resources|browser_pages|dir)|find_by_name|search_(?:marketplace|web)|command_status|manage_inbox|send_message|read_(?:url_content|browser_page|resource)|generate_image|open_browser_url|click_browser_pixel|capture_browser_\w+|browser_\w+)$/;
export const isQuietTool = name => QUIET.test(name);
export const isOwnTool = name => Object.hasOwn(ROUTES, name);
export const isWriteTool = name => ROUTES[name] === 'write' || ROUTES[name] === 'multiWrite';
export const isReadTool = name => ROUTES[name] === 'read';

export function bindToolGuards(handlers) {
  return Object.freeze(Object.fromEntries(Object.entries(ROUTES).map(([name, route]) => {
    const guard = handlers[route];
    if (typeof guard !== 'function') throw new TypeError(`Missing guard for ${route}`);
    return [name, guard];
  })));
}
// The matcher part for an MCP server set to `"eager": true`, whose tools come as `mcp_<server>_<tool>`.
export const EAGER_MCP = 'mcp_.*';
