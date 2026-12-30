/**
 * The llama.cpp builds the daemon may download, pinned.
 *
 * One exact release tag, never "latest": a model server that changes under a
 * person between two starts of the app is a bug report nobody can reproduce.
 * Every file has the SHA-256 it was published with, and a download that does
 * not match is thrown away before anything in it runs (download.ts).
 *
 * The files are the official builds from github.com/ggml-org/llama.cpp, as its
 * release workflow names them. Moving to a newer tag is a deliberate change to
 * this file: new tag, every file re-hashed, and the tag at least two weeks old.
 * The daemon stops the running server before it replaces its files, because a
 * running llama-server holds its DLLs open on Windows (lesson #1).
 *
 * Hashed 2026-12-15 from the published assets of b12870 (2026-11-30).
 */

/** Which build: the GPU API it uses. `metal` is the macOS arm64 build, which includes Metal. */
export type LlamaBackend = 'cuda' | 'rocm' | 'vulkan' | 'metal' | 'cpu';

export type LlamaPlatform = 'win32' | 'darwin' | 'linux';
export type LlamaArch = 'x64' | 'arm64';

export interface LlamaAsset {
  file: string;
  bytes: number;
  sha256: string;
}

export interface LlamaBuild {
  platform: LlamaPlatform;
  arch: LlamaArch;
  backend: LlamaBackend;
  /** Extracted in order into the same folder: the build, then any runtime libraries it needs (CUDA's). */
  assets: LlamaAsset[];
  /** For CUDA: the oldest NVIDIA driver this CUDA version runs on. */
  minDriver?: { win32?: string; linux?: string };
}

export const LLAMA_RELEASE_TAG = 'b12870';

export const LLAMA_RELEASE_BASE = `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_RELEASE_TAG}`;

