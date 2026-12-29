// The address of a script published beside the Web Components script, such as its copy of pdf.js, read from
// the Web Components script's own address while it runs for the first time. A page whose optimizer serves that script
// from a cache folder, as WordPress plugins do, names the folder of the side scripts in `window.aiconnectAssets`.

const ELEMENTS_SRC = document.currentScript instanceof HTMLScriptElement && document.currentScript.src
  ? document.currentScript.src
  : document.baseURI;

export function besideElements(name: string): string {
  const { aiconnectAssets } = globalThis as { aiconnectAssets?: unknown };
  return new URL(name, typeof aiconnectAssets === 'string' ? aiconnectAssets : ELEMENTS_SRC).href;
}
