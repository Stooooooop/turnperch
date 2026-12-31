'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { zstdCompressSync } = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { scan } = require('../src/sources.cjs');
const { Board } = require('../src/monitor.cjs');

const minute = 60_000;
const iso = ms => new Date(ms).toISOString();
const lines = (...records) => records.map(JSON.stringify).join('\n') + '\n';
const meta = (id, cwd, source = 'cli') => ({ type: 'session_meta', payload: { id, cwd, source } });
function event(time, type, turn_id = 'one', extra = {}) {
  return { timestamp: iso(time), type: 'event_msg', payload: { type, turn_id, ...extra } };
}

// Never let the scanner or a child process fall back to a real agent home.
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turnperch test '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const now = Date.now();
  const codex = path.join(dir, '.codex');
  const claude = path.join(dir, '.claude');
  const settings = path.join(dir, 'state');
  const state = path.join(settings, 'state.json');
  const sessions = path.join(codex, 'sessions', '2026', '01', '02');
  const projects = path.join(claude, 'projects', 'sample');
  const repo = path.join(dir, 'Example');
  for (const root of [sessions, projects, repo]) fs.mkdirSync(root, { recursive: true });
  function read(opts) {
    return scan({ now, ...opts, home: dir, codex, claude });
  }
  function cli(args, input = '') {
    const script = path.resolve(__dirname, '../src/monitor.cjs');
    const result = spawnSync(process.execPath, ['--no-warnings', script, ...args], {
      input, encoding: 'utf8', cwd: dir, timeout: 15_000,
      env: { ...process.env,HOME:dir,USERPROFILE:dir, OPENCODE_DB: path.join(dir,'oc.db'), XDG_DATA_HOME: dir, CODEX_HOME: codex, CLAUDE_CONFIG_DIR: claude, TURNPERCH_HOME: settings }
    });
    assert.ifError(result.error);
    return result;
  }
  return { now, codex, state, sessions, projects, repo, read, cli };
}

function claude(time, type, content = [], stop_reason = null, extra = {}) {
  return {
    timestamp: iso(time), type, cwd: 'Example', sessionId: 'claude-1',
    message: { content, stop_reason }, ...extra
  };
}

test('empty folders, unrelated files and missing sessions do not invent activity', t => {
  const { read, sessions, projects } = fixture(t);
  fs.writeFileSync(path.join(sessions, 'ignore.txt'), lines(event(Date.now(), 'task_started')));
  fs.writeFileSync(path.join(projects, 'empty.jsonl'), '');
  assert.deepEqual(read(), { rows: [], warnings: [] });
  fs.rmSync(sessions, { recursive: true });
  assert.deepEqual(read(), { rows: [], warnings: [] });
});

test('Codex appends are consumed only after a full line, then reset on truncation', t => {
  const { now, sessions, repo, read } = fixture(t);
  const file = path.join(sessions, 'rollout.jsonl');
  fs.writeFileSync(file, lines(meta('test-session', repo), event(now - 5000, 'task_started')));
  const first = read().rows[0];
  assert.equal(first.state, 'running');
  assert.equal(first.project, 'Example');
  const end = lines(event(now - 1000, 'task_complete'));
  fs.appendFileSync(file, end.slice(0, -3));
  assert.deepEqual(read(), { rows: [first], warnings: [] });
  fs.appendFileSync(file, end.slice(-3));
  const finished = read().rows[0];
  assert.equal(finished.id, first.id);
  assert.equal(finished.state, 'done');
  assert.equal(finished.at, now - 1000);
  assert.deepEqual(read().rows, [finished]);
  fs.writeFileSync(file, lines(meta('new', 'Other'), event(now, 'turn_aborted')));
  const replacement = read().rows[0];
  assert.notEqual(replacement.id, first.id);
  assert.equal(replacement.project, 'Other');
  assert.equal(replacement.state, 'stopped');
  fs.unlinkSync(file);
  assert.deepEqual(read().rows, []);
});

