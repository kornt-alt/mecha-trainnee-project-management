// Persists project and task mutations through parameterized SQL.
'use strict';
const { withTx } = require('./pool');

const projectFields = ['name','description','category','status','priority','visibility','department_id','manager_id','team_lead_id','start_date','due_date','planned_budget','requires_deliverables','deliverable_description','closure'];
const insertProject = async (input, user) => withTx(async (conn) => {
  const [result] = await conn.execute(`INSERT INTO projects (name,description,category,status,priority,visibility,department_id,manager_id,team_lead_id,start_date,due_date,planned_budget,requires_deliverables,deliverable_description,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [input.name,input.description||null,input.category||null,input.status||'planning',input.priority||null,input.visibility||'private',input.departmentId||null,input.managerId||null,input.teamLeadId||null,input.startDate||null,input.dueDate||null,input.plannedBudget ?? null,input.requiresDeliverables?1:0,input.deliverableDescription||null,user.userid]);
  for (const id of (input.teamMemberIds || [])) await conn.execute('INSERT INTO project_members (project_id, userid, sort) VALUES (?, ?, ?)', [result.insertId, String(id), 0]);
  return result.insertId;
});
const updateProject = async (id, input) => { const sets=[]; const params=[]; const map={name:'name',description:'description',category:'category',status:'status',priority:'priority',visibility:'visibility',departmentId:'department_id',managerId:'manager_id',teamLeadId:'team_lead_id',startDate:'start_date',dueDate:'due_date',plannedBudget:'planned_budget',requiresDeliverables:'requires_deliverables',deliverableDescription:'deliverable_description',closure:'closure'}; for(const [key,col] of Object.entries(map)){if(input[key]!==undefined){sets.push(`${col}=?`);params.push(key==='requiresDeliverables'?(input[key]?1:0):key==='closure'?JSON.stringify(input[key]):input[key]||null)}} if(!sets.length)return; params.push(Number(id)); await require('./pool').execute(`UPDATE projects SET ${sets.join(', ')}, updated_at=NOW() WHERE id=?`,params);};
const deleteProject = async (id) => { const { execute }=require('./pool'); const [rows]=await execute('SELECT COUNT(*) n FROM tasks WHERE project_id=?',[Number(id)]); if(Number(rows[0].n)) { const e=new Error('ไม่สามารถลบโปรเจกต์ที่มีงานอยู่'); e.status=409;e.expose=true;throw e;} await execute('DELETE FROM projects WHERE id=?',[Number(id)]); };
module.exports={insertProject,updateProject,deleteProject,projectFields};

const addMember = async (projectId, userid) => { const {execute}=require('./pool'); await execute('INSERT INTO project_members (project_id,userid,sort) VALUES (?,?,0)',[Number(projectId),String(userid)]); };
const removeMember = async (projectId, userid) => { const {execute}=require('./pool'); await execute('DELETE FROM project_members WHERE project_id=? AND userid=?',[Number(projectId),String(userid)]); };
module.exports.addMember=addMember; module.exports.removeMember=removeMember;

const assignTeamLead = async (projectId, userid) => { const {execute}=require('./pool'); await execute('UPDATE projects SET team_lead_id=?, updated_at=NOW() WHERE id=?',[userid||null,Number(projectId)]); if(userid) await execute('INSERT IGNORE INTO project_members (project_id,userid,sort) VALUES (?,?,0)',[Number(projectId),String(userid)]); };
module.exports.assignTeamLead=assignTeamLead;
