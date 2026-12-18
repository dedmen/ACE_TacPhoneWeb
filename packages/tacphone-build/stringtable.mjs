// Stringtable parsing shared by the build plugin and the `check-strings` CLI.
//
// The web UI loads the real stringtable at runtime through the game's file
// request path; this module only handles the build-time copy that ships inside
// the host bundle, so UI that renders before the game is reachable already has
// text (the remote pairing screen, the loading line, the fatal error screen).

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

/** Id of the virtual module that carries the compressed default table. */
export const STRINGTABLE_MODULE_ID = 'virtual:tacphone-stringtable'

const RESOLVED_MODULE_ID = `\0${STRINGTABLE_MODULE_ID}`

/** Decodes the XML entities that appear in a stringtable text node. */
export function decodeEntities(text) {
    return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity) => {
        switch (entity) {
            case 'amp': return '&'
            case 'lt': return '<'
            case 'gt': return '>'
            case 'quot': return '"'
            case 'apos': return "'"
            default: break
        }

        const numeric = entity.startsWith('#x')
            ? Number.parseInt(entity.slice(2), 16)
            : Number.parseInt(entity.slice(1), 10)

        return Number.isFinite(numeric) ? String.fromCodePoint(numeric) : match
    })
}

/** Encodes the characters that must not appear raw in a stringtable text node. */
export function encodeEntities(text) {
    return text
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
}

/** Absolute path of the add-on stringtable, one level above the workspace root. */
export function addonStringtablePath(rootDir) {
    return resolve(rootDir, '..', 'stringtable.xml')
}

const KEY_BLOCK_RE = /([ \t]*)<Key\b([^>]*)>([\s\S]*?)<\/Key>/g
const ENTRY_RE = /<([A-Za-z][\w.-]*)\b([^>]*)>([\s\S]*?)<\/\1>/g
const KEY_ID_RE = /\bID\s*=\s*"([^"]+)"/
const AI_ATTRIBUTE_RE = /\s*ai-translated\s*=\s*"true"/g
const CDATA_RE = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/

/** Tags that are structure, not translations, when they appear in a <Key> body. */
function isStructureTag(language) {
    return language === 'Key' || language === 'Package' || language === 'Container'
}

/**
 * Parses one `<Key>` language entry.
 *
 * `raw` keeps the text node exactly as written, CDATA wrapper included, so a
 * rewriter can round-trip it unchanged. `value` is the decoded text: entities
 * are resolved for plain text, but the content of a CDATA section is literal
 * XML and is kept exactly as written.
 */
function parseEntry(language, attributes, raw) {
    const cdata = CDATA_RE.exec(raw)

    return {
        language,
        attributes: attributes.replace(AI_ATTRIBUTE_RE, '').trim(),
        ai: /ai-translated\s*=\s*"true"/.test(attributes),
        raw,
        cdata: cdata !== null,
        value: cdata ? cdata[1] : decodeEntities(raw.trim()),
    }
}

/**
 * Parses one `<Key>` block into its indent, id, attributes and entries. A tag
 * without a parseable `ID` gets `id: null` and only round-trips via `source`.
 */
function parseKeyBlock(match) {
    const idMatch = KEY_ID_RE.exec(match[2])
    const attributes = idMatch
        ? match[2].slice(0, idMatch.index) + match[2].slice(idMatch.index + idMatch[0].length)
        : match[2]

    const entries = []
    for (const entryMatch of match[3].matchAll(ENTRY_RE)) {
        if (isStructureTag(entryMatch[1]))
            continue

        entries.push(parseEntry(entryMatch[1], entryMatch[2], entryMatch[3]))
    }

    return {
        indent: match[1],
        id: idMatch ? idMatch[1] : null,
        attributes: attributes.replace(AI_ATTRIBUTE_RE, '').trim(),
        entries,
        source: match[0],
    }
}

/**
 * Parses every `<Key>` block of a stringtable, in file order, keeping enough of
 * each block (indent, attributes, raw entry text) to rewrite it.
 */
export function parseKeyBlocks(xml) {
    return [...String(xml).matchAll(KEY_BLOCK_RE)].map(parseKeyBlock)
}

