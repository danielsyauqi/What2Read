import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPicker } from '../src/picker.js';

const chats = [
  { id: 'abraham@g.us', name: 'Abraham Ooi & Partners X ALPHV', isGroup: true },
  { id: 'aop@g.us', name: 'AOP documents', isGroup: true },
  { id: 'lfms@g.us', name: 'AOPPJ LFMS System', isGroup: true },
  { id: 'kelvin@s.whatsapp.net', name: 'Kelvin', isGroup: false },
];
const type = (picker, text) => { for (const char of text) picker.press(char, { name: char === ' ' ? 'space' : char }); };

test('typing filters chats by name or ID, spaces included, and Backspace widens the filter again', () => {
  const picker = createPicker(chats);
  type(picker, 'abraham ooi');
  assert.deepEqual(picker.shown().map(chat => chat.id), ['abraham@g.us']);
  for (let i = 0; i < 'abraham ooi'.length; i++) picker.press(undefined, { name: 'backspace' });
  type(picker, 'aop');
  assert.deepEqual(picker.shown().map(chat => chat.id), ['aop@g.us', 'lfms@g.us']);
  type(picker, 'xyz');
  assert.deepEqual(picker.shown(), []);
  assert.match(picker.lines().join('\n'), /No chats match/);
});

test('Tab ticks the chat under the cursor, Ctrl-A ticks every shown chat, and Enter saves', () => {
  const picker = createPicker(chats, ['kelvin@s.whatsapp.net'], { 'aop@g.us': 12 });
  picker.press(undefined, { name: 'down' });
  picker.press('\t', { name: 'tab' });
  assert.deepEqual([...picker.selected].sort(), ['aop@g.us', 'kelvin@s.whatsapp.net']);
  picker.press('\t', { name: 'tab' });
  assert.deepEqual([...picker.selected], ['kelvin@s.whatsapp.net']);
  type(picker, 'aop');
  picker.press('\u0001', { name: 'a', ctrl: true });
  assert.deepEqual([...picker.selected].sort(), ['aop@g.us', 'kelvin@s.whatsapp.net', 'lfms@g.us']);
  picker.press('\u0001', { name: 'a', ctrl: true });
  assert.deepEqual([...picker.selected], ['kelvin@s.whatsapp.net']);
  const screen = picker.lines(10).join('\n');
  assert.match(screen, /2 of 4 chats shown · 1 ticked/);
  assert.match(screen, /> \[ \] Group  AOP documents · 12 saved/);
  picker.press('\r', { name: 'return' });
  assert.equal(picker.done, 'save');
});

test('the cursor stays inside the list and Esc or Ctrl-C cancels', () => {
  const picker = createPicker(chats);
  picker.press(undefined, { name: 'up' });
  assert.equal(picker.cursor, 0);
  for (let i = 0; i < 9; i++) picker.press(undefined, { name: 'down' });
  assert.equal(picker.cursor, 3);
  picker.press(undefined, { name: 'pageup' });
  assert.equal(picker.cursor, 0);
  picker.press(undefined, { name: 'escape' });
  assert.equal(picker.done, 'cancel');
  const other = createPicker(chats);
  other.press('\u0003', { name: 'c', ctrl: true });
  assert.equal(other.done, 'cancel');
});
