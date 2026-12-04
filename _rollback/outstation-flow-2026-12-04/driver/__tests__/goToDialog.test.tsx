// The Go-To popup: "Start Go-To" saves a searched place and heads there at once, "Save only" only keeps it, and a fleet
// driver (who cannot head anywhere) only saves.
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('../src/services/locationService', () => ({ getCurrentPosition: () => Promise.reject(new Error('no position')), reverseCity: () => Promise.resolve('') }));
jest.mock('../src/services/placeSearch', () => ({
  searchPlaces: (q: string) => Promise.resolve([{ id: 'p1', name: q, address: 'Madurai', lat: 9.92, lng: 78.12 }]),
  placeLine: (p: { name: string; address: string }) => `${p.name}, ${p.address}`,
  addressAt: () => Promise.resolve(''),
}));
jest.mock('../src/components/nx/LiveMap', () => ({ LiveMap: () => null }));

import { GoToDialog } from '../src/components/nx/GoToDialog';

// Each test waits out the search pause and the "On the way" moment in real time.
jest.setTimeout(30000);

const trees: renderer.ReactTestRenderer[] = [];
afterEach(() => {
  act(() => {
    for (const t of trees.splice(0)) t.unmount();
  });
});

const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const stored = async (id: string) => JSON.parse((await AsyncStorage.getItem(`nesam.driver.drive.${id}`)) || '{}');

async function open(id: string, canHead = true) {
  const onClose = jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<GoToDialog driverId={id} canHead={canHead} onClose={onClose} />);
  });
  trees.push(tree);
  await wait(20);
  const find = (label: string) => tree.root.findAll((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0];
  const press = async (label: string) => {
    await act(async () => {
      find(label)!.props.onPress();
    });
  };
  const pick = async (text: string) => {
    const box = tree.root.findAll((n) => n.props.accessibilityLabel === 'Place or address' && typeof n.props.onChangeText === 'function')[0]!;
    act(() => box.props.onChangeText(text));
    await wait(500);
    await press(`${text}, Madurai`);
  };
  return { tree, onClose, find, press, pick };
}

describe('Go-To popup', () => {
  it('starts heading to a searched place from the main button, then closes', async () => {
    const { press, pick, onClose } = await open('start');
    await pick('Anna Nagar');
    await press('Start Go-To to this place');
    const saved = await stored('start');
    expect(saved.places).toHaveLength(1);
    expect(saved.goTo).toBe(saved.places[0].id);
    // Switching it on uses nothing: only a duty taken with it counts.
    expect(saved.goToDay).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();
    await wait(1400);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps a place without heading there with "Save only"', async () => {
    const { press, pick, find } = await open('keep');
    await pick('Anna Nagar');
    await press('Save this address');
    const saved = await stored('keep');
    expect(saved.places).toHaveLength(1);
    expect(saved.goTo).toBeUndefined();
    expect(saved.goToDay).toBeUndefined();
    expect(find('Start Go-To Anna Nagar')).toBeTruthy();
  });

  it('keeps one place only: another can be added after it is deleted', async () => {
    const { press, pick, find } = await open('one');
    await pick('Anna Nagar');
    await press('Save this address');
    // The boxes to add a place are gone.
    expect(find('Save this address')).toBeUndefined();
    expect(find('Choose the place on the map')).toBeUndefined();
    expect(find('Save my current location')).toBeUndefined();
    // The first tap asks, the second deletes.
    await press('Delete Anna Nagar');
    await press('Confirm delete Anna Nagar');
    await pick('Goripalayam');
    await press('Save this address');
    const saved = await stored('one');
    expect(saved.places.map((p: { name: string }) => p.name)).toEqual(['Goripalayam']);
  });

  it('cannot be switched on once two Go-To duties were taken today, also with a new place', async () => {
    const at = new Date();
    const day = `${at.getFullYear()}-${at.getMonth() + 1}-${at.getDate()}`;
    await AsyncStorage.setItem('nesam.driver.drive.used', JSON.stringify({ off: [], places: [], goToDay: { day, trips: ['b1', 'b2'] } }));
    const { press, pick, tree } = await open('used');
    await pick('Goripalayam');
    await press('Save this address');
    await press('Start Go-To Goripalayam');
    expect(JSON.stringify(tree.toJSON())).toContain('You have taken 2 Go-To duties today');
    expect((await stored('used')).goTo).toBeFalsy();
  });

  it('asks for a place before starting, and uses no start', async () => {
    const { press, tree, onClose } = await open('empty');
    await press('Start Go-To to this place');
    expect(JSON.stringify(tree.toJSON())).toContain('Pick the place from the search results');
    expect((await stored('empty')).goToDay).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('only saves for a fleet driver', async () => {
    const { press, pick, find } = await open('fleet', false);
    expect(find('Start Go-To to this place')).toBeUndefined();
    await pick('Anna Nagar');
    await press('Save this address');
    expect((await stored('fleet')).places).toHaveLength(1);
    expect(find('Start Go-To Anna Nagar')).toBeUndefined();
    expect(find('Directions to Anna Nagar')).toBeTruthy();
  });
});
