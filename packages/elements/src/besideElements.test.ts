// The scripts published beside the Web Components script are found when an optimization plugin serves that script from
// a cache folder of its own, once the page names the folder that holds them.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

const CACHED = 'https://site.example/wp-content/litespeed/js/bac04a192b8b13034e099101d4a9aa02.js?ver=c0e4a';
const FOLDER = 'https://site.example/wp-content/plugins/aiconnect/assets/';

class ScriptElement {
  src = CACHED;
}
Object.assign(globalThis, {
  HTMLScriptElement: ScriptElement,
  document: { currentScript: new ScriptElement(), baseURI: 'https://site.example/ask/' },
});
const { besideElements } = await import('./besideElements.ts');

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'aiconnectAssets');
});

test('a page that names the folder of the side scripts loads them from there', () => {
  Object.assign(globalThis, { aiconnectAssets: FOLDER });
  assert.equal(besideElements('aiconnect-mcp.js'), `${FOLDER}aiconnect-mcp.js`);
});

test('without a folder, or with an element of that id, the script\'s own folder is used', () => {
  const beside = 'https://site.example/wp-content/litespeed/js/aiconnect-mcp.js';
  assert.equal(besideElements('aiconnect-mcp.js'), beside);
  Object.assign(globalThis, { aiconnectAssets: { href: 'https://other.example/' } });
  assert.equal(besideElements('aiconnect-mcp.js'), beside);
});
