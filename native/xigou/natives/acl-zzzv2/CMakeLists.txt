# AnimeStudio.ACL.ZZZV2 —— 绝区零 ACL 动画 V2
#
# 上游提供 5 个 ACL 变体，对应不同游戏族的动画压缩格式。
#
# 本变体的移植改动（相对上游）：
#   * framework.h 原本 #include <windows.h>（MSVC 新建工程的样板残留），
#     而包装层不使用任何 Windows API —— 改为空实现
#   * ACLLibrary.h 的 __declspec(dllexport/dllimport) 换成跨平台的
#     visibility 属性
#   * 编译 ACLLibrary.cpp（真正的实现），而不是 MSVC 的 dllmain.cpp 样板
cmake_minimum_required(VERSION 3.13)
project(acl_zzzv2 CXX)

# 用 C++20：rtm 的 bit_cast 在 C++17 下退化为 reinterpret_cast，
# 而 reinterpret_cast 不能去掉 const（调用点需要 const float* -> float*），
# 会直接编译失败。C++20 的 std::bit_cast 按位复制、不涉及限定符转换，
# 正是该头文件注释里推荐的做法。
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()

add_library(acl_zzzv2 SHARED ACLLibrary.cpp)

target_include_directories(acl_zzzv2 PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_definitions(acl_zzzv2 PRIVATE ACLZZZV2_EXPORTS)

set_target_properties(acl_zzzv2 PROPERTIES OUTPUT_NAME "AnimeStudio.ACL.ZZZV2" PREFIX "lib")