test('a project name split inside a UTF-8 character survives the next poll', t => {
  const { sessions, now, read } = fixture(t);
  const file = path.join(sessions, 'unicode.jsonl');
  const data = Buffer.from(lines(meta('unicode', 'sample/研发'), event(now, 'turn_started')));
  const split = data.indexOf('研') + 1;
  fs.writeFileSync(file, data.subarray(0, split));
  assert.deepEqual(read(), { rows: [], warnings: [] });
  fs.appendFileSync(file, data.subarray(split));
  assert.equal(read().rows[0].project, '研发');
});

test('zstd snapshots accept a final record without newline and deduplicate a plain copy', t => {
  const { sessions, now, read } = fixture(t);
  const agent = meta('abc', 'demo');
  const zip = path.join(sessions, 'a.jsonl.zst');
  const body = lines(agent, event(now - minute, 'task_started'), event(now, 'task_complete'));
  fs.writeFileSync(zip, zstdCompressSync(Buffer.from(body.trimEnd())));
  assert.equal(read().rows[0].state, 'done');
  fs.writeFileSync(path.join(sessions, 'a.jsonl'), lines(agent, event(now - minute, 'task_started')));
  const result = read();
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].state, 'done');
  assert.deepEqual(result.warnings, []);
});

test('corrupt zstd and invalid JSON lines warn without hiding valid records or exposing text', t => {
  const { sessions, now, read } = fixture(t);
  fs.writeFileSync(path.join(sessions, 'broken.jsonl.zst'), 'bad frame');
  fs.writeFileSync(path.join(sessions, 'ok.jsonl'), 'private-test-marker\n' +
    lines(meta('a', 'demo'), event(now, 'user_message', 'one', { message: 'private-test-marker' })));
  const result = read();
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].state, 'running');
  assert.match(result.warnings.join(' '), /invalid records/i);
  assert.match(result.warnings.join(' '), /unreadable/i);
  assert.doesNotMatch(JSON.stringify(result), /private-test-marker/);
});

test('child agents, Claude sidechains, old and far-future events are excluded', t => {
  const { sessions, projects, now, read } = fixture(t);
  const write = (name, ...events) => fs.writeFileSync(path.join(sessions, name), lines(...events));
  write('worker.jsonl', meta('sub', 'app', { subagent: { thread_spawn: {} } }), event(now, 'turn_started'));
  write('agent-hidden.jsonl', meta('child', 'app'), event(now, 'turn_started'));
  write('future.jsonl', event(now + 5 * minute, 'turn_started'));
  write('old.jsonl', event(now - 25 * 60 * minute, 'turn_started'));
  fs.mkdirSync(path.join(projects, 'subagents'));
  fs.writeFileSync(path.join(projects, 'subagents', 'child.jsonl'), lines(claude(now, 'user')));
  fs.writeFileSync(path.join(projects, 'side.jsonl'), lines(claude(now, 'user', [], null, { isSidechain: true })));
  assert.deepEqual(read(), { rows: [], warnings: [] });
  assert.equal(read({ hours: 48 }).rows.length, 1);
});

test('quiet threshold changes only active sessions, with no fabricated completion', t => {
  const { sessions, now, read } = fixture(t);
  const file = path.join(sessions, 'a.jsonl');
  fs.writeFileSync(file, lines(meta('x', 'app'), event(now - 15 * minute, 'turn_started')));
  assert.equal(read({ quiet: 15 }).rows[0].state, 'running');
  assert.equal(read({ quiet: 14 }).rows[0].state, 'quiet');
  fs.appendFileSync(file, lines(event(now - 12 * minute, 'exec_approval_request')));
  assert.equal(read({ quiet: 1 }).rows[0].state, 'waiting');
  fs.appendFileSync(file, lines(event(now - 10 * minute, 'turn_failed')));
  assert.equal(read({ quiet: 1 }).rows[0].state, 'stopped');
});

