// backend/scripts/repo.js — ผูก / ถอด / ดู repo git ของโปรเจกต์ (ใช้กับ webhook ใน routes/integrations.js)
//
// ใช้:  npm run repo:link -- <projectId> <github|gitlab|gitea|generic> <owner/repo>
//       npm run repo:unlink -- <projectId> <provider> <owner/repo>
//       npm run repo:list
// ชื่อ repo เก็บเป็นตัวเล็ก (เทียบกับ payload แบบไม่สนตัวพิมพ์) · repo หนึ่งผูกได้โปรเจกต์เดียว
'use strict';

const { pool, query } = require('../db/pool');

const PROVIDERS = ['github', 'gitlab', 'gitea', 'generic'];
const [, , command, ...args] = process.argv;

const main = async () => {
  if (command === 'link' || command === 'unlink') {
    const [projectId, provider, repo] = args;
    if (!projectId || !PROVIDERS.includes(provider) || !repo || !repo.includes('/')) {
      throw new Error(`ใช้: npm run repo:${command} -- <projectId> <${PROVIDERS.join('|')}> <owner/repo>`);
    }
    const name = repo.trim().toLowerCase();
    if (command === 'link') {
      const [[project]] = await query('SELECT id, name FROM projects WHERE id = ?', [Number(projectId)]);
      if (!project) throw new Error(`ไม่พบโปรเจกต์ ${projectId}`);
      await query('INSERT INTO project_repos (project_id, provider, repo_full_name) VALUES (?, ?, ?)', [project.id, provider, name]);
      console.log(`[repo] ผูก ${provider}:${name} กับโปรเจกต์ ${project.id} “${project.name}” แล้ว`);
    } else {
      const [res] = await query('DELETE FROM project_repos WHERE project_id = ? AND provider = ? AND repo_full_name = ?', [Number(projectId), provider, name]);
      console.log(res.affectedRows ? '[repo] ถอดแล้ว' : '[repo] ไม่พบการผูกนี้');
    }
  } else if (command === 'list') {
    const [rows] = await query('SELECT r.project_id, p.name, r.provider, r.repo_full_name FROM project_repos r JOIN projects p ON p.id = r.project_id ORDER BY r.project_id');
    for (const r of rows) console.log(`${r.project_id}\t${r.name}\t${r.provider}\t${r.repo_full_name}`);
    if (!rows.length) console.log('[repo] ยังไม่มีการผูก repo');
  } else {
    throw new Error('คำสั่ง: link | unlink | list');
  }
};

main().catch((err) => {
  console.error(`[repo] ${err.code === 'ER_DUP_ENTRY' ? 'repo นี้ผูกกับโปรเจกต์อื่นอยู่แล้ว' : err.message}`);
  process.exitCode = 1;
}).finally(() => pool.end());
