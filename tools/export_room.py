"""Turns a room rebuilt in Blender into a .glb file for "Add room" in the viewer.

    blender -b ROOM.blend -P tools/export_room.py -- ROOM.json OUT.glb

ROOM.json says which Blender pieces make up each object. Keep it beside the .blend, never in this
repository. Patterns are matched against "Collection/Piece name"; the first match wins:

    {"name": "Living room",
     "skip": ["^Surroundings/"],
     "objects": [{"name": "Sofa", "category": "Furniture", "match": ["^Sofa/"]}]}

The first run adds an "id" to the room and to every object. Leave those alone: documents in the
viewer are attached to them, so they must stay the same when the room is exported again.

The room is lined up by its walls and floors, which must come from the house model and still have
their Revit IDs in their names ("...:2323986"). They are only used for this, never exported.
"""
import json
import os
import re
import struct
import sys
import tempfile
import uuid

import bpy
import numpy as np

config_path, out_path = sys.argv[sys.argv.index("--") + 1:]
HERE = os.path.dirname(os.path.abspath(__file__))
MANIFEST = os.path.join(HERE, "../web/public/models/manifest.json")
# Most triangles for one piece and for one whole object. Anything finer is simplified, or phones would struggle.
MAX_PIECE = 4000
MAX_OBJECT = 60_000
MAX_TEXTURE = 1024

with open(config_path, encoding="utf-8") as f:
    config = json.load(f)
for thing in (config, *config["objects"]):
    thing.setdefault("id", str(uuid.uuid4()))
if len({o["id"] for o in config["objects"]}) != len(config["objects"]):
    sys.exit("Two objects in the .json have the same id")

with open(MANIFEST, encoding="utf-8") as f:
    house = json.load(f)
depsgraph = bpy.context.evaluated_depsgraph_get()
Y_UP = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)


# ---- Where the room is in the house ---------------------------------------------------------

def line_up(shell):
    """Quarter turn and shift that put the room's walls onto the same walls in the house model."""
    known = {e["revitId"]: e for e in house["elements"]}
    pairs = []
    for o in shell:
        e = known.get(int(re.search(r":(\d{5,})(:\d+)?$", o.name).group(1)))
        if e:
            corners = np.array([o.matrix_world @ v.co for v in o.data.vertices]) @ Y_UP.T
            pairs.append((corners, np.array([e["min"], e["max"]])))
    best = None
    for turn in range(4):
        c, s = [(1, 0), (0, 1), (-1, 0), (0, -1)][turn]
        rot = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], float)
        diffs = []
        for corners, there in pairs:
            p = corners @ rot.T
            diffs.append(there - np.array([p.min(0), p.max(0)]))
        d = np.concatenate(diffs)
        # Walls cut off at the room's edge don't match on that side, so go by what most sides say.
        shift = np.array([max(d[:, a], key=lambda v: (np.abs(d[:, a] - v) < 0.004).sum()) for a in range(3)])
        near = [np.abs(d[:, a] - shift[a]) < 0.004 for a in range(3)]
        shift = np.array([d[near[a], a].mean() for a in range(3)])
        votes = [int(n.sum()) for n in near]
        if best is None or sum(votes) > sum(best[2]):
            best = (rot, shift, votes, turn)
    rot, shift, votes, turn = best
    print(f"LINED UP on {len(pairs)} walls and floors: turned {turn * 90} deg, moved {shift.round(4)}, sides agreeing {votes}")
    if min(votes) < 4:
        sys.exit("The room could not be lined up with the house model")
    return rot, shift


# ---- Materials ------------------------------------------------------------------------------

textures = {}
averages = {}


def to_srgb(c):
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 0) ** (1 / 2.4) - 0.055)


def shine(m):
    """(how metallic, how rough), in steps so that near-equal materials are still drawn together."""
    b = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if m and m.use_nodes else None
    if not b:
        return 0.0, 0.85
    metal, rough = b.inputs["Metallic"], b.inputs["Roughness"]
    return (0.0 if metal.is_linked else round(metal.default_value, 1),
            0.85 if rough.is_linked else min(1.0, max(0.05, round(rough.default_value * 10) / 10)))


def upstream_image(socket, depth=0):
    if not socket.is_linked or depth > 8:
        return None
    node = socket.links[0].from_node
    if node.type == "TEX_IMAGE" and node.image:
        return node
    for i in node.inputs:
        found = upstream_image(i, depth + 1)
        if found:
            return found
    return None


