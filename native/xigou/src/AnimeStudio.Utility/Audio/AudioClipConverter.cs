using System;

namespace AnimeStudio
{
    /// <summary>
    /// AudioClip 音频导出。
    ///
    /// 上游实现依赖 FMOD 原生库（Windows 专属）来解码 FSB5 容器。
    /// macOS 分支改为纯托管实现，不使用任何原生音频库：
    ///   * FSB5（Unity 自带音频容器，多数 Unity 游戏）→ 见 <see cref="Fsb5File"/>
    ///   * Wwise WEM（原神等 Wwise 游戏）→ 见 <see cref="WwiseMedia"/>
    ///   * Wwise .pck / .bnk 归档 → 见 <see cref="AkpkArchive"/> / <see cref="WwiseBank"/>
    ///
    /// 保持与上游一致的公开 API（ConvertToWav / GetExtensionName / IsSupport），
    /// 以便 Exporter.cs 的调用点无需改动。
    /// </summary>
    public class AudioClipConverter
    {
        private readonly AudioClip m_AudioClip;

        public AudioClipConverter(AudioClip audioClip)
        {
            m_AudioClip = audioClip;
        }

        /// <summary>
        /// 解码为可播放的音频字节流。
        /// 返回 WAV（PCM/ADPCM）或 OGG（Vorbis/Opus 容器重建），无法解码时返回 null。
        /// </summary>
        public byte[] ConvertToWav()
        {
            var data = m_AudioClip.m_AudioData.GetData();
            if (data == null || data.Length == 0) return null;

            // FSB5：Unity 自带容器，直接按内嵌编解码处理
            if (Fsb5File.LooksLikeFsb5(data))
            {
                return Fsb5File.ConvertToPlayable(data);
            }

            // 裸 WEM/RIFF：少数资源把 Wwise 媒体直接内联
            if (WwiseMedia.LooksLikeWem(data))
            {
                return WwiseMedia.ConvertToPlayable(data);
            }

            Logger.Verbose($"[AudioClipConverter] 未识别的音频容器，{data.Length} 字节，名称 {m_AudioClip.Name}");
            return null;
        }

        /// <summary>无法转换时使用的原始扩展名。</summary>
        public string GetExtensionName()
        {
            if (m_AudioClip.version[0] < 5)
            {
                return m_AudioClip.m_Type switch
                {
                    FMODSoundType.ACC => ".m4a",
                    FMODSoundType.AIFF => ".aif",
                    FMODSoundType.IT => ".it",
                    FMODSoundType.MOD => ".mod",
                    FMODSoundType.MPEG => ".mp3",
                    FMODSoundType.OGGVORBIS => ".ogg",
                    FMODSoundType.S3M => ".s3m",
                    FMODSoundType.WAV => ".wav",
                    FMODSoundType.XM => ".xm",
                    FMODSoundType.XMA => ".wav",
                    FMODSoundType.VAG => ".vag",
                    FMODSoundType.AUDIOQUEUE => ".fsb",
                    _ => ".AudioClip",
                };
            }

            return m_AudioClip.m_CompressionFormat switch
            {
                AudioCompressionFormat.AAC => ".m4a",
                _ => ".fsb",
            };
        }

        /// <summary>该剪辑是否可被本模块解码为可播放音频。</summary>
        public bool IsSupport
        {
            get
            {
                var data = m_AudioClip.m_AudioData?.GetData();
                if (data == null || data.Length == 0) return false;

                if (Fsb5File.LooksLikeFsb5(data) || WwiseMedia.LooksLikeWem(data)) return true;

                // 未压缩的 Unity 音频（PCM）即使没有容器头也可以补 WAV 头
                return m_AudioClip.version[0] >= 5
                       && m_AudioClip.m_CompressionFormat == AudioCompressionFormat.PCM;
            }
        }
    }
}
