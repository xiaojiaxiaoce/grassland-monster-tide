// 静态校验跨模块 import 的每个名字都真实存在（浏览器里的 ES module 导入错误在这里就能查出来）。
// 不实际加载模块，所以不需要 three.js。   node tools/check-exports.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
const exportsOf = {};
for (const f of files) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8'), set = new Set();
  for (const m of src.matchAll(/export\s+(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/g)) set.add(m[1]);
  for (const m of src.matchAll(/export\s+(?:const|let|var)\s+([^;]+);/g)) {
    const parts = []; let depth = 0, cur = '';
    for (const ch of m[1]) { if (ch === '(' || ch === '[' || ch === '{') depth++; else if (ch === ')' || ch === ']' || ch === '}') depth--; if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch; }
    parts.push(cur);
    for (const p of parts) { const n = p.trim().match(/^([A-Za-z_$][\w$]*)/); if (n) set.add(n[1]); }
  }
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) for (const raw of m[1].split(',')) { const n = raw.trim().split(/\s+as\s+/).pop(); if (n) set.add(n); }
  exportsOf['./' + f] = set;
}
let bad = 0, total = 0;
for (const f of files) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const m of src.matchAll(/import\s*(?:\*\s*as\s*[\w$]+|\{([^}]+)\})\s*from\s*'([^']+)'/g)) {
    const from = m[2].split('?')[0];   // 去掉 ?v= 版本查询串
    if (!m[1]) continue;                       // import * as THREE from 'three'
    for (const raw of m[1].split(',')) {
      const name = raw.trim().split(/\s+as\s+/)[0];
      if (!name) continue;
      total++;
      if (!exportsOf[from] || !exportsOf[from].has(name)) { console.log('缺失导出: ' + f + ' 从 ' + from + ' 导入的 ' + name); bad++; }
    }
  }
}
console.log(bad ? bad + ' 个缺失（共检查 ' + total + ' 个导入名）' : '跨模块导入全部有效（共检查 ' + total + ' 个导入名）');
process.exit(bad ? 1 : 0);
