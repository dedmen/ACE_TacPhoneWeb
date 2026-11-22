#!/usr/bin/env node
// Style guardrail for the military field-terminal UI.
//
// Fails when web UI code drifts away from the shared language:
//   - raw colour literals outside the documented allowlist,
//   - @font-face / external font files (system fonts only, permanently),
//   - backdrop-filter, blur, oversized radii and `100vh`,
//   - emoji in UI chrome.
//
// It is a guardrail, not a formatter; semantics stay with review. The
// allowlist is deliberately short and lives at the top of this file.

import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { extname, join, relative } from 'node:path'

const ROOT = process.cwd()

const SCAN_DIRS = [
    'ACE_TacPhone_Main/src',
    'ACE_TacPhone_Map/src',
    'MessagingApp/src',
    'ACE_TacPhone_Radio/src',
    'ACE_TacPhone_Vehicle/src',
    'ACE_TacPhone_Logistics/src',
    'SampleApp/src',
]

const SCAN_EXTENSIONS = new Set(['.css', '.scss', '.ts', '.tsx', '.js', '.jsx', '.mjs'])

/**
 * Paths whose raw colours are data, not UI chrome. Match with a substring of
 * the repo-relative POSIX path.
 */
const COLOR_ALLOWLIST = [
    'src/theme/tokens.css',
    'src/Backend/Theme.ts',
    'ACE_TacPhone_Map/src/MapMarkers/',
    'ACE_TacPhone_Map/src/MapTerrain/',
    'ACE_TacPhone_Map/src/MapLayers/',
    'ACE_TacPhone_Map/src/ColorSwatchPicker',
    'ACE_TacPhone_Map/src/marker',
    'ACE_TacPhone_Vehicle/src/hudTheme.ts',
    'ACE_TacPhone_Vehicle/src/SlingScope.tsx',
    'ACE_TacPhone_Main/src/MainApps/RemoteAccessPanel.tsx',
    'ACE_TacPhone_Main/src/Panels/RemotePairingScreen',
]

/** Files where test/debug tooling may use raw values or glyphs. */
const CHROME_ALLOWLIST = [
    'src/Panels/RemoteAccessPanel.tsx',
    'src/Backend/RelayManager.ts',
]

const COLOR_PATTERN = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g
const EMOJI_PATTERN = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu

const RULES = [
    {
        id: 'font-face',
        pattern: /@font-face\b/g,
        message: 'No @font-face: TacPhone uses system fonts only.',
    },
    {
        id: 'font-file',
        pattern: /\.(woff2?|ttf|otf)\b/gi,
        message: 'No bundled font files: system fonts only.',
    },
    {
        id: 'backdrop-filter',
        pattern: /backdrop-filter\s*:/g,
        message: 'No backdrop-filter: use an opaque --tp-surface.',
    },
    {
        id: 'blur',
        pattern: /filter\s*:\s*[^;]*blur\(/g,
        message: 'No blur filters.',
    },
    {
        id: 'vh',
        pattern: /\b100vh\b/g,
        message: 'Do not use 100vh; the shell is fixed to the viewport.',
    },
]

/** Large border radii, except LED/progress dots. */
const RADIUS_PATTERN = /border-radius\s*:\s*([^;]+);/g

async function listFiles(dir) {
    if (!existsSync(dir))
        return []

    const entries = await readdir(dir, { withFileTypes: true })
    const files = []

    for (const entry of entries) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'data')
                continue
            files.push(...await listFiles(path))
        } else if (SCAN_EXTENSIONS.has(extname(entry.name))) {
            files.push(path)
        }
    }

    return files
}

function lineOf(text, index) {
    return text.slice(0, index).split('\n').length
}

function allowed(path, list) {
    const posix = path.replaceAll('\\', '/')
    return list.some(entry => posix.includes(entry))
}

function report(file, line, message) {
    console.error(`FAIL ${file}:${line} ${message}`)
}

async function main() {
    const files = (await Promise.all(SCAN_DIRS.map(dir => listFiles(join(ROOT, dir))))).flat()
    let failures = 0

    for (const absolute of files) {
        const file = relative(ROOT, absolute).replaceAll('\\', '/')
        const text = await readFile(absolute, 'utf8')
        const rawColoursAllowed = allowed(file, COLOR_ALLOWLIST)
        const chromeAllowed = allowed(file, CHROME_ALLOWLIST)

        if (!rawColoursAllowed) {
            for (const match of text.matchAll(COLOR_PATTERN)) {
                report(file, lineOf(text, match.index ?? 0), `raw colour "${match[0]}" (use a --tp-* token)`)
                failures += 1
            }
        }

        for (const rule of RULES) {
            for (const match of text.matchAll(rule.pattern)) {
                report(file, lineOf(text, match.index ?? 0), rule.message)
                failures += 1
            }
        }

        for (const match of text.matchAll(RADIUS_PATTERN)) {
            const value = match[1].trim()
            if (value === '50%' || value === '999px')
                continue

            const px = [...value.matchAll(/(\d+(?:\.\d+)?)px/g)].map(item => Number(item[1]))
            if (px.some(size => size > 8)) {
                report(file, lineOf(text, match.index ?? 0), `border-radius "${value}" exceeds 8 px`)
                failures += 1
            }
        }

        if (!chromeAllowed && !file.endsWith('.css') && !file.endsWith('.scss')) {
            for (const match of text.matchAll(EMOJI_PATTERN)) {
                report(file, lineOf(text, match.index ?? 0), `emoji "${match[0]}" in UI source (use Icon or text)`)
                failures += 1
            }
        }
    }

    if (failures > 0) {
        console.error(`\nFAIL ${failures} style rule violation(s). See AGENTS/style.md.`)
        process.exitCode = 1
        return
    }

    console.log(`OK ${files.length} UI file(s) follow the field-terminal style rules.`)
}

await main()
