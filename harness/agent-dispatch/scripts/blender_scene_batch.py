"""Apply a bounded Blender edit plan to a copy; emit a verified before/after receipt."""
import argparse
import json
import math
import os
from pathlib import Path
import sys
import tempfile

import bpy


def require(ok, message):
    if not ok:
        raise ValueError(message)


def number(v, low, high):
    require(type(v) in (int, float) and math.isfinite(v) and low <= v <= high,
            "value out of permitted range")
    return float(v)


def values(v):
    require(type(v) is dict and v and set(v) <= {"location", "energy", "roughness"}, "invalid values")
    out = {}
    if "location" in v:
        loc = v["location"]
        require(type(loc) is list and len(loc) == 3, "location must have three numbers")
        out["location"] = [number(x, -1000, 1000) for x in loc]
    if "energy" in v:
        out["energy"] = number(v["energy"], 0, 2000)
    if "roughness" in v:
        out["roughness"] = number(v["roughness"], 0, 1)
    return out


def same(a, b):
    if a.keys() != b.keys():
        return False
    def nums(d):
        for k in sorted(d):
            yield from d[k] if isinstance(d[k], list) else [d[k]]
    return all(abs(x - y) <= 1e-4 for x, y in zip(nums(a), nums(b), strict=True))


def apply(plan):
    require(type(plan) is dict and set(plan) == {"mesh", "light", "material", "expect", "set"},
            "invalid plan keys")
    for k in ("mesh", "light", "material"):
        require(type(plan[k]) is str and 0 < len(plan[k]) <= 120 and
                not any(ord(c) < 32 for c in plan[k]), "invalid target")
    expected, desired = values(plan["expect"]), values(plan["set"])
    require(expected.keys() == desired.keys(), "expect and set must name the same fields")
    scene = bpy.context.scene
    mesh, light = scene.objects.get(plan["mesh"]), scene.objects.get(plan["light"])
    mat = bpy.data.materials.get(plan["material"])
    require(mesh and mesh.type == "MESH" and light and light.type == "LIGHT" and mat,
            "target missing or wrong type in current scene")
    require(all(x.library is None and x.override_library is None for x in (mesh, mesh.data, light, light.data, mat)),
            "linked or overridden targets are not supported")
    require(any(slot.material == mat for slot in mesh.material_slots), "material is not assigned to target")
    if "roughness" in desired and mat.use_nodes:
        nodes = [n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"]
        require(len(nodes) == 1 and nodes[0].inputs.get("Roughness")
                and not nodes[0].inputs["Roughness"].is_linked, "roughness is not a single literal Principled input")
        socket = nodes[0].inputs["Roughness"]
        get_rough = lambda: socket.default_value
        set_rough = lambda x: setattr(socket, "default_value", x)
    else:
        get_rough = lambda: mat.roughness
        set_rough = lambda x: setattr(mat, "roughness", x)

    def read():
        result = {}
        if "location" in desired:
            result["location"] = list(mesh.location)
        if "energy" in desired:
            result["energy"] = light.data.energy
        if "roughness" in desired:
            result["roughness"] = get_rough()
        return result

    def assign(v):
        if "location" in v:
            mesh.location = v["location"]
        if "energy" in v:
            light.data.energy = v["energy"]
        if "roughness" in v:
            set_rough(v["roughness"])
        bpy.context.view_layer.update()

    before = read()
    counts = lambda: [len(mesh.data.vertices), len(mesh.data.polygons)]
    geometry = counts()
    require(same(before, expected), "pre-state mismatch; refresh before retrying")
    try:
        assign(desired)
        after = read()
        require(same(after, desired) and counts() == geometry, "readback or geometry check failed")
    except Exception:
        assign(before)
        require(same(read(), before) and counts() == geometry, "rollback verification failed")
        raise
    return {"before": before, "after": after, "geometry": geometry}


def main(argv):
    p = argparse.ArgumentParser()
    p.add_argument("--plan", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--root", required=True, help="Owner-approved isolated work directory")
    a = p.parse_args(argv)
    require(bpy.app.background and not bpy.context.preferences.filepaths.use_scripts_auto_execute,
            "requires Blender background mode with auto-execution disabled")
    root = Path(a.root).resolve(strict=True)
    require(root.is_dir() and root.parent != root, "invalid isolated root")
    src = Path(bpy.data.filepath).resolve(strict=True)
    plan = Path(a.plan).resolve(strict=True)
    output_arg = Path(a.output)
    output = output_arg.resolve()
    require(src.is_file() and src.suffix.lower() == ".blend" and src.parent == root and
            plan.is_file() and plan.parent == root and plan.stat().st_size <= 8192 and
            output.parent == root and output.suffix.lower() == ".blend" and
            not output_arg.is_symlink() and not output.exists(), "use an isolated copy, local plan and new output")
    result = apply(json.loads(plan.read_text(encoding="utf-8-sig")))
    # Reserve nothing at the final name until Blender finished writing a valid file.
    with tempfile.TemporaryDirectory(prefix="blender-batch-", dir=root) as tmp:
        scratch = Path(tmp) / "result.blend"
        status = bpy.ops.wm.save_as_mainfile(filepath=str(scratch), copy=True, relative_remap=False)
        require("FINISHED" in status and scratch.is_file() and scratch.stat().st_size > 0,
                "unable to save verified candidate")
        os.link(scratch, output)  # atomic, fails if another writer claimed the name
    print("BLENDER_BATCH " + json.dumps({"ok": True, "output": output.name, **result},
          separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    try:
        main(sys.argv[sys.argv.index("--") + 1:])
    except Exception as exc:
        print(f"BLENDER_BATCH_ERROR {exc}", file=sys.stderr)
        raise
