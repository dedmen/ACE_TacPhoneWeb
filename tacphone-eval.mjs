#!/usr/bin/env node
/**
 * TacPhone SQF eval probe: lint and preprocess a snippet with the HEMTT
 * language server, then run it in-game through the test-only SQF eval bridge
 * on the LAN web host and print the result.
 *
 * Pipeline:
 *   1. The snippet is written to a scratch file inside the tacphone add-on
 *      (`addons/tacphone/dev/tacphone_eval_<id>.sqf`) so the HEMTT workspace
 *      lints it against the project (the HLS only lints files under
 *      `addons/` or `optionals/`; both relative and `\z\...` includes resolve).
 *      Not a convenience: a document outside the workspace root is silently
 *      invisible to the HLS (measured on v1.23.1 - no diagnostics at all, and
 *      `hemtt/processed` answers null), so a scratch on another drive would
 *      report every probe as clean, broken ones included. Staging is refused
 *      outright while a `hemtt.exe` process is alive (build, check or dev),
 *      on every path that stages - the eval, a daemon request and the
 *      daemon's own warmup - because a scratch appearing or vanishing
 *      mid-build is what makes the workspace VFS lose a file.
 *   2. Lint diagnostics are collected from `textDocument/publishDiagnostics`.
 *      Errors block the run unless --force.
 *   3. The preprocessed (macro-expanded, comment-free) text is requested via
 *      the custom LSP method `hemtt/processed`, `#line` directives are
 *      stripped, and the result is sanity-checked against the in-game
 *      `compile` (see AGENTS/sqf.md and the `tacphone-sqf-eval` skill).
 *   4. The code is base64-encoded and sent over wss://localhost:8001/ws
 *      (the LAN JSON pipe mangles raw quotes/backslashes; the in-game
 *      handler decodes the base64), and the in-game result/error is printed.
 *
 * Speed: by default the lint/preprocess step runs through a persistent
 * daemon (one HEMTT language server, one registered ACE3 workspace) that is
 * reused across runs. The daemon is started on demand, idles out after
 * 30 minutes of no requests, and `--foreground` forces a one-shot in-process
 * session. A clean lint costs a fixed quiet window (WARM_SETTLE_MS below),
 * not a scan: hls publishes nothing for a clean file, so "clean" can only be
 * inferred from silence. The daemon runs the code as it was when *it*
 * started, so an edit here needs the daemon restarted (delete
 * tools/temp/tacphone-eval-daemon.json, or kill its pid) to take effect.
 *
 * The HLS binary (hls-windows-x64) speaks LSP over TCP: it dials
 * 127.0.0.1:<port> and this script acts as the LSP "editor" side.
 *
 * Usage:
 *   node tacphone-eval.mjs <probe.sqf>
 *   node tacphone-eval.mjs -e "<sqf code>"
 *   echo "<sqf code>" | node tacphone-eval.mjs
 *
 * Prefer a probe file over -e for anything containing quotes: PowerShell
 * and other shell layers strip or mangle double quotes in inline arguments.
 *
 * Options:
 *   --no-eval       stop after preprocessing and print the processed code
 *   --lint-only     stop after linting and print the diagnostics
 *   --force         send to the game even if lint or the sanity check failed
 *   --url <wss>     web host URL (default wss://localhost:8001/ws)
 *   --timeout <ms>  in-game reply timeout (default 30000)
 *   --hls <path>    hls binary (default <repo>/tools/bin/hls-windows-x64-1.23.1.exe)
 *   --keep          keep the scratch file
 *   --foreground    do not use the persistent daemon (one-shot session)
 *   --daemon        hidden: run as the persistent daemon (used by the tool)
 *   --verbose       log the LSP message flow to stderr
 *
 * Exit codes: 0 ok, 1 usage/internal, 2 lint errors, 3 bridge violations,
 *             4 in-game error, 5 web host unreachable.
 */

import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

import { openClient } from './ACE_TacPhone_Main/test/lib/ws-client.mjs';
import { ensureLocalCertificate } from './ACE_TacPhone_Main/test/lib/certificate.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const scratchDir = path.join(repoRoot, 'addons', 'tacphone', 'dev');
const daemonDir = path.join(repoRoot, 'tools', 'temp');
const daemonStateFile = path.join(daemonDir, 'tacphone-eval-daemon.json');
const HLS_VERSION = '1.23.1';
const DEFAULT_HLS = path.join(repoRoot, 'tools', 'bin', `hls-windows-x64-${HLS_VERSION}.exe`);
const DEFAULT_URL = 'wss://localhost:8001/ws';
const SETTLE_MS = 1500;
const DAEMON_IDLE_MS = 30 * 60 * 1000;
// hls publish rules (observed live): it only publishes a CHANGED non-empty
// diagnostic set. A clean file never gets a pass at all; re-linting a file
// whose set is unchanged republishes nothing, so a didChange of identical
// content is invisible (a didClose + didOpen resets the gate and always
// publishes a first pass when the file is dirty). While a fresh server's
// whole-project scan runs, our file's passes flicker as context loads
// (dirty -> clean -> dirty observed), so a CLEAN verdict needs positive
// evidence the scan is done: QUIET_MS without other-file publishes — or,
// on a session that never saw any, MAX_SCAN_STARTUP_MS of silence.
const QUIET_MS = 8000;
const MAX_SCAN_STARTUP_MS = 15000;
// Quiet window after the re-open before "no pass" counts as clean. A
// server that was settling a scan answers a fresh lint slower than one
// that never ran a scan in this session.
const COLD_SETTLE_MS = 10000;
const WARM_SETTLE_MS = 4000;
// Total budget for one openFile (covers a full cold project scan).
const OPEN_FILE_TIMEOUT_MS = 15 * 60 * 1000;

