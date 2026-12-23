import { BaseMonitor } from './base.js'
import { Logger } from '../logger.js'
import { diffWords, htmlToText } from '../diff.js'
import { numeric, state, transition } from '../entries.js'
import { getSetting, isMonitorEnabled, truncateName, will } from '../utils.js'
import { MODULE_ID, SETTING, VISIBILITY_MODE } from '../config.js'

export class ItemMonitor extends BaseMonitor {
    init() {
        Hooks.on('preUpdateItem', this._onPreUpdate.bind(this))
        Hooks.on('updateItem', this._onUpdate.bind(this))
        Hooks.on('createItem', this._onCreate.bind(this))
        Hooks.on('deleteItem', this._onDelete.bind(this))
    }

    isRelevantEntity(entity, update, options) {
        if (!('isAdvancement' in options)) return true
        return entity.type === 'class' && will(update, 'system.levels')
    }

    extractStash(item, update, options = {}) {
        const stash = {}
        const sys = item.system

        if (item.type === 'class' && will(update, 'system.levels') && isMonitorEnabled(SETTING.MONITOR_LEVEL)) {
            stash.classLevels = sys.levels
        }

        if ('isAdvancement' in options) return stash

        if (will(update, 'system.quantity') && isMonitorEnabled(SETTING.MONITOR_ITEM_QUANTITY)) {
            stash.quantity = sys.quantity
        }

        if (will(update, 'system.equipped') && isMonitorEnabled(SETTING.MONITOR_ITEM_EQUIP)) {
            stash.equipped = sys.equipped
        }

        if (will(update, 'system.container') && isMonitorEnabled(SETTING.MONITOR_ITEM_CONTAINER)) {
            stash.container = sys.container ?? null
        }

        if (will(update, 'system.attuned') && isMonitorEnabled(SETTING.MONITOR_ITEM_ATTUNE)) {
            stash.attuned = sys.attuned
        }

        if (item.type === 'spell' && will(update, 'system.prepared') && isMonitorEnabled(SETTING.MONITOR_SPELL_PREP)) {
            stash.prepared = Number(sys.prepared ?? 0)
        }

        if (sys.uses && will(update, 'system.uses') && isMonitorEnabled(SETTING.MONITOR_ITEM_CHARGES)) {
            stash.uses = foundry.utils.deepClone(sys.uses)
        }

        if (sys.activities && will(update, 'system.activities') && isMonitorEnabled(SETTING.MONITOR_ITEM_CHARGES)) {
            stash.activityUses = {}
            for (const { id, uses } of sys.activities) {
                if (uses) stash.activityUses[id] = { value: uses.value, max: uses.max }
            }
        }

        if (will(update, 'system.identified') && isMonitorEnabled(SETTING.MONITOR_ITEM_IDENTIFY)) {
            stash.identified = sys.identified
            stash.identifiedName = item.name
        }

        if (will(update, 'system.description.value') && isMonitorEnabled(SETTING.MONITOR_ITEM_NAME_DESC)) {
            stash.description = sys.description?.value ?? ''
        }

        if (will(update, 'name') && isMonitorEnabled(SETTING.MONITOR_ITEM_NAME_DESC)) {
            stash.name = item.name
        }

        if (will(update, 'system.currency') && isMonitorEnabled(SETTING.MONITOR_CURRENCY)) {
            stash.currency = foundry.utils.deepClone(sys.currency)
        }

        if (item.type === 'class' && will(update, 'system.hd.spent') && isMonitorEnabled(SETTING.MONITOR_HIT_DICE)) {
            stash.hitDiceSpent = sys.hd.spent
        }

        return stash
    }

