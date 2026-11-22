#!/usr/bin/env node
// Build guardrail: no UTF-8 byte-order mark anywhere in the add-on tree.
//
// HEMTT (and Arma's config/stringtable parser) rejects or mis-reads files that
// start with EF BB BF. Some editors and tools still write one by default, and
// the failure only shows up at build time, so this runs as part of `npm run
// check`.
//
// The scan covers the whole add-on (the parent of this workspace) so that
// `stringtable.xml`, `config.cpp` and the SQF files are checked too.

import { open, readdir } from 'node:fs/promises'
import { extname, join, relative } from 'node:path'

/** Directory holding the add-on: this workspace is `addons/tacphone/websource`. */
const ROOT = join(process.cwd(), '..')

const SKIP_DIRS = new Set([
    '.git',
    '.hemtt',
    '.hemttout',
    '.idea',
    '.vscode',
    '@acedev',
    'coverage',
    'data',
    'dist',
    'keys',
    'logs',
    'node_modules',
    'release',
])

const SCAN_EXTENSIONS = new Set([
    '.cfg',
    '.cjs',
    '.cpp',
    '.css',
    '.h',
    '.hpp',
    '.html',
    '.inc',
    '.js',
    '.json',
    '.jsx',
    '.md',
    '.mjs',
    '.scss',
    '.sqf',
    '.toml',
    '.ts',
    '.tsx',
    '.txt',
    '.xml',
    '.yaml',
    '.yml',
])

/** Extensionless text files that are still parsed by the build. */
const SCAN_NAMES = new Set(['$PBOPREFIX$', '.gitattributes', '.gitignore'])

const BOM = [0xef, 0xbb, 0xbf]

async function listFiles(dir) {
    const entries = await readdir(dir, { withFileTypes: true })
    const files = []

    for (const entry of entries) {
        const path = join(dir, entry.name)

        if (entry.isDirectory()) {
            if (!SKIP_DIRS.has(entry.name))
                files.push(...await listFiles(path))
        } else if (SCAN_EXTENSIONS.has(extname(entry.name)) || SCAN_NAMES.has(entry.name)) {
            files.push(path)
        }
    }

    return files
}

async function hasBom(path) {
    const handle = await open(path, 'r')
    try {
        const buffer = Buffer.alloc(3)
        const { bytesRead } = await handle.read(buffer, 0, 3, 0)
        return bytesRead === 3
            && buffer[0] === BOM[0]
            && buffer[1] === BOM[1]
            && buffer[2] === BOM[2]
    } finally {
        await handle.close()
    }
}

async function main() {
    const files = await listFiles(ROOT)
    const offenders = []

    for (const absolute of files) {
        if (await hasBom(absolute))
            offenders.push(relative(ROOT, absolute).replaceAll('\\', '/'))
    }

    if (offenders.length > 0) {
        for (const file of offenders)
            console.error(`FAIL ${file}: UTF-8 BOM (save without a BOM)`)
        console.error(`\nFAIL ${offenders.length} file(s) start with a UTF-8 BOM.`)
        process.exitCode = 1
        return
    }

    console.log(`OK no UTF-8 BOM in ${files.length} text file(s).`)
}

await main()
