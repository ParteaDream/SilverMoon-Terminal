using System;

namespace AnimeStudio.Xigou
{
    /// <summary>
    /// 导出行为配置。
    ///
    /// 上游用 <c>Properties.Settings.Default</c>（<c>System.Configuration</c> 的
    /// App.config 机制，Windows 取向）。macOS 分支改为普通静态类：默认值集中在此，
    /// 运行时由命令行参数覆盖（见 <see cref="Program"/>）。
    ///
    /// 与原版的字段差异：FBX 专属字段（eulerFilter / filterPrecision / boneSize /
    /// castToBone / fbxVersion / fbxFormat / exportBlendShape）随 FBX SDK 一并移除，
    /// 新增 <see cref="modelFormat"/> 选择 OBJ 或 glTF。
    /// </summary>
    public static class ExportSettings
    {
        /// <summary>是否把 Texture2D 解码成图片（false 则导出原始 .tex 数据）。</summary>
        public static bool convertTexture = true;

        /// <summary>是否把 AudioClip 转成 WAV/OGG（false 则导出原始容器）。</summary>
        public static bool convertAudio = true;

        /// <summary>解码后图片的输出格式。</summary>
        public static AnimeStudio.ImageFormat convertType = AnimeStudio.ImageFormat.Png;

        /// <summary>模型导出时是否导出全部节点。</summary>
        public static bool exportAllNodes = true;

        /// <summary>模型导出时是否导出骨骼蒙皮（仅 glTF 生效）。</summary>
        public static bool exportSkins = true;

        /// <summary>是否把材质作为 JSON 一并导出。</summary>
        public static bool exportMaterials = false;

        /// <summary>转换 Animator 时是否收集其引用的 AnimationClip。</summary>
        public static bool collectAnimations = true;

        /// <summary>是否把动画写入模型文件（仅 glTF 生效）。</summary>
        public static bool exportAnimations = true;

        /// <summary>模型整体缩放系数。</summary>
        public static float scaleFactor = 1.0f;

        /// <summary>模型导出格式。</summary>
        public static AnimeStudio.ModelFormat modelFormat = AnimeStudio.ModelFormat.Obj;

        /// <summary>为没有扩展名的资源恢复真实扩展名（如 TextAsset 的 .txt/.json）。</summary>
        public static bool restoreExtensionName = true;

        /// <summary>允许同一目录下重复文件名（自动加后缀而非跳过）。</summary>
        public static bool allowDuplicates = false;

        /// <summary>是否尝试反编译 MonoBehaviour 脚本（需要 Assembly-CSharp.dll 或 IL2CPP 元数据）。</summary>
        public static bool scrapeMonos = false;

        /// <summary>
        /// UV 通道选择：通道名 → (启用, 序号)，JSON。
        ///
        /// 默认值直接沿用上游 App.config。**不能留空字符串** ——
        /// <c>JsonConvert.DeserializeObject&lt;Dictionary&lt;string,(bool,int)&gt;&gt;("")</c>
        /// 返回 null，ModelConverter 随后会在 <c>options.uvs[key]</c> 上抛
        /// NullReferenceException（移植过程中踩过这个坑）。
        /// </summary>
        public static string uvs =
            "{\"UV0\":{\"Item1\":true,\"Item2\":0},\"UV1\":{\"Item1\":true,\"Item2\":1}," +
            "\"UV2\":{\"Item1\":false,\"Item2\":0},\"UV3\":{\"Item1\":false,\"Item2\":0}," +
            "\"UV4\":{\"Item1\":false,\"Item2\":0},\"UV5\":{\"Item1\":false,\"Item2\":0}," +
            "\"UV6\":{\"Item1\":false,\"Item2\":0},\"UV7\":{\"Item1\":false,\"Item2\":0}}";

        /// <summary>贴图通道选择：通道名 → 目标槽位，JSON。默认为空映射。</summary>
        public static string texs = "{}";

        /// <summary>
        /// 类型开关表：ClassIDType → (是否解析, 是否导出)，JSON。
        ///
        /// 沿用上游 App.config 的默认值。这张表决定了「不指定 --types 时到底导出什么」——
        /// 例如 GameObject 是「解析但不导出」（它只是模型的容器，真正导出的是 Animator
        /// 或 Mesh），Transform / MeshFilter 等纯结构类型也只解析。
        /// 若把这张表置空（TypeFlags.SetTypes(null)），语义会变成「全部可导出」，
        /// 与上游行为不一致。
        /// </summary>
        public static string types =
            "{\"Animation\":{\"Item1\":true,\"Item2\":false}," +
            "\"AnimationClip\":{\"Item1\":true,\"Item2\":true}," +
            "\"Animator\":{\"Item1\":true,\"Item2\":true}," +
            "\"AnimatorController\":{\"Item1\":true,\"Item2\":false}," +
            "\"AnimatorOverrideController\":{\"Item1\":true,\"Item2\":false}," +
            "\"AssetBundle\":{\"Item1\":true,\"Item2\":false}," +
            "\"AudioClip\":{\"Item1\":true,\"Item2\":true}," +
            "\"Avatar\":{\"Item1\":true,\"Item2\":false}," +
            "\"Font\":{\"Item1\":true,\"Item2\":true}," +
            "\"GameObject\":{\"Item1\":true,\"Item2\":false}," +
            "\"IndexObject\":{\"Item1\":true,\"Item2\":false}," +
            "\"Material\":{\"Item1\":true,\"Item2\":true}," +
            "\"Mesh\":{\"Item1\":true,\"Item2\":true}," +
            "\"MeshFilter\":{\"Item1\":true,\"Item2\":false}," +
            "\"MeshRenderer\":{\"Item1\":true,\"Item2\":false}," +
            "\"MiHoYoBinData\":{\"Item1\":true,\"Item2\":true}," +
            "\"MonoBehaviour\":{\"Item1\":true,\"Item2\":true}," +
            "\"MonoScript\":{\"Item1\":true,\"Item2\":false}," +
            "\"MovieTexture\":{\"Item1\":true,\"Item2\":true}," +
            "\"PlayerSettings\":{\"Item1\":true,\"Item2\":false}," +
            "\"RectTransform\":{\"Item1\":true,\"Item2\":false}," +
            "\"Shader\":{\"Item1\":true,\"Item2\":true}," +
            "\"SkinnedMeshRenderer\":{\"Item1\":true,\"Item2\":false}," +
            "\"Sprite\":{\"Item1\":true,\"Item2\":true}," +
            "\"SpriteAtlas\":{\"Item1\":true,\"Item2\":false}," +
            "\"TextAsset\":{\"Item1\":true,\"Item2\":true}," +
            "\"Texture2D\":{\"Item1\":true,\"Item2\":true}," +
            "\"Transform\":{\"Item1\":true,\"Item2\":false}," +
            "\"VideoClip\":{\"Item1\":true,\"Item2\":true}," +
            "\"ResourceManager\":{\"Item1\":true,\"Item2\":false}}";
    }
}
