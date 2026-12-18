/**
 * Browser globals that are missing from the Node unit tier.
 *
 * Unit modules run in one shared Node process; this shim installs the
 * browser APIs the app sources rely on once, before any of them runs.
 * Import it for its side effects at the top of a unit module that (or whose
 * app source) needs one of these globals:
 *
 *   import '../lib/node-globals.mjs';
 *
 * Every install is guarded by a `typeof globalThis.X` check, so the shim
 * never overrides an existing global. Browser-free: Node only.
 */

import { Buffer } from 'node:buffer';

// Node has no FileReader global; the shim mirrors the browser API the app
// sources rely on (readAsDataURL / readAsArrayBuffer on a Blob).
if (typeof globalThis.FileReader === 'undefined') {
    globalThis.FileReader = class FileReader {
        result = null;
        onloadend = null;
        onerror = null;

        readAsDataURL(blob) {
            blob.arrayBuffer()
                .then(buffer => {
                    this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`;
                    this.onloadend?.();
                })
                .catch(error => this.onerror?.(error));
        }

        readAsArrayBuffer(blob) {
            blob.arrayBuffer()
                .then(buffer => {
                    this.result = buffer;
                    this.onloadend?.();
                })
                .catch(error => this.onerror?.(error));
        }
    };
}