test('Claude tool calls need a matching result, and an API error is not completion', t => {
  const { projects, now, read } = fixture(t);
  const file = path.join(projects, 'a.jsonl');
  let when = now - 10_000;
  const send = (...args) => {
    fs.appendFileSync(file, lines(claude(++when, ...args)));
    const row = read().rows[0];
    assert.equal(row.agent, 'Claude Code');
    return row.state;
  };
  assert.equal(send('user', 'synthetic request'), 'running');
  assert.equal(send('assistant', [{ type: 'tool_use', id: 't1', name: 'AskUserQuestion' }], 'tool_use'), 'waiting');
  assert.equal(send('user', [{ type: 'tool_result', tool_use_id: 'other' }]), 'waiting');
  assert.equal(send('user', [{ type: 'tool_result', tool_use_id: 't1' }]), 'running');
  assert.equal(send('assistant', [], 'end_turn'), 'done');
  assert.equal(send('user'), 'running');
  assert.equal(send('assistant', [], 'end_turn', { isApiErrorMessage: true }), 'stopped');
});

test('project grouping uses paths across agents, preserving same-name projects and hiding paths in UI data', t => {
  const { sessions, projects, now, repo, read } = fixture(t);
  const second = path.join(path.dirname(repo), 'nested', 'Example');
  fs.writeFileSync(path.join(sessions, 'a.jsonl'), lines(meta('id-a', repo), event(now, 'task_started')));
  fs.writeFileSync(path.join(sessions, 'b.jsonl'), lines(meta('id-b', second), event(now, 'task_started')));
  fs.writeFileSync(path.join(projects, 'a.jsonl'), lines(claude(now, 'user', [], null, { cwd: repo })));
  const report = new Board().render(read(), now);
  assert.equal(report.rows.length, 3);
  assert.equal(report.totalProjects, 2);
  assert.equal(report.projects, 2);
  assert.ok(report.rows.every(r => /^Example · [a-f0-9]{6}$/.test(r.project) && !('cwd' in r)));
  assert.equal(new Set(report.rows.map(r => r.project)).size, 2);
  assert.equal(report.rows.filter(r => r.canOpen).length, 2);
});

test('drive-letter paths are grouped independently of case and slash direction', t => {
  const { sessions, now, read } = fixture(t);
  for (const [id, cwd] of [['a', 'C:\\demo\\Engine'], ['b', 'c:/DEMO/engine'], ['c', 'D:/demo/Engine']]) {
    fs.writeFileSync(path.join(sessions, id + '.jsonl'), lines(meta(id, cwd), event(now, 'task_started')));
  }
  assert.equal(new Set(read().rows.map(r => r.group)).size, 2);
});

function workCatalog(codex, now) {
  const root = path.join(codex, 'sqlite');
  fs.mkdirSync(root);
  const file = path.join(root, 'codex.db');
  const db = new DatabaseSync(file);
  try {
    db.exec(`CREATE TABLE local_thread_catalog (
      thread_id TEXT, project_id TEXT, display_title TEXT, source_recency_at REAL,
      chatgpt_async_status INTEGER, conversation_origin TEXT, missing_candidate INTEGER
    )`);
    const insert = db.prepare('INSERT INTO local_thread_catalog VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const [id, origin, missing, age] of [
      ['one', 'tpp', 0, minute], ['old', 'tpp', 0, 25 * 60 * minute],
      ['missing', 'tpp', 1, 0], ['other', 'cli', 0, 0], ['future', 'tpp', 0, -3 * minute]
    ]) insert.run(id, 'demo', 'Synthetic task', (now - age) / 1000, 3, origin, missing);
  } finally {
    db.close();
  }

  const sidebar = new DatabaseSync(path.join(codex, '.codex-global-state.sqlite'));
  try {
    sidebar.exec('CREATE TABLE settings (key TEXT, value TEXT)');
    sidebar.prepare('INSERT INTO settings VALUES (?, ?)').run('chatgpt-sidebar-state-v2',
      JSON.stringify({ account: { projects: [{ id: 'demo', name: 'Example Work' }] } }));
  } finally {
    sidebar.close();
  }
  return status => {
    const writer = new DatabaseSync(file);
    try {
      writer.prepare("UPDATE local_thread_catalog SET chatgpt_async_status = ? WHERE thread_id = 'one'").run(status);
    } finally {
      writer.close();
    }
  };
}

