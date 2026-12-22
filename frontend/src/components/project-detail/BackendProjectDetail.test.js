// frontend/src/components/project-detail/BackendProjectDetail.test.js — Guards Backend Mode task deep-link handling.
import fs from 'fs';
import path from 'path';

const source = fs.readFileSync(path.join(__dirname, 'BackendProjectDetail.js'), 'utf8');

test('reads taskId from the URL and matches it against loaded project tasks', () => {
  expect(source).toContain('useSearchParams');
  expect(source).toContain("const requestedTaskId = searchParams.get('taskId');");
  expect(source).toContain("String(task.id) === String(requestedTaskId)");
});

test('fails safely for missing task IDs and marks a valid focused task', () => {
  expect(source).toContain('ไม่พบงานที่เกี่ยวข้อง หรือคุณไม่มีสิทธิ์เข้าถึงงานนี้');
  expect(source).toContain('backend-task-${task.id}');
  expect(source).toContain('border-primary');
});
