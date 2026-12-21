#pragma once

// 移植补丁：上游这里是一个 MSVC 预编译头样板，唯一作用是 #include <windows.h>。
// 但 ACL 包装层（ACLLibrary.cpp）没有用到任何 Windows API —— 该 include 纯属
// Visual Studio 新建 DLL 工程时自动生成的残留，在 macOS 上直接导致
// "fatal error: 'windows.h' file not found"。
// 这里改为空实现；pch.h / dllmain.cpp 仍可原样保留（不参与构建）。
