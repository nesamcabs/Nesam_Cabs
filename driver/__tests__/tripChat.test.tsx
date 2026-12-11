/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// The driver's chat with the customer: shows the messages, sends a typed message or a quick reply through the server, marks
// the customer's messages read, and shows the server's reason when a message is refused.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

let mockMessages: { id: string; from: 'driver' | 'customer'; text: string; at: Date | null }[] = [];
const mockSend = jest.fn(async (..._args: unknown[]) => ({ ok: true }));
const mockRead = jest.fn(async (..._args: unknown[]) => ({ ok: true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));
jest.mock('../src/services/callables', () => ({ ActionError: class ActionError extends Error {} }));
jest.mock('../src/components/KeyboardAvoid', () => ({ KeyboardAvoid: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../src/services/tripChat', () => ({
  CHAT_MAX_LENGTH: 300,
  subscribeToTripMessages: (_id: string, cb: (m: typeof mockMessages) => void) => {
    cb(mockMessages);
    return () => undefined;
  },
  sendTripMessage: (...args: unknown[]) => mockSend(...args),
  markTripChatRead: (...args: unknown[]) => mockRead(...args),
}));

import { TripChat } from '../src/components/nx/TripChat';

let tree!: renderer.ReactTestRenderer;
const flush = () => act(async () => { await new Promise((r) => setImmediate(r)); });
const text = () => tree.root.findAll((n) => (n.type as unknown) === 'Text').map((n) => [n.props.children].flat().filter((c) => typeof c === 'string' || typeof c === 'number').join('')).join(' | ');
const draw = async (visible = true) => {
  await act(async () => { tree = renderer.create(<TripChat visible={visible} onClose={jest.fn()} bookingId="b1" customerName="Suresh" subtitle="NSM-500016" />); });
  await flush();
};

beforeEach(() => { mockMessages = []; mockSend.mockClear(); mockRead.mockClear(); });
afterEach(() => act(() => tree.unmount()));

it('is empty and holds no listener while closed', async () => {
  await draw(false);
  expect(text()).toBe('');
});

it('shows the conversation and marks the customer\'s message read', async () => {
  mockMessages = [
    { id: 'm1', from: 'driver', text: 'I am on the way', at: new Date() },
    { id: 'm2', from: 'customer', text: 'Ok, at gate 2', at: new Date() },
  ];
  await draw();
  expect(text()).toContain('Suresh');
  expect(text()).toContain('I am on the way');
  expect(text()).toContain('Ok, at gate 2');
  expect(mockRead).toHaveBeenCalledWith('b1');
});

it('sends a quick reply through the server', async () => {
  await draw();
  const chip = tree.root.findAll((n) => typeof n.props.onPress === 'function' && n.props.accessibilityLabel === 'Send: I have reached the pickup')[0]!;
  await act(async () => { chip.props.onPress(); });
  await flush();
  expect(mockSend).toHaveBeenCalledWith('b1', 'I have reached the pickup');
});

it('sends a typed message and clears the box', async () => {
  await draw();
  const input = () => tree.root.findAll((n) => n.props.accessibilityLabel === 'Message' && typeof n.props.onChangeText === 'function')[0]!;
  await act(async () => { input().props.onChangeText('  Please wait at the gate  '); });
  await act(async () => { tree.root.findAll((n) => n.props.accessibilityLabel === 'Send message' && typeof n.props.onPress === 'function')[0]!.props.onPress(); });
  await flush();
  expect(mockSend).toHaveBeenCalledWith('b1', 'Please wait at the gate');
  expect(input().props.value).toBe('');
});

it('shows why a message was refused and keeps the draft', async () => {
  const { ActionError } = jest.requireMock('../src/services/callables') as { ActionError: new (m: string) => Error };
  mockSend.mockRejectedValueOnce(new ActionError('This trip is closed, so the chat is closed.'));
  await draw();
  const input = () => tree.root.findAll((n) => n.props.accessibilityLabel === 'Message' && typeof n.props.onChangeText === 'function')[0]!;
  await act(async () => { input().props.onChangeText('Hello'); });
  await act(async () => { tree.root.findAll((n) => n.props.accessibilityLabel === 'Send message' && typeof n.props.onPress === 'function')[0]!.props.onPress(); });
  await flush();
  expect(text()).toContain('chat is closed');
  expect(input().props.value).toBe('Hello');
});