// --- CLI ----------------------------------------------------------------------

class ToolError extends Error {
    constructor(code, message, hint) {
        super(message);
        this.code = code;
        this.hint = hint;
    }
}

const argv = process.argv.slice(2);
const options = {
    file: null,
    inline: null,
    noEval: false,
    lintOnly: false,
    force: false,
    url: DEFAULT_URL,
    timeout: 30000,
    hls: process.env.TACPHONE_EVAL_HLS || DEFAULT_HLS,
    keep: false,
    foreground: false,
    daemon: false,
    verbose: false,
};

function usage(message) {
    if (message) console.error(`error: ${message}\n`);
    console.error('usage: node tacphone-eval.mjs <probe.sqf> | -e "<code>" | stdin [options]');
    console.error('  --no-eval | --lint-only | --force | --url <wss> | --timeout <ms>');
    console.error('  --hls <path> | --keep | --foreground | --verbose');
}

for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
        case '-e':
            options.inline = argv[++i];
            break;
        case '--no-eval': options.noEval = true; break;
        case '--lint-only': options.lintOnly = true; break;
        case '--force': options.force = true; break;
        case '--keep': options.keep = true; break;
        case '--foreground': options.foreground = true; break;
        case '--daemon': options.daemon = true; break;
        case '--verbose': options.verbose = true; break;
        case '--url': options.url = argv[++i]; break;
        case '--timeout': options.timeout = Number(argv[++i]); break;
        case '--hls': options.hls = argv[++i]; break;
        case '-h':
        case '--help': usage(); process.exit(0); break;
        default:
            if (arg.startsWith('-')) { usage(`unknown option ${arg}`); process.exit(1); }
            if (options.file) { usage('multiple input files'); process.exit(1); }
            options.file = arg;
    }
}

if (options.timeout <= 0 || Number.isNaN(options.timeout)) {
    usage('--timeout must be a positive number of milliseconds');
    process.exit(1);
}

const info = (...a) => console.error(...a);
const out = (...a) => console.log(...a);

// --- LSP client over TCP -------------------------------------------------------

/**
 * Minimal LSP client: hls.exe dials our TCP server and speaks LSP on it.
 * We act as the "editor": initialize, didOpen, then read diagnostics and the
 * `hemtt/processed` output for one scratch file at a time (sequential).
 */
class HlsSession {
    constructor(binary, workspaceRoot, verbose) {
        this.binary = binary;
        this.workspaceRoot = workspaceRoot;
        this.verbose = verbose;
        this.proc = null;
        this.server = null;
        this.socket = null;
        this.nextId = 0;
        this.pending = new Map();
        this.diagnostics = null;
        this.lastPassAt = 0;
        this.lastOtherDiagAt = 0;
        this.sawOtherEver = false;
        this.scanSettled = false;
        this.stderr = '';
        this.buffer = Buffer.alloc(0);
    }

    log(...a) {
        if (this.verbose) console.error('[hls]', new Date().toISOString().slice(11, 23), ...a);
    }

