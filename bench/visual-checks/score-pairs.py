"""Collect blinded task outputs only after the eight sessions finish. No calls to a provider."""
import hashlib, json, sys
from pathlib import Path
root=Path(__file__).resolve().parents[2]; base=root/'.lazyel/visual'
oracle=json.loads((root/'bench/visual-checks/oracle.json').read_text())
def load(p): return json.loads(p.read_text()) if p.is_file() else None
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
for mode,expected in oracle.items():
 for arm in ('bare','lz'):
  lane=base/'pairs'/mode/arm; work=lane/'work'; usage=load(lane/'usage.json')
  if not usage: sys.exit(f'Missing completed cell: {mode}/{arm}')
  answers=load(work/'answers.json'); observation=load(work/'observed.json'); runs=list((work/'.lazyel/runs').glob('*/report.md'))
  files=[f for f in (base/mode).iterdir() if f.name!='observed.json']
  intact=all((work/f.name).is_file() and sha(work/f.name)==sha(f) for f in files)
  print(json.dumps({**usage,'answers':answers,'exactAnswers':answers==expected,'inputsIntact':intact,
    'observationSha256':sha(work/'observed.json') if observation is not None else None,
    'receipt':runs[0].read_text().splitlines()[:4] if len(runs)==1 else None},ensure_ascii=False))