def texture(image):
    """The picture as a small JPEG."""
    if image.name not in textures:
        copy = image.copy()
        w, h = copy.size
        if max(w, h) > MAX_TEXTURE:
            k = MAX_TEXTURE / max(w, h)
            copy.scale(max(1, round(w * k)), max(1, round(h * k)))
        path = os.path.join(tempfile.mkdtemp(), "t.jpg")
        copy.filepath_raw, copy.file_format = path, "JPEG"
        copy.save(quality=85)
        averages[len(textures)] = np.array(copy.pixels[:]).reshape(-1, copy.channels)[:, :3].mean(0)
        with open(path, "rb") as f:
            textures[image.name] = (len(textures), f.read())
        os.remove(path)
        bpy.data.images.remove(copy)
    return textures[image.name][0]


def describe(m):
    """(colour, opacity, texture number or None, texture mapping)."""
    if not m:
        return (0.6, 0.6, 0.6), 1.0, None, None
    if not m.use_nodes:
        return tuple(m.diffuse_color[:3]), 1.0, None, None
    b = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if not b:  # sheer fabric and the like
        return tuple(m.diffuse_color[:3]), 0.4, None, None
    see_through = b.inputs["Transmission Weight"].default_value > 0.5 or b.inputs["Alpha"].default_value < 0.9
    opacity = 0.3 if see_through else 1.0
    image = upstream_image(b.inputs["Base Color"])
    if image:
        mapping, coord = None, None
        if image.inputs["Vector"].is_linked:
            n = image.inputs["Vector"].links[0].from_node
            if n.type == "MAPPING":
                mapping = [np.array(n.inputs[k].default_value) for k in ("Location", "Rotation", "Scale")]
                coord = n.inputs["Vector"].links[0].from_socket.name if n.inputs["Vector"].is_linked else None
            else:
                coord = image.inputs["Vector"].links[0].from_socket.name
        if coord in (None, "UV"):
            return (1.0, 1.0, 1.0), opacity, texture(image.image), mapping
        px = np.array(image.image.pixels[:]).reshape(-1, image.image.channels)[:, :3]
        return tuple(((px.mean(0) + 0.055) / 1.055) ** 2.4), opacity, None, None
    return tuple(b.inputs["Base Color"].default_value[:3]), opacity, None, None


# ---- Geometry -------------------------------------------------------------------------------

def triangles(o):
    """Corners of every triangle of one piece: position, normal, texture position, material."""
    e = o.evaluated_get(depsgraph)
    me = e.to_mesh()
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    corners = np.empty(n * 3, np.int32)
    me.loop_triangles.foreach_get("loops", corners)
    slot = np.empty(n, np.int32)
    me.loop_triangles.foreach_get("material_index", slot)
    vertex = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get("vertex_index", vertex)
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    normals = np.empty(len(me.loops) * 3)
    me.corner_normals.foreach_get("vector", normals)
    uv = np.zeros((len(me.loops), 2))
    if me.uv_layers.active:
        flat = np.empty(len(me.loops) * 2)
        me.uv_layers.active.uv.foreach_get("vector", flat)
        uv = flat.reshape(-1, 2)
    m = np.array(e.matrix_world)
    p = co.reshape(-1, 3)[vertex[corners]] @ m[:3, :3].T + m[:3, 3]
    nn = normals.reshape(-1, 3)[corners] @ np.linalg.inv(m[:3, :3])
    uvs = uv[corners]
    if np.linalg.det(m[:3, :3]) < 0:  # mirrored pieces would be inside out
        order = np.arange(n * 3).reshape(-1, 3)[:, ::-1].ravel()
        p, nn, uvs = p[order], nn[order], uvs[order]
    slots = [s.material for s in o.material_slots]
    e.to_mesh_clear()
    return p, nn / np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-9), uvs, slot, slots


def simplify(objects):
    """Adds the simplifying step to every piece that needs it, all at once because each update is slow."""
    count = {o: sum(len(p.vertices) - 2 for p in o.evaluated_get(depsgraph).data.polygons) if o.type == "MESH" else 0
             for o in objects}
    whole = min(1, MAX_OBJECT / max(1, sum(min(n, MAX_PIECE) for n in count.values())))
    for o, n in count.items():
        ratio = whole * min(1, MAX_PIECE / max(1, n))
        if ratio < 1 and n > 50:
            o.modifiers.new("simplify", "DECIMATE").ratio = ratio


