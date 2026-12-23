#!/bin/bash
# Chrome with Mesa's Vulkan in the place of its own SwiftShader: a copy of Chrome whose two ways to SwiftShader lead to
# lavapipe. $1: where Chrome is; $2: the copy.
set -euo pipefail
cp -r "$1" "$2"
lib=$(ls /usr/lib/*/libvulkan_lvp.so | head -1); loader=$(ls /usr/lib/*/libvulkan.so.1 | head -1)
ls -la "$2" | grep -i -E "vulkan|vk_|angle|EGL|GLES" || true
cat "$2/vk_swiftshader_icd.json"
rm -f "$2/libvk_swiftshader.so"
cp -L "$loader" "$2/libvk_swiftshader.so"
printf '{"file_format_version": "1.0.0", "ICD": {"library_path": "%s", "api_version": "1.4.0"}}\n' "$lib" > "$2/vk_swiftshader_icd.json"
cat "$2/vk_swiftshader_icd.json"