    async start() {
        if (!existsSync(this.binary)) {
            throw new ToolError(
                1,
                `HLS binary not found at ${this.binary}`,
                `download it: Invoke-WebRequest `
                + `'https://github.com/BrettMayson/HEMTT/releases/download/v'
                + HLS_VERSION + '/hls-windows-x64' `
                + `-OutFile tools\\bin\\hls-windows-x64-${HLS_VERSION}.exe`,
            );
        }

        const server = net.createServer(socket => {
            this.log('client connected');
            this.socket = socket;
            socket.on('data', chunk => this.feed(chunk));
            socket.on('error', err => this.log('socket error', err.code));
            socket.on('close', () => this.log('client disconnected'));
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const port = server.address().port;
        this.server = server;

        // windowsHide: hls is a console app; without this it gets a fresh
        // visible console window whenever the parent has none (the daemon
        // runs with CREATE_NO_WINDOW, and so does any parent launched
        // outside a terminal).
        this.proc = spawn(this.binary, [String(port)], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
        this.proc.stderr.on('data', chunk => { this.stderr += chunk.toString('utf8'); });

        await new Promise((resolve, reject) => {
            let failed = false;
            const fail = err => {
                if (failed) return;
                failed = true;
                server.close();
                this.proc?.kill();
                reject(err);
            };
            server.once('connection', () => resolve());
            this.proc.once('error', err => fail(new Error(`could not start ${this.binary}: ${err.message}`)));
            this.proc.once('exit', code => fail(new Error(
                `hls exited before connecting (code ${code})${this.stderr ? `: ${this.stderr.trim()}` : ''}`,
            )));
        });

        const workspaceUri = pathToFileURL(this.workspaceRoot + path.sep).href;
        await this.request('initialize', {
            processId: process.pid,
            rootUri: workspaceUri,
            workspaceFolders: [{ uri: workspaceUri, name: path.basename(this.workspaceRoot) }],
            capabilities: { workspace: { workspaceFolders: true } },
        });
        this.notify('initialized', {});
    }

    feed(chunk) {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        for (;;) {
            const headerEnd = this.buffer.indexOf('\r\n\r\n');
            if (headerEnd < 0) return;
            const m = this.buffer.subarray(0, headerEnd).toString('ascii').match(/Content-Length: (\d+)/i);
            if (!m) { this.buffer = this.buffer.subarray(headerEnd + 4); continue; }
            const length = Number(m[1]);
            const start = headerEnd + 4;
            if (this.buffer.length < start + length) return;
            const body = this.buffer.subarray(start, start + length).toString('utf8');
            this.buffer = this.buffer.subarray(start + length);
            this.handle(JSON.parse(body));
        }
    }

    send(msg) {
        const body = Buffer.from(JSON.stringify(msg), 'utf8');
        this.log('->', msg.method ?? `response:${msg.id}`);
        this.socket.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]));
    }

    notify(method, params) {
        this.send({ jsonrpc: '2.0', method, params });
    }