def is_closed(p):
    """Every edge used equally in both directions: only then can a cut through it be filled."""
    _, ids = np.unique(np.round(p, 4), axis=0, return_inverse=True)
    t = ids.reshape(-1, 3)
    a = np.concatenate([t[:, 0], t[:, 1], t[:, 2]])
    b = np.concatenate([t[:, 1], t[:, 2], t[:, 0]])
    k = np.minimum(a, b) * (ids.max() + 1) + np.maximum(a, b)
    _, inv = np.unique(k, return_inverse=True)
    return bool((np.bincount(inv, np.sign(b - a)) == 0).all())


# ---- Sorting the pieces into objects --------------------------------------------------------

def full_name(o):
    return f"{o.users_collection[0].name if o.users_collection else ''}/{o.name}"


pieces = [o for o in bpy.context.scene.objects if o.type in ("MESH", "CURVE", "SURFACE", "FONT")]
shell = [o for o in pieces if o.type == "MESH" and re.search(r"Ifc.*:\d{5,}(:\d+)?$", o.name)]
rot, shift = line_up(shell)
place = rot @ Y_UP

members = {o["id"]: [] for o in config["objects"]}
unknown = []
for o in pieces:
    name = full_name(o)
    if o in shell or any(re.search(r, name) for r in config.get("skip", [])):
        continue
    owner = next((c for c in config["objects"] if any(re.search(r, name) for r in c["match"])), None)
    members[owner["id"]].append(o) if owner else unknown.append(name)
if unknown:
    sys.exit("Not in the .json, so add these to an object or to skip:\n  " + "\n  ".join(unknown[:60]))

for group in members.values():
    simplify(group)
bpy.context.view_layer.update()
depsgraph = bpy.context.evaluated_depsgraph_get()

# ---- Writing the file -----------------------------------------------------------------------

blob = bytearray()
gltf = {
    "asset": {"version": "2.0", "generator": "house-viewer export_room"},
    "extensionsUsed": ["KHR_mesh_quantization"], "extensionsRequired": ["KHR_mesh_quantization"],
    "scene": 0, "nodes": [], "meshes": [], "materials": [], "accessors": [], "bufferViews": [],
}


def view(data, target=None, stride=None):
    while len(blob) % 4:
        blob.append(0)
    v = {"buffer": 0, "byteOffset": len(blob), "byteLength": len(data)}
    if target:
        v["target"] = target
    if stride:
        v["byteStride"] = stride
    blob.extend(data)
    gltf["bufferViews"].append(v)
    return len(gltf["bufferViews"]) - 1


def accessor(array, kind, component, target, normalized=False, stride=None, **extra):
    a = {"bufferView": view(array.tobytes(), target, stride), "componentType": component, "count": len(array), "type": kind, **extra}
    if normalized:
        a["normalized"] = True
    gltf["accessors"].append(a)
    return len(gltf["accessors"]) - 1


material_numbers = {}


def material_number(opacity, tex, metal, rough):
    """Plain colours are stored per corner, so hundreds of book colours still need one material."""
    key = (opacity, tex, metal, rough)
    if key not in material_numbers:
        pbr = {"metallicFactor": metal, "roughnessFactor": rough, "baseColorFactor": [1, 1, 1, opacity]}
        if tex is not None:
            pbr["baseColorTexture"] = {"index": tex}
        m = {"pbrMetallicRoughness": pbr, "doubleSided": True}
        if opacity < 1:
            m["alphaMode"] = "BLEND"
        material_numbers[key] = len(gltf["materials"])
        gltf["materials"].append(m)
    return material_numbers[key]