test('Work status 3 to NULL is unread after observed activity, even across a restart', t => {
  const { read, codex, state, now } = fixture(t);
  const change = workCatalog(codex, now);
  assert.deepEqual(read({ includeWork: false }), { rows: [], warnings: [] });
  const poll = board => board.render(read(), now);
  const board = new Board(state);
  const initial = poll(board);
  assert.equal(initial.rows.length, 1);
  assert.equal(initial.rows[0].state, 'running');
  assert.equal(initial.rows[0].project, 'Example Work');
  assert.equal(initial.rows[0].label, 'Synthetic task');
  change(null);
  assert.equal(poll(new Board()).rows[0].state, 'recent');
  const completed = poll(board);
  assert.equal(completed.rows[0].state, 'unread');
  assert.deepEqual(completed.alerts.map(({state,project})=>({state,project})), [{ state: 'unread', project: 'Example Work' }]);
  assert.equal(poll(board).alerts.length, 0);
  const restarted = new Board(state);
  assert.equal(poll(restarted).rows[0].state, 'unread');
  restarted.action({ action: 'ack', id: completed.rows[0].id });
  assert.equal(poll(restarted).projects, 0);
  assert.equal(poll(new Board(state)).rows[0].seen, true);
  assert.doesNotMatch(fs.readFileSync(state, 'utf8'), /Synthetic task|Example Work/);
  change(4);
  const explicit = poll(new Board());
  assert.equal(explicit.rows[0].state, 'unread');
  assert.deepEqual(explicit.alerts, []);
});

test('unsupported Work catalog is reported without disrupting local sessions', t => {
  const { read, codex, sessions, now } = fixture(t);
  fs.mkdirSync(path.join(codex, 'sqlite'));
  fs.writeFileSync(path.join(codex, 'sqlite', 'codex.db'), 'unsupported catalog');
  fs.writeFileSync(path.join(sessions, 'local.jsonl'), lines(event(now, 'task_complete')));
  const result = read();
  assert.match(result.warnings.join(' '), /Work .*catalog/);
  assert.equal(result.rows[0].state, 'done');
  assert.deepEqual(read({ includeWork: false }).warnings, []);
});

test('only new transitions alert, acknowledgment survives restart and is scoped to one turn', t => {
  const { sessions, now, repo, read, state } = fixture(t);
  const file = path.join(sessions, 'a.jsonl');
  const append = (...records) => fs.appendFileSync(file, lines(...records));
  const poll = board => board.render(read(), now);
  append(meta('a', repo), event(now - 5000, 'task_started'), event(now - 4000, 'task_complete'));
  const first = new Board(state);
  const initial = poll(first);
  assert.equal(initial.rows[0].seen, false);
  assert.deepEqual(initial.alerts, []);
  first.action({ action: 'ack', id: initial.rows[0].id });
  assert.equal(poll(first).projects, 0);
  const board = new Board(state);
  assert.equal(poll(board).rows[0].seen, true);
  append(event(now - 3000, 'task_started', 'two'), event(now - 2000, 'task_complete', 'one'));
  const active = poll(board);
  assert.equal(active.projects, 1);
  assert.equal(active.rows[0].state, 'running');
  assert.equal(active.rows[0].seen, false);
  assert.deepEqual(active.alerts, []);
  append(event(now - 1000, 'task_complete', 'two'));
  const done = poll(board);
  assert.equal(done.rows[0].seen, false);
  assert.deepEqual(done.alerts.map(({state,project})=>({state,project})), [{ state: 'done', project: 'Example' }]);
  assert.deepEqual(poll(board).alerts, []);
});

