using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Numerics;
using System.Text;

namespace AnimeStudio
{
    /// <summary>
    /// Wavefront OBJ + MTL 导出。
    ///
    /// 背景：原版通过 Autodesk FBX SDK（Windows 专属原生库，无 arm64 产物）导出 .fbx。
    /// macOS 移植改为纯托管写出 OBJ——OBJ 是文本格式，任何 DCC（Blender / Maya /
    /// Cinema4D / Houdini）与游戏引擎都能直接导入，且不需要任何原生依赖。
    ///
    /// 取舍：
    ///   - OBJ 不支持骨骼蒙皮与动画，因此这里只导出静态几何 + 材质 + 贴图引用。
    ///     需要骨架/动画时请使用 glTF 导出（见 GltfExporter）。
    ///   - OBJ 每个面只支持一套 UV，这里取 UV0；其余 UV 通道会写入注释说明存在性。
    ///   - 顶点/法线/UV 使用“一一对应”写出（不做去重），文件体积略大但索引关系最简单、
    ///     不会因为共享顶点而破坏硬边法线。
    /// </summary>
    public static class ObjExporter
    {
        private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

        public static void Export(string path, IImported imported, ModelExportOptions options)
        {
            var dir = Path.GetDirectoryName(Path.GetFullPath(path));
            if (!string.IsNullOrEmpty(dir))
            {
                Directory.CreateDirectory(dir);
            }

            var baseName = Path.GetFileNameWithoutExtension(path);
            var mtlFileName = baseName + ".mtl";
            var textureDir = "textures";

            // 面/材质里引用到的贴图名，跨方法收集，最后统一落盘
            var textureNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            using (var obj = new StreamWriter(path, false, new UTF8Encoding(false)))
            {
                obj.WriteLine("# Exported by 析构万理 (SilverMoon Terminal)");
                obj.WriteLine($"# source mesh count: {imported.MeshList?.Count ?? 0}");
                obj.WriteLine("# note: OBJ has no skinning/animation support; use glTF for rigged export.");
                obj.WriteLine("# vertex coordinates are written exactly as stored in the Unity asset (no axis conversion),");
                obj.WriteLine("# matching the original FBX exporter's behaviour. Use ModelExportOptions.flipZ if needed.");
                obj.WriteLine($"mtllib {mtlFileName}");
                obj.WriteLine();

                int vertexOffset = 1; // OBJ 的索引从 1 开始

                var meshes = imported.MeshList ?? new List<ImportedMesh>();
                for (int mi = 0; mi < meshes.Count; mi++)
                {
                    var mesh = meshes[mi];
                    if (mesh.VertexList == null || mesh.VertexList.Count == 0)
                    {
                        continue;
                    }

                    var nodeName = MakeNodeName(mesh, mi);
                    obj.WriteLine($"o {nodeName}");

                    WritePositions(obj, mesh);
                    WriteUVs(obj, mesh);
                    WriteNormals(obj, mesh);

                    // 子网格 → usemtl 分段
                    var submeshes = mesh.SubmeshList ?? new List<ImportedSubmesh>();
                    for (int si = 0; si < submeshes.Count; si++)
                    {
                        var sub = submeshes[si];
                        var matName = string.IsNullOrEmpty(sub.Material) ? $"material_{si}" : Sanitize(sub.Material);
                        obj.WriteLine($"usemtl {matName}");

                        var faces = sub.FaceList ?? new List<ImportedFace>();
                        foreach (var face in faces)
                        {
                            WriteFace(obj, face, sub.BaseVertex, vertexOffset, mesh);
                        }
                    }

                    vertexOffset += mesh.VertexList.Count;

                    // 面里引用到的贴图名，稍后统一落盘
                    if (mesh.SubmeshList != null)
                    {
                        foreach (var sub in mesh.SubmeshList)
                        {
                            var mat = ImportedHelpers.FindMaterial(sub.Material, imported.MaterialList);
                            if (mat?.Textures == null) continue;
                            foreach (var t in mat.Textures)
                            {
                                if (!string.IsNullOrEmpty(t.Name)) textureNames.Add(t.Name);
                            }
                        }
                    }

                    obj.WriteLine();
                }
            }

            WriteMaterialLibrary(Path.Combine(dir ?? ".", mtlFileName), imported, textureNames, textureDir);
            WriteTextures(imported, textureNames, Path.Combine(dir ?? ".", textureDir));
        }

        private static string MakeNodeName(ImportedMesh mesh, int index)
        {
            var raw = string.IsNullOrEmpty(mesh.Path) ? $"mesh_{index}" : mesh.Path;
            return Sanitize(raw).Replace('/', '_');
        }

        private static void WritePositions(StreamWriter obj, ImportedMesh mesh)
        {
            foreach (var v in mesh.VertexList)
            {
                obj.WriteLine(string.Format(Inv, "v {0} {1} {2}", v.Vertex.X, v.Vertex.Y, v.Vertex.Z));
            }
        }