    request(method, params) {
        const id = ++this.nextId;
        this.log('->', method, id);
        this.send({ jsonrpc: '2.0', id, method, params });
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`hls did not answer "${method}" in time`));
            }, 60000);
            this.pending.set(id, {
                resolve: value => { clearTimeout(timer); resolve(value); },
                reject: err => { clearTimeout(timer); reject(err); },
            });
        });
    }

    handle(msg) {
        const detail = msg.method === 'textDocument/publishDiagnostics'
            ? ` ${msg.params?.uri} (${msg.params?.diagnostics?.length ?? '?'} diag)`
            : '';
        this.log('<-', msg.method ?? `response:${msg.id}`, detail);

        if (msg.method === 'textDocument/publishDiagnostics') {
            // A notification (no id). hls emits URIs like file:///D:/repo//
            // addons/... (double slash), so compare on a normalized path
            // key. Our file's passes and the project scan's other-file
            // publishes are tracked separately: only the latter mark scan
            // activity (a pass of our own must not keep the server looking
            // "active" for QUIET_MS).
            try {
                if (pathKey(msg.params.uri) === this.probeKey) {
                    this.diagnostics = msg.params.diagnostics;
                    this.lastPassAt = Date.now();
                } else {
                    // Any other file is project-scan activity.
                    this.lastOtherDiagAt = Date.now();
                    this.sawOtherEver = true;
                }
            } catch {
                // not a file URI
            }
            return;
        }
        if (msg.method === 'workspace/workspaceFolders') {
            // The response is the array itself (or null), not a wrapped object.
            const workspaceUri = pathToFileURL(this.workspaceRoot + path.sep).href;
            this.send({ jsonrpc: '2.0', id: msg.id, result: [{ uri: workspaceUri, name: path.basename(this.workspaceRoot) }] });
            return;
        }
        if (msg.method) {
            // Any other server->client request (diagnostic refresh, capability
            // registration, configuration): answer null so it does not hang.
            // Plain notifications (window/log, ...) carry no id and are ignored.
            if (msg.id !== undefined) this.send({ jsonrpc: '2.0', id: msg.id, result: null });
            return;
        }
        if (this.pending.has(msg.id)) {
            const entry = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            msg.error ? entry.reject(new Error(msg.error.message)) : entry.resolve(msg.result);
        }
    }

    /**
     * Opens the scratch file and waits for its lint pass. Returns the
     * diagnostics array (empty = clean), or null when the total budget ran
     * out without a definitive answer — the caller must treat null as
     * "unknown", never as clean.
     *
     * The re-open nudge (didClose + didOpen) only lands for a session that is
     * still settling a scan; a warm, quiet session skips it (see needsNudge
     * below). It forces a fresh pass, which hls publishes for a dirty file; a
     * clean file never publishes, so a quiet window is the clean signal. A
     * non-empty snapshot is accepted before any nudge only with known-good
     * context (a scan already settled in this session, or no scan activity
     * ever seen): mid-scan snapshots flicker, and accepting one can only
     * over-report (spurious diagnostics on a clean file) — safe;
     * under-reporting (dirty passed as clean) is what this dance prevents.
     */
    async openFile(file, text) {
        const uri = pathToFileURL(file).href;
        this.probeKey = pathKey(uri);
        this.diagnostics = null;
        this.lastPassAt = 0;
        const otherAtStart = this.lastOtherDiagAt;
        let version = 1;
        this.notify('textDocument/didOpen', {
            textDocument: { uri, languageId: 'sqf', version, text },
        });

        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
        const openedAt = Date.now();
        const totalDeadline = openedAt + OPEN_FILE_TIMEOUT_MS;
        let nudgedAt = 0;
        let sawOtherThisOpen = false;

        for (;;) {
            const now = Date.now();
            if (now >= totalDeadline) return null;
            if (this.lastOtherDiagAt > otherAtStart) sawOtherThisOpen = true;
            const otherActive = now - this.lastOtherDiagAt < QUIET_MS;

            // A non-empty snapshot is the answer once passes settle —
            // post-reopen always; pre-reopen only with known-good context.
            const contextGood = this.scanSettled || !this.sawOtherEver;
            const hasDiag = this.diagnostics !== null && this.diagnostics.length > 0;
            const fresh = hasDiag && (
                (nudgedAt !== 0 && this.lastPassAt >= nudgedAt)
                || (nudgedAt === 0 && contextGood)
            );
            if (fresh) {
                while (Date.now() - this.lastPassAt < SETTLE_MS) {
                    await sleep(100);
                }
                if (this.diagnostics !== null && this.diagnostics.length > 0) {
                    return this.diagnostics;
                }
                // A flicker cleared the snapshot while we settled: fall
                // through and re-evaluate (nudge or window below).
                continue;
            }

            if (otherActive) {
                // Project scan still publishing: a clean verdict needs its
                // silence, so wait it out.
                await sleep(500);
                continue;
            }
            // Quiet. Is the scan done, or provably not coming?
            if (!this.scanSettled && !this.sawOtherEver
                    && now - openedAt < MAX_SCAN_STARTUP_MS) {
                await sleep(250);
                continue;
            }
            this.scanSettled = true;
            // A re-open only buys something for a document the session has
            // already seen (a didChange of identical content republishes
            // nothing). A fresh scratch name is new every time, so its first
            // pass is never gate-suppressed - and nudging it makes hls
            // republish ~190 other files, which flags the open as scan-active
            // and costs a clean verdict COLD (10 s) instead of WARM (4 s).
            const needsNudge = !nudgedAt && !(this.sawOtherEver && !sawOtherThisOpen);
            if (needsNudge) {
                this.notify('textDocument/didClose', { textDocument: { uri } });
                this.notify('textDocument/didOpen', {
                    textDocument: { uri, languageId: 'sqf', version: 1, text },
                });
                nudgedAt = now;
                continue;
            }
            // No non-empty pass: quiet window = clean.
            const cleanWindow = sawOtherThisOpen ? COLD_SETTLE_MS : WARM_SETTLE_MS;
            if (now - (nudgedAt || openedAt) >= cleanWindow) return [];
            await sleep(250);
        }
    }

    async processed(file) {
        return this.request('hemtt/processed', { url: pathToFileURL(file).href });
    }

    closeFile(file) {
        this.notify('textDocument/didClose', { textDocument: { uri: pathToFileURL(file).href } });
    }

    async close() {
        try { await this.request('shutdown', null); } catch { /* already gone */ }
        try { this.notify('exit', {}); } catch { /* already gone */ }
        // Kill synchronously (not on a timer): if this process exits right
        // after, an unref'd timer would never run and the hls child would
        // be left orphaned, scanning the workspace for no one.
        try { this.proc?.kill(); } catch { /* already gone */ }
        try { this.server?.close(); } catch { /* already gone */ }
    }
}

/** Normalized cross-case path key: backslashes to slashes, no duplicate slashes. */
function pathKey(uri) {
    return decodeURIComponent(new URL(uri).pathname)
        .replace(/\\/g, '/')
        .replace(/\/{2,}/g, '/')
        .toLowerCase();
}

// --- Lint reporting --------------------------------------------------------------

const SEVERITY = { 1: 'error', 2: 'warning', 3: 'info', 4: 'hint' };

function formatDiagnostics(diags) {
    return diags.map(d => {
        const line = d.range?.start?.line != null ? d.range.start.line + 1 : '?';
        const col = d.range?.start?.character != null ? d.range.start.character + 1 : '?';
        const code = d.code != null ? ` ${d.code}` : '';
        const severity = SEVERITY[d.severity] || 'info';
        return `  ${line}:${col}  [${severity}${code}] ${d.message}`;
    });
}

