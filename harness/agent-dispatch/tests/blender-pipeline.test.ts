import { describe, expect, test } from 'bun:test';
import { buildPrompt, TASK_MARKER, type PreambleInput } from '../src/preamble';

const pre: PreambleInput = {
  taskId: 'test', taskFile: 'task.md', agentLabel: 'Codex', model: null, from: 'owner',
  hop: 0, maxHops: 0, maxHandoffs: 0, mode: 'read-only', rootMode: 'read-only',
  cwd: '.', ownerQuote: 'Stay within scope.', readmeFile: 'README.md', contextNotes: [],
  dependencyFiles: [], canReadVault: false, tasksDir: 'tasks',
};

describe('Blender pipeline guidance in dispatched tasks', () => {
  test('routes a Blender mesh export without changing .blend files or relaxing mode', () => {
    const prompt = buildPrompt(pre, 'Blender: optimize the GLB mesh from the room.');
    expect(prompt).toContain('BLENDER PIPELINE');
    expect(prompt).toContain('github.com/zeux/meshoptimizer');
    expect(prompt).toContain('MODE: read-only');
    expect(prompt).toContain('Never overwrite');
    expect(prompt.indexOf('BLENDER PIPELINE')).toBeLessThan(prompt.indexOf(TASK_MARKER));
    expect(prompt).not.toContain('github.com/jrouwe/JoltPhysics');
  });
  test('routes several matching stages in a Thai task and preserves quality', () => {
    const prompt = buildPrompt(pre, 'จูนฟิสิกส์ แสง และเท็กซ์เจอร์ใน Blender');
    expect(prompt).toContain('github.com/jrouwe/JoltPhysics');
    expect(prompt).toContain('github.com/RodZill4/material-maker');
    expect(prompt).toContain('visual quality');
  });
  test('VRM is not a generic glTF optimization job', () => {
    const prompt = buildPrompt(pre, 'Optimize rigged avatar.vrm exported from Blender.');
    expect(prompt).toContain('Do not run generic gltfpack on VRM');
    expect(prompt).not.toContain('github.com/zeux/meshoptimizer');
  });
  test('default Blender tasks still get guardrails without unrelated tools', () => {
    const prompt = buildPrompt(pre, 'Inspect costume.blend');
    expect(prompt).toContain('BLENDER PIPELINE');
    expect(prompt).not.toContain('github.com/');
  });
  test('unrelated dispatch is unchanged and Blender context is not permission', () => {
    const prompt = buildPrompt({...pre, ownerQuote:'Previous Blender work is parked.'}, 'Fix SQL query.');
    expect(prompt).not.toContain('BLENDER PIPELINE');
    expect(prompt).toContain(TASK_MARKER);
  });
});


test('only authorized Blender edit prompts get the compact batch recipe', () => {
  const request = 'Blender: edit the mesh position and adjust the key light on a copy.';
  expect(buildPrompt(pre, request)).not.toContain('blender_scene_batch.py');
  const writer = {...pre, mode:'write-in-worktree', rootMode:'write-in-worktree'} as PreambleInput;
  expect(buildPrompt(writer, request)).toContain('scripts/blender_scene_batch.py');
  expect(buildPrompt(writer, 'Inspect costume.blend')).not.toContain('blender_scene_batch.py');
  expect(buildPrompt({...writer, rootMode:'read-only'}, request)).not.toContain('blender_scene_batch.py');
});