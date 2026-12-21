namespace AnimeStudio.Xigou
{
    public class AssetItem
    {
        public string Text;
        public Object Asset;
        public SerializedFile SourceFile;
        public string Container = string.Empty;
        public string TypeString;
        public long m_PathID;
        public long FullSize;
        public ClassIDType Type;
        public string InfoText;
        public string UniqueID;

        /// <summary>
        /// 该资源来自哪个输入文件（资源包）。
        ///
        /// 用 originalPath 而不是 fullName：对于资源包内层，fullName 是合成的
        /// 「&lt;目录&gt;/CAB-xxx」，拿它做归属会得到一堆 CAB 名而不是用户能对上号的包名。
        /// </summary>
        public string SourcePath => !string.IsNullOrEmpty(SourceFile?.originalPath)
            ? SourceFile.originalPath
            : SourceFile?.fullName;

        /// <summary>来源包的显示名（不含目录）。</summary>
        public string SourceName
        {
            get
            {
                var p = SourcePath;
                if (string.IsNullOrEmpty(p)) return string.Empty;
                var i = p.LastIndexOfAny(new[] { '/', '\\' });
                return i >= 0 ? p.Substring(i + 1) : p;
            }
        }

        public AssetItem(Object asset)
        {
            Asset = asset;
            Text = asset.Name;
            SourceFile = asset.assetsFile;
            Type = asset.type;
            TypeString = Type.ToString();
            m_PathID = asset.m_PathID;
            FullSize = asset.byteSize;
        }
    }
}
