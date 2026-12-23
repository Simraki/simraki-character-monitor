import { BaseMonitor } from './base.js'
import { Logger } from '../logger.js'
import { state } from '../entries.js'
import { isMonitorEnabled, truncateName, will } from '../utils.js'
import { MODULE_ID, SETTING } from '../config.js'

export class EffectMonitor extends BaseMonitor {
    init() {
        Hooks.on('preUpdateActiveEffect', this._onPreUpdate.bind(this))
        Hooks.on('updateActiveEffect', this._onUpdate.bind(this))
        Hooks.on('createActiveEffect', this._onCreate.bind(this))
        Hooks.on('deleteActiveEffect', this._onDelete.bind(this))
    }

    _hasRelevantKeys(update) {
        return 'disabled' in update || will(update, 'duration.expired')
    }

    extractStash(effect, update) {
        const stash = {}
        if (!isMonitorEnabled(SETTING.MONITOR_EFFECTS)) return stash

        if ('disabled' in update) {
            stash.disabled = effect.disabled ?? false
        }
        if (will(update, 'duration.expired')) {
            stash.expired = effect.duration.expired ?? false
        }
        return stash
    }

    /** @param {'Enabled'|'Disabled'|'Added'|'Deleted'|'Expired'} action */
    _log(effect, actor, action) {
        if (effect.parent !== actor && !effect.transfer) return

        const ref = action === 'Deleted' ? undefined : effect.uuid
        Logger.log(
            actor,
            state('effect', truncateName(effect.name), _loc(`${MODULE_ID}.ChatMessage.${action}`), { ref }),
        )
    }

    async processChanges(effect, old) {
        const actor = this._getEntityActor(effect)
        if (old.expired === false && effect.duration.expired) this._log(effect, actor, 'Expired')
        if (old.disabled !== undefined && effect.disabled !== old.disabled) {
            this._log(effect, actor, effect.disabled ? 'Disabled' : 'Enabled')
        }
    }

    async onCreateEntity(effect, actor) {
        if (!isMonitorEnabled(SETTING.MONITOR_EFFECTS)) return
        this._log(effect, actor, 'Added')
    }

    async onDeleteEntity(effect, actor) {
        if (!isMonitorEnabled(SETTING.MONITOR_EFFECTS)) return
        // Out of combat dnd5e deletes an effect right after it expires
        if (effect.duration.expired) return
        this._log(effect, actor, 'Deleted')
    }
}
