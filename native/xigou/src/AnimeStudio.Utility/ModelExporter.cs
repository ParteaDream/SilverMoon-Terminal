using System;
using System.IO;

namespace AnimeStudio
{
    /// <summary>模型导出目标格式。</summary>
    public enum ModelFormat
    {
        /// <summary>Wavefront OBJ + MTL（静态几何，兼容性最好）。</summary>
        Obj,
        /// <summary>glTF 2.0 分离式（.gltf + .bin + 贴图），保留骨骼蒙皮。</summary>
        Gltf,
        /// <summary>glTF 2.0 二进制单文件（.glb）。</summary>
        Glb,
    }

    /// <summary>
    /// 模型导出参数。
    ///
    /// 说明：原版这里叫 <c>Fbx.ExportOptions</c>，字段直接对应 FBX SDK 的开关。
    /// macOS 分支不再链接 FBX SDK（Autodesk 不提供 arm64 macOS 产物），
    /// 因此字段收敛为与格式无关的子集，命名保持可读。
    /// 历史字段 <c>fbxVersion</c> / <c>fbxFormat</c> / <c>eulerFilter</c> /
    /// <c>filterPrecision</c> / <c>boneSize</c> / <c>castToBone</c> 随 FBX 一并移除。
    /// </summary>
    public class ModelExportOptions
    {
        public ModelFormat Format = ModelFormat.Obj;

        /// <summary>是否导出场景中所有节点（false 时只导出被引用的网格）。</summary>
        public bool exportAllNodes = true;

        /// <summary>是否导出骨骼蒙皮（仅 glTF 生效；OBJ 会忽略并记录提示）。</summary>
        public bool exportSkins = true;

        /// <summary>是否导出动画（仅 glTF 生效）。</summary>
        public bool exportAnimations = false;

        /// <summary>整体缩放系数。</summary>
        public float scaleFactor = 1.0f;

        /// <summary>
        /// 是否对 Z 轴取反。默认 false —— 与上游 FBX 导出保持一致的“原样写出”。
        /// 若导入 Blender 后发现模型沿 Z 轴镜像，再打开此项。
        /// </summary>
        public bool flipZ = false;
    }

    /// <summary>
    /// 模型导出门面。
    ///
    /// 原版实现是把 <see cref="IImported"/> 交给 FBX SDK 原生包装层写 .fbx；
    /// macOS 分支改为纯托管写出，因此不依赖任何原生库，也不再需要
    /// <c>AnimeStudio.FBXNative.dll</c>。
    /// </summary>
    public static class ModelExporter
    {
        /// <summary>
        /// 按 <see cref="ModelExportOptions.Format"/> 导出模型。
        /// </summary>
        public static void Export(string path, IImported imported, ModelExportOptions options = null)
        {
            if (imported == null) throw new ArgumentNullException(nameof(imported));

            options ??= new ModelExportOptions();

            // 若调用方给的后缀与指定格式冲突，以后缀为准，避免写出内容与扩展名不符
            options.Format = ResolveFormat(path, options.Format);

            switch (options.Format)
            {
                case ModelFormat.Obj:
                    ObjExporter.Export(path, imported, options);
                    break;

                case ModelFormat.Gltf:
                case ModelFormat.Glb:
                    GltfExporter.Export(path, imported, options);
                    break;

                default:
                    throw new NotSupportedException($"Unsupported model format: {options.Format}");
            }
        }

        /// <summary>原版方法名保留为转发，便于对照移植前后的调用点。</summary>
        [Obsolete("Use Export(path, imported, ModelExportOptions) — FBX is not available on this platform.")]
        public static void ExportFbx(string path, IImported imported, ModelExportOptions options)
            => Export(Path.ChangeExtension(path, ".obj"), imported, options);

        public static ModelFormat ResolveFormat(string path, ModelFormat fallback)
        {
            var ext = Path.GetExtension(path)?.ToLowerInvariant();
            return ext switch
            {
                ".obj" => ModelFormat.Obj,
                ".gltf" => ModelFormat.Gltf,
                ".glb" => ModelFormat.Glb,
                ".fbx" => throw new NotSupportedException(
                    "FBX export requires the Autodesk FBX SDK, which has no macOS arm64 build. " +
                    "Use .obj (static geometry) or .gltf/.glb (rigged meshes) instead."),
                _ => fallback,
            };
        }

        public static string DefaultExtension(ModelFormat format) => format switch
        {
            ModelFormat.Obj => ".obj",
            ModelFormat.Gltf => ".gltf",
            ModelFormat.Glb => ".glb",
            _ => ".obj",
        };
    }
}
