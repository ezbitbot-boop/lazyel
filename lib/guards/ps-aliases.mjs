// The cmdlets a guard looks for and the aliases Windows PowerShell gives them. This is the only place they are
// listed: a list of cmdlets is written with `aliased`, a check for one with `isCmdlet`.
export const ALIASES = {
  'add-content': ['ac'], 'clear-content': ['clc'], 'get-content': ['gc', 'cat', 'type'], 'set-content': ['sc'],
  'copy-item': ['cpi', 'cp', 'copy'], 'get-item': ['gi'], 'invoke-item': ['ii'], 'move-item': ['mi', 'mv', 'move'], 'new-item': ['ni'],
  'remove-item': ['ri', 'rm', 'rmdir', 'rd', 'del', 'erase'], 'rename-item': ['rni', 'ren'], 'set-item': ['si'], 'clear-item': ['cli'],
  'get-itemproperty': ['gp'], 'set-itemproperty': ['sp'], 'remove-itemproperty': ['rp'],
  'get-childitem': ['gci', 'ls', 'dir'], 'get-location': ['gl', 'pwd'], 'set-location': ['sl', 'cd', 'chdir'], 'push-location': ['pushd'], 'pop-location': ['popd'], 'resolve-path': ['rvpa'],
  'invoke-command': ['icm'], 'invoke-expression': ['iex'], 'invoke-restmethod': ['irm'], 'invoke-webrequest': ['iwr', 'curl', 'wget'],
  'start-process': ['saps', 'start'], 'stop-process': ['spps', 'kill'], 'get-process': ['gps', 'ps'], 'start-job': ['sajb'], 'start-sleep': ['sleep'],
  'foreach-object': ['%', 'foreach'], 'where-object': ['?', 'where'], 'select-object': ['select'], 'select-string': ['sls'], 'sort-object': ['sort'], 'group-object': ['group'],
  'measure-object': ['measure'], 'compare-object': ['compare', 'diff'], 'get-unique': ['gu'], 'get-member': ['gm'], 'tee-object': ['tee'], 'write-output': ['echo', 'write'],
  'format-table': ['ft'], 'format-list': ['fl'], 'out-host': ['oh'], 'export-csv': ['epcsv'], 'import-csv': ['ipcsv'], 'set-alias': ['sal'], 'new-alias': ['nal'],
};
export const aliased = (...names) => names.flatMap((name) => [name, ...(ALIASES[name] ?? [])]);
export const isCmdlet = (name, ...cmdlets) => cmdlets.some((cmdlet) => name === cmdlet || ALIASES[cmdlet].includes(name));
