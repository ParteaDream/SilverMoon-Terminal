# libooz —— Oodle (Kraken / Mermaid / Leviathan / Selkie / BitKnit / LZNA) 解压
#
# 上游：powzix/ooz，经 AnimeStudio (Escartem) 整理。原 CMakeLists 同时构建 bun /
# libpoe / ooz 可执行文件，那些只服务于 PoE 的 GGPK 打包格式，本移植不需要，
# 因此这里只保留 libooz 这一个共享库目标。
cmake_minimum_required(VERSION 3.13)
project(ooz CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()

add_library(ooz SHARED
    bitknit.cpp
    compr_entropy.cpp
    compr_kraken.cpp
    compr_leviathan.cpp
    compr_match_finder.cpp
    compr_mermaid.cpp
    compr_multiarray.cpp
    compr_tans.cpp
    compress.cpp
    kraken.cpp
    lzna.cpp
)

# simde 提供 x86 SSE 内建的跨架构实现（arm64 上转 NEON），是必需的
target_include_directories(ooz PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/simde)

target_compile_definitions(ooz PUBLIC OOZ_DYNAMIC)
target_compile_definitions(ooz PRIVATE OOZ_BUILD_DLL)

# 上游要求：gcc/clang 必须关闭严格别名优化
if(CMAKE_CXX_COMPILER_ID STREQUAL "GNU" OR CMAKE_CXX_COMPILER_ID MATCHES "Clang")
    target_compile_options(ooz PRIVATE -fno-strict-aliasing)
endif()

# 产物统一命名为 libAnimeStudio.Ooz.dylib —— 与 C# 侧 DllImport("AnimeStudio.Ooz") 对应
set_target_properties(ooz PROPERTIES OUTPUT_NAME "AnimeStudio.Ooz" PREFIX "lib")
