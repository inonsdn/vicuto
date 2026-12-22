import { describe, expect, it } from 'vitest';
import { applyPreset, cubeBytes, needsVisualProcessing, parseCube } from '../../src/lib/visualEffects';

describe('visual effects',()=>{
  it('parses .cube title, custom domain and red-fastest samples',()=>{
    const lut=parseCube('TITLE "Test"\nLUT_3D_SIZE 2\nDOMAIN_MIN -1 0 0\nDOMAIN_MAX 2 1 1\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1');
    expect(lut.title).toBe('Test');expect(lut.size).toBe(2);expect(lut.domainMin).toEqual([-1,0,0]);
    expect([...cubeBytes(lut).slice(3,9)]).toEqual([255,0,0,0,255,0]);
  });
  it('rejects invalid, oversized or truncated LUTs',()=>{
    for(const text of ['LUT_3D_SIZE 1','LUT_3D_SIZE 66','LUT_3D_SIZE 2\n0 1 0','LUT_3D_SIZE 2\nNaN 1 0','LUT_1D_SIZE 2'])expect(()=>parseCube(text)).toThrow();
  });
  it('applies presets and bypasses neutral grading',()=>{
    expect(applyPreset({brightness:10,contrast:50},'Mono')).toEqual({saturation:-100,contrast:15});
    expect(needsVisualProcessing({brightness:20})).toBe(true);
    expect(needsVisualProcessing({contrast:0})).toBe(false);
  });
});
