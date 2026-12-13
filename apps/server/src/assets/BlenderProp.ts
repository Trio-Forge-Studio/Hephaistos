import { blenderScript } from "./BlenderScript.ts";

export const blenderVersion = "5.3.0";

const setup = String.raw`
import math
import os
import random
import sys

import bpy
from mathutils import Vector

if bpy.app.version_string != "${blenderVersion}":
    os._exit(78)

preset, color, seed = sys.argv[sys.argv.index("--") + 1:]
output = os.path.dirname(os.path.abspath(__file__))
rng = random.Random(int(seed))
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)


def material(name, hex_color, metallic=0.0):
    channels = [int(hex_color[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    rgba = tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels) + (1.0,)
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = rgba
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = rgba
    shader.inputs["Roughness"].default_value = 0.68
    shader.inputs["Metallic"].default_value = metallic
    return mat


def finish(name, mat):
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(mat)
    return obj


def box(name, pos, size, mat, bevel=0.035):
    bpy.ops.mesh.primitive_cube_add(size=1, location=pos)
    obj = finish(name, mat)
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    edge = obj.modifiers.new("Chamfer", "BEVEL")
    edge.width = bevel
    edge.segments = 1
    return obj


`;
const presets = String.raw`
palette = {
    "amber": ("dc984d", "a76135", "facb70"),
    "green": ("4d9870", "29644d", "a6ca71"),
    "blue": ("6b93c4", "465a98", "abd6dd"),
    "teal": ("47aba7", "29717c", "a7e4ca"),
    "red": ("cf6249", "8f403b", "ffaa7e"),
    "purple": ("a57bb8", "654c8b", "e1addf"),
    "gray": ("8b91a1", "5a6475", "c4cbd2"),
}
defaults = {
    "crate": ("amber",),
    "barrel": ("amber", "red"),
    "pine": ("green", "teal"),
    "mushroom": ("red", "amber", "purple"),
    "crystal": ("teal", "blue", "purple"),
    "rock": ("gray", "gray", "purple"),
}
base_color, shade_color, accent_color = palette[color or rng.choice(defaults[preset])]
base = material("Main", base_color)
shade = material("Shade", shade_color)
accent = material("Accent", accent_color)
wood = material("Dark wood", "674638")
steel = material("Forged metal", "44586a", 0.42)
brass = material("Hardware", "cfab68", 0.48)
ivory = material("Ivory", "efd1a5")


def cone(name, pos, bottom, top, depth, sides, mat):
    bpy.ops.mesh.primitive_cone_add(
        vertices=sides, radius1=bottom, radius2=top, depth=depth, location=pos)
    return finish(name, mat)


def stone(name, pos, size, mat, grounded=False):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1, location=pos)
    obj = finish(name, mat)
    obj.scale = size
    obj.rotation_euler.z = rng.uniform(0, math.tau)
    if grounded:
        for vertex in obj.data.vertices:
            vertex.co.z = max(vertex.co.z, -pos[2] / size[2])


def band(name, rings, sides, mat, face_mat=None):
    verts = [(r * math.cos(i * math.tau / sides), r * math.sin(i * math.tau / sides), z)
             for z, r in rings for i in range(sides)]
    faces = [tuple(reversed(range(sides)))]
    for row in range(len(rings) - 1):
        for i in range(sides):
            j = (i + 1) % sides
            faces.append((row * sides + i, row * sides + j,
                          (row + 1) * sides + j, (row + 1) * sides + i))
    faces.append(tuple(range(len(verts) - sides, len(verts))))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    mesh.materials.append(mat)
    if face_mat is not None:
        mesh.materials.append(face_mat)
        for polygon in list(mesh.polygons)[1:-1]:
            polygon.material_index = int((polygon.index - 1) % sides % 3 == 0)
    return obj


def crate():
    width = rng.uniform(1.48, 1.83)
    box("Inner case", (0, 0, 0.72), (width - 0.07, 1.34, 1.41), shade)
    for z in (0.25, 0.72, 1.19):
        plank = rng.choice((base, base, accent))
        for side in (-1, 1):
            box("Face plank", (0, side * 0.70, z), (width, 0.12, 0.45), plank)
            box("Side plank", (side * width / 2, 0, z), (0.12, 1.40, 0.45), plank)
    for z in (0.12, 1.33):
        box("Crate frame", (0, 0, z), (width + 0.2, 1.62, 0.24), wood)
    for x in (-width * 0.31, width * 0.31):
        box("Front brace", (x, -0.78, 0.72), (0.17, 0.13, 1.42), shade)
        box("Back brace", (x, 0.78, 0.72), (0.17, 0.13, 1.42), shade)
        for z in (0.26, 1.19):
            bolt = cone("Rivet", (x, -0.85, z), 0.052, 0.04, 0.035, 6, brass)
            bolt.rotation_euler.x = math.pi / 2
    for y in (-0.46, 0, 0.46):
        box("Lid board", (0, y, 1.46), (width + 0.03, 0.44, 0.11), base, 0.022)


def barrel():
    radius = rng.uniform(0.65, 0.83)
    sides = rng.choice((10, 12, 14))
    band("Staves", [(0, radius * 0.8), (0.22, radius * 0.91), (0.78, radius),
                   (1.34, radius * 0.91), (1.55, radius * 0.8)], sides, base, shade)
    for z, r in ((0.23, radius * 0.96), (1.33, radius * 0.96)):
        band("Forged hoop", [(z - 0.09, r * 0.98), (z - 0.05, r),
                             (z + 0.05, r), (z + 0.09, r * 0.98)], sides, steel)
    cone("Lid", (0, 0, 1.55), radius * 0.72, radius * 0.72, 0.08, sides, shade)
    box("Lid strap", (0, 0, 1.615), (radius * 1.2, 0.13, 0.09), brass)


def pine():
    h = rng.uniform(0.92, 1.19)
    cone("Trunk", (0, 0, 0.48 * h), 0.20, 0.13, 0.96 * h, 7, wood)
    for i, (z, r, depth) in enumerate(((0.98, 0.93, 1.08), (1.53, 0.73, 1.01),
                                       (2.03, 0.54, 0.97), (2.46, 0.34, 0.83))):
        layer = cone("Needle tier", (0, 0, z * h), r, 0.02, depth * h, 7,
                     (shade, base, base, accent)[i])
        layer.rotation_euler.z = rng.uniform(0, 0.9)
    for i in range(3):
        angle = i * math.tau / 3 + 0.3
        root = cone("Root", (math.cos(angle) * 0.18, math.sin(angle) * 0.18, 0.12),
                    0.115, 0.055, 0.37, 5, wood)
        root.rotation_euler = (0, -0.93, angle)


def mushroom():
    def cap(x, y, scale):
        cone("Stem", (x, y, 0.45 * scale), 0.22 * scale, 0.15 * scale, 0.90 * scale, 8, ivory)
        dome = band("Cap", [(0.70 * scale, 0.26 * scale), (0.82 * scale, 0.64 * scale),
                            (0.94 * scale, 0.72 * scale), (1.22 * scale, 0.50 * scale),
                            (1.36 * scale, 0.23 * scale)], 10, base, shade)
        dome.location = (x, y, 0)
        for i in range(5):
            angle = i * math.tau / 5 + rng.uniform(-0.15, 0.15)
            radius = rng.uniform(0.27, 0.44)
            spot = rng.uniform(0.065, 0.113) * scale
            stone("Cap spot", (x + math.cos(angle) * radius * scale,
                               y + math.sin(angle) * radius * scale, (1.46 - radius * 0.54) * scale),
                  (spot, spot, spot * 0.43), ivory)
    cap(-0.26, 0.10, rng.uniform(1.14, 1.35))
    cap(0.47, -0.28, rng.uniform(0.62, 0.79))


def crystal():
    h = rng.uniform(1.52, 1.84)
    stone("Rock base", (0, 0, 0.25), (0.93, 0.77, 0.41), material("Basalt", "3e5061"), grounded=True)
    for x, y, radius, height, tilt, mat in (
        (0.04, 0.06, 0.32, h, 0.13, base),
        (-0.39, 0.03, 0.21, h * 0.68, -0.43, accent),
        (0.30, -0.27, 0.17, h * 0.57, 0.45, shade),
        (0.19, 0.37, 0.18, h * 0.72, 0.25, base),
    ):
        shard = band("Crystal", [(0, radius * 0.77), (height * 0.72, radius),
                                  (height, radius * 0.035)], 6, mat, accent)
        shard.location = (x, y, 0.32)
        shard.rotation_euler = (rng.uniform(-0.24, 0.24), tilt, rng.uniform(0, 0.9))


def rock():
    for x, y, z, size, mat in (
        (-0.18, 0.03, 0.50, (0.92, 0.78, rng.uniform(0.63, 0.83)), base),
        (0.42, 0.23, 0.28, (0.66, 0.57, 0.44), shade),
        (0.32, -0.58, 0.13, (0.36, 0.32, 0.19), accent),
    ):
        stone("Boulder", (x, y, z), size, mat, grounded=True)


{"crate": crate, "barrel": barrel, "pine": pine, "mushroom": mushroom,
 "crystal": crystal, "rock": rock}[preset]()

`;

