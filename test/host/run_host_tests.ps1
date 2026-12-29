# Host-side checks for the ReinforcedExam 强化考试智能体 firmware logic (no ESP32 needed).
# Requires: gcc/g++ (MinGW), Python + Pillow, IDF v5.4 checkout for cJSON.
# Usage:  powershell -ExecutionPolicy Bypass -File test\host\run_host_tests.ps1
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $root
$build = Join-Path $root 'build-host'
New-Item -ItemType Directory -Force $build, (Join-Path $build 'preview') | Out-Null

$idfPath = $env:IDF_PATH
if (-not $idfPath) { $idfPath = 'E:\Espressif\esp-idf-v5.4' }
$cjson = Join-Path $idfPath 'components\json\cJSON'
if (-not (Test-Path (Join-Path $cjson 'cJSON.c'))) {
    throw "cJSON.c not found under IDF_PATH ($cjson); activate ESP-IDF first."
}

$gcc = (Get-Command gcc -ErrorAction SilentlyContinue).Source
$gxx = (Get-Command g++ -ErrorAction SilentlyContinue).Source
if (-not $gcc -or -not $gxx) { throw 'gcc/g++ not found in PATH (MinGW required for host tests).' }

function Invoke-Native([string]$label, [scriptblock]$command) {
    Write-Host "== $label"
    & $command
    if ($LASTEXITCODE -ne 0) { throw "$label failed with exit code $LASTEXITCODE" }
}

Invoke-Native 'compile cJSON for host' {
    & $gcc -c (Join-Path $cjson 'cJSON.c') -o (Join-Path $build 'cJSON.o') -I $cjson
}

# The firmware embeds cjk16.bin / cjk24.bin via EMBED_FILES. For the host we
# load the same files from disk: make a copy of cjk_font.cpp with the two
# assembler-label externs replaced by assignable pointers.
$hostFont = Join-Path $build 'cjk_font_host.cpp'
$fontSource = Get-Content (Join-Path $root 'main\ui\cjk_font.cpp') -Raw -Encoding UTF8
$fontSource = $fontSource.Replace('extern "C" const uint8_t cjk16_bin_start[] asm("_binary_cjk16_bin_start");', 'extern "C" const uint8_t *cjk16_bin_start = nullptr;')
$fontSource = $fontSource.Replace('extern "C" const uint8_t cjk24_bin_start[] asm("_binary_cjk24_bin_start");', 'extern "C" const uint8_t *cjk24_bin_start = nullptr;')
if ($fontSource -match 'asm\("_binary') { throw 'failed to prepare host cjk_font.cpp' }
Set-Content -Path $hostFont -Value $fontSource -Encoding UTF8

Invoke-Native 'build study_pack_test' {
    & $gxx -std=gnu++17 -O1 -I main -I $cjson test\host\study_pack_test.cpp main\study_pack.cpp (Join-Path $build 'cJSON.o') -o (Join-Path $build 'study_pack_test.exe')
}
Invoke-Native 'run study_pack_test' {
    & (Join-Path $build 'study_pack_test.exe')
}

Invoke-Native 'build store_test' {
    & $gxx -std=gnu++17 -O1 -I test\host\stubs -I main -I $cjson test\host\store_test.cpp test\host\store_stubs.cpp main\sticky_store.cpp main\study_pack.cpp (Join-Path $build 'cJSON.o') -o (Join-Path $build 'store_test.exe')
}
$flash = Join-Path $build 'flash.bin'
if (Test-Path $flash) { Remove-Item -LiteralPath $flash -Force }
foreach ($phase in @('write', 'verify', 'corrupt', 'fallback')) {
    Invoke-Native "store_test $phase" {
        & (Join-Path $build 'store_test.exe') $phase $flash
    }
}

Invoke-Native 'build ui_preview' {
    & $gxx -std=gnu++17 -O1 -I main -I main\ui -I $cjson test\host\ui_preview.cpp main\ui\canvas.cpp main\ui\font.cpp $hostFont main\study_pack.cpp main\shifen_ui.cpp (Join-Path $build 'cJSON.o') -o (Join-Path $build 'ui_preview.exe')
}
Invoke-Native 'run ui_preview' {
    & (Join-Path $build 'ui_preview.exe') $root
}

# Optional: convert the PPM previews to PNG with Pillow for viewing.
try {
    python -c "from PIL import Image; from pathlib import Path; [Image.open(p).save(p.with_suffix('.png')) for p in Path(r'build-host/preview').glob('*.ppm')]; print('preview PNGs updated')"
} catch {
    Write-Host 'Pillow not available; PPM previews remain in build-host\preview'
}

Write-Host 'HOST TESTS COMPLETE'
