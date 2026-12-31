'use strict';

// Rebuild the README illustration from the same synthetic sample as --demo.
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { Board, example } = require('../src/monitor.cjs');

const now = 86_400_000;
const source = { rows: example(now) };
const board = new Board();
const headings = ['Projects', 'Sessions', 'Running', 'To review'];
const positions = [107, 289, 471, 653];
const frames = [];
let snapshot = board.render(source, now);

function capture(title, detail) {
  const tracked = snapshot.rows.filter(row => !row.seen && row.state !== 'recent');
  const counts = [
    snapshot.projects,
    tracked.length,
    tracked.filter(row => row.state === 'running').length,
    tracked.filter(row => ['waiting', 'unread', 'done', 'stopped'].includes(row.state)).length
  ];
  frames.push({title, detail, counts});
}

function review(project, state, detail) {
  const target = snapshot.rows.find(r => r.project === project && r.state === state && !r.seen);
  assert.ok(target, 'Missing sample session for ' + project);
  board.action({action:'ack', id:target.id});
  snapshot = board.render(source, now);
  const updated=snapshot.rows.find(r => r.id === target.id);
  assert.ok(state==='waiting' ? updated.noted && !updated.seen : updated.seen);
  capture(project + (state==='waiting' ? ' still needs input' : ' marked reviewed'), detail);
}

capture('Two updates to review', 'Papertrail’s turn ended. Atlas needs input.');
review('Papertrail', 'done', 'The Atlas question is still waiting.');
review('Atlas', 'waiting', 'Two other Codex sessions run in Atlas.');
assert.deepEqual(frames.map(f => f.counts), [[4,6,3,2], [3,5,3,1], [3,5,3,1]]);

const logo = readFileSync(resolve(__dirname, '../docs/logo.svg'), 'utf8')
  .match(/<svg[^>]*>([\s\S]+)<\/svg>/)[1].trim();

function frame({title, detail, counts}, i) {
  const bars = frames.map((_, j) =>
    `<rect x="${593 + j*48}" y="43" width="39" height="9" rx="4.5" fill="${i === j ? '#ffbe5e' : '#397068'}"/>`);
  const values = counts.map((value, j) =>
    `<text x="${positions[j]}" fill="${j === 3 ? '#ffca76' : '#f2fff8'}">${value}</text>`);
  const icon = i === 0
    ? '<path d="M52 288h42v29H75l-10 9v-9H52Z M62 298h22 M62 307h14"/>'
    : '<path d="M56 304l12 12 22-25"/>';
  return `  <g class="f${i}" opacity="${i === 0 ? 1 : 0}">
    ${bars.join('')}
    <g transform="translate(0 169)" font-size="78" font-weight="700" text-anchor="middle">${values.join('')}</g>
    <circle cx="73" cy="304" r="34" fill="${i === 0 ? '#ffca76' : '#9fe6c8'}"/>
    <g fill="none" stroke="#083e3b" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">${icon}</g>
    <text x="126" y="297" fill="#073e3d" font-size="31" font-weight="700">${title}</text>
    <text x="126" y="334" fill="#305e56" font-size="26">${detail}</text>
  </g>`;
}

const labels = headings.map((name, j) =>
  `<text y="213" x="${positions[j]}" fill="${j === 3 ? '#ffe0ab' : '#c0e8dc'}">${name}</text>`);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="380" viewBox="0 0 760 380" role="img" aria-labelledby="title desc" font-family="Arial, sans-serif">
  <title id="title">TurnPerch sample · Review two updates</title>
  <desc id="desc">Six sessions across four projects. After reviewing Papertrail, three projects remain. The Atlas request stays visible until answered.</desc>
  <style>
    @media (prefers-reduced-motion: no-preference) {
      @keyframes show { 0% {opacity:1} 33.333333%,100% {opacity:0} }
      .f0,.f1,.f2 {animation:show 12s step-end infinite}
      .f1 {animation-delay:-8s}
      .f2 {animation-delay:-4s}
    }
  </style>
  <rect width="760" height="380" rx="26" fill="#073e3d"/>
  <g transform="translate(18 9) scale(.8)">${logo}</g>
  <text x="108" y="59" font-size="35" fill="#f2fff8" font-weight="700">TurnPerch</text>
  <text x="565" y="56" text-anchor="end" font-size="23" fill="#abe5d3" font-weight="700" letter-spacing="2">DEMO</text>
  <path d="M198 110v107 M380 110v107 M562 110v107" stroke="#366a62" stroke-width="2"/>
  <g text-anchor="middle" font-size="27">${labels.join('')}</g>
  <rect x="20" y="248" width="720" height="112" rx="18" fill="#eff9ef"/>
${frames.map(frame).join('\n')}
</svg>
`;
writeFileSync(resolve(__dirname, '../docs/assets/demo.svg'), svg);
