import IS_WEB_ASSEMBLY_SUPPORTED from '@environment/webAssemblySupport';

export default function isWebAssemblyFeatureSupported(testModule: BufferSource) {
  return IS_WEB_ASSEMBLY_SUPPORTED &&
    typeof(WebAssembly.validate) === 'function' &&
    WebAssembly.validate(testModule);
}
