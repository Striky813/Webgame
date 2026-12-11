"""生成一个简单的低多边形小人模型（GLB，无需外部资源）。

用法：
    python scripts/generate_player_glb.py

输出：frontend/games/orb_arena/assets/models/player.glb

结构：根节点 Player，下面 6 个部件节点（Body / Head / ArmL / ArmR / LegL / LegR），
四肢的枢轴在关节处，前端可以按名字旋转它们做走路动画。
"""

from __future__ import annotations

import json
import pathlib
import struct

OUT = pathlib.Path(__file__).resolve().parents[1] / "frontend/games/orb_arena/assets/models/player.glb"


def srgb_to_linear(hex_color: str) -> list[float]:
    value = hex_color.lstrip("#")
    channels = [int(value[i : i + 2], 16) / 255 for i in (0, 2, 4)]

    def convert(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return [round(convert(c), 4) for c in channels] + [1.0]


# 每个面 4 个顶点 + 2 个三角形
FACE_INDEX = [0, 1, 2, 0, 2, 3]


def box_geometry(center: tuple[float, float, float], size: tuple[float, float, float]):
    cx, cy, cz = center
    sx, sy, sz = size
    hx, hy, hz = sx / 2, sy / 2, sz / 2

    faces = [
        ((0, 0, 1), [(-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]),
        ((0, 0, -1), [(hx, -hy, -hz), (-hx, -hy, -hz), (-hx, hy, -hz), (hx, hy, -hz)]),
        ((1, 0, 0), [(hx, -hy, hz), (hx, -hy, -hz), (hx, hy, -hz), (hx, hy, hz)]),
        ((-1, 0, 0), [(-hx, -hy, -hz), (-hx, -hy, hz), (-hx, hy, hz), (-hx, hy, -hz)]),
        ((0, 1, 0), [(-hx, hy, hz), (hx, hy, hz), (hx, hy, -hz), (-hx, hy, -hz)]),
        ((0, -1, 0), [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, -hy, hz), (-hx, -hy, hz)]),
    ]

    positions: list[float] = []
    normals: list[float] = []
    indices: list[int] = []

    for normal, corners in faces:
        base = len(positions) // 3
        for x, y, z in corners:
            positions.extend([cx + x, cy + y, cz + z])
            normals.extend(normal)
        for offset in FACE_INDEX:
            indices.append(base + offset)

    return positions, normals, indices


PARTS = [
    # name, pivot, center（相对枢轴）, size, color
    ("Body", (0, 0, 0), (0, 1.05, 0), (0.72, 0.82, 0.42), "#6c8cff"),
    ("Head", (0, 0, 0), (0, 1.68, 0), (0.46, 0.46, 0.46), "#e8eef8"),
    ("ArmL", (0.46, 1.38, 0), (0, -0.28, 0), (0.16, 0.6, 0.16), "#34456b"),
    ("ArmR", (-0.46, 1.38, 0), (0, -0.28, 0), (0.16, 0.6, 0.16), "#34456b"),
    ("LegL", (0.18, 0.72, 0), (0, -0.36, 0), (0.2, 0.72, 0.2), "#26324a"),
    ("LegR", (-0.18, 0.72, 0), (0, -0.36, 0), (0.2, 0.72, 0.2), "#26324a"),
]


def pad(data: bytes, fill: bytes = b"\x00") -> bytes:
    remainder = len(data) % 4
    return data + fill * ((4 - remainder) % 4)


def main() -> None:
    binary = bytearray()
    buffer_views: list[dict] = []
    accessors: list[dict] = []
    meshes: list[dict] = []
    materials: list[dict] = []
    nodes: list[dict] = [{"name": "Player", "children": list(range(1, len(PARTS) + 1))}]

    for mesh_index, (name, pivot, center, size, color) in enumerate(PARTS):
        positions, normals, indices = box_geometry(center, size)

        pos_bytes = struct.pack(f"<{len(positions)}f", *positions)
        nrm_bytes = struct.pack(f"<{len(normals)}f", *normals)
        idx_bytes = struct.pack(f"<{len(indices)}H", *indices)

        pos_offset = len(binary)
        binary.extend(pos_bytes)
        nrm_offset = len(binary)
        binary.extend(nrm_bytes)
        binary.extend(pad(b"", b""))
        idx_offset = len(binary)
        binary.extend(idx_bytes)

        buffer_views.extend(
            [
                {"buffer": 0, "byteOffset": pos_offset, "byteLength": len(pos_bytes), "target": 34962},
                {"buffer": 0, "byteOffset": nrm_offset, "byteLength": len(nrm_bytes), "target": 34962},
                {"buffer": 0, "byteOffset": idx_offset, "byteLength": len(idx_bytes), "target": 34963},
            ]
        )

        px = [positions[i] for i in range(0, len(positions), 3)]
        py = [positions[i + 1] for i in range(0, len(positions), 3)]
        pz = [positions[i + 2] for i in range(0, len(positions), 3)]

        pos_accessor = len(accessors)
        accessors.append(
            {
                "bufferView": len(buffer_views) - 3,
                "componentType": 5126,
                "count": len(positions) // 3,
                "type": "VEC3",
                "min": [round(min(px), 3), round(min(py), 3), round(min(pz), 3)],
                "max": [round(max(px), 3), round(max(py), 3), round(max(pz), 3)],
            }
        )
        accessors.append(
            {"bufferView": len(buffer_views) - 2, "componentType": 5126, "count": len(normals) // 3, "type": "VEC3"}
        )
        accessors.append(
            {"bufferView": len(buffer_views) - 1, "componentType": 5123, "count": len(indices), "type": "SCALAR"}
        )

        materials.append(
            {
                "name": f"{name}Mat",
                "pbrMetallicRoughness": {
                    "baseColorFactor": srgb_to_linear(color),
                    "metallicFactor": 0.05,
                    "roughnessFactor": 0.75,
                },
            }
        )
        meshes.append(
            {
                "name": f"{name}Mesh",
                "primitives": [
                    {"attributes": {"POSITION": pos_accessor, "NORMAL": pos_accessor + 1}, "indices": pos_accessor + 2, "material": mesh_index}
                ],
            }
        )
        nodes.append({"name": name, "mesh": mesh_index, "translation": list(pivot)})

    binary.extend(pad(b"", b""))
    gltf = {
        "asset": {"version": "2.0", "generator": "game-platform generator"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": nodes,
        "meshes": meshes,
        "materials": materials,
        "buffers": [{"byteLength": len(binary)}],
        "bufferViews": buffer_views,
        "accessors": accessors,
    }

    json_bytes = pad(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), b" ")
    bin_bytes = pad(bytes(binary), b"\x00")

    total = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    glb = bytearray()
    glb.extend(b"glTF")
    glb.extend(struct.pack("<II", 2, total))
    glb.extend(struct.pack("<I", len(json_bytes)))
    glb.extend(b"JSON")
    glb.extend(json_bytes)
    glb.extend(struct.pack("<I", len(bin_bytes)))
    glb.extend(b"BIN\x00")
    glb.extend(bin_bytes)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(glb)
    print(f"已生成 {OUT}（{len(glb)} 字节）")


if __name__ == "__main__":
    main()
