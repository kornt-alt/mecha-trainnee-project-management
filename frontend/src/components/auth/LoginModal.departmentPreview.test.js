// frontend/src/components/auth/LoginModal.departmentPreview.test.js — แผนกบนบัตรต้องอัปเดตสด
// ทั้งตอนสลับพนักงานและตอนพิมพ์รหัส (live preview ของ Login Modal)
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import LoginModal from './LoginModal';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function mount(element) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function setInputValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const departmentOfCard = (container) => {
  const fields = container.querySelectorAll('.login-idc-field b');
  return fields.length ? fields[0] : null;
};

let originalMatchMedia;

beforeEach(() => {
  originalMatchMedia = window.matchMedia;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  window.matchMedia = originalMatchMedia;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

test('the department code follows the employee id as it is typed and switched', () => {
  const view = mount(<LoginModal onDismiss={() => {}} />);
  const input = view.container.querySelector('#login-employee-id');

  // Typing a partial id shows the skeleton card, with no department row yet.
  setInputValue(input, 'em');
  expect(departmentOfCard(view.container)).toBeNull();

  // A complete id resolves the employee and the department code appears.
  setInputValue(input, 'emp-001');
  expect(departmentOfCard(view.container).textContent).toBe('PE');
  expect(departmentOfCard(view.container).getAttribute('title')).toBe('PRODUCTION ENGINEER');

  // Switching to an employee in another department updates the code in place.
  setInputValue(input, 'emp-005');
  expect(departmentOfCard(view.container).textContent).toBe('MECH');
  expect(departmentOfCard(view.container).getAttribute('title')).toBe('Mechanical');

  // Clearing the id returns to the empty card, which has no department row.
  setInputValue(input, '');
  expect(departmentOfCard(view.container)).toBeNull();

  view.unmount();
});