total = 0
for c in config["objects"]:
    if not members[c["id"]]:
        sys.exit(f"Nothing matches {c['name']}")
    buckets = {}
    everything = []
    cut, area = np.zeros(3), 0.0
    for o in members[c["id"]]:
        p, n, uv, slot, slots = triangles(o)
        if not len(p):
            continue
        p = p @ place.T + shift
        n = n @ place.T
        everything.append(p)
        for s in np.unique(slot):
            color, opacity, tex, mapping = describe(slots[s] if s < len(slots) else None)
            pick = np.repeat(slot == s, 3)
            if opacity == 1:
                t = p[pick].reshape(-1, 3, 3)
                size = np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1).sum()
                shown = averages[tex] if tex is not None else to_srgb(np.array(color))
                cut, area = cut + shown * size, area + size
            q = uv[pick]
            if mapping:
                loc, turn, scale = mapping
                q = q * scale[:2]
                a = turn[2]
                q = q @ np.array([[np.cos(a), np.sin(a)], [-np.sin(a), np.cos(a)]]) + loc[:2]
            rgba = np.tile(np.array([*np.clip(color, 0, 1), 1.0]) * 65535, (pick.sum(), 1))
            buckets.setdefault(material_number(opacity, tex, *shine(slots[s] if s < len(slots) else None)), []).append((p[pick], n[pick], q * [1, -1] + [0, 1], rgba))
    everything = np.concatenate(everything)
    primitives = []
    count = 0
    for m, parts in buckets.items():
        p, n, uv, rgba = (np.concatenate(x) for x in zip(*parts))
        rows = np.concatenate([np.round(p, 4), np.round(n * 127), np.round(uv, 4), np.round(rgba)], axis=1)
        unique, index = np.unique(rows, axis=0, return_inverse=True)
        index = index.reshape(-1).astype(np.uint32)
        pos = unique[:, :3].astype(np.float32)
        nor = np.zeros((len(unique), 4), np.int8)
        nor[:, :3] = unique[:, 3:6]
        attributes = {
            "POSITION": accessor(pos, "VEC3", 5126, 34962, min=pos.min(0).tolist(), max=pos.max(0).tolist()),
            "NORMAL": accessor(nor, "VEC3", 5120, 34962, True, 4),
            "COLOR_0": accessor(unique[:, 8:12].astype(np.uint16), "VEC4", 5123, 34962, True),
        }
        if "baseColorTexture" in gltf["materials"][m]["pbrMetallicRoughness"]:
            attributes["TEXCOORD_0"] = accessor(unique[:, 6:8].astype(np.float32), "VEC2", 5126, 34962)
        primitives.append({"attributes": attributes, "indices": accessor(index, "SCALAR", 5125, 34963), "material": m})
        count += len(index) // 3
    closed = is_closed(everything)
    gltf["meshes"].append({"primitives": primitives})
    gltf["nodes"].append({
        "name": c["name"], "mesh": len(gltf["meshes"]) - 1,
        "extras": {"id": c["id"], "category": c.get("category", "Furniture"), "closed": closed,
                   "color": "#" + "".join(f"{int(v * 255 + 0.5):02x}" for v in np.clip(cut / max(area, 1e-9), 0, 1))},
    })
    total += count
    print(f"OBJECT {c['name']}: {len(members[c['id']])} pieces, {count} triangles, {'solid' if closed else 'open'}, "
          f"{everything.min(0).round(2)} to {everything.max(0).round(2)}")

gltf["scenes"] = [{
    "nodes": list(range(len(gltf["nodes"]))),
    "extras": {"room": {"id": config["id"], "name": config["name"], "origin": house["origin"]}},
}]
if textures:
    gltf["images"] = [{"bufferView": view(data), "mimeType": "image/jpeg"} for _, data in textures.values()]
    gltf["samplers"] = [{"magFilter": 9729, "minFilter": 9987}]
    gltf["textures"] = [{"source": i, "sampler": 0} for i in range(len(textures))]
while len(blob) % 4:
    blob.append(0)
gltf["buffers"] = [{"byteLength": len(blob)}]
head = json.dumps(gltf, separators=(",", ":"), ensure_ascii=False).encode()
head += b" " * (-len(head) % 4)
with open(out_path, "wb") as f:
    f.write(struct.pack("<4sII", b"glTF", 2, 28 + len(head) + len(blob)))
    f.write(struct.pack("<I4s", len(head), b"JSON") + head)
    f.write(struct.pack("<I4s", len(blob), b"BIN\0") + blob)
with open(config_path, "w", encoding="utf-8") as f:
    json.dump(config, f, indent=2, ensure_ascii=False)
print(f"DONE {len(config['objects'])} objects, {total} triangles, {os.path.getsize(out_path) / 1e6:.1f} MB")