function countDiagnostics(diags) {
    const counts = { error: 0, warning: 0, info: 0, hint: 0 };
    for (const d of diags) counts[SEVERITY[d.severity] || 'info'] += 1;
    return counts;
}

// --- Sanity checks for the in-game compile -----------------------------------------

/**
 * Constraints of the in-game runtime `compile` that HEMTT lint does not
 * report as errors. Backslashes, quotes and comments are no longer a
 * concern: the preprocessor strips comments, and the code travels
 * base64-encoded to the game, so the LAN JSON pipe cannot mangle it.
 */
function findBridgeViolations(code) {
    const problems = [];

    // Identifier-position strings: HEMTT lints `private "_x";` as a style
    // hint, but the game's runtime compile rejects a string where `private`
    // needs an identifier. Catch it before the game does.
    for (const m of code.matchAll(/\b(?:globalPrivate|globalPublic|private|public)\s+"/g)) {
        problems.push(`line ${lineAt(code, m.index)}: string in identifier position (use \`private _x;\`, not \`private "_x";\` - the in-game compile rejects it)`);
    }
    return problems;
}

function lineAt(code, index) {
    let line = 1;
    for (let i = 0; i < index; i += 1) if (code[i] === '\n') line += 1;
    return line;
}

/** Strips the `#line N "path"` directives HEMTT leaves in the processed output. */
function stripLineDirectives(processed) {
    return processed
        .split('\n')
        .filter(line => !/^\s*#line\b/.test(line))
        .join('\n')
        .replace(/^\s*\n/, '');
}

// --- Scratch files -------------------------------------------------------------------

// tasklist costs ~0.2 s, so one answer covers the client's two guard calls.
let hemttSeen = { at: 0, running: false };

/** True while a hemtt process (build, check or dev) owns the workspace VFS. */
function hemttBuildRunning() {
    if (Date.now() - hemttSeen.at < 2000) return hemttSeen.running;
    let running = false;
    if (process.platform === 'win32') {
        try {
            // Match the image name, never a command line: the tool's own node
            // process, or any path that merely contains "hemtt", must not trip it.
            const { stdout } = spawnSync('tasklist', ['/NH', '/FO', 'CSV', '/FI', 'IMAGENAME eq hemtt.exe'], {
                encoding: 'utf8',
                windowsHide: true,
            });
            running = /^"hemtt\.exe"/im.test(stdout ?? '');
        } catch { /* no tasklist: nothing to guard against */ }
    }
    hemttSeen = { at: Date.now(), running };
    return running;
}

/** Refuses to stage while a build could lose the scratch file from its VFS. */
function assertNoHemttBuild() {
    if (!hemttBuildRunning()) return;
    throw new ToolError(
        1,
        'a hemtt process is running (build, check or dev); refusing to stage a probe into addons/tacphone/dev/',
        'retry after it finishes: staging or deleting a scratch file mid-build makes the workspace VFS lose it (VfsError: Could not get metadata)',
    );
}

function writeScratch(source) {
    assertNoHemttBuild();
    const scratchName = `tacphone_eval_${randomBytes(3).toString('hex')}.sqf`;
    const scratchFile = path.join(scratchDir, scratchName);
    mkdirSync(scratchDir, { recursive: true });
    const gitignore = path.join(scratchDir, '.gitignore');
    if (!existsSync(gitignore)) {
        writeFileSync(gitignore, '# Scratch files written by tacphone-eval.mjs\ntacphone_eval_*.sqf\n');
    }
    writeFileSync(scratchFile, source);
    return scratchFile;
}

// --- Lint + preprocess (foreground or daemon) -----------------------------------------

/** One lint + preprocess pass in this process (one-shot HLS session). */
async function runForeground(source, options) {
    const scratchFile = writeScratch(source);
    const session = new HlsSession(options.hls, repoRoot, options.verbose);
    try {
        await session.start();
        const diagnostics = await session.openFile(scratchFile, source);
        if (diagnostics === null) {
            throw new Error('hls gave no definitive lint result within the 15-minute budget (workspace scan stuck?)');
        }
        const processed = options.lintOnly ? null : await session.processed(scratchFile);
        return { diagnostics, processed, scratchFile };
    } finally {
        await session.close().catch(() => {});
        if (!options.keep) {
            try { unlinkSync(scratchFile); } catch { /* already gone */ }
        }
    }
}

/** Daemon state-file helpers (tools/temp is git-ignored). */
function readDaemonState() {
    try {
        const state = JSON.parse(readFileSync(daemonStateFile, 'utf8'));
        if (Number.isInteger(state.port) && Number.isInteger(state.pid)) return state;
    } catch { /* absent or stale */ }
    return null;
}

function isPidAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

function clearDaemonState() {
    try { rmSync(daemonStateFile); } catch { /* absent */ }
}

function spawnDaemon() {
    mkdirSync(daemonDir, { recursive: true });
    clearDaemonState();
    // windowsHide: a detached console child would otherwise get its own
    // visible console window when the eval runs outside a terminal.
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--daemon', '--hls', options.hls], {
        detached: true,
        windowsHide: true,
        stdio: 'ignore',
        cwd: here,
    });
    child.unref();
}

