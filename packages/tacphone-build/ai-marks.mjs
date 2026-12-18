#!/usr/bin/env node
// Keeps `ai-translated="true"` on the individual language tags that were
// machine translated.
//
// HEMTT's `hemtt ln sort` rewrites stringtable.xml and drops unknown attributes,
// so the per-key language list is stored separately and re-applied after a sort.
//
// Manifest shape: `{ "<Key ID>": ["Czech", "German", ...] }`.
//
// Usage (workspace root):
//   tacphone-build mark-ai                     # apply the saved list
//   tacphone-build mark-ai --save              # save from the current XML, then apply
//   tacphone-build mark-ai --from-translations # bootstrap: every non-English language
//   tacphone-build mark-ai --clear <Key>...    # a human rewrote this key
//   tacphone-build mark-ai --check             # report mismatches

import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { findWorkspaceRoot } from './paths.mjs'
import { STRINGTABLE_LANGUAGES } from './languages.mjs'
import { addonStringtablePath, parseKeyBlocks, renderKeyBlock, rewriteKeyBlocks } from './stringtable.mjs'

const MANIFEST_PATH = join('node_modules', '.cache', 'tacphone', 'ai-translated.json')

/** Non-English languages, the only ones that can be AI translated. */
export const AI_LANGUAGES = STRINGTABLE_LANGUAGES.filter(language => language !== 'English')

function parseArgs(args) {
    const options = { save: false, fromTranslations: false, clear: [], check: false, help: false }

    for (let index = 0; index < args.length; index += 1) {
        const argument = args[index]

        if (argument === '--save') {
            options.save = true
        } else if (argument === '--from-translations') {
            options.fromTranslations = true
        } else if (argument === '--clear') {
            while (args[index + 1] && !args[index + 1].startsWith('--'))
                options.clear.push(args[++index])
        } else if (argument === '--check') {
            options.check = true
        } else if (argument === '--help' || argument === '-h') {
            options.help = true
        } else {
            throw new Error(`Unknown argument: ${argument}`)
        }
    }

    return options
}

export function marksPath(rootDir) {
    return join(rootDir, MANIFEST_PATH)
}

/** Reads the manifest, upgrading the old `{ key: true }` shape. */
export async function readMarks(rootDir) {
    try {
        const parsed = JSON.parse(await readFile(marksPath(rootDir), 'utf8'))
        const marks = {}

        for (const [id, value] of Object.entries(parsed ?? {})) {
            if (value === true)
                marks[id] = [...AI_LANGUAGES]
            else if (Array.isArray(value))
                marks[id] = value.filter(language => AI_LANGUAGES.includes(language))
        }

        return marks
    } catch {
        return {}
    }
}

export async function writeMarks(rootDir, marks) {
    const path = marksPath(rootDir)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, `${JSON.stringify(marks, null, 2)}\n`, 'utf8')
}

export async function runMarkAI(args = []) {
    const options = parseArgs(args)

    if (options.help) {
        console.log(`Usage: tacphone-build mark-ai [--check] [--save] [--from-translations] [--clear <Key>...]

The AI-translated language list lives in ${MANIFEST_PATH.replaceAll('\\', '/')}.`)
        return
    }

    const rootDir = findWorkspaceRoot()
    const stringtablePath = addonStringtablePath(rootDir)

    if (!existsSync(stringtablePath))
        throw new Error(`stringtable not found at ${stringtablePath}`)

    const xml = await readFile(stringtablePath, 'utf8')
    const keys = parseKeyBlocks(xml)
    const marks = await readMarks(rootDir)

    if (options.fromTranslations) {
        for (const key of keys) {
            const translations = key.entries
                .map(entry => entry.language)
                .filter(language => language !== 'English')

            if (translations.length > 0)
                marks[key.id] = translations
        }
    }

    if (options.save) {
        // Mirror translate's manifest lifecycle: a key whose AI marks were
        // removed by hand loses its entry, so the marks are not re-applied by
        // this run or a later plain `mark-ai`.
        for (const key of keys) {
            const aiLanguages = key.entries
                .filter(entry => entry.language !== 'English' && entry.ai)
                .map(entry => entry.language)

            if (aiLanguages.length > 0)
                marks[key.id] = aiLanguages
            else
                delete marks[key.id]
        }
    }

    for (const id of options.clear)
        delete marks[id]

    if (options.check) {
        let problems = 0

        for (const key of keys) {
            const marked = new Set(marks[key.id] ?? [])

            for (const entry of key.entries) {
                if (entry.language === 'English') {
                    if (entry.ai) {
                        console.log(`English must not be marked AI: ${key.id}`)
                        problems += 1
                    }
                    continue
                }

                if (marked.has(entry.language) && !entry.ai) {
                    console.log(`missing ai-translated: ${key.id} ${entry.language}`)
                    problems += 1
                } else if (!marked.has(entry.language) && entry.ai) {
                    console.log(`unexpected ai-translated: ${key.id} ${entry.language}`)
                    problems += 1
                }
            }
        }

        console.log(`${keys.length} keys, ${Object.values(marks).flat().length} AI translation(s), ${problems} problem(s)`)
        return
    }

    await writeMarks(rootDir, marks)

    // The manifest is the source of truth for the ai-translated flags; the
    // entry text round-trips unchanged from the file.
    const rewritten = rewriteKeyBlocks(xml, key => {
        const marked = new Set(marks[key.id] ?? [])
        for (const entry of key.entries)
            entry.ai = entry.language !== 'English' && marked.has(entry.language)

        return renderKeyBlock(key)
    })
    await writeFile(stringtablePath, rewritten, 'utf8')

    console.log(`${Object.keys(marks).length} key(s), ${Object.values(marks).flat().length} AI translation(s) marked`)
}
