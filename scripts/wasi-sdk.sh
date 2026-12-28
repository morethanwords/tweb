# The wasi-sdk the WebAssembly builds are made with (scripts/vendor-rnnoise,
# scripts/vendor-opus-dred, scripts/aes-ige). Sourced by their build scripts from their work
# directory: it puts the SDK there, checked against WASI_SDK_SHA256, once, and
# sets SDK to its folder.
WASI_SDK_VERSION=34
WASI_SDK_SHA256=b761e3a0721dbae9c09a0059e5fdb2bf917d1b4a8a7b430fb3b5aafb0984b2c4

SDK=wasi-sdk-$WASI_SDK_VERSION.0-x86_64-linux
if [ ! -d "$SDK" ]; then
  curl -fsSL -o wasi-sdk.tar.gz "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-$WASI_SDK_VERSION/$SDK.tar.gz"
  echo "$WASI_SDK_SHA256  wasi-sdk.tar.gz" | sha256sum -c -
  tar -xzf wasi-sdk.tar.gz
fi