/**
 * Requests one lint + preprocess pass from the persistent daemon
 * (JSON line over TCP). Throws ToolError when the daemon is unavailable so
 * the caller can fall back to the foreground path.
 *
 * A scan-busy reply (or a timed-out wait) means the daemon's HEMTT project
 * scan is still running: wait and retry, never fall back. A one-shot
 * fallback would start a second language server and the two instances
 * would starve each other on the CPU.
 */
async function runViaDaemon(source) {
    let state = readDaemonState();
    if (!state || !isPidAlive(state.pid)) {
        if (state) clearDaemonState();
        spawnDaemon();
        const deadline = Date.now() + 30000;
        for (;;) {
            state = readDaemonState();
            if (state && isPidAlive(state.pid)) break;
            if (Date.now() > deadline) {
                throw new ToolError(1, 'could not start the eval daemon (no state file within 30 s)');
            }
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
        }
    }

    const totalDeadline = Date.now() + 25 * 60 * 1000;
    for (;;) {
        let reply;
        try {
            reply = await requestOnce(state, source, 2 * 60 * 1000);
        } catch (error) {
            if (Date.now() >= totalDeadline) {
                throw new ToolError(1, `eval daemon: ${error.message}`);
            }
            info(`daemon: ${error.message}; waiting out the workspace scan, retrying ...`);
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
            continue;
        }
        if (reply.ok) return reply;
        if (!reply.scanBusy) {
            // A build refusal must not fall back either: the one-shot path
            // would start a second language server and scan the workspace
            // while the build is running.
            const err = new ToolError(1, `eval daemon: ${reply.error}`);
            err.buildBusy = /hemtt process is running/.test(reply.error ?? '');
            throw err;
        }
        if (Date.now() >= totalDeadline) {
            throw new ToolError(1, 'timed out waiting for the eval daemon (workspace scan too long)');
        }
        info('daemon: workspace scan still running (first run after a daemon start; later runs take seconds), retrying ...');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
    }
}

/** One request/response round trip against the daemon. */
function requestOnce(state, source, timeoutMs) {
    return new Promise((resolve, reject) => {
        const socket = net.connect(state.port, '127.0.0.1');
        let settled = false;
        let buffer = '';
        const fail = err => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            socket.destroy();
            reject(err);
        };
        const timer = setTimeout(() => fail(new ToolError(1, 'eval daemon did not answer in time')), timeoutMs);
        timer.unref();

        socket.on('connect', () => {
            socket.write(JSON.stringify({ code: source, processed: !options.lintOnly, keep: options.keep }) + '\n');
        });
        socket.on('data', chunk => {
            buffer += chunk.toString('utf8');
            const newline = buffer.indexOf('\n');
            if (newline < 0) return;
            const line = buffer.slice(0, newline);
            clearTimeout(timer);
            settled = true;
            socket.end();
            try {
                resolve(JSON.parse(line));
            } catch (error) {
                fail(new ToolError(1, `eval daemon sent an invalid reply: ${error.message}`));
            }
        });
        socket.on('error', error => fail(new ToolError(1, `eval daemon unreachable: ${error.message}`)));
        socket.on('end', () => fail(new ToolError(1, 'eval daemon closed the connection without a reply')));
    });
}

/** Lint + preprocess with automatic daemon fallback to the foreground path. */
async function lintAndPreprocess(source) {
    // Refuse before contacting or starting the daemon: a warmup would stage a
    // scratch file just as loudly as a real probe, and a build that starts in
    // the gap is still caught by the guard inside writeScratch.
    assertNoHemttBuild();
    if (!options.foreground) {
        try {
            const reply = await runViaDaemon(source);
            return { diagnostics: reply.diagnostics, processed: reply.processed ?? null, scratchFile: reply.scratch };
        } catch (error) {
            if (error.buildBusy) throw error;
            info(`daemon unavailable (${error.message}); falling back to a one-shot session`);
        }
    }
    const result = await runForeground(source, options);
    return { diagnostics: result.diagnostics, processed: result.processed, scratchFile: result.scratchFile };
}

// --- Daemon ------------------------------------------------------------------------

