# Optional Windows x64 offline reasoning engine. Run from a trusted checkout.
$ErrorActionPreference = 'Stop'
$target = Join-Path $PSScriptRoot '.local\reason'
New-Item -ItemType Directory -Force -Path $target | Out-Null

function Get-CortexVerifiedFile($url, $file, $digest) {
    $path = Join-Path $target $file
    if (Test-Path -LiteralPath $path) {
        if ((Get-FileHash -LiteralPath $path).Hash -ne $digest) { throw "Check existing $file" }
        return
    }
    curl.exe -fL --retry 3 -C - -o "$path.part" $url
    if ($LASTEXITCODE -or (Get-FileHash -LiteralPath "$path.part").Hash -ne $digest) {
        throw "Could not verify $file. Check the partial download."
    }
    Rename-Item -LiteralPath "$path.part" -NewName $file
}

Get-CortexVerifiedFile 'https://github.com/ggml-org/llama.cpp/releases/download/b13335/llama-b13335-bin-win-vulkan-x64.zip' 'runtime.zip' 'fa8d292503cb37e6962828649550eeef45418c5ebb31a8503a1fef11199174cf'
Get-CortexVerifiedFile 'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_K_M.gguf?download=true' 'qwen3.gguf' '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597'
if (-not (Test-Path -LiteralPath "$target\runtime\llama-completion.exe")) {
    Expand-Archive -LiteralPath "$target\runtime.zip" -DestinationPath "$target\runtime"
}
Write-Output 'Local Qwen3 installed. Open Ask Cortex and choose Reflect.'
