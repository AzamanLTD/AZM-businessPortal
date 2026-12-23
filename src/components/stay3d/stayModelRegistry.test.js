import { afterEach, describe, expect, it } from 'vitest';
import { BufferGeometry, BoxGeometry } from 'three';
import { STAY_MODEL_KINDS, registerStayModel, resetStayModels, stayModel } from './stayModelRegistry';

const palette = {
  floor: '#d4d2cf', wall: '#7b7975', slab: '#fbfaf8', top: '#ffffff', frame: '#7b7975', chair: '#5f5d59', seat: '#ecebe9', plate: '#fbfaf8',
  unknown: '#e3e1de', selected: '#222222', stop: '#b42318',
};

afterEach(resetStayModels);

describe('the building model registry', () => {
  it('has every object the rooms can show, all made in code today', () => {
    expect(STAY_MODEL_KINDS.sort()).toEqual(['bed-made', 'bed-unmade', 'cart', 'room-shell', 'suitcase', 'toolbox', 'welcome-card']);
    STAY_MODEL_KINDS.forEach((kind) => expect(stayModel(kind).source).toBe('procedural'));
  });

  it('builds every kind as flat-shaded low-poly geometry with positions, normals and colours', () => {
    STAY_MODEL_KINDS.forEach((kind) => {
      const g = stayModel(kind).build({ palette });
      expect(g).toBeInstanceOf(BufferGeometry);
      ['position', 'normal', 'color'].forEach((attr) => expect(g.attributes[attr], `${kind} ${attr}`).toBeTruthy());
      expect(g.attributes.position.count).toBeLessThan(2000);
      expect(g.attributes.uv).toBeUndefined();
    });
  });

  it('lets a GLB replace a kind, and goes back to the code-made one on reset', () => {
    const glb = new BoxGeometry(1, 1, 1);
    registerStayModel('suitcase', { build: () => glb });
    expect(stayModel('suitcase').source).toBe('glb');
    expect(stayModel('suitcase').build({ palette })).toBe(glb);
    resetStayModels();
    expect(stayModel('suitcase').source).toBe('procedural');
  });

  it('refuses a kind it does not have and a model that cannot be built', () => {
    expect(() => stayModel('jacuzzi')).toThrow(/no model called "jacuzzi"/);
    expect(() => registerStayModel('jacuzzi', { build: () => null })).toThrow();
    expect(() => registerStayModel('cart', {})).toThrow(/build\(args\)/);
  });
});