async function mainDaemon() {
    const session = new HlsSession(options.hls, repoRoot, false);
    let sessionReady = false;
    let lastRequest = Date.now();
    const queue = [];
    let draining = false;

    const daemonLog = line => {
        try {
            appendFileSync(path.join(daemonDir, 'tacphone-eval-daemon.log'), `[${new Date().toISOString()}] ${line}\n`);
        } catch { /* logging is best-effort */ }
    };

    const touch = () => { lastRequest = Date.now(); };

    const idleTimer = setInterval(() => {
        if (Date.now() - lastRequest > DAEMON_IDLE_MS) {
            daemonLog('daemon: idle timeout, shutting down');
            shutdown();
        }
    }, 15000);
    idleTimer.unref();

    async function ensureSession() {
        if (sessionReady) return;
        await session.start();
        sessionReady = true;
    }

    async function lintOne(session2, scratchFile, source, payload) {
        const diagnostics = await session2.openFile(scratchFile, source);
        if (diagnostics === null) {
            // No definitive result within the budget (e.g. the project scan
            // stalled). Flag it scan-busy so the client waits and retries
            // instead of falling back to a second language server.
            const err = new Error('no lint result within the open-file budget');
            err.scanBusy = true;
            throw err;
        }
        let processed = null;
        if (payload.processed) processed = await session2.processed(scratchFile);
        session2.closeFile(scratchFile);
        if (!payload.keep) {
            try { unlinkSync(scratchFile); } catch { /* already gone */ }
        }
        return { ok: true, diagnostics, processed: processed ?? null, scratch: scratchFile };
    }

    async function handleRequest(payload) {
        const source = String(payload.code ?? '').replace(/\r\n/g, '\n');
        if (!source.trim()) return { ok: false, error: 'empty code' };
        const scratchFile = writeScratch(source);
        try {
            await ensureSession();
            return await lintOne(session, scratchFile, source, payload);
        } catch (error) {
            // Scan-busy: do not retry here (it would block the queue for
            // minutes); the client falls back to a one-shot session.
            if (error.scanBusy) {
                try { session.closeFile(scratchFile); } catch { /* never opened */ }
                try { unlinkSync(scratchFile); } catch { /* already gone */ }
                return { ok: false, error: error.message, scanBusy: true };
            }
            // Hard failure: the session may be dead (hls crashed); try one
            // fresh session before giving up.
            if (sessionReady) {
                await session.close().catch(() => {});
                sessionReady = false;
                await ensureSession();
                try {
                    return await lintOne(session, scratchFile, source, payload);
                } catch (retryError) {
                    try { unlinkSync(scratchFile); } catch { /* already gone */ }
                    return { ok: false, error: `retry after session reset failed: ${retryError.message}` };
                }
            }
            try { unlinkSync(scratchFile); } catch { /* already gone */ }
            return { ok: false, error: error.message };
        }
    }

    function pump() {
        if (draining) return;
        draining = true;
        (async () => {
            for (;;) {
                const entry = queue.shift();
                if (!entry) {
                    draining = false;
                    return;
                }
                // Requests that arrive while the startup warmup is still
                // waiting out the project scan must not run a second
                // openFile concurrently (one HlsSession, one file at a time).
                while (!warmupDone) {
                    await new Promise(resolve => setTimeout(resolve, 500));
                }
                touch();
                let reply;
                try {
                    reply = await handleRequest(entry.payload);
                } catch (error) {
                    reply = { ok: false, error: error.message };
                }
                try {
                    entry.socket.write(JSON.stringify(reply) + '\n');
                    entry.socket.end();
                } catch { /* client went away */ }
            }
        })();
    }

    const server = net.createServer(socket => {
        let buffer = '';
        socket.on('data', chunk => {
            buffer += chunk.toString('utf8');
            const newline = buffer.indexOf('\n');
            if (newline < 0) return;
            const line = buffer.slice(0, newline);
            let payload;
            try {
                payload = JSON.parse(line);
            } catch {
                socket.write(JSON.stringify({ ok: false, error: 'invalid JSON' }) + '\n');
                socket.end();
                return;
            }
            queue.push({ payload, socket });
            pump();
        });
        socket.on('error', () => {});
    });

    let shutdownDone = false;
    async function shutdown() {
        if (shutdownDone) return;
        shutdownDone = true;
        clearDaemonState();
        try { await session.close(); } catch { /* already gone */ }
        try { server.close(); } catch { /* already gone */ }
        process.exit(0);
    }

    process.on('SIGTERM', () => shutdown());
    process.on('SIGINT', () => shutdown());

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    mkdirSync(daemonDir, { recursive: true });
    writeFileSync(daemonStateFile, JSON.stringify({ port, pid: process.pid }));
    daemonLog(`daemon: listening on 127.0.0.1:${port} (pid ${process.pid})`);

    let warmupDone = false;
    // Warm the workspace up so the first real request is fast: lint a
    // throwaway file. While HEMTT's whole-project scan is still running,
    // this absorbs that wait here instead of inside a real request.
    await ensureSession();
    daemonLog('daemon: HEMTT workspace registered');
    try {
        const warmFile = writeScratch('0');
        const warmDiag = await session.openFile(warmFile, '0');
        session.closeFile(warmFile);
        try { unlinkSync(warmFile); } catch { /* already gone */ }
        daemonLog(`daemon: warmup lint done (${warmDiag === null ? 'no pass yet' : `${warmDiag.length} diagnostic(s)`})`);
    } catch (error) {
        daemonLog(`daemon: warmup failed: ${error.message}`);
    }
    warmupDone = true;
}

