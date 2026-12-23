import { KIND_META, MODULE_ID, VISIBILITY_MODE } from './config.js'
import { buildEntryHtml } from './render.js'
import { actorDisplayName, getSetting, getWhisperRecipients } from './utils.js'

export const MessageWriter = {
    async post(actor, entries) {
        const name = actorDisplayName(actor)
        const ids = entries.map(() => foundry.utils.randomID()).sort()
        const data = entries.map((entry, index) => {
            const mode = entry.gmOnly ? VISIBILITY_MODE.GM : getSetting(KIND_META[entry.kind].setting)
            return {
                _id: ids[index],
                content: buildEntryHtml(actor.uuid, name, entry),
                whisper: getWhisperRecipients(mode, actor),
                flags: { [MODULE_ID]: { name, entry: { by: entry.by, ts: entry.ts } } },
            }
        })
        await foundry.documents.ChatMessage.implementation.createDocuments(data, { keepId: true })
    },
}