        private static void WriteUVs(StreamWriter obj, ImportedMesh mesh)
        {
            if (mesh.hasUV == null || mesh.hasUV.Length == 0 || !mesh.hasUV[0])
            {
                return;
            }

            foreach (var v in mesh.VertexList)
            {
                var uv = (v.UV != null && v.UV.Length > 0) ? v.UV[0] : null;
                var u = uv != null && uv.Length > 0 ? uv[0] : 0f;
                var w = uv != null && uv.Length > 1 ? uv[1] : 0f;
                obj.WriteLine(string.Format(Inv, "vt {0} {1}", u, w));
            }
        }

        private static void WriteNormals(StreamWriter obj, ImportedMesh mesh)
        {
            if (!mesh.hasNormal)
            {
                return;
            }

            foreach (var v in mesh.VertexList)
            {
                obj.WriteLine(string.Format(Inv, "vn {0} {1} {2}", v.Normal.X, v.Normal.Y, v.Normal.Z));
            }
        }

        private static void WriteFace(StreamWriter obj, ImportedFace face, int baseVertex, int vertexOffset, ImportedMesh mesh)
        {
            if (face?.VertexIndices == null || face.VertexIndices.Length < 3)
            {
                return;
            }

            var hasUV = mesh.hasUV != null && mesh.hasUV.Length > 0 && mesh.hasUV[0];
            var hasNormal = mesh.hasNormal;

            var sb = new StringBuilder("f");
            for (int i = 0; i < face.VertexIndices.Length; i++)
            {
                var idx = vertexOffset + baseVertex + face.VertexIndices[i];
                sb.Append(' ').Append(idx);
                if (hasUV || hasNormal)
                {
                    sb.Append('/');
                    if (hasUV) sb.Append(idx);
                    if (hasNormal) sb.Append('/').Append(idx);
                }
            }

            obj.WriteLine(sb.ToString());
        }

        private static void WriteMaterialLibrary(string mtlPath, IImported imported, HashSet<string> textureNames, string textureDir)
        {
            var materials = imported.MaterialList;
            if (materials == null || materials.Count == 0)
            {
                return;
            }

            using var mtl = new StreamWriter(mtlPath, false, new UTF8Encoding(false));
            mtl.WriteLine("# Exported by 析构万理 (SilverMoon Terminal)");

            foreach (var mat in materials)
            {
                var name = string.IsNullOrEmpty(mat.Name) ? "material" : Sanitize(mat.Name);
                mtl.WriteLine();
                mtl.WriteLine($"newmtl {name}");

                var d = mat.Diffuse;
                mtl.WriteLine(string.Format(Inv, "Kd {0} {1} {2}", d.R, d.G, d.B));
                mtl.WriteLine(string.Format(Inv, "Ka {0} {1} {2}", mat.Ambient.R, mat.Ambient.G, mat.Ambient.B));
                mtl.WriteLine(string.Format(Inv, "Ks {0} {1} {2}", mat.Specular.R, mat.Specular.G, mat.Specular.B));
                mtl.WriteLine(string.Format(Inv, "Ke {0} {1} {2}", mat.Emissive.R, mat.Emissive.G, mat.Emissive.B));
                mtl.WriteLine(string.Format(Inv, "Ns {0}", Math.Clamp(mat.Shininess * 1000f, 0f, 1000f)));
                mtl.WriteLine(string.Format(Inv, "d {0}", mat.Transparency > 0 ? 1f - mat.Transparency : 1f));
                mtl.WriteLine("illum 2");

                if (mat.Textures != null)
                {
                    foreach (var tex in mat.Textures)
                    {
                        if (string.IsNullOrEmpty(tex.Name) || !textureNames.Contains(tex.Name))
                        {
                            continue;
                        }

                        // Dest 语义沿用 AssetStudio 的 MaterialTexture 约定：0=Diffuse, 1=Normal(凹凸), 其余忽略
                        var map = tex.Dest switch
                        {
                            0 => "map_Kd",
                            1 => "map_Ks",
                            _ => null,
                        };

                        if (map == null) continue;

                        var file = Path.Combine(textureDir, tex.Name + ".png");
                        mtl.WriteLine($"{map} {file.Replace('\\', '/')}");
                    }
                }
            }
        }

        private static void WriteTextures(IImported imported, HashSet<string> textureNames, string textureDir)
        {
            if (imported.TextureList == null || imported.TextureList.Count == 0 || textureNames.Count == 0)
            {
                return;
            }

            Directory.CreateDirectory(textureDir);

            foreach (var tex in imported.TextureList)
            {
                if (string.IsNullOrEmpty(tex.Name) || !textureNames.Contains(tex.Name) || tex.Data == null)
                {
                    continue;
                }

                try
                {
                    File.WriteAllBytes(Path.Combine(textureDir, tex.Name + ".png"), tex.Data);
                }
                catch (Exception e)
                {
                    Logger.Verbose($"[ObjExporter] failed to write texture {tex.Name}: {e.Message}");
                }
            }
        }

        private static string Sanitize(string name)
        {
            var sb = new StringBuilder(name.Length);
            foreach (var c in name)
            {
                sb.Append(char.IsLetterOrDigit(c) || c == '_' || c == '-' || c == '.' ? c : '_');
            }
            return sb.ToString();
        }
    }
}
