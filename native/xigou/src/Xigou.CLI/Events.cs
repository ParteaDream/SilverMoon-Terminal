using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace AnimeStudio.Xigou
{
    /// <summary>
    /// 结构化事件输出（NDJSON，每行一个 JSON 对象）。
    ///
    /// 设计动因：上游 CLI 直接把人类可读文本打到 stdout，Electron 端要解析它只能靠
    /// 正则，既脆弱又会因 Logger 文案调整而失效。这里改为机器可读的逐行 JSON 协议，
    /// 渲染进程按 <c>type</c> 分派即可，同时保留 <c>--format text</c> 供人直接在终端看。
    ///
    /// 协议（stdout，每行一个对象）：
    ///   {"type":"hello",     "version":..., "game":..., "input":[...]}
    ///   {"type":"phase",     "phase":"load|filter|export|done", "message":...}
    ///   {"type":"progress",  "current":n, "total":m, "percent":p}
    ///   {"type":"log",       "level":"verbose|info|warning|error", "message":...}
    ///   {"type":"asset",     "name":..., "classId":..., "size":..., "container":...}
    ///   {"type":"exported",  "name":..., "classId":..., "path":...}
    ///   {"type":"summary",   "exported":n, "skipped":m, "total":t, "elapsedMs":ms}
    ///   {"type":"error",     "message":..., "detail":...}
    ///
    /// 约定：stdout 只承载协议；人类的诊断信息一律走 stderr，避免污染流。
    /// </summary>
    public static class Events
    {
        private static readonly object Gate = new();

        /// <summary>true = NDJSON（默认）；false = 面向人的纯文本。</summary>
        public static bool Ndjson = true;

        /// <summary>版本号，随 hello 事件上报，便于前端做协议兼容判断。</summary>
        public const string ProtocolVersion = "1.0";

        private static readonly JsonSerializerOptions Opts = new()
        {
            Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        };

        private static void Emit(JsonObject payload)
        {
            var line = payload.ToJsonString(Opts);

            lock (Gate)
            {
                try
                {
                    Console.Out.Write(line);
                    Console.Out.Write('\n');
                    Console.Out.Flush();
                }
                catch (IOException)
                {
                    // 下游（Electron）已经关闭管道：静默退出，不要在退出路径上再抛异常
                }
            }
        }

        private static void EmitText(string text)
        {
            lock (Gate)
            {
                try
                {
                    Console.Out.Write(text);
                    Console.Out.Write('\n');
                    Console.Out.Flush();
                }
                catch (IOException) { }
            }
        }

        public static void Hello(string game, IEnumerable<string> inputs, string output)
        {
            if (!Ndjson)
            {
                EmitText($"析构万理 · 解包引擎 (macOS)");
                EmitText($"游戏: {game}");
                EmitText($"输出: {output}");
                return;
            }

            var arr = new JsonArray();
            foreach (var i in inputs) arr.Add(i);

            Emit(new JsonObject
            {
                ["type"] = "hello",
                ["protocol"] = ProtocolVersion,
                ["game"] = game,
                ["input"] = arr,
                ["output"] = output,
            });
        }

        public static void Phase(string phase, string message = null)
        {
            if (!Ndjson)
            {
                if (message != null) EmitText($"== {message}");
                return;
            }

            var o = new JsonObject { ["type"] = "phase", ["phase"] = phase };
            if (message != null) o["message"] = message;
            Emit(o);
        }

        public static void Progress(int current, int total, string stage = null)
        {
            var percent = total > 0 ? (int)(current * 100L / total) : 0;

            if (!Ndjson)
            {
                EmitText($"[{current}/{total}] {percent}%{(stage != null ? " " + stage : "")}");
                return;
            }

            var o = new JsonObject
            {
                ["type"] = "progress",
                ["current"] = current,
                ["total"] = total,
                ["percent"] = percent,
            };
            if (stage != null) o["stage"] = stage;
            Emit(o);
        }

        public static void Log(string level, string message)
        {
            if (!Ndjson)
            {
                EmitText($"[{level}] {message}");
                return;
            }

            Emit(new JsonObject
            {
                ["type"] = "log",
                ["level"] = level,
                ["message"] = message,
            });
        }

        /// <param name="source">
        /// 该资源来自哪个输入文件（资源包）。用于「资源定位」：一次调用可以喂多个包，
        /// 只有带上来源才能把资源归到具体的包上，从而反查「想要 X 该解哪个包」。
        /// </param>
        public static void Asset(string name, string classId, long size, string container, string source = null)
        {
            if (!Ndjson) return;

            Emit(new JsonObject
            {
                ["type"] = "asset",
                ["name"] = name ?? string.Empty,
                ["classId"] = classId ?? string.Empty,
                ["size"] = size,
                ["container"] = container ?? string.Empty,
                ["source"] = source ?? string.Empty,
            });
        }

        public static void Exported(string name, string classId, string path)
        {
            if (!Ndjson)
            {
                EmitText($"  导出 {classId}: {path}");
                return;
            }

            Emit(new JsonObject
            {
                ["type"] = "exported",
                ["name"] = name ?? string.Empty,
                ["classId"] = classId ?? string.Empty,
                ["path"] = path ?? string.Empty,
            });
        }

        /// <summary>
        /// 跳过某个资源（未能导出）。与 <see cref="Error"/> 区分：
        /// 跳过是预期内的结果（缺流式资源、格式不支持、文件已存在），
        /// 前端应呈现为提示而非报错。
        /// </summary>
        public static void Skipped(string name, string classId, string reason)
        {
            if (!Ndjson)
            {
                EmitText($"  跳过 {classId}: {name} —— {reason}");
                return;
            }

            Emit(new JsonObject
            {
                ["type"] = "skipped",
                ["name"] = name ?? string.Empty,
                ["classId"] = classId ?? string.Empty,
                ["reason"] = reason ?? string.Empty,
            });
        }

        public static void Summary(int exported, int skipped, int total, long elapsedMs)
        {
            if (!Ndjson)
            {
                EmitText($"完成：导出 {exported} 项，跳过 {skipped} 项，共 {total} 项，用时 {elapsedMs} ms");
                return;
            }

            Emit(new JsonObject
            {
                ["type"] = "summary",
                ["exported"] = exported,
                ["skipped"] = skipped,
                ["total"] = total,
                ["elapsedMs"] = elapsedMs,
            });
        }

        public static void Error(string message, string detail = null)
        {
            if (!Ndjson)
            {
                EmitText($"错误: {message}");
                if (detail != null) EmitText(detail);
                return;
            }

            var o = new JsonObject { ["type"] = "error", ["message"] = message };
            if (detail != null) o["detail"] = detail;
            Emit(o);
        }
    }

    /// <summary>
    /// 把 <see cref="AnimeStudio.ILogger"/> 的日志转成事件流。
    /// 注意 Warning/Error 同时写 stderr，方便开发期在终端直接看到问题。
    /// </summary>
    public sealed class EventLogger : AnimeStudio.ILogger
    {
        public void Log(AnimeStudio.LoggerEvent loggerEvent, string message)
        {
            var level = loggerEvent switch
            {
                AnimeStudio.LoggerEvent.Verbose => "verbose",
                AnimeStudio.LoggerEvent.Info => "info",
                AnimeStudio.LoggerEvent.Warning => "warning",
                AnimeStudio.LoggerEvent.Error => "error",
                _ => "info",
            };

            if (loggerEvent is AnimeStudio.LoggerEvent.Warning or AnimeStudio.LoggerEvent.Error)
            {
                try { Console.Error.WriteLine($"[{level}] {message}"); } catch (IOException) { }
            }

            Events.Log(level, message);
        }
    }
}