test('manual projects persist without alerting, validate commands and can be removed', t => {
  const { state } = fixture(t);
  const poll = board => board.render({ rows: [] });
  const first = new Board(state);
  first.action({ action: 'add', project: '  ' });
  assert.deepEqual(poll(first).rows, []);
  first.action({ action: 'add', project: '  Mobile\nClient  ' });
  const row = poll(first).rows[0];
  assert.equal(row.project, 'Mobile Client');
  assert.equal(row.state, 'running');
  assert.equal(row.manual, true);
  const board = new Board(state);
  const id = row.id;
  board.action({ action: 'set', id, state: 'invalid' });
  assert.equal(poll(board).rows[0].state, 'running');
  for (const state of ['waiting', 'done', 'running', 'stopped']) {
    board.action({ action: 'set', id, state });
    const result = poll(board);
    assert.equal(result.rows[0].state, state);
    assert.deepEqual(result.alerts, []);
  }
  board.action({ action: 'remove', id });
  assert.equal(poll(board).projects, 0);
  assert.deepEqual(poll(new Board(state)).rows, []);
});

test('CLI validates bounds and rejects unknown options without writing state', t => {
  const { cli, state } = fixture(t);
  for (const args of [['--hours', '0'], ['--hours', '721'], ['--quiet'], ['--quiet', '1.2'],
    ['--quiet', '1441'], ['--unknown']]) {
    const result = cli(args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /needs an integer|Unknown option/);
    assert.equal(result.stdout, '');
  }
  assert.match(cli(['--help']).stdout, /--watch/);
  assert.equal(fs.existsSync(state), false);
});

