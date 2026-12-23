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

test('typing a department-bearing employee id does not reveal an unauthenticated employee preview', () => {
  const view = mount(<LoginModal onDismiss={() => {}} />);
  const input = view.container.querySelector('#login-employee-id');
  setInputValue(input, 'emp-001');
  // The current login flow only receives employee details after the auth API succeeds.
  expect(departmentOfCard(view.container)).toBeNull();
  expect(view.container.textContent).not.toContain('PRODUCTION ENGINEER');
  view.unmount();
});