const validate = String.raw`
def validate():
    meshes = list(bpy.context.scene.objects)
    if not meshes or any(obj.type != "MESH" or obj.parent or not obj.visible_get() or obj.hide_render for obj in meshes):
        raise ValueError("Create at least one visible mesh and only unparented mesh objects.")
    bpy.ops.object.select_all(action="SELECT")
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.convert(target="MESH")
    meshes = list(bpy.context.scene.objects)
    for obj in meshes:
        triangles = len(obj.data.loop_triangles)
        if not 0 < triangles <= 20000:
            raise ValueError(f"{obj.name} has {triangles} triangles. Each mesh needs 1 to 20000.")
    return meshes


try:
    if not preset:
        build_script()
    meshes = validate()
except Exception as error:
    with open(os.path.join(output, "error.txt"), "w", encoding="utf-8") as file:
        file.write(f"{type(error).__name__}: {error}"[:1500])
    os._exit(79)
`;

const render = String.raw`
bpy.context.view_layer.update()
bounds = [obj.matrix_world @ vertex.co for obj in meshes for vertex in obj.data.vertices]
bottom = min(corner.z for corner in bounds)
height = max(corner.z for corner in bounds) - bottom
width = max(math.hypot(corner.x, corner.y) for corner in bounds) * 2
bpy.ops.object.select_all(action="DESELECT")
for obj in meshes:
    obj.location.z -= bottom
    obj.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.export_scene.fbx(filepath=os.path.join(output, "model.fbx"), use_selection=True, object_types={"MESH"},
                         axis_forward="-Z", axis_up="Y", bake_anim=False, add_leaf_bones=False)

box("Backdrop", (0, 0, -0.11), (200, 200, 0.2), material("Backdrop", "26394d"), 0)
bpy.ops.object.camera_add(location=(4.5, -6.5, 3.45 + height * 0.4))
camera = bpy.context.object
camera.rotation_euler = (Vector((0, 0, height * 0.45)) - camera.location).to_track_quat("-Z", "Y").to_euler()
camera.data.type = "ORTHO"
camera.data.ortho_scale = max(width * 1.24, height * 1.41)


def light(name, pos, watts, size, color):
    bpy.ops.object.light_add(type="AREA", location=pos)
    obj = bpy.context.object
    obj.name = name
    obj.rotation_euler = (Vector((0, 0, height / 2)) - obj.location).to_track_quat("-Z", "Y").to_euler()
    obj.data.energy = watts
    obj.data.shape = "DISK"
    obj.data.size = size
    obj.data.color = color


light("Key", (-3, -4, 6), 560, 4, (1.0, 0.88, 0.76))
light("Fill", (4, -1, 3), 280, 4, (0.77, 0.87, 1.0))
light("Rim", (0, 4, 5), 680, 3, (0.81, 0.93, 1.0))
scene = bpy.context.scene
scene.camera = camera
scene.world.color = (0.22, 0.22, 0.22)
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 12
scene.cycles.use_denoising = True
scene.render.threads_mode = "FIXED"
scene.render.threads = 2
scene.render.resolution_x = 192
scene.render.resolution_y = 192
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.filepath = os.path.join(output, "preview.png")
bpy.ops.render.render(write_still=True)
`;

export function blenderProp(script: boolean) {
  return setup + (script ? blenderScript : presets) + validate + render;
}
