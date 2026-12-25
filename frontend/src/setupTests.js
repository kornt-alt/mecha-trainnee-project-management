// Supplies the Web Encoding API required by the installed React Router package in Jest's jsdom environment.
import { TextEncoder } from 'util';

global.TextEncoder = TextEncoder;

// React 19 concurrent-root tests use act() throughout the suite.
global.IS_REACT_ACT_ENVIRONMENT = true;
