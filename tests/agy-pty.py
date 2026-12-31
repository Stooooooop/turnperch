"""Run with python3 tests/agy-pty.py [--bundle] on macOS.

Real processes, competing file descriptors, flock, PTYs and /usr/sbin/lsof.
Only the conversation metadata and the command field of our own test helpers
in the injected lsof reader are synthetic. No executable is renamed. This
checks destination() up to the tty, not agy's file conventions, an Apple
Event, or a click. No GUI, agent, MCP or user profile is needed.
"""
import argparse
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import subprocess
import sys
import tempfile
import uuid
from contextlib import contextmanager, ExitStack


HOLDER = """
import fcntl, sys, time
locks = [open(name, 'w+') for name in sys.argv[1:]]
for f in locks:
    fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
print('ready', flush=True)
time.sleep(90)
"""

CHECK = r"""
const {destination,attach}=require('./src/jump.cjs');
const {hash}=require('./src/events.cjs');
const assert=require('node:assert/strict');
const cp=require('node:child_process'), fs=require('node:fs');
const {scenario,records,competitor}=JSON.parse(fs.readFileSync(0,'utf8'));
const helpers=new Set(records.map(r=>r.pid));
const rows=records.map(({thread,lock})=>attach({
  id:hash('Antigravity:'+thread),label:'same title',project:'same project',
  origin:'terminal',agent:'Antigravity'
},{thread,lock}));

function probe(index,expected,changeOwner=false){
  const row=rows[index],{id}=row;
  const calls=[];
  let failure;
  const run=args=>{
    // destination() converts exceptions to "unavailable". Record reader
    // errors separately so a broken probe cannot pass a negative test.
    let raw,partial;
    try{
      raw=cp.execFileSync('/usr/sbin/lsof',['-n','-P','-w','-Fpcfatn',...args],
        {encoding:'utf8',timeout:1200,maxBuffer:65536});
    }catch(e){
      // macOS can return matches AND status 1 for a directory query.
      if(!args.includes('+d') || e.status!==1 || !e.stdout || e.signal || e.code){failure=e;throw e;}
      raw=e.stdout;
      partial=e;
    }
    calls.push([...raw.matchAll(/^p(\d+)$/gm)].map(m=>Number(m[1])));
    if(changeOwner && calls.length===4){
      // Replace only our temporary fixture after resolving the old tty.
      fs.renameSync(records[1].lock,records[0].lock);
    }
    const output=raw.replace(/^p(\d+)\nc[^\n]+$/gm,(line,pid)=>
      helpers.has(Number(pid)) ? 'p'+pid+'\ncagy' : line);
    if(partial)throw Object.assign(partial,{stdout:output});
    return output;
  };
  const result=destination(row,id,run);
  assert.ifError(failure);
  assert.deepEqual(result,expected ? {id,kind:'terminal',tty:records[index].tty}
                                  : {id,kind:'unavailable'});
  return calls;
}
const [a,b]=records;
const unavailable=row=>assert.deepEqual(destination(row,row.id),{id:row.id,kind:'unavailable'});
switch(scenario){
  case 'pair':
  case 'pair-stores':
    rows.forEach(unavailable); // Unmodified production reader rejects Python.
    assert.notEqual(a.tty,b.tty);
    for(const i of [0,1,1,0]){
      const pid=records[i].pid;
      assert.deepEqual(probe(i,true),[[pid],[pid],[pid],[pid],[pid]]);
    }
    break;
  case 'conflict':
    assert.deepEqual(new Set(probe(0,false)[0]),new Set([a.pid,competitor]));
    probe(1,true);
    break;
  case 'replaced':
    assert.deepEqual(probe(0,false,true),[[a.pid],[a.pid],[a.pid],[a.pid],[b.pid]]);
    break;
  case 'shared-tty':
    assert.equal(a.tty,b.tty);
    for(const i of [0,1]){
      const calls=probe(i,false);
      assert.equal(calls.length,4);
      assert.deepEqual(new Set(calls[3]),new Set([a.pid,b.pid]));
    }
    break;
  case 'shared-process':
  case 'shared-process-stores':
    assert.deepEqual(probe(0,false),[[a.pid],[a.pid],[a.pid]]);
    break;
  case 'split':
    assert.deepEqual(probe(0,false),[[a.pid],[a.pid]]);
    break;
  case 'stale':
    assert.ok(fs.existsSync(a.lock));
    unavailable(rows[0]);
    break;
  default:assert.fail(scenario);
}
console.log('PASS',scenario);
"""


@contextmanager
def holder(folder, terminal, stderr=None, extra_folder=None):
    master, slave = terminal
    thread = str(uuid.uuid4())
    lock = folder / (thread + '.lock')
    locks = [str(lock)]
    if extra_folder is not None:
        locks.append(str(extra_folder / (str(uuid.uuid4()) + '.lock')))
    child = subprocess.Popen([sys.executable, '-I', '-B', '-S', '-c', HOLDER, *locks],
                             stdin=slave, stdout=slave, stderr=slave if stderr is None else stderr)
    try:
        if not select.select([master], [], [], 5)[0] or os.read(master, 100).strip() != b'ready':
            raise RuntimeError('PTY helper did not acquire its lock')
        yield dict(thread=thread, lock=str(lock), pid=child.pid, tty=os.ttyname(slave))
    finally:
        child.terminate()
        child.wait(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bundle', action='store_true', help='use the built app resources and Node')
    args = parser.parse_args()
    if sys.platform != 'darwin':
        sys.exit('macOS required for /usr/sbin/lsof and /dev/ttys*')
    root = Path(__file__).resolve().parents[1]
    if args.bundle:
        root = root / 'dist/TurnPerch.app/Contents/Resources'
    node = str(root / 'node') if args.bundle else 'node'

    def check(scenario, *records):
        data = dict(scenario=scenario, records=records, competitor=os.getpid())
        subprocess.run([node, '--no-warnings', '-e', CHECK], cwd=root, text=True,
                       input=json.dumps(data), timeout=25, check=True)

    with tempfile.TemporaryDirectory(prefix='tp agy ') as tmp, ExitStack() as cleanup:
        fixture = Path(tmp).resolve()
        folder = fixture / 'antigravity' / 'presence'
        cli = fixture / 'antigravity-cli' / 'presence'
        folder.mkdir(parents=True)
        left = pty.openpty()
        right = pty.openpty()
        for fd in (*left, *right):
            cleanup.callback(os.close, fd)
        with holder(folder, left) as a, holder(folder, right) as b:
            check('pair', a, b)
            for record in (a, b):
                with open(record['lock'], 'r+') as writer:
                    try:
                        fcntl.flock(writer, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    except BlockingIOError:
                        if record is a:
                            check('conflict', a, b)
                    else:
                        raise AssertionError('Helper has no exclusive lock')
            check('replaced', a, b)
        check('stale', a)
        with holder(folder, left, stderr=right[1]) as split:
            check('split', split)
        with holder(folder, left) as a, holder(folder, left) as b:
            check('shared-tty', a, b)
        with holder(folder, left, extra_folder=folder) as shared:
            check('shared-process', shared)
        cli.mkdir(parents=True)
        with holder(cli, right, extra_folder=folder) as shared:
            check('shared-process-stores', shared)
        with holder(folder, left) as a, holder(cli, right) as b:
            check('pair-stores', a, b)


if __name__ == '__main__':
    main()