// --- Main ---------------------------------------------------------------------------

async function readStdin() {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
}

async function main() {
    let source;
    if (options.inline !== null) {
        source = options.inline;
    } else if (options.file) {
        if (!existsSync(options.file)) throw new ToolError(1, `input file not found: ${options.file}`);
        source = readFileSync(options.file, 'utf8');
    } else if (!process.stdin.isTTY) {
        source = await readStdin();
    } else {
        usage('no input (pass a file, -e "<code>", or pipe the code on stdin)');
        process.exit(1);
    }
    if (!source.trim()) throw new ToolError(1, 'input is empty');
    source = source.replace(/\r\n/g, '\n');

    info(`lint: ${options.foreground ? 'one-shot session' : 'daemon'} (HLS v${HLS_VERSION})`);
    const { diagnostics, processed } = await lintAndPreprocess(source);

    const counts = countDiagnostics(diagnostics);
    const lines = formatDiagnostics(diagnostics);
    if (lines.length) {
        info(`lint: ${counts.error} error(s), ${counts.warning} warning(s), ${counts.info + counts.hint} info`);
        lines.forEach(l => info(l));
    } else {
        info('lint: clean');
    }
    if (counts.error && options.force) info('lint: forcing past the errors above (--force)');

    if (counts.error && !options.force) {
        throw new ToolError(2, 'lint found errors; fix them or re-run with --force to send to the game anyway');
    }
    if (options.lintOnly) return;

    // Preprocess: macro-expanded, comment-free text.
    if (typeof processed !== 'string' || !processed.trim()) {
        throw new ToolError(1, 'hls returned no processed output');
    }
    const code = stripLineDirectives(processed);
    if (!code.trim()) throw new ToolError(1, 'processed output is empty (was the input only comments?)');

    const violations = findBridgeViolations(code);
    if (violations.length) {
        info('bridge violations:');
        violations.forEach(v => info(`  ${v}`));
    }
    if (violations.length && !options.force) {
        throw new ToolError(3, 'code is not safe for the in-game compile; fix the source or re-run with --force');
    }
    if (violations.length) info('bridge violations: forcing past them (--force)');

    if (options.noEval) {
        out(code);
        return;
    }

    // Send to the game.
    info(`eval: ${options.url} (timeout ${options.timeout} ms)`);
    let client = null;
    try {
        if (options.url.startsWith('wss:')) await ensureLocalCertificate();
        client = await openClient(options.url, { name: 'tacphone-eval' });
        // Base64 so the LAN JSON pipe cannot mangle quotes or backslashes;
        // the in-game handler decodes it (ctrlWebBrowserAction FromBase64).
        const codeB64 = Buffer.from(code, 'utf8').toString('base64');
        const reply = await client.request('Debug.Eval', { codeB64 }, { app: 'main', timeout: options.timeout });
        if (Array.isArray(reply)) {
            // The Debug.Eval outer script died before replying: the dispatch
            // continueWith then sees the script's args array (the sent code)
            // as its exit value. That is a bridge-infrastructure failure, not
            // an error in the user code.
            info('eval: the in-game eval script died before replying (the sent code came back as the script args array - bridge infrastructure failure, not an error in the code)');
            process.exitCode = 4;
        } else if (reply?.ok) {
            const result = reply.result ?? null;
            out(typeof result === 'string' ? result : JSON.stringify(result));
            if (options.verbose) info(`text: ${reply.text ?? ''}`);
        } else {
            info(`eval: in-game error: ${reply?.error ?? '<no error text>'}`);
            process.exitCode = 4;
        }
    } catch (error) {
        info(`eval: ${error.message}`);
        process.exitCode = 5;
    } finally {
        await client?.close().catch(() => {});
    }
}

if (options.daemon) {
    mainDaemon().catch(error => {
        try {
            appendFileSync(path.join(daemonDir, 'tacphone-eval-daemon.log'), `[${new Date().toISOString()}] daemon: fatal: ${error.stack ?? error}\n`);
        } catch { /* best effort */ }
        clearDaemonState();
        process.exit(1);
    });
} else {
    try {
        await main();
    } catch (error) {
        if (error instanceof ToolError) {
            info(`error: ${error.message}`);
            if (error.hint) info(error.hint);
            process.exitCode = error.code;
        } else {
            console.error(`error: ${error.stack ?? error}`);
            process.exitCode = 1;
        }
    }
}
