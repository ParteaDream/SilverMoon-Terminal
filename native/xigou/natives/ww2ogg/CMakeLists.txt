# AnimeStudio.Ww2Ogg —— Wwise Vorbis → 标准 Ogg Vorbis
#
# 直接编译 hcs64/ww2ogg 的参考实现（BSD 3-clause，见 LICENSE），
# 外面套一层极简 C 接口供 C# P/Invoke。
#
# 为什么用原生库而不是 C# 重写：wwriff.cpp 有 1300 余行位级别的码本与包重建，
# 逐位对照移植既慢又易错；编译参考实现既省事又天然继承其正确性。
set(CMAKE_CXX_STANDARD 17)
cmake_minimum_required(VERSION 3.13)
project(xigou_ww2ogg C CXX)

set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()

add_library(xigou_ww2ogg SHARED
    wrapper.cpp
    src/wwriff.cpp
    src/codebook.cpp
    src/crc.c
)

target_include_directories(xigou_ww2ogg PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src)

# 上游代码里的 cout/cerr 诊断输出对库调用没有意义，且会污染 NDJSON 流
target_compile_definitions(xigou_ww2ogg PRIVATE VERSION="0.24")

set_target_properties(xigou_ww2ogg PROPERTIES
    OUTPUT_NAME "AnimeStudio.Ww2Ogg"
    PREFIX "lib"
)