test('CLI filters by age and quiet threshold, and demo mode ignores actual fixture data', t => {
  const { cli, sessions, state, now } = fixture(t);
  fs.writeFileSync(path.join(sessions, 'session.jsonl'),
    lines(meta('demo-id', 'SyntheticRepo'), event(now - 90 * minute, 'task_started')));
  const snapshot = args => {
    const result = cli(args);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(snapshot(['--hours', '1']).rows, []);
  assert.equal(snapshot(['--hours', '2', '--quiet', '100']).rows[0].state, 'running');
  assert.equal(snapshot(['--quiet', '10', '--no-work']).rows[0].state, 'quiet');
  const demo = snapshot(['--demo']);
  assert.equal(demo.demo, true);
  assert.ok(demo.rows.length > demo.projects);
  assert.ok(demo.rows.every(r => r.project !== 'SyntheticRepo'));
  assert.equal(fs.existsSync(state), false);
});

test('CLI watch accepts JSON lines, recovers after a bad command and exits on EOF', t => {
  const { cli } = fixture(t);
  const watch = input => {
    const result = cli(['--watch', '--no-work'], input);
    assert.equal(result.status, 0, result.stderr);
    return { frames: result.stdout.trim().split('\n').map(x => JSON.parse(x)), stderr: result.stderr };
  };
  const first = watch('bad command\n' + lines({ action: 'add', project: 'Manual project' }));
  assert.match(first.stderr, /Invalid command/);
  assert.deepEqual(first.frames[0].rows, []);
  const row = first.frames.at(-1).rows[0];
  assert.equal(row.project, 'Manual project');
  const second = watch(lines(
    { action: 'set', id: row.id, state: 'done' },
    { action: 'ack', id: row.id },
    { action: 'remove', id: row.id }
  ));
  assert.equal(second.stderr, '');
  assert.equal(second.frames[0].rows[0].state, 'running');
  assert.ok(second.frames.some(frame => frame.rows[0]?.state === 'done' && !frame.rows[0].seen));
  assert.ok(second.frames.some(frame => frame.rows[0]?.seen));
  assert.deepEqual(second.frames.at(-1).rows, []);
  assert.deepEqual(watch('').frames[0].rows, []);
});

test('unreadable state JSON is not overwritten on startup', t => {
  const { cli, state } = fixture(t);
  fs.mkdirSync(path.dirname(state));
  fs.writeFileSync(state, 'invalid state');
  const result = cli(['--watch']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid local state JSON/);
  assert.equal(fs.readFileSync(state, 'utf8'), 'invalid state');
});

function response(time, payload) {
  return { timestamp: iso(time), type: 'response_item', payload };
}

test('Codex async tool receipts are not answers and replies only clear their own question', t => {
  const { now, read, sessions } = fixture(t);
  const file = path.join(sessions, 'questions.jsonl');
  let clock = now - 10000;
  const ask = (call_id, n) => response(++clock, {
    type: 'function_call', name: 'request_user_input_async', call_id,
    arguments: JSON.stringify({ questions: Array(n).fill({ question: 'private prompt' }) })
  });
  const reply = (call, index) => '<send_user_message_question_reply>' +
    JSON.stringify([{ questionItemId: JSON.stringify(['request_user_input_async', call, index]),
      answer: 'private answer' }]) + '</send_user_message_question_reply>';
  const board = new Board();
  function append(...entries) {
    fs.appendFileSync(file, lines(...entries));
    const report = board.render(read(), now);
    assert.doesNotMatch(JSON.stringify(report), /private prompt|private answer/);
    return report;
  }
  append(meta('async', 'One'), event(++clock, 'task_started'));
  const waiting = append(ask('a', 2), ask('b', 1));
  assert.equal(waiting.rows[0].state, 'waiting');
  assert.equal(waiting.alerts.length, 1);
  const receipt = append(response(++clock, { type: 'function_call_output', call_id: 'a' }));
  assert.equal(receipt.rows[0].state, 'waiting');
  assert.equal(receipt.alerts.length, 0);
  const first = append(event(++clock, 'user_message', 'one', {message: reply('a', 0)}));
  assert.equal(first.rows[0].state, 'waiting');
  assert.equal(first.alerts.length, 0);
  const second = append(response(++clock, {type: 'message', role: 'user',
    content: [{type: 'input_text', text: reply('b', 0)}]}));
  assert.equal(second.rows[0].state, 'waiting');
  assert.equal(append(event(++clock, 'user_message', 'one', {message: reply('a', 1)})).rows[0].state, 'running');
  assert.equal(append(event(++clock, 'task_complete')).rows[0].state, 'done');
});

test('stale or malformed requests and late events from other turns cannot mutate current state', t => {
  const { now, read, sessions } = fixture(t);
  const file = path.join(sessions, 'stale.jsonl');
  const append = (...records) => fs.appendFileSync(file, lines(...records));
  append(meta('new', 'Example'), event(now - 5000, 'task_started', 'current'),
    event(now - 9000, 'task_started', 'previous'),
    event(now - 7000, 'exec_approval_request', 'previous'),
    { type: 'event_msg', payload: { type: 'request_user_input', call_id: 'bad' } },
    event(now - 3000, 'request_user_input', 'previous', {call_id: 'stale'}),
    event(now - 2000, 'token_count', 'current'));
  assert.equal(read().rows[0].state, 'running');
  append(event(now - 1000, 'task_complete', 'current'), event(now, 'task_complete', 'previous'));
  assert.equal(read().rows[0].state, 'done');
  assert.equal(read().rows[0].at, now - 1000);
});

test('Claude sidechain events are ignored without hiding an active parent', t => {
  const { projects, now, read } = fixture(t);
  fs.writeFileSync(path.join(projects, 'mixed.jsonl'), lines(claude(now - 3000, 'user'),
    claude(now - 1000, 'assistant', [], 'end_turn', {isSidechain: true})));
  assert.equal(read().rows[0]?.state, 'running');
});

test('session rewrites that grow in place must not reuse cached state from the old session', t => {
  const { sessions, now, read } = fixture(t);
  const file = path.join(sessions, 'replace.jsonl');
  fs.writeFileSync(file, lines(meta('old', 'Old'), event(now - 1000, 'task_started')));
  const original = read().rows[0];
  fs.writeFileSync(file, lines(meta('new', 'New Project With More Letters'), event(now, 'task_complete')));
  const fresh = read().rows[0];
  assert.equal(fresh.project, 'New Project With More Letters');
  assert.equal(fresh.state, 'done');
  assert.notEqual(fresh.id, original.id);
});

test('missing event signals and non-conversational setup records do not imply work', t => {
  const { sessions, now, read } = fixture(t);
  fs.writeFileSync(path.join(sessions, 'setup.jsonl'), lines(meta('setup', 'Example'),
    response(now, { type: 'message', role: 'developer', content: [] })));
  assert.deepEqual(read().rows, []);
});

test('same-name projects have stable, distinct display names without sharing ancestor paths', t => {
  const { sessions, now, read } = fixture(t);
  const poll = () => new Board().render(read()).rows.map(r => r.project).sort();
  for (const [id, cwd] of [['a', '/private-a/API'], ['b', '/private-a/API/'], ['c', '/private-b/API']]) {
    fs.writeFileSync(path.join(sessions, id + '.jsonl'), lines(meta(id, cwd), event(now, 'task_started')));
  }
  const names = poll();
  assert.equal(names.length, 3);
  assert.equal(new Set(names).size, 2);
  assert.ok(names.every(n => n.includes('API') && !n.includes('private')));
  assert.deepEqual(poll(), names);
});

test('Codex keeps unanswered questions ahead of newer work until every answer arrives', t => {
  const { sessions, read, now } = fixture(t);
  const board = new Board();
  const file = path.join(sessions, 'questions.jsonl');
  let when = now - 2000;
  const item = payload => ({ timestamp: iso(++when), type: 'response_item', payload });
  const update = (...records) => {
    fs.appendFileSync(file, lines(...records));
    return board.render(read(), now);
  };
  const reply = index => item({
    type: 'message', role: 'user', content: [{
      type: 'input_text', text: '<send_user_message_question_reply>\n' + JSON.stringify([{
        questionItemId: JSON.stringify(['request_user_input_async', 'ask', index]), answer: 'private fixture'
      }]) + '\n</send_user_message_question_reply>'
    }]
  });
  fs.writeFileSync(path.join(sessions, 'other.jsonl'), lines(meta('other', 'B'), event(now, 'task_started')));
  update(meta('question', 'A'), event(when, 'task_started'));
  const asked = update(item({
    type: 'function_call', name: 'request_user_input_async', call_id: 'ask',
    arguments: JSON.stringify({ questions: [{ title: 'First?' }, { title: 'Second?' }] })
  }), item({ type: 'function_call_output', call_id: 'ask', output: '{"accepted":true}' }));
  assert.deepEqual(asked.rows.map(r => r.state), ['waiting', 'running']);
  assert.deepEqual(asked.alerts.map(({state,project})=>({state,project})), [{ state: 'waiting', project: 'A' }]);
  const partial = update(reply(0), item({ type: 'message', role: 'assistant' }));
  assert.equal(partial.rows[0].state, 'waiting');
  assert.deepEqual(partial.alerts, []);
  assert.doesNotMatch(JSON.stringify(partial), /private fixture|First\?/);
  assert.deepEqual(update(reply(1)).rows.map(r => r.state), ['running', 'running']);
  assert.equal(update(event(++when, 'turn_aborted')).rows[0].state, 'stopped');
});

test('out-of-order or undated records cannot discard another pending request', t => {
  const { sessions, read, now } = fixture(t);
  const file = path.join(sessions, 'approvals.jsonl');
  fs.writeFileSync(file, lines(meta('id1', 'app'), event(now - 100, 'task_started'),
    event(now - 80, 'apply_patch_approval_request', 'one', { call_id: 'tool' }),
    event(now - 90, 'task_complete'), { type: 'event_msg', payload: { type: 'task_started' } },
    { timestamp: iso(now - 50), type: 'response_item', payload: { type: 'function_call_output', call_id: 'other' } }));
  assert.equal(read().rows[0].state, 'waiting');
  fs.appendFileSync(file, lines({ timestamp: iso(now), type: 'response_item',
    payload: { type: 'custom_tool_call_output', call_id: 'tool' } }));
  assert.equal(read().rows[0].state, 'running');
});

test('a larger in-place rewrite replaces the cached session even when the inode is unchanged', t => {
  const { sessions, read, now } = fixture(t);
  const file = path.join(sessions, 'replace.jsonl');
  fs.writeFileSync(file, lines(meta('id1', 'old'), event(now - 100, 'task_started')));
  const previous = read().rows[0];
  fs.writeFileSync(file, lines(meta('id2', 'different_project'), event(now - 80, 'task_started'),
    event(now - 20, 'task_complete')));
  const updated = read();
  assert.deepEqual(updated.warnings, []);
  assert.equal(updated.rows[0].project, 'different_project');
  assert.notEqual(updated.rows[0].id, previous.id);
  assert.equal(updated.rows[0].state, 'done');
});

test('Claude sidechain records do not hide a top-level turn', t => {
  const { projects, read, now } = fixture(t);
  const file = path.join(projects, 'mixed.jsonl');
  fs.writeFileSync(file, lines(claude(now - 2, 'user'),
    claude(now - 1, 'assistant', [], 'end_turn', { isSidechain: true, sessionId: 'child' }),
    claude(now, 'assistant', [], 'end_turn')));
  assert.equal(read().rows[0].state, 'done');
});

test('project counts ignore trailing separators on both host path styles', t => {
  const { sessions, read, now } = fixture(t);
  for (const [i, cwd] of ['/app/project/', '/app/project', 'C:/App', 'c:\\app\\'].entries()) {
    fs.writeFileSync(path.join(sessions, i + '.jsonl'), lines(meta('id' + i, cwd), event(now, 'task_started')));
  }
  const snapshot = new Board().render(read(), now);
  assert.equal(snapshot.rows.length, 4);
  assert.equal(snapshot.projects, 2);
});

test('syntactically valid but corrupt state is rejected without data loss', t => {
  const { cli, state } = fixture(t);
  fs.mkdirSync(path.dirname(state));
  for (const invalid of [{ marks: [], work: {}, manual: [] }, { marks: { id: 42 }, work: {}, manual: [] },
    { marks: {}, work: {}, manual: [null] }, { marks: {}, work: { id: null }, manual: [] }]) {
    const content = JSON.stringify(invalid);
    fs.writeFileSync(state, content);
    const result = cli(['--watch']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Invalid local state/);
    assert.equal(fs.readFileSync(state, 'utf8'), content);
  }
});

test('a new Work turn can need review even when its catalog timestamp stays the same', t => {
  const { read, codex, state, now } = fixture(t);
  const change = workCatalog(codex, now);
  const board = new Board(state);
  const poll = () => board.render(read(), now);
  change(4);
  board.action({ action: 'ack', id: poll().rows[0].id });
  assert.equal(poll().projects, 0);
  change(3);
  assert.equal(poll().rows[0].state, 'running');
  change(4);
  const second = poll();
  assert.equal(second.projects, 1);
  assert.equal(second.rows[0].seen, false);
  assert.equal(second.alerts.length, 1);
  assert.equal(poll().alerts.length, 0);
});