    async processChanges(item, old) {
        const actor = this._getEntityActor(item)
        const sys = item.system
        const itemName = truncateName(item.name)
        const ref = item.uuid

        const log = (entry) => Logger.log(actor, entry)
        const word = (key) => _loc(`${MODULE_ID}.ChatMessage.${key}`)

        /* Level */
        if (old.classLevels !== undefined && sys.levels !== old.classLevels) {
            log(
                numeric('level', `${_loc('DND5E.Level')} (${itemName})`, old.classLevels, sys.levels, {
                    ref,
                }),
            )
        }

        /* Quantity */
        if (old.quantity !== undefined && sys.quantity !== old.quantity) {
            log(
                numeric('quantity', itemName, old.quantity, sys.quantity, {
                    ref,
                }),
            )
        }

        /* Equip */
        if (old.equipped !== undefined && sys.equipped !== old.equipped) {
            log(
                state('equip', itemName, word(sys.equipped ? 'Equipped' : 'Unequipped'), {
                    ref,
                }),
            )
        }

        /* Container (move item) */
        if (old.container !== undefined) {
            const curr = sys.container ?? null
            if (curr !== old.container) {
                const container = (id) => (id ? actor?.items.get(id) : null)
                const containerName = (id) =>
                    container(id) ? truncateName(container(id).name) : _loc('DND5E.Inventory')
                log(
                    transition('container', itemName, containerName(old.container), containerName(curr), {
                        ref,
                        fromRef: container(old.container)?.uuid,
                        toRef: container(curr)?.uuid,
                    }),
                )
            }
        }

        /* Attunement */
        if (old.attuned !== undefined && sys.attuned !== old.attuned) {
            log(
                state('attune', itemName, word(sys.attuned ? 'Attuned' : 'AttunementBroken'), {
                    ref,
                }),
            )
        }

        /* Spell preparation: 0 - unprepared, 1 - prepared, 2 - always prepared */
        if (old.prepared !== undefined) {
            const curr = Number(sys.prepared ?? 0)
            if (curr !== old.prepared) {
                const level = sys.level === undefined ? '' : ` (${CONFIG.DND5E.spellLevels?.[sys.level] ?? sys.level})`
                const spellState = ['Unprepared', 'Prepared', 'AlwaysPrepared'][curr] ?? 'Prepared'
                log(
                    state('prep', `${itemName}${level}`, _loc(`DND5E.SPELLCASTING.STATES.${spellState}`), {
                        ref,
                    }),
                )
            }
        }

        /* Uses / Charges */
        const logUses = (label, prev, curr) => {
            if (!curr || (curr.value === prev.value && curr.max === prev.max)) return
            log(
                numeric('charges', label, prev.value ?? 0, curr.value ?? 0, {
                    ref,
                    max: curr.max || 0,
                    oldMax: prev.max || 0,
                }),
            )
        }
        if (old.uses) logUses(itemName, old.uses, sys.uses)
        for (const id in old.activityUses) {
            const activity = sys.activities.get(id)
            const label = sys.identified === false ? itemName : `${itemName}: ${truncateName(activity?.name)}`
            logUses(label, old.activityUses[id], activity?.uses)
        }

        /* Rename */
        if (old.name && item.name !== old.name) {
            log(transition('rename', word('ItemName'), truncateName(old.name), itemName, { toRef: ref }))
        }

        /* Identify */
        if (old.identified !== undefined && Boolean(sys.identified) !== old.identified) {
            log(
                transition(
                    'identify',
                    word(sys.identified ? 'Identified' : 'Unidentified'),
                    truncateName(old.identifiedName),
                    itemName,
                    { toRef: ref },
                ),
            )
        }

        /* Description: a word diff. Text that players must not see goes to the GMs in a separate message */
        if (old.description !== undefined) {
            const curr = sys.description?.value ?? ''
            if (curr !== old.description) {
                const before = htmlToText(old.description)
                const after = htmlToText(curr)
                const logDiff = (part, gmOnly) => {
                    const diff = diffWords(before[part], after[part])
                    if (diff.add || diff.del) log({ kind: 'description', label: itemName, ref, diff, gmOnly })
                }

                if (getSetting(SETTING.MONITOR_ITEM_NAME_DESC) === VISIBILITY_MODE.GM) {
                    logDiff('full')
                } else if (sys.identified === false) {
                    logDiff('full', 'Unidentified')
                } else {
                    logDiff('open')
                    if (before.secret !== after.secret) logDiff('full', 'Secret')
                }
            }
        }

        /* Item Currency */
        if (old.currency !== undefined) {
            const prev = old.currency
            const curr = sys.currency ?? {}
            for (const c in { ...prev, ...curr }) {
                const p = prev[c] ?? 0
                const n = curr[c] ?? 0
                if (p === n) continue
                const label = `${itemName}: ${CONFIG.DND5E.currencies[c]?.label ?? c}`
                log(numeric('currency', label, p, n, { ref }))
            }
        }

        /* Hit Dice */
        if (old.hitDiceSpent !== undefined) {
            const curr = sys.hd?.spent
            if (curr !== undefined && curr !== old.hitDiceSpent) {
                const max = sys.hd.max
                const label = `${itemName} (${_loc('DND5E.HITDICE.Abbreviation')} ${sys.hd.denomination})`
                log(
                    numeric('hitDice', label, max - old.hitDiceSpent, max - curr, {
                        ref,
                        max,
                        oldMax: max,
                    }),
                )
            }
        }
    }

    _trackItemQuantity(item, actor, isCreation) {
        if (!isMonitorEnabled(SETTING.MONITOR_ITEM_QUANTITY)) return

        const qty = item.system.quantity ?? 1
        const action = _loc(`${MODULE_ID}.ChatMessage.${isCreation ? 'Added' : 'Deleted'}`)

        Logger.log(
            actor,
            state('item', truncateName(item.name), qty > 1 ? `${action} ×${qty}` : action, {
                ref: isCreation ? item.uuid : undefined,
            }),
        )
    }

    _trackClassLevel(item, actor, isCreation) {
        const currLvl = item.system?.levels
        if (currLvl === undefined || currLvl === null) return

        const prev = isCreation ? 0 : currLvl
        const curr = isCreation ? currLvl : 0

        Logger.log(actor, numeric('level', `${_loc('DND5E.Level')} (${truncateName(item.name)})`, prev, curr))
    }

    _trackItem(item, actor, isCreation) {
        // Hidden spell copies that dnd5e keeps for Cast activities
        if (item.getFlag('dnd5e', 'cachedFor')) return

        if (item.type === 'class' && isMonitorEnabled(SETTING.MONITOR_LEVEL)) {
            this._trackClassLevel(item, actor, isCreation)
        } else {
            this._trackItemQuantity(item, actor, isCreation)
        }
    }

    async onCreateEntity(item, actor) {
        this._trackItem(item, actor, true)
    }

    async onDeleteEntity(item, actor) {
        this._trackItem(item, actor, false)
    }
}
