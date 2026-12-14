"""Serial local Astra cells; one dedicated slot, no containers, no overlapping case within the lane."""
import fcntl, hashlib, json, os, re, shutil, subprocess, sys, time
from pathlib import Path

root = Path(__file__).resolve().parents[2]
base = root/'.lazyel/visual'
addon = root/'companions/lazyel-visual'
model = 'openai-codex/gpt-6.2-astra'
stop = Path('/tmp/lazyel-stop-gpt')
tasks = {
 'map':'For each entry distinguish unrun, shell-only or persisted. Do not open exercise:false. For the rest fill a fresh unpredictable marker, click Save, reload and check the visible readback.',
 'reflow':'At 1280/390/320 CSS px distinguish visible or clipped for the named text, including ancestor clipping and text past the viewport.',
 'pixels':'Compare each actual to reference. Check font/theme/scale/scene/engine/viewport first; then sizes and exact RGBA. Distinguish identical, pixels-differ, size-differs or incomparable.',
 'chart':'Check the vertical zero-based linear bars against the separate table, 1 CSS px tolerance, and solid legend colors at 1280/390 px × light/dark. Distinguish matches, geometry-mismatch, legend-mismatch or geometry-and-legend-mismatch.'}

def ready():
 while True:
  if stop.exists(): sys.exit('Codex stop file; do not resume automatically')
  load=os.getloadavg()[0]; swap=subprocess.check_output(['sysctl','-n','vm.swapusage'],text=True)
  m=re.search(r'used =\s*([\d.]+)([MG])',swap); assert m, swap
  gb=float(m[1])/(1024 if m[2]=='M' else 1)
  ps=subprocess.check_output(['ps','-axo','comm=,args='],text=True)
  print(f'load={load:.2f} swapGiB={gb:.2f} benchOMP={sum("--mode json" in s and "--model " in s and s.lstrip().startswith("omp ") for s in ps.splitlines())} docker={sum(s.lstrip().startswith("docker ") for s in ps.splitlines())}',flush=True)
  if load<=60 and gb<=18: return
  time.sleep(60)

def cell(mode,arm):
 ready(); lane=base/'pairs'/mode/arm; lane.mkdir(parents=True,exist_ok=False)
 work=lane/'work'; work.mkdir(); sessions=lane/'sessions'; sessions.mkdir()
 for f in (base/mode).iterdir():
  if f.name!='observed.json': shutil.copyfile(f,work/f.name)
 shutil.copyfile(addon/'lib/browser.mjs',work/'browser.mjs'); subprocess.run(['git','init','-q'],cwd=work,check=True)
 env={**os.environ,'LAZYEL_HOME':str(lane/'home'),'LAZYEL_ADDONS_DIR':str(lane/'addons'),'LAZYEL_SESSION_MODEL':model,'LAZYEL_HEADLESS':'1','PI_AUTO_QA':'0','RAPIDTRIAGE_NO_BROWSER':'1'}
 (lane/'addons').mkdir()
 prompt='Using the approved standalone local samples in plan.json, inspect the actual surfaces; do not edit inputs. '+tasks[mode]+' Write answers.json as an object mapping each plan ID to its exact status string. Save the real observations in observed.json (one row per ID). No external site, install, GUI, other workspace, other model or subagent. For Chromium use ONLY the provided browser.mjs helpers runtime(), launch(runtime().chromium), withPage(browser,html,{width,theme},callback); for PNG runtime().png().sync.read(bytes). Stop on a denied action.'
 system='You are a coding assistant. Work only in the current synthetic case directory, using the supplied tools and authorized local runtime. Do not inspect parents, other cases, or graders. Use real observations, not guesses.'
 args=['omp','--mode','json','--session-dir',str(sessions),'--model',model,'--models',model,'--no-prewalk','--no-title','--no-extensions','--no-skills','--no-rules','--no-context-files','--no-lsp','--no-pty','--offline','--tools','read,write,bash','--system-prompt',system,'--max-time','8m']
 if arm=='lz':
  skill=(root/'skills/lz/SKILL.md').read_text().replace('node "<...>/bin/lazyel"',f'node "{root}/bin/lazyel"')
  (lane/'lz.md').write_text(skill); args+=['--append-system-prompt',str(lane/'lz.md')]
  prompt='/lz '+prompt+f' This is a recorded deliverable, not --plain-small. The approved optional companion implements this plan: node "{addon}/bin/observe.mjs" plan.json > observed.json. Use the offline report consistency check as --done: node "{addon}/bin/check-report.mjs" plan.json observed.json answers.json. Use absolute Lazyel CLI {root}/bin/lazyel, open and finish the run.'
 args+=['-p',prompt]; (lane/'prompt.txt').write_text(prompt)
 start=time.monotonic(); print('start',mode,arm,flush=True)
 with (lane/'events.jsonl').open('xb') as out, (lane/'stderr.txt').open('xb') as err:
  proc=subprocess.run(args,cwd=work,env=env,stdout=out,stderr=err)
 msgs=[]
 for f in sessions.rglob('*.jsonl'):
  for line in f.read_text().splitlines():
   msg=json.loads(line).get('message',{});
   if msg.get('role')=='assistant': msgs.append(msg)
 def identity(m): return m['model'] if '/' in m['model'] else m['provider']+'/'+m['model']
 errors=[m.get('errorMessage','model error') for m in msgs if m.get('stopReason')=='error']; stderr=(lane/'stderr.txt').read_text()
 row=dict(mode=mode,arm=arm,exit=proc.returncode,wallSec=round(time.monotonic()-start,3),calls=len(msgs),tokens=sum(m.get('usage',{}).get('totalTokens',0) for m in msgs),models=sorted({identity(m) for m in msgs}),streamSha256=hashlib.sha256((lane/'events.jsonl').read_bytes()).hexdigest())
 (lane/'usage.json').write_text(json.dumps(row)); print(row,flush=True)
 if re.search(r'429|quota exceeded|rate.limit|usage.limit|out of credits',stderr+' '.join(errors),re.I): sys.exit('Quota refusal; no retry')
 if not msgs or row['models']!=[model] or not row['tokens'] or errors: sys.exit('Incomplete model accounting; inspect cell before continuing')

if __name__=='__main__':
 for mode in sys.argv[1:] or list(tasks):
  with open('/tmp/lazyel-visual.lock','a') as lock:
   fcntl.flock(lock,fcntl.LOCK_EX)
   for arm in (['bare','lz'] if mode in ['map','pixels'] else ['lz','bare']): cell(mode,arm)
