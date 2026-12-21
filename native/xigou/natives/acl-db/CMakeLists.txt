# AnimeStudio.ACL.DB —— 米哈游原神 ACL 动画（数据库式轨道解压）—— 实测原神 GIACLClip 走的就是这个变体
#
# 上游提供 5 个 ACL 变体（DB / MHY / SR / ZZZ / ZZZV2），对应不同游戏族的
# 动画压缩格式。移植时最初只构建了 MHY，但实测原神走的是 DB 变体
# （GIACLClip -> DBACL.DecompressTracks），因此补齐全部变体。
#
# acl/ 目录为纯头文件裁剪版，只需编译 dllmain.cpp。
cmake_minimum_required(VERSION 3.13)
project(acl_db CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()

add_library(acl_db SHARED dllmain.cpp)

target_include_directories(acl_db PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_definitions(acl_db PRIVATE _AS_DLL)

set_target_properties(acl_db PROPERTIES OUTPUT_NAME "AnimeStudio.ACL.DB" PREFIX "lib")
