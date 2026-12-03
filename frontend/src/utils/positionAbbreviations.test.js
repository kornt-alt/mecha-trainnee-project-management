// frontend/src/utils/positionAbbreviations.test.js — ป้ายย่อตำแหน่งบนบัตรพนักงาน
// (การแมปต้องครบทุกตำแหน่งที่มีจริง และต้องไม่ทำให้ข้อมูลต้นทางเปลี่ยน)
import fs from 'fs';
import path from 'path';
import { abbreviatePosition, POSITION_ABBREVIATIONS } from './positionAbbreviations';

test('maps the requested positions to their codes', () => {
  expect(abbreviatePosition('Production Engineer')).toBe('PE');
  expect(abbreviatePosition('Production Manager')).toBe('PM');
  expect(abbreviatePosition('Project Manager')).toBe('PM');
  expect(abbreviatePosition('Software Engineer')).toBe('SE');
  expect(abbreviatePosition('Electrical Engineer')).toBe('EE');
  expect(abbreviatePosition('Mechanical Engineer')).toBe('ME');
  expect(abbreviatePosition('Quality Engineer')).toBe('QE');
  expect(abbreviatePosition('Human Resources')).toBe('HR');
  expect(abbreviatePosition('System Administrator')).toBe('SA');
});

test('maps every position that exists in the mock data', () => {
  expect(abbreviatePosition('Trainee')).toBe('TR');
  expect(abbreviatePosition('Mechanical Technician')).toBe('MT');
  expect(abbreviatePosition('Supervisor')).toBe('SUP');
  expect(abbreviatePosition('Software Developer')).toBe('SD');
  expect(abbreviatePosition('Senior Developer')).toBe('SRD');
  expect(abbreviatePosition('Maintenance Engineer')).toBe('MCE');
  expect(abbreviatePosition('Full-stack Developer')).toBe('FSD');
  expect(abbreviatePosition('Frontend Developer')).toBe('FD');
  expect(abbreviatePosition('Control Engineer')).toBe('CE');
  expect(abbreviatePosition('CAD Designer')).toBe('CAD');
  expect(abbreviatePosition('Automation Engineer')).toBe('AE');
  expect(abbreviatePosition('Design Engineer')).toBe('DE');
  expect(abbreviatePosition('Project Engineer')).toBe('PJE');
  expect(abbreviatePosition('Production Planner')).toBe('PP');
  expect(abbreviatePosition('Systems Analyst')).toBe('SYA');
  expect(abbreviatePosition('ML Engineer')).toBe('MLE');
  expect(abbreviatePosition('Production Supervisor')).toBe('PS');
});

test('ignores case and irregular spacing', () => {
  expect(abbreviatePosition('production engineer')).toBe('PE');
  expect(abbreviatePosition('PRODUCTION ENGINEER')).toBe('PE');
  expect(abbreviatePosition('  production   ENGINEER ')).toBe('PE');
  expect(abbreviatePosition('Software   Engineer')).toBe('SE');
});

test('returns unknown positions unchanged, preserving their casing', () => {
  expect(abbreviatePosition('Head of R&D')).toBe('Head of R&D');
  expect(abbreviatePosition('Chief Happiness Officer')).toBe('Chief Happiness Officer');
});

test('trims surrounding whitespace from unknown positions but keeps their casing', () => {
  expect(abbreviatePosition('  Head of R&D  ')).toBe('Head of R&D');
  expect(abbreviatePosition('\tChief Happiness Officer\n')).toBe('Chief Happiness Officer');
  // Inner spacing of an unmapped title is the author's text, so it stays as written.
  expect(abbreviatePosition('Head  of  R&D')).toBe('Head  of  R&D');
});

test('handles missing or empty input without throwing', () => {
  expect(abbreviatePosition('')).toBe('');
  expect(abbreviatePosition('   ')).toBe('');
  expect(abbreviatePosition('\n\t ')).toBe('');
  expect(abbreviatePosition(null)).toBe('');
  expect(abbreviatePosition(undefined)).toBe('');
  expect(abbreviatePosition(0)).toBe('');
  expect(abbreviatePosition({})).toBe('');
});

test('does not leak Object.prototype members as codes', () => {
  // A plain-object table inherits Object.prototype, so 'constructor' and '__proto__'
  // would otherwise resolve to a function / object and break the card's render.
  for (const position of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) {
    const result = abbreviatePosition(position);
    expect(typeof result).toBe('string');
    expect(result).toBe(position);
  }
});

test('keeps Manager codes as specified while remaining distinct elsewhere', () => {
  expect(POSITION_ABBREVIATIONS['production manager']).toBe('PM');
  expect(POSITION_ABBREVIATIONS['project manager']).toBe('PM');
  expect(abbreviatePosition('Software Developer')).not.toBe(abbreviatePosition('Senior Developer'));
  expect(abbreviatePosition('Frontend Developer')).not.toBe(abbreviatePosition('Full-stack Developer'));
  expect(abbreviatePosition('System Administrator')).not.toBe(abbreviatePosition('Systems Analyst'));
});

test('every position in the mock data resolves to a short code', () => {
  // Guards coverage/length only — it cannot detect a wrong-but-short code.
  // Correctness for the known set is pinned by the explicit assertions above.
  const source = fs.readFileSync(path.join(__dirname, '../data/mockData.js'), 'utf8')
    + fs.readFileSync(path.join(__dirname, '../data/loginDemoEmployees.js'), 'utf8');
  // Accept single, double, or backtick quoting so the scan cannot pass vacuously.
  const positions = [...source.matchAll(/position: (['"`])(.*?)\1/g)].map((match) => match[2]);

  expect(positions.length).toBeGreaterThan(0);
  for (const position of positions) {
    const code = abbreviatePosition(position);
    expect(code).not.toBe(position);
    expect(code.length).toBeLessThanOrEqual(3);
  }
});