/**
 * Renders one parsed `<Key>` block back to XML.
 *
 * With `encoded`, the entry text is written from the decoded `value`: a plain
 * entry is entity-encoded and a CDATA section stays a CDATA section. Without
 * it, the file text (`raw`) is written back unchanged. `ai-translated="true"`
 * is re-added only to non-English entries whose `ai` flag is set.
 */
export function renderKeyBlock(key, { encoded = false } = {}) {
    if (key.id === null)
        return key.source

    const lines = [`${key.indent}<Key ID="${key.id}"${key.attributes}>`]

    for (const entry of key.entries) {
        const attribute = entry.language !== 'English' && entry.ai
            ? `${entry.attributes} ai-translated="true"`
            : entry.attributes
        const text = encoded
            ? (entry.cdata ? `<![CDATA[${entry.value}]]>` : encodeEntities(entry.value))
            : entry.raw
        lines.push(`${key.indent}    <${entry.language}${attribute}>${text}</${entry.language}>`)
    }

    lines.push(`${key.indent}</Key>`)
    return lines.join('\n')
}

/**
 * Replaces every `<Key>` block of `xml` with the callback's output; the blocks
 * are parsed once and handed to the callback in file order.
 */
export function rewriteKeyBlocks(xml, render) {
    const blocks = parseKeyBlocks(xml)
    let index = 0

    return String(xml).replace(KEY_BLOCK_RE, () => render(blocks[index++]))
}

/**
 * Parses a stringtable into `{ [language]: { [key]: text } }`.
 *
 * Only key/value pairs are kept: packages, containers and key IDs are not part
 * of the result, so the bundled table stays as small as possible. Keys are
 * stored exactly as written; lookups are case-insensitive at runtime.
 */
export function parseStringtable(xmlText) {
    const table = Object.create(null)

    // Comments may contain `<Key>` examples; drop them before scanning.
    const xml = String(xmlText).replace(/<!--[\s\S]*?-->/g, '')

    for (const block of parseKeyBlocks(xml)) {
        const key = block.id?.trim()
        if (!key)
            continue

        for (const entry of block.entries) {
            const languageTable = table[entry.language] ??= Object.create(null)
            languageTable[key] = entry.value
        }
    }

    return table
}

/** Reads and parses one stringtable file. */
export function readStringtable(filePath) {
    return parseStringtable(readFileSync(filePath, 'utf8'))
}

/**
 * Keeps only the requested languages. Unknown names are ignored; an empty
 * result falls back to every language in the file.
 */
function selectLanguages(table, languages) {
    if (!languages || languages.length === 0)
        return table

    const selected = Object.create(null)
    for (const language of languages) {
        if (table[language])
            selected[language] = table[language]
    }

    return Object.keys(selected).length > 0 ? selected : table
}

/**
 * Serializes a parsed table into the base64 payload the host bundles.
 *
 * The payload is `base64(gzip(JSON))`; the host decodes it with the same
 * `decompressFromBase64` helper it uses for app bundles.
 */
export function encodeStringtable(table) {
    return gzipSync(Buffer.from(JSON.stringify(table), 'utf8')).toString('base64')
}

/**
 * Vite plugin that exposes the add-on stringtable as
 * `virtual:tacphone-stringtable`, a single base64 string.
 */
export function tacphoneStringtable(options = {}) {
    const sourcePath = options.path ?? '../../stringtable.xml'
    const languages = options.languages

    let filePath = resolve(sourcePath)

    return {
        name: 'tacphone-stringtable',
        enforce: 'pre',

        configResolved(config) {
            filePath = resolve(config.root, sourcePath)
        },

        resolveId(id) {
            return id === STRINGTABLE_MODULE_ID ? RESOLVED_MODULE_ID : undefined
        },

        load(id) {
            if (id !== RESOLVED_MODULE_ID)
                return undefined

            this.addWatchFile(filePath)

            const table = selectLanguages(readStringtable(filePath), languages)

            return `export default ${JSON.stringify(encodeStringtable(table))};\n`
        },

        handleHotUpdate(context) {
            // The bytes are baked into the module, so a stringtable edit has to
            // reload the page instead of swapping one module.
            if (resolve(context.file) !== filePath)
                return undefined

            context.server.ws.send({ type: 'full-reload' })
            return []
        },
    }
}
