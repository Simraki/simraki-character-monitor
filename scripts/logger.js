import { KIND_META, SETTING } from './config.js'
import { SocketHandler } from './socket.js'
import { getSetting, isMonitorEnabled } from './utils.js'

export class Logger {
    static #pending = new Map()

    static log(actor, entry) {
        if (!actor || !entry) return
        if (!isMonitorEnabled(KIND_META[entry.kind].setting)) return

        let batch = Logger.#pending.get(actor.uuid)
        if (!batch) {
            batch = { entries: [], timer: setTimeout(() => Logger.#flush(actor.uuid), getSetting(SETTING.BATCH_MS)) }
            Logger.#pending.set(actor.uuid, batch)
        }
        batch.entries.push(entry)
    }

    static #flush(actorUuid) {
        const batch = Logger.#pending.get(actorUuid)
        Logger.#pending.delete(actorUuid)
        if (!batch) return

        SocketHandler.send(actorUuid, batch.entries)
    }
}
