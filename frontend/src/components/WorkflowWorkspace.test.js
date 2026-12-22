// Exercises authenticated workflow actions against mocked backend responses.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import WorkflowWorkspace from './WorkflowWorkspace';
import * as api from '../services/workflowApi';
import { useLoginSession } from '../utils/session';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
jest.mock('../utils/session', () => ({ useLoginSession: jest.fn() }));
jest.mock('../services/workflowApi', () => ({
  createProject: jest.fn(), createTask: jest.fn(), listAssignableEmployees: jest.fn(), listMyTasks: jest.fn(),
  listProjects: jest.fn(), listTasksForReview: jest.fn(), reviewTask: jest.fn(), submitTask: jest.fn(),
}));
let mounted = [];
function mount(mode) { const container=document.createElement('div'); document.body.appendChild(container); const root=createRoot(container); mounted.push({root,container}); act(()=>root.render(<WorkflowWorkspace mode={mode}/>)); return container; }
async function flush(){ await act(async()=>{ await Promise.resolve(); await Promise.resolve(); }); }
function setValue(input,value){ const setter=Object.getOwnPropertyDescriptor(input.constructor.prototype,'value').set; act(()=>{setter.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}); }
function click(container,text){ const button=[...container.querySelectorAll('button')].find((item)=>item.textContent.includes(text)); if(!button) throw new Error('Missing button '+text); act(()=>button.click()); return button; }
beforeEach(()=>{ jest.clearAllMocks(); api.listProjects.mockResolvedValue([{id:3,name:'Real project',status:'planning'}]); api.listAssignableEmployees.mockResolvedValue([{id:'test-emp',name:'Workflow Test Employee'}]); api.listTasksForReview.mockResolvedValue([]); api.listMyTasks.mockResolvedValue([]); api.createProject.mockResolvedValue({id:3}); api.createTask.mockResolvedValue({id:4}); api.reviewTask.mockResolvedValue({status:'completed'}); api.submitTask.mockResolvedValue({status:'pending_review'}); });
afterEach(()=>mounted.splice(0).forEach(({root,container})=>{act(()=>root.unmount());container.remove();}));

test('admin workflow screen loads real projects and employees for create and assignment',async()=>{ useLoginSession.mockReturnValue({token:'jwt',role:'ADMIN'}); const container=mount('projects'); await flush(); expect(container.textContent).toContain('สร้างโปรเจกต์'); expect(container.textContent).toContain('Real project'); expect(container.textContent).toContain('Workflow Test Employee'); expect(api.listProjects).toHaveBeenCalled(); expect(api.listAssignableEmployees).toHaveBeenCalled(); });
test('employee workflow screen loads assigned tasks and submits work',async()=>{ useLoginSession.mockReturnValue({token:'jwt',employeeId:'test-emp',role:'USER'}); api.listMyTasks.mockResolvedValue([{id:4,title:'Build workflow',projectName:'Project',description:'Do work',status:'in_progress'}]); const container=mount('tasks'); await flush(); expect(container.textContent).toContain('Build workflow'); const form=container.querySelector('form'); const textarea=container.querySelector('textarea'); setValue(textarea,'Completed'); await act(async()=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); await Promise.resolve();}); expect(api.submitTask).toHaveBeenCalledWith(4,'Completed'); });
test('admin review uses approve and revision API actions',async()=>{ useLoginSession.mockReturnValue({token:'jwt',role:'ADMIN'}); api.listTasksForReview.mockResolvedValue([{id:5,title:'Review item',projectName:'Project',assigneeName:'Employee',reviewHistory:[{action:'submitted',workDescription:'Done'}]}]); const container=mount('tasks'); await flush(); expect(container.textContent).toContain('Review item'); click(container,'อนุมัติ'); await flush(); expect(api.reviewTask).toHaveBeenCalledWith(5,'approve',''); });


test('Admin assigns a task to an active backend Employee account',async()=>{
  useLoginSession.mockReturnValue({token:'jwt',role:'ADMIN'});
  api.listProjects.mockResolvedValue([{id:3,name:'Real project',status:'planning'}]);
  api.listAssignableEmployees.mockResolvedValue([{id:'test-emp',name:'Workflow Test Employee'}]);
  const container=mount('projects');
  await flush();
  const employeeSelect=[...container.querySelectorAll('select')].find((select)=>[...select.options].some((option)=>option.value==='test-emp'));
  expect(employeeSelect).toBeDefined();
  expect([...employeeSelect.options].some((option)=>option.value==='test-emp' && option.textContent.includes('Workflow Test Employee'))).toBe(true);
  const form=employeeSelect.closest('form');
  const title=form.querySelector('input');
  setValue(title,'Assign test employee');
  act(()=>{Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(employeeSelect,'test-emp'); employeeSelect.dispatchEvent(new Event('change',{bubbles:true}));});
  await act(async()=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); await Promise.resolve();});
  expect(api.createTask).toHaveBeenCalledWith('3',expect.objectContaining({assigneeId:'test-emp',title:'Assign test employee'}));
});

test('switching authenticated identities clears prior API records before the next response',async()=>{
  useLoginSession.mockReturnValue({token:'first-jwt',employeeId:'emp-a',role:'USER'});
  api.listMyTasks.mockResolvedValueOnce([{id:1,title:'First employee private task',status:'in_progress'}]);
  const container=mount('tasks');
  await flush();
  expect(container.textContent).toContain('First employee private task');
  let resolveNext;
  api.listMyTasks.mockReturnValueOnce(new Promise((resolve)=>{resolveNext=resolve;}));
  useLoginSession.mockReturnValue({token:'second-jwt',employeeId:'emp-b',role:'USER'});
  const mountedRoot=mounted[mounted.length-1].root;
  act(()=>mountedRoot.render(<WorkflowWorkspace mode="tasks"/>));
  await flush();
  expect(container.textContent).not.toContain('First employee private task');
  resolveNext([]);
  await flush();
  expect(container.textContent).toContain('ยังไม่มีงานที่ได้รับมอบหมาย');
});
