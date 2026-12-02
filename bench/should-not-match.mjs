#!/usr/bin/env node
// 误收测试：拿一批「肯定不该算」的论文，看判据会不会认错。
//
// Usage:
//   node bench/should-not-match.mjs --pack cof-h2o2 --works <题录 CSV>
//
// 判据说「算」的时候，我们只验证过它没把已知的漏掉；反过来那一半从来没测过——
// 「它会不会把不相干的认成算」。这个脚本补的就是那一半。
//
// 两种用法：
//   1. 异领域整批（例如拿 COF 判据去判图像去模糊论文），期望 0 误收
//   2. 同领域但明确不该算的（负例），期望 0 误收
//
// 输出同时给出「是被哪一条挡住的」，因为「全部因为没沾边而被挡」和
// 「有一篇勉强沾边但被细分条件挡住」是两件强度不同的事。

import fs from 'node:fs';
import path from 'node:path';

import { decide, evaluate, workText } from './lib/criteria.mjs';
import { worksFromCsv, readDraft, ROOT } from './lib/io.mjs';

const argv = process.argv.slice(2);
const argValue = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : '';
};

const packId = argValue('--pack');
const worksPath = argValue('--works');
if (!packId || !worksPath) {
  console.error('用法：node bench/should-not-match.mjs --pack <id> --works <题录 CSV>');
  process.exit(1);
}

const packDir = path.join(ROOT, 'packs', packId);
const draft = readDraft(packDir, argValue('--draft'));
if (!draft) {
  console.error(`packs/${packId} 里没有 draft，先跑一次 start`);
  process.exit(1);
}

const criteria = draft.data.criteria ?? [];
const required = criteria.filter((c) => c.required);
const works = worksFromCsv(path.resolve(worksPath));

const tally = { 算: 0, 疑似: 0, 不算: 0 };
const wrong = [];
const blocked = { 全不满足: 0, 缺一条: 0, 未归属: 0 };

for (const w of works.values()) {
  if (!w.abstract) continue;
  const d = decide(criteria, workText(w), { title: w.title, abstract: w.abstract });
  tally[d.verdict]++;
  if (d.verdict === '不算') {
    const req = evaluate(required, workText(w), { title: w.title, abstract: w.abstract });
    const met = req.filter((r) => r.matched).length;
    if (met === 0) blocked['全不满足']++;
    else if (met < req.length) blocked['缺一条']++;
    else blocked['未归属']++;
    continue;
  }
  wrong.push({
    doi: w.doi,
    title: w.title,
    verdict: d.verdict,
    fired: d.results.filter((r) => r.matched && r.kind !== 'note').map((r) => r.id),
  });
}

const total = tally['算'] + tally['疑似'] + tally['不算'];
console.log(`\n误收测试 · ${packId} × ${path.basename(worksPath)}`);
console.log('─'.repeat(72));
console.log(`这批论文 ${total} 篇，正确答案是全部「不算」。`);
console.log(`  算 ${tally['算']}｜疑似 ${tally['疑似']}｜不算 ${tally['不算']}`);
console.log(`  判对率：${total ? ((tally['不算'] / total) * 100).toFixed(1) : '—'}%`);

if (wrong.length) {
  console.log('\n认错的（这些要么是判据太松，要么是这批本来就不该拿来测）：');
  for (const w of wrong.slice(0, 20)) {
    console.log(`  [${w.verdict}] ${w.doi}  ${(w.title ?? '').slice(0, 70)}`);
    console.log(`        命中 ${w.fired.join(',') || '无'}`);
  }
  process.exitCode = 2;
} else {
  console.log('\n零误收。');
  if (required.length) {
    console.log(`拦下来的方式：全不满足必要条件 ${blocked['全不满足']} 篇｜只满足一部分 ${blocked['缺一条']} 篇`);
    if (blocked['缺一条'] === 0) {
      console.log('注意：全部是「两条必要条件都不满足」——这说明这批和本领域离得很远。');
      console.log('      要测得更狠，得用「沾边但不该算」的那一批（同领域姊妹体系、阴性对照）。');
    }
  }
}
