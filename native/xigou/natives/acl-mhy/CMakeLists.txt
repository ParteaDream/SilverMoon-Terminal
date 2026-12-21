# AnimeStudio.ACL.MHY —— 米哈游（原神）ACL 动画解压
#
# 上游：nfrechette/acl，Razmoth 的包装层。这里的 acl/ 目录是纯头文件裁剪版，
# 因此只需要编译 dllmain.cpp。导出符号：DecompressClip / Dispose。
cmake_minimum_required(VERSION 3.13)
project(acl_mhy CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()

add_library(acl_mhy SHARED dllmain.cpp)

target_include_directories(acl_mhy PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_definitions(acl_mhy PRIVATE _AS_DLL)

set_target_properties(acl_mhy PROPERTIES OUTPUT_NAME "AnimeStudio.ACL.MHY" PREFIX "lib")
