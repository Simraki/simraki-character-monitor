import { GM_ONLY_REASONS, KIND_META, LIMITS } from './config.js'
import { OP } from './diff.js'

const str = (value, max) => (typeof value === 'string' ? value.slice(0, max) : undefined)
const num = (value) => (Number.isFinite(value) ? value : undefined)

function sanitizeDiff(raw) {
    if (!raw || !Array.isArray(raw.ops)) return null
    const ops = []
    for (const op of raw.ops) {
        if (!Array.isArray(op) || ![OP.SAME, OP.ADD, OP.DEL].includes(op[0]) || typeof op[1] !== 'string') return null
        ops.push(op)
    }
    return { ops }
}

/**
 * Validates an entry that came from a client: unknown fields are dropped, limits are enforced.
 * @param {object} raw
 * @returns {object|null} A clean entry, or null if it is not acceptable.
 */
export function sanitizeEntry(raw) {
    if (!raw || typeof raw !== 'object') return null
    if (!Object.hasOwn(KIND_META, raw.kind)) return null
    const meta = KIND_META[raw.kind]

    const label = str(raw.label, LIMITS.LABEL)
    if (!label) return null

    const entry = { kind: raw.kind, label }
    for (const field of ['ref', 'fromRef', 'toRef']) {
        const value = typeof raw[field] === 'string' ? raw[field] : undefined
        if (value) entry[field] = raw[field]
    }

    switch (meta.type) {
        case 'num':
            entry.old = num(raw.old)
            entry.new = num(raw.new)
            if (entry.old === undefined || entry.new === undefined) return null
            for (const field of ['max', 'oldMax']) {
                const value = num(raw[field])
                if (value !== undefined) entry[field] = value
            }
            break
        case 'trans':
            entry.from = str(raw.from, LIMITS.TEXT)
            entry.to = str(raw.to, LIMITS.TEXT)
            if (entry.from === undefined || entry.to === undefined) return null
            break
        case 'state':
            entry.text = str(raw.text, LIMITS.TEXT)
            if (!entry.text) return null
            break
        default:
            entry.diff = sanitizeDiff(raw.diff)
            if (!entry.diff) return null
            if (raw.gmOnly !== undefined) {
                if (!GM_ONLY_REASONS.includes(raw.gmOnly)) return null
                entry.gmOnly = raw.gmOnly
            }
    }
    return entry
}

/* builders used by monitors */
export function numeric(kind, label, old, value, extra = {}) {
    return { kind, label, old, new: value, ...extra }
}

export function transition(kind, label, from, to, extra = {}) {
    return { kind, label, from: String(from ?? ''), to: String(to ?? ''), ...extra }
}

export function state(kind, label, text, extra = {}) {
    return { kind, label, text, ...extra }
}
