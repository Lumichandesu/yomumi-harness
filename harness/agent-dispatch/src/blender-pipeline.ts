/** Guidance only: no subprocess, download, or implicit permission. */
const BLENDER = /\bblender\b|\.blend(?:\d+)?\b/i;
const VRM = /\bvrm\b/i;
const TOOLS = [
  [/\b(meshoptimizer|gltfpack|gltf|glb|mesh|polygon|vertices)\b|เมช|โพลิกอน/i, 'meshoptimizer', 'zeux/meshoptimizer', 'Test on a copy of an exported GLB/glTF. Verify decoder support; compare appearance and size.'],
  [/\b(rigid bod(?:y|ies)|collision|physics|jolt)\b|ฟิสิกส์|ชนกัน/i, 'Jolt Physics', 'jrouwe/JoltPhysics', 'Runtime rigid bodies and collisions only; not a Blender cloth solver.'],
  [/\b(textures?|materials?|shader)\b|เท็กซ์เจอร์|เท็กเจอร์|เท็กซ์|วัสดุ/i, 'Material Maker', 'RodZill4/material-maker', 'Author or bake procedural textures; check imported map color space.'],
  [/\b(vfx|particles?|effekseer)\b|อนุภาค/i, 'Effekseer', 'effekseer/Effekseer', 'Game-effect authoring; only after verifying target import support.'],
  [/\b(terrain|heightmap|landscape)\b|ภูมิประเทศ/i, 'Terrain3D', 'TokisanGames/Terrain3D', 'Only for a Godot terrain target.'],
  [/\b(voxels?|destructible)\b|ว็อกเซล/i, 'Voxel Tools', 'Zylann/godot_voxel', 'Only for a Godot voxel target.'],
  [/\b(navmesh|pathfinding|recast)\b|นำทาง/i, 'Recast Navigation', 'recastnavigation/recastnavigation', 'Game-side navigation meshes from exported collision geometry.'],
  [/\b(animation blending|skeletal runtime|ozz)\b|ผสมแอนิเมชัน/i, 'ozz-animation', 'guillaumeblanc/ozz-animation', 'Game-side skeletal animation; verify mapping, weights and clips.'],
  [/\b(custom engine|the forge)\b|เอนจินที่เขียนเอง/i, 'The Forge', 'ConfettiFX/The-Forge', 'Only for a custom game engine; not a Blender rendering replacement.'],
  [/\b(fastnoise2|noise generator|procedural noise)\b|สร้างนอยส์/i, 'FastNoise2', 'Auburn/FastNoise2', 'Procedural noise when the downstream workflow needs it.'],
] as const;

export function blenderPipelineGuidance(request: string, allowWrite = false): string[] {
  if (!BLENDER.test(request)) return [];
  const vrm = VRM.test(request);
  return [
    'BLENDER PIPELINE (within the existing task mode and owner authorization):',
    'Never overwrite the source .blend, textures or approved exports. Use a separate candidate only within allowed write scope. Keep original visual quality: no default decimation, lossy compression or downscaling.',
    ...(allowWrite && /\b(edit|adjust|set|move|change)\b|แก้|ปรับ|ขยับ/i.test(request) && /\b(position|location|light|roughness)\b|ตำแหน่ง|แสง|ความหยาบ/i.test(request)
      ? ['For explicitly approved mesh position, light energy and roughness edits on an isolated copy, prefer scripts/blender_scene_batch.py. Batch the edits and verify once; give only the verified before/after and exceptions. Never bypass pre-state mismatch or use this as general script execution.']
      : []),
    'Linked projects are references, not authorization to install, enable add-ons, run third-party code, or assume an engine.',
    'For changed exports, measure size and compare rendered appearance, materials, rig, morphs and animation as applicable. Test the target import or report it unverified.',
    ...(vrm ? ['Do not run generic gltfpack on VRM. Preserve VRM metadata, expressions, spring bones and humanoid mappings. Use the VRM-specific export and validation path.'] : []),
    ...TOOLS.filter(([match, title]) => match.test(request) && !(vrm && title === 'meshoptimizer'))
      .map(([, title, repo, use]) => '- ' + title + ': ' + use + ' https://github.com/' + repo),
    '',
  ];
}

