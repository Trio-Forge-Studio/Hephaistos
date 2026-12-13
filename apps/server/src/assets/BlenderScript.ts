export const blenderScript = String.raw`
import ast
import builtins
import bmesh
import mathutils
from types import SimpleNamespace


def build_script():
    ops = SimpleNamespace(
        mesh=SimpleNamespace(**{key: getattr(bpy.ops.mesh, key) for key in dir(bpy.ops.mesh)
                                if key.startswith("primitive_") and key.endswith("_add")}),
        object=SimpleNamespace(select_all=bpy.ops.object.select_all,
                               transform_apply=bpy.ops.object.transform_apply,
                               modifier_apply=bpy.ops.object.modifier_apply))
    api = SimpleNamespace(ops=ops,
        data=SimpleNamespace(meshes=bpy.data.meshes, objects=bpy.data.objects, materials=bpy.data.materials),
        context=bpy.context)
    modules = {"bpy": api, "bmesh": bmesh, "mathutils": mathutils, "math": math, "random": random}
    forbidden_calls = set("exec eval compile open __import__ getattr setattr delattr globals locals vars input breakpoint".split())
    forbidden = forbidden_calls | set("""
        wm utils app path msgbus script text texts libraries preferences handlers driver_namespace
        filepath render render_engine images sounds fonts movies movieclips cache_files volumes
        addons window_manager blend_data load save reload write pack unpack as_pointer from_address
        path_resolve path_from_id bl_rna rna_type socket connect urlopen system popen
        driver_add animation_data_create keyframe_insert format format_map
        gi_frame gi_code cr_frame ag_frame f_globals f_builtins f_locals tb_frame
    """.split())

    def check(name):
        if name.startswith("_") or name in forbidden or name.startswith(("save", "export", "import", "render", "filepath")):
            raise ValueError("Forbidden name: " + name)

    def allowed_import(name, globals=None, locals=None, fromlist=(), level=0):
        if level or name not in modules:
            raise ValueError("Forbidden import: " + name)
        for key in fromlist or ():
            check(key)
            if key == "*":
                raise ValueError("Wildcard imports are not allowed")
        return modules[name]

    with open(os.path.join(output, "mesh.py"), encoding="utf-8") as file:
        tree = ast.parse(file.read(), filename="mesh.py")
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                allowed_import(alias.name)
        elif isinstance(node, ast.ImportFrom):
            allowed_import(node.module or "", fromlist=[alias.name for alias in node.names], level=node.level)
        elif isinstance(node, ast.Attribute):
            check(node.attr)
        elif isinstance(node, ast.Name) and (node.id in forbidden_calls or node.id.startswith("__")):
            check(node.id)
        elif isinstance(node, ast.MatchClass):
            for name in node.kwd_attrs:
                check(name)
        elif isinstance(node, ast.ClassDef):
            raise ValueError("Classes are not allowed")

    safe = {name: getattr(builtins, name) for name in """
        abs all any bool dict divmod enumerate filter float int len list map max min pow range reversed
        round set slice sorted str sum tuple zip isinstance Exception ValueError RuntimeError
    """.split()}
    safe["__import__"] = allowed_import
    random.seed(int(seed))
    exec(compile(tree, "mesh.py", "exec"), {"__builtins__": safe, "seed": int(seed)})
`;