export const LLAMA_BUILDS: readonly LlamaBuild[] = [
  /* Windows */
  {
    platform: 'win32',
    arch: 'x64',
    backend: 'cuda',
    assets: [
      { file: 'llama-b12870-bin-win-cuda-12.4-x64.zip', bytes: 371683528, sha256: '6e10f9c3f24e74c0d768f1a96f03daabcb01fd73b919c9475dd920deab7fb4f8' },
      { file: 'cudart-llama-bin-win-cuda-12.4-x64.zip', bytes: 391443627, sha256: '8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6' },
    ],
    // CUDA 12.4's minimum Windows driver (NVIDIA's CUDA toolkit release notes).
    minDriver: { win32: '551.61' },
  },
  {
    platform: 'win32',
    arch: 'x64',
    backend: 'rocm',
    assets: [{ file: 'llama-b12870-bin-win-rocm-10.0-x64.zip', bytes: 298645222, sha256: '9e36e023e899a73e9b1349b1a39f37a096ffaba94c59fd1c442927010a1215b5' }],
  },
  {
    platform: 'win32',
    arch: 'x64',
    backend: 'vulkan',
    assets: [{ file: 'llama-b12870-bin-win-vulkan-x64.zip', bytes: 39466617, sha256: '7f24623bb33948e04ca9310343cb9da4bc7c4a46e3993a58ff011d02ff201ed0' }],
  },
  {
    platform: 'win32',
    arch: 'x64',
    backend: 'cpu',
    assets: [{ file: 'llama-b12870-bin-win-cpu-x64.zip', bytes: 25420815, sha256: '438a0cd2fb300cc5c98ca9297b7be1f28a9325580ba4aed303b26ee3dc7c1332' }],
  },
  {
    platform: 'win32',
    arch: 'arm64',
    backend: 'vulkan',
    assets: [{ file: 'llama-b12870-bin-win-vulkan-arm64.zip', bytes: 27053060, sha256: '838ef5b3d0fba2f9345a5960e514775949060e1e0dd68c32661e8e2396568f63' }],
  },
  {
    platform: 'win32',
    arch: 'arm64',
    backend: 'cpu',
    assets: [{ file: 'llama-b12870-bin-win-cpu-arm64.zip', bytes: 13445697, sha256: '82e3628f320360f03648fd92c7b122dc34665ba92ae10ec7affd0483d34ab44a' }],
  },

  /* macOS: the arm64 build carries Metal; the Intel build runs on the CPU. */
  {
    platform: 'darwin',
    arch: 'arm64',
    backend: 'metal',
    assets: [{ file: 'llama-b12870-bin-macos-arm64.tar.gz', bytes: 16968473, sha256: '1851d7467a18c632bf720b7c99b2d32f181c51be6210e33e03ed6db8e8063660' }],
  },
  {
    platform: 'darwin',
    arch: 'x64',
    backend: 'cpu',
    assets: [{ file: 'llama-b12870-bin-macos-x64.tar.gz', bytes: 12700844, sha256: 'ab8b07000f395e02469dea9b842629492e839b943dd105bfe07ef49c03b2781e' }],
  },

  /* Linux */
  {
    platform: 'linux',
    arch: 'x64',
    backend: 'cuda',
    assets: [
      { file: 'llama-b12870-bin-ubuntu-cuda-12.8-x64.tar.gz', bytes: 227421315, sha256: '0253a7b54ab47b7e81700cc33a148c445cb99601f4d3ccd3c69018ca0a84fac8' },
      { file: 'cudart-llama-b12870-bin-ubuntu-cuda-12.8-x64.tar.gz', bytes: 594379366, sha256: '4fb3bf7d0137fc728d6b40060023fee5745cb0be64e78e916da0fc27c6a0de42' },
    ],
    // CUDA 12.8's minimum Linux driver.
    minDriver: { linux: '570.26' },
  },
  {
    platform: 'linux',
    arch: 'x64',
    backend: 'rocm',
    assets: [{ file: 'llama-b12870-bin-ubuntu-rocm-10.0-x64.tar.gz', bytes: 290294461, sha256: '3eb8c6a5b6793e4a56ad7051f45b56e94c029318dda10a220f303dccf35f0d1e' }],
  },
  {
    platform: 'linux',
    arch: 'x64',
    backend: 'vulkan',
    assets: [{ file: 'llama-b12870-bin-ubuntu-vulkan-x64.tar.gz', bytes: 37478787, sha256: 'a572bb330e1a3cd617648a5d76f9691af2a222a93f9deee7415a8a5d5cbb4cb9' }],
  },
  {
    platform: 'linux',
    arch: 'x64',
    backend: 'cpu',
    assets: [{ file: 'llama-b12870-bin-ubuntu-x64.tar.gz', bytes: 23601285, sha256: 'e62c3cf9c50a2f6824e6f0eebf878a43fd78272af0c312517e672b0876a34775' }],
  },
  {
    platform: 'linux',
    arch: 'arm64',
    backend: 'vulkan',
    assets: [{ file: 'llama-b12870-bin-ubuntu-vulkan-arm64.tar.gz', bytes: 30343113, sha256: '724fc493bf294ae7f1fb10b0fe2be54ea15190a1fe0dc50ce50eb3cefc45bc48' }],
  },
  {
    platform: 'linux',
    arch: 'arm64',
    backend: 'cpu',
    assets: [{ file: 'llama-b12870-bin-ubuntu-arm64.tar.gz', bytes: 19141716, sha256: 'f49648c9a34406724c28b5788b7b2bdb61b8eaa7974dc77dfadd58869e94f69a' }],
  },
];

/**
 * The GPU targets the ROCm builds were compiled for (llama.cpp release.yml at
 * b12870). gfx1151 is Strix Halo (Ryzen AI Max); an AMD GPU outside this list
 * runs the Vulkan build instead.
 */
export const ROCM_GPU_TARGETS: readonly string[] = [
  'gfx908', 'gfx90a', 'gfx942', 'gfx950', 'gfx1010', 'gfx1011', 'gfx1012', 'gfx1030', 'gfx1031', 'gfx1032', 'gfx1033',
  'gfx1034', 'gfx1035', 'gfx1036', 'gfx1100', 'gfx1101', 'gfx1102', 'gfx1103', 'gfx1150', 'gfx1151', 'gfx1152', 'gfx1200', 'gfx1201',
];

export function findBuild(platform: string, arch: string, backend: LlamaBackend): LlamaBuild | null {
  return LLAMA_BUILDS.find((b) => b.platform === platform && b.arch === arch && b.backend === backend) ?? null;
}

/** The backends with a build for this computer, best first. */
export function backendsFor(platform: string, arch: string): LlamaBackend[] {
  const order: LlamaBackend[] = ['cuda', 'rocm', 'metal', 'vulkan', 'cpu'];
  return order.filter((b) => findBuild(platform, arch, b));
}

export function assetUrl(asset: LlamaAsset): string {
  return `${LLAMA_RELEASE_BASE}/${asset.file}`;
}
