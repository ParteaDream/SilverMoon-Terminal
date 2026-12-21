using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Numerics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace AnimeStudio
{
    /// <summary>
    /// glTF 2.0 导出（分离式 .gltf + .bin，或单文件 .glb）。
    ///
    /// 为什么需要它：OBJ 无法承载骨骼蒙皮与动画，而原神的角色/怪物资源全部是
    /// SkinnedMeshRenderer + 骨骼动画。上游用 FBX SDK 解决这件事，macOS 上
    /// 没有可用的 arm64 FBX SDK，因此这里用 glTF 作为等价载体——glTF 是开放标准，
    /// Blender / Unity / Unreal / three.js / Godot 均可直接导入，且蒙皮与动画语义完整。
    ///
    /// 实现范围：
    ///   - 节点树（<see cref="ImportedFrame"/> → nodes）
    ///   - 网格 / 子网格 → mesh.primitives
    ///   - 顶点属性 POSITION / NORMAL / TEXCOORD_0 / COLOR_0
    ///   - 蒙皮 JOINTS_0 / WEIGHTS_0 + skins（<see cref="ImportedBone"/>）
    ///   - 材质 PBR（baseColor / metallic-roughness），贴图内嵌到 images
    ///   - 动画（<see cref="ImportedKeyframedAnimation"/>，可选，走 translation/rotation/scale 采样）
    ///
    /// 未实现（明确记录而非静默丢弃）：morph targets（形变目标）、KHR_materials_*
    /// 扩展、稀疏 accessor、动画的 CUBICSPLINE 插值（统一按 LINEAR 写出）。
    /// </summary>
    public static class GltfExporter
    {
        private const uint GltfMagic = 0x46546C67; // "glTF"
        private const uint GlbVersion = 2;
        private const uint GlbChunkJson = 0x4E4F534A; // "JSON"
        private const uint GlbChunkBin = 0x004E4942;  // "BIN\0"

        public static void Export(string path, IImported imported, ModelExportOptions options)
        {
            var dir = Path.GetDirectoryName(Path.GetFullPath(path));
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);

            var builder = new Builder(imported, options);
            var gltf = builder.Build();

            var isGlb = options.Format == ModelFormat.Glb ||
                        string.Equals(Path.GetExtension(path), ".glb", StringComparison.OrdinalIgnoreCase);

            if (isGlb)
            {
                WriteGlb(path, gltf, builder.BinaryChunk);
            }
            else
            {
                var baseName = Path.GetFileNameWithoutExtension(path);
                var binName = baseName + ".bin";
                gltf["buffers"]![0]!["uri"] = binName;
                File.WriteAllBytes(Path.Combine(dir ?? ".", binName), builder.BinaryChunk.ToArray());
                File.WriteAllText(path, gltf.ToJsonString(JsonOpts), new UTF8Encoding(false));
            }
        }

        private static readonly JsonSerializerOptions JsonOpts = new()
        {
            WriteIndented = true,
            Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        };

        private static void WriteGlb(string path, JsonNode gltf, MemoryStream bin)
        {
            var binBytes = bin.ToArray();
            gltf["buffers"]![0]!.AsObject().Remove("uri");

            // GLB 要求 JSON chunk 以 0x20 空格补齐到 4 字节，BIN chunk 以 0x00 补齐
            var jsonBytes = Encoding.UTF8.GetBytes(gltf.ToJsonString(JsonOpts));
            var jsonPadded = PadTo4(jsonBytes, 0x20);
            var binPadded = PadTo4(binBytes, 0x00);

            using var fs = File.Create(path);
            using var w = new BinaryWriter(fs);
            var total = 12 + 8 + jsonPadded.Length + (binPadded.Length > 0 ? 8 + binPadded.Length : 0);

            w.Write(GltfMagic);
            w.Write(GlbVersion);
            w.Write(total);
            w.Write(jsonPadded.Length);
            w.Write(GlbChunkJson);
            w.Write(jsonPadded);
            if (binPadded.Length > 0)
            {
                w.Write(binPadded.Length);
                w.Write(GlbChunkBin);
                w.Write(binPadded);
            }
        }

        private static byte[] PadTo4(byte[] data, byte pad)
        {
            var rem = data.Length % 4;
            if (rem == 0) return data;
            var result = new byte[data.Length + (4 - rem)];
            Array.Copy(data, result, data.Length);
            for (int i = data.Length; i < result.Length; i++) result[i] = pad;
            return result;
        }

        // ─────────────────────────────────────────────────────────────────────
        // 构建器
        // ─────────────────────────────────────────────────────────────────────

        private sealed class Builder
        {
            private readonly IImported _imported;
            private readonly ModelExportOptions _options;

            private readonly JsonArray _nodes = new();
            private readonly JsonArray _meshes = new();
            private readonly JsonArray _accessors = new();
            private readonly JsonArray _bufferViews = new();
            private readonly JsonArray _materials = new();
            private readonly JsonArray _images = new();
            private readonly JsonArray _textures = new();
            private readonly JsonArray _samplers = new();
            private readonly JsonArray _skins = new();
            private readonly JsonArray _animations = new();

            private readonly Dictionary<ImportedFrame, int> _frameToNode = new();
            private readonly Dictionary<string, int> _materialIndex = new(StringComparer.Ordinal);
            private readonly Dictionary<string, int> _imageIndex = new(StringComparer.Ordinal);
            private readonly Dictionary<string, int> _textureIndex = new(StringComparer.Ordinal);

            public MemoryStream BinaryChunk { get; } = new();

            public Builder(IImported imported, ModelExportOptions options)
            {
                _imported = imported;
                _options = options;
            }

            public JsonNode Build()
            {
                // 1) 材质与贴图先建，网格 primitive 要引用材质下标
                BuildImagesAndTextures();
                BuildMaterials();

                // 2) 节点树 + 网格绑定
                BuildNodeTree();

                // 3) 蒙皮
                if (_options.exportSkins) BuildSkins();

                // 4) 动画
                if (_options.exportAnimations) BuildAnimations();

                var root = new JsonObject
                {
                    ["asset"] = new JsonObject
                    {
                        ["version"] = "2.0",
                        ["generator"] = "析构万理 (SilverMoon Terminal) — AnimeStudio macOS port",
                    },
                };

                if (_nodes.Count > 0) root["scene"] = 0;
                if (_nodes.Count > 0) root["scenes"] = new JsonArray { new JsonObject { ["nodes"] = RootNodeIndices() } };
                if (_nodes.Count > 0) root["nodes"] = _nodes;
                if (_meshes.Count > 0) root["meshes"] = _meshes;
                if (_materials.Count > 0) root["materials"] = _materials;
                if (_images.Count > 0) root["images"] = _images;
                if (_textures.Count > 0) root["textures"] = _textures;
                if (_samplers.Count > 0) root["samplers"] = _samplers;
                if (_skins.Count > 0) root["skins"] = _skins;
                if (_animations.Count > 0) root["animations"] = _animations;
                if (_accessors.Count > 0) root["accessors"] = _accessors;
                if (_bufferViews.Count > 0) root["bufferViews"] = _bufferViews;

                root["buffers"] = new JsonArray
                {
                    new JsonObject { ["byteLength"] = BinaryChunk.Length },
                };

                return root;
            }

            private JsonArray RootNodeIndices()
            {
                var arr = new JsonArray();
                var root = _imported.RootFrame;
                if (root != null && _frameToNode.TryGetValue(root, out var idx))
                {
                    arr.Add(idx);
                }
                else
                {
                    // 没有 RootFrame 时把所有顶层网格节点作为场景根
                    for (int i = 0; i < _nodes.Count; i++) arr.Add(i);
                }
                return arr;
            }

            // ── 贴图 ────────────────────────────────────────────────────────

            private void BuildImagesAndTextures()
            {
                if (_imported.TextureList == null || _imported.TextureList.Count == 0) return;

                foreach (var tex in _imported.TextureList)
                {
                    if (string.IsNullOrEmpty(tex.Name) || tex.Data == null || tex.Data.Length == 0) continue;
                    if (_imageIndex.ContainsKey(tex.Name)) continue;

                    var ext = SniffImageExtension(tex.Data);
                    if (ext == null)
                    {
                        Logger.Verbose($"[GltfExporter] skipping unsupported texture payload: {tex.Name}");
                        continue;
                    }

                    var viewIdx = AddBufferView(tex.Data, null);
                    _imageIndex[tex.Name] = _images.Count;
                    _images.Add(new JsonObject
                    {
                        ["name"] = tex.Name,
                        ["mimeType"] = ext == "png" ? "image/png" : "image/jpeg",
                        ["bufferView"] = viewIdx,
                    });
                }

                _samplers.Add(new JsonObject
                {
                    ["magFilter"] = 9729, // LINEAR
                    ["minFilter"] = 9987, // LINEAR_MIPMAP_LINEAR
                    ["wrapS"] = 10497,    // REPEAT
                    ["wrapT"] = 10497,
                });
            }

            private static string SniffImageExtension(byte[] data)
            {
                if (data.Length >= 8 &&
                    data[0] == 0x89 && data[1] == 0x50 && data[2] == 0x4E && data[3] == 0x47) return "png";
                if (data.Length >= 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF) return "jpg";
                return null; // OBJ/MTL 之外的 DDS/KTX 等不内嵌，交由贴图导出通道处理
            }

            private int TextureFor(string name)
            {
                if (string.IsNullOrEmpty(name) || !_imageIndex.TryGetValue(name, out var imgIdx)) return -1;
                if (_textureIndex.TryGetValue(name, out var t)) return t;

                var idx = _textures.Count;
                _textures.Add(new JsonObject { ["sampler"] = 0, ["source"] = imgIdx });
                _textureIndex[name] = idx;
                return idx;
            }

            // ── 材质 ────────────────────────────────────────────────────────

            private void BuildMaterials()
            {
                if (_imported.MaterialList == null) return;

                foreach (var mat in _imported.MaterialList)
                {
                    if (mat == null) continue;
                    var key = mat.Name ?? $"material_{_materials.Count}";
                    if (_materialIndex.ContainsKey(key)) continue;

                    var pbr = new JsonObject
                    {
                        ["baseColorFactor"] = new JsonArray(mat.Diffuse.R, mat.Diffuse.G, mat.Diffuse.B,
                            mat.Transparency > 0 ? Math.Clamp(1f - mat.Transparency, 0f, 1f) : 1f),
                        ["metallicFactor"] = 0.0,
                        ["roughnessFactor"] = Math.Clamp(1f - mat.Shininess, 0.04f, 1f),
                    };

                    if (mat.Textures != null)
                    {
                        foreach (var t in mat.Textures)
                        {
                            var texIdx = TextureFor(t.Name);
                            if (texIdx < 0) continue;

                            // Dest 语义沿用 AssetStudio 的 MaterialTexture 约定
                            if (t.Dest == 0) pbr["baseColorTexture"] = new JsonObject { ["index"] = texIdx };
                            else if (t.Dest == 1) pbr["metallicRoughnessTexture"] = new JsonObject { ["index"] = texIdx };
                        }
                    }

                    _materialIndex[key] = _materials.Count;
                    _materials.Add(new JsonObject
                    {
                        ["name"] = key,
                        ["pbrMetallicRoughness"] = pbr,
                        ["doubleSided"] = true,
                    });
                }
            }

            private int MaterialIndexFor(string name)
            {
                if (string.IsNullOrEmpty(name)) return -1;
                return _materialIndex.TryGetValue(name, out var i) ? i : -1;
            }

            // ── 节点树 / 网格 ───────────────────────────────────────────────

            private void BuildNodeTree()
            {
                var root = _imported.RootFrame;
                if (root != null)
                {
                    AddFrameRecursive(root, -1);
                    return;
                }

                // 无节点树：每个网格单独成一个根节点
                var meshes = _imported.MeshList ?? new List<ImportedMesh>();
                for (int i = 0; i < meshes.Count; i++)
                {
                    var meshIdx = BuildMesh(meshes[i]);
                    var node = new JsonObject { ["name"] = $"mesh_{i}" };
                    if (meshIdx >= 0) node["mesh"] = meshIdx;
                    _nodes.Add(node);
                }
            }

            private int AddFrameRecursive(ImportedFrame frame, int parentIdx)
            {
                var node = new JsonObject { ["name"] = frame.Name ?? "node" };

                var t = frame.LocalPosition;
                var r = frame.LocalRotation;
                var s = frame.LocalScale;
                if (t.X != 0 || t.Y != 0 || t.Z != 0)
                    node["translation"] = new JsonArray(t.X, t.Y, t.Z);
                if (r.X != 0 || r.Y != 0 || r.Z != 0 || r.W != 1)
                    node["rotation"] = new JsonArray(r.X, r.Y, r.Z, r.W);
                if (s.X != 1 || s.Y != 1 || s.Z != 1)
                    node["scale"] = new JsonArray(s.X, s.Y, s.Z);

                var selfIdx = _nodes.Count;
                _nodes.Add(node);
                _frameToNode[frame] = selfIdx;

                if (parentIdx >= 0)
                {
                    var parent = _nodes[parentIdx]!.AsObject();
                    if (!parent.ContainsKey("children")) parent["children"] = new JsonArray();
                    parent["children"]!.AsArray().Add(selfIdx);
                }

                // 该节点对应的网格：按 Path 匹配
                var mesh = ImportedHelpers.FindMesh(frame.Path, _imported.MeshList);
                if (mesh != null)
                {
                    var meshIdx = BuildMesh(mesh);
                    if (meshIdx >= 0) node["mesh"] = meshIdx;

                    // 记录哪根节点带蒙皮，供 BuildSkins 使用
                    if (mesh.BoneList != null && mesh.BoneList.Count > 0)
                    {
                        _skinnedNodes.Add((selfIdx, mesh));
                    }
                }

                for (int i = 0; i < frame.Count; i++)
                {
                    AddFrameRecursive(frame[i], selfIdx);
                }

                return selfIdx;
            }

            private readonly List<(int nodeIdx, ImportedMesh mesh)> _skinnedNodes = new();
            private readonly Dictionary<int, int> _nodeToSkin = new();

            private int BuildMesh(ImportedMesh mesh)
            {
                if (mesh?.VertexList == null || mesh.VertexList.Count == 0) return -1;

                var primitives = new JsonArray();
                var submeshes = mesh.SubmeshList ?? new List<ImportedSubmesh>();

                if (submeshes.Count == 0)
                {
                    var p = BuildPrimitive(mesh, null);
                    if (p != null) primitives.Add(p);
                }
                else
                {
                    foreach (var sub in submeshes)
                    {
                        var p = BuildPrimitive(mesh, sub);
                        if (p != null) primitives.Add(p);
                    }
                }

                if (primitives.Count == 0) return -1;

                _meshes.Add(new JsonObject
                {
                    ["name"] = string.IsNullOrEmpty(mesh.Path) ? "mesh" : mesh.Path,
                    ["primitives"] = primitives,
                });

                return _meshes.Count - 1;
            }

            private JsonObject BuildPrimitive(ImportedMesh mesh, ImportedSubmesh sub)
            {
                var positions = new List<float>(mesh.VertexList.Count * 3);
                var normals = mesh.hasNormal ? new List<float>(mesh.VertexList.Count * 3) : null;
                var uvs = (mesh.hasUV != null && mesh.hasUV.Length > 0 && mesh.hasUV[0])
                    ? new List<float>(mesh.VertexList.Count * 2) : null;
                var colors = mesh.hasColor ? new List<float>(mesh.VertexList.Count * 4) : null;
                var joints = new List<ushort>(mesh.VertexList.Count * 4);
                var weights = new List<float>(mesh.VertexList.Count * 4);

                var hasSkin = mesh.BoneList != null && mesh.BoneList.Count > 0;

                foreach (var v in mesh.VertexList)
                {
                    var p = v.Vertex;
                    positions.Add(p.X); positions.Add(p.Y); positions.Add(_options.flipZ ? -p.Z : p.Z);

                    if (normals != null)
                    {
                        var n = v.Normal;
                        normals.Add(n.X); normals.Add(n.Y); normals.Add(_options.flipZ ? -n.Z : n.Z);
                    }

                    if (uvs != null)
                    {
                        var uv = (v.UV != null && v.UV.Length > 0) ? v.UV[0] : null;
                        uvs.Add(uv != null && uv.Length > 0 ? uv[0] : 0f);
                        uvs.Add(uv != null && uv.Length > 1 ? uv[1] : 0f);
                    }

                    if (colors != null)
                    {
                        var c = v.Color;
                        colors.Add(c.R); colors.Add(c.G); colors.Add(c.B); colors.Add(c.A);
                    }

                    if (hasSkin)
                    {
                        for (int k = 0; k < 4; k++)
                        {
                            var w = (v.Weights != null && k < v.Weights.Length) ? v.Weights[k] : 0f;
                            var bi = (v.BoneIndices != null && k < v.BoneIndices.Length) ? v.BoneIndices[k] : 0;
                            weights.Add(w);
                            joints.Add((ushort)Math.Max(0, bi));
                        }
                    }
                }

                // 三角形索引
                var indices = new List<uint>();
                if (sub?.FaceList != null)
                {
                    var baseVertex = sub.BaseVertex;
                    foreach (var face in sub.FaceList)
                    {
                        if (face?.VertexIndices == null || face.VertexIndices.Length < 3) continue;
                        // 扇形三角化，兼容四边面
                        for (int i = 1; i + 1 < face.VertexIndices.Length; i++)
                        {
                            var a = (uint)(baseVertex + face.VertexIndices[0]);
                            var b = (uint)(baseVertex + face.VertexIndices[i]);
                            var c = (uint)(baseVertex + face.VertexIndices[i + 1]);
                            if (_options.flipZ) (b, c) = (c, b); // 翻转 Z 后需要反转环绕方向
                            indices.Add(a); indices.Add(b); indices.Add(c);
                        }
                    }
                }
                else
                {
                    for (uint i = 0; i + 2 < mesh.VertexList.Count; i += 3)
                    {
                        if (_options.flipZ) { indices.Add(i); indices.Add(i + 2); indices.Add(i + 1); }
                        else { indices.Add(i); indices.Add(i + 1); indices.Add(i + 2); }
                    }
                }

                if (indices.Count == 0) return null;

                var attributes = new JsonObject
                {
                    ["POSITION"] = AddAccessor(positions, "VEC3", 5126, true),
                };
                if (normals != null) attributes["NORMAL"] = AddAccessor(normals, "VEC3", 5126, false);
                if (uvs != null) attributes["TEXCOORD_0"] = AddAccessor(uvs, "VEC2", 5126, false);
                if (colors != null) attributes["COLOR_0"] = AddAccessor(colors, "VEC4", 5126, false);
                if (hasSkin)
                {
                    attributes["JOINTS_0"] = AddAccessorU16(joints);
                    attributes["WEIGHTS_0"] = AddAccessor(weights, "VEC4", 5126, false);
                }

                var prim = new JsonObject
                {
                    ["attributes"] = attributes,
                    ["indices"] = AddAccessorU32(indices),
                    ["mode"] = 4, // TRIANGLES
                };

                var matIdx = MaterialIndexFor(sub?.Material);
                if (matIdx >= 0) prim["material"] = matIdx;

                return prim;
            }

            // ── 蒙皮 ────────────────────────────────────────────────────────

            private void BuildSkins()
            {
                foreach (var (nodeIdx, mesh) in _skinnedNodes)
                {
                    var joints = new JsonArray();
                    var ibm = new List<float>();

                    foreach (var bone in mesh.BoneList)
                    {
                        var boneFrame = _imported.RootFrame?.FindFrameByPath(bone.Path)
                                        ?? _imported.RootFrame?.FindFrame(bone.Path);
                        if (boneFrame != null && _frameToNode.TryGetValue(boneFrame, out var bi))
                        {
                            joints.Add(bi);
                        }
                        else
                        {
                            // 骨骼没有对应节点时原位建一个空节点，保证 joints 下标与 IBMS 对齐
                            var placeholder = new JsonObject { ["name"] = bone.Path ?? "bone" };
                            var pi = _nodes.Count;
                            _nodes.Add(placeholder);
                            joints.Add(pi);
                        }

                        AppendMatrix4x4ColumnMajor(ibm, bone.Matrix);
                    }

                    if (joints.Count == 0) continue;

                    var skin = new JsonObject
                    {
                        ["joints"] = joints,
                        ["inverseBindMatrices"] = AddAccessor(ibm, "MAT4", 5126, false),
                    };

                    if (_frameToNode.TryGetValue(_imported.RootFrame, out var skeletonRoot))
                    {
                        skin["skeleton"] = skeletonRoot;
                    }

                    _nodeToSkin[nodeIdx] = _skins.Count;
                    _skins.Add(skin);
                }

                // skin 建完后再回填节点引用（此时 _nodes 下标已稳定）
                foreach (var (nodeIdx, skinIdx) in _nodeToSkin)
                {
                    if (nodeIdx < _nodes.Count) _nodes[nodeIdx]!["skin"] = skinIdx;
                }
            }

            private static void AppendMatrix4x4ColumnMajor(List<float> dst, Matrix4x4 m)
            {
                // glTF 的 MAT4 accessor 是列主序。
                // AnimeStudio.Matrix4x4 的字段名是 M{row}{col}（M00..M33），
                // 而内存/索引布局本身就是列主序（this[row, col] => this[row + col*4]），
                // 因此按列逐行展开即可，恰好等于字段的自然读取顺序。
                for (int col = 0; col < 4; col++)
                {
                    for (int row = 0; row < 4; row++)
                    {
                        dst.Add(m[row, col]);
                    }
                }
            }

            // ── 动画 ────────────────────────────────────────────────────────

            private void BuildAnimations()
            {
                if (_imported.AnimationList == null) return;
                var rootFrame = _imported.RootFrame;
                if (rootFrame == null) return;

                foreach (var anim in _imported.AnimationList)
                {
                    var channels = new JsonArray();
                    var samplers = new JsonArray();

                    foreach (var track in anim.TrackList ?? new List<ImportedAnimationKeyframedTrack>())
                    {
                        var frame = rootFrame.FindFrameByPath(track.Path) ?? rootFrame.FindFrame(track.Path);
                        if (frame == null || !_frameToNode.TryGetValue(frame, out var nodeIdx)) continue;

                        AddChannel(channels, samplers, nodeIdx, "translation", track.Translations,
                            k => new[] { k.value.X, k.value.Y, k.value.Z });
                        AddChannel(channels, samplers, nodeIdx, "rotation", track.Rotations,
                            k => new[] { k.value.X, k.value.Y, k.value.Z, k.value.W });
                        AddChannel(channels, samplers, nodeIdx, "scale", track.Scalings,
                            k => new[] { k.value.X, k.value.Y, k.value.Z });
                    }

                    if (channels.Count == 0) continue;

                    _animations.Add(new JsonObject
                    {
                        ["name"] = string.IsNullOrEmpty(anim.Name) ? $"animation_{_animations.Count}" : anim.Name,
                        ["channels"] = channels,
                        ["samplers"] = samplers,
                    });
                }
            }

            private void AddChannel<T>(JsonArray channels, JsonArray samplers, int nodeIdx, string pathName,
                                       List<ImportedKeyframe<T>> keyframes, Func<ImportedKeyframe<T>, float[]> project)
            {
                if (keyframes == null || keyframes.Count == 0) return;

                var times = new List<float>(keyframes.Count);
                var values = new List<float>(keyframes.Count * project(keyframes[0]).Length);
                foreach (var k in keyframes)
                {
                    times.Add(k.time);
                    values.AddRange(project(k));
                }

                var inputAcc = AddAccessor(times, "SCALAR", 5126, false);
                var outComp = project(keyframes[0]).Length switch
                {
                    3 => "VEC3",
                    4 => "VEC4",
                    _ => "SCALAR",
                };
                var outputAcc = AddAccessor(values, outComp, 5126, false);

                var samplerIdx = samplers.Count;
                samplers.Add(new JsonObject
                {
                    ["input"] = inputAcc,
                    ["output"] = outputAcc,
                    ["interpolation"] = "LINEAR",
                });

                channels.Add(new JsonObject
                {
                    ["sampler"] = samplerIdx,
                    ["target"] = new JsonObject { ["node"] = nodeIdx, ["path"] = pathName },
                });
            }

            // ── 二进制缓冲 ──────────────────────────────────────────────────

            private int AddBufferView(byte[] data, int? target)
            {
                AlignBinaryChunk(4);
                var offset = (int)BinaryChunk.Length;
                BinaryChunk.Write(data, 0, data.Length);

                var view = new JsonObject
                {
                    ["buffer"] = 0,
                    ["byteOffset"] = offset,
                    ["byteLength"] = data.Length,
                };
                if (target.HasValue) view["target"] = target.Value;

                _bufferViews.Add(view);
                return _bufferViews.Count - 1;
            }

            private void AlignBinaryChunk(int alignment)
            {
                while (BinaryChunk.Length % alignment != 0) BinaryChunk.WriteByte(0);
            }

            private int AddAccessor(List<float> values, string type, int componentType, bool computeMinMax)
            {
                var comps = type switch { "SCALAR" => 1, "VEC2" => 2, "VEC3" => 3, "VEC4" => 4, "MAT4" => 16, _ => 1 };
                var bytes = new byte[values.Count * 4];
                Buffer.BlockCopy(values.ToArray(), 0, bytes, 0, bytes.Length);

                var viewIdx = AddBufferView(bytes, 34962); // ARRAY_BUFFER
                var count = comps == 0 ? 0 : values.Count / comps;

                var acc = new JsonObject
                {
                    ["bufferView"] = viewIdx,
                    ["componentType"] = componentType,
                    ["count"] = count,
                    ["type"] = type,
                };

                if (computeMinMax) AddMinMax(acc, values, comps);

                _accessors.Add(acc);
                return _accessors.Count - 1;
            }

            private static void AddMinMax(JsonObject acc, List<float> values, int comps)
            {
                var min = new float[comps];
                var max = new float[comps];
                for (int i = 0; i < comps; i++) { min[i] = float.MaxValue; max[i] = float.MinValue; }

                for (int i = 0; i < values.Count; i++)
                {
                    var c = i % comps;
                    if (values[i] < min[c]) min[c] = values[i];
                    if (values[i] > max[c]) max[c] = values[i];
                }

                var minArr = new JsonArray();
                var maxArr = new JsonArray();
                foreach (var v in min) minArr.Add(v);
                foreach (var v in max) maxArr.Add(v);
                acc["min"] = minArr;
                acc["max"] = maxArr;
            }

            private int AddAccessorU32(List<uint> values)
            {
                var bytes = new byte[values.Count * 4];
                Buffer.BlockCopy(values.ToArray(), 0, bytes, 0, bytes.Length);

                var viewIdx = AddBufferView(bytes, 34963); // ELEMENT_ARRAY_BUFFER
                _accessors.Add(new JsonObject
                {
                    ["bufferView"] = viewIdx,
                    ["componentType"] = 5125, // UNSIGNED_INT
                    ["count"] = values.Count,
                    ["type"] = "SCALAR",
                });
                return _accessors.Count - 1;
            }

            private int AddAccessorU16(List<ushort> values)
            {
                var bytes = new byte[values.Count * 2];
                Buffer.BlockCopy(values.ToArray(), 0, bytes, 0, bytes.Length);

                var viewIdx = AddBufferView(bytes, 34962);
                _accessors.Add(new JsonObject
                {
                    ["bufferView"] = viewIdx,
                    ["componentType"] = 5123, // UNSIGNED_SHORT
                    ["count"] = values.Count / 4,
                    ["type"] = "VEC4",
                });
                return _accessors.Count - 1;
            }
        }
    }
}
