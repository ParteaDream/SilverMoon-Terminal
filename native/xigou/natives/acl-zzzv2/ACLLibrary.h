// 移植补丁：上游用 MSVC 专有的 __declspec(dllexport/dllimport)。
// macOS 上改用 GCC/Clang 的 visibility 属性，与仓库内其他 ACL 变体
// （见 dllmain.h 的 _AS_EXPORT）保持一致。
#if defined(_WIN32)
  #ifdef ACLZZZV2_EXPORTS
    #define ACLNATIVE_API __declspec(dllexport)
  #else
    #define ACLNATIVE_API __declspec(dllimport)
  #endif
#else
  #define ACLNATIVE_API __attribute__((visibility("default")))
#endif

#define RTM_NO_DEPRECATION
#define ACL_ON_ASSERT_ABORT
#define FMT_UNICODE 0

#include "acl/core/ansi_allocator.h"
#include "acl/core/compressed_database.h"
#include "acl/core/compressed_tracks.h"
#include "acl/decompression/database/database.h"
#include "acl/decompression/database/database_settings.h"
#include "acl/decompression/database/database_streamer.h"
#include "acl/decompression/database/null_database_streamer.h"
#include "acl/decompression/decompress.h"
#include "acl/decompression/decompression_settings.h"
#include "spdlog/spdlog.h"

struct DecompressedClip {
	float* Values;
	int32_t ValuesCount;
	float* Times;
	int32_t TimesCount;

	void Reset() {
		Values = nullptr;
		ValuesCount = 0;
		Times = nullptr;
		TimesCount = 0;
	}

	void Dispose() {
		delete Values;
		delete Times;
		Reset();
	}
};

// TODO: Make this work across x86 and x64 configurations.
// static_assert(sizeof(DecompressedClip) == 32, "DecompressedClip has incorrect size");

extern "C" ACLNATIVE_API void DecompressTracksZZZ(const acl::compressed_tracks* transform_tracks, const acl::compressed_tracks* scalar_tracks, const acl::compressed_database* database, const uint8_t* bulk_data, DecompressedClip* decompressedClip);
extern "C" ACLNATIVE_API void Dispose(DecompressedClip* decompressedClip);