import { BaseMonitor } from './base.js'
import { Logger } from '../logger.js'
import { numeric, state, transition } from '../entries.js'
import { isMonitoredActor, isMonitorEnabled, revalueMap, truncateName, will } from '../utils.js'
import { MODULE_ID, SETTING } from '../config.js'

const DEATH_SAVE_MAX = 3

export class ActorMonitor extends BaseMonitor {
    init() {
        Hooks.on('preUpdateActor', this._onPreUpdate.bind(this))
        Hooks.on('updateActor', this._onUpdate.bind(this))

        for (const type of ['Item', 'ActiveEffect']) {
            for (const action of ['Create', 'Update', 'Delete']) {
                Hooks.on(`pre${action}${type}`, (doc, ...args) => this._onPreChildChange(doc, args.at(-1)))
                Hooks.on(`${action.toLowerCase()}${type}`, (doc, ...args) => this._onChildChange(doc, args.at(-1)))
            }
        }

        if (game.modules.get('lib-wrapper')?.active) {
            const monitor = this
            for (const name of ['CharacterActorSheet', 'NPCActorSheet']) {
                libWrapper.register(
                    MODULE_ID,
                    `game.dnd5e.applications.actor.${name}.prototype.changeMode`,
                    function (wrapped, ...args) {
                        return monitor.monitorSheetMode(this, wrapped, ...args)
                    },
                    'WRAPPER',
                )
            }
        }
    }

    async monitorSheetMode(sheet, wrapped, ...args) {
        const prevMode = sheet._mode
        const result = await wrapped(...args)
        if (!isMonitorEnabled(SETTING.MONITOR_SHEET_MODE)) return result
        if (!isMonitoredActor(sheet.actor)) return result
        if (sheet._mode === prevMode) return result

        const editing = sheet._mode === sheet.constructor.MODES?.EDIT
        const word = _loc(editing ? 'DND5E.SheetModeEdit' : 'DND5E.SheetModePlay')
        Logger.log(sheet.actor, state('sheetMode', _loc(`${MODULE_ID}.ChatMessage.SheetMode`), word))
        return result
    }

    _onPreChildChange(doc, userId) {
        return this._safe('preChildChange', async () => {
            if (userId !== game.user.id) return
            const actor = this._getEntityActor(doc)
            if (!isMonitoredActor(actor)) return
            this._stashOldValues(actor.uuid, this._derivedValues(actor))
        })
    }

    _onChildChange(doc, userId) {
        return this._safe('childChange', async () => {
            if (userId !== game.user.id) return
            const actor = this._getEntityActor(doc)
            if (isMonitoredActor(actor)) this._schedule(actor)
        })
    }

    /** Values that can change without an update of the actor itself. */
    _derivedValues(actor) {
        const stash = {}
        const { attributes, abilities, spells } = actor.system

        if (isMonitorEnabled(SETTING.MONITOR_HP) && attributes?.hp) stash.hp = foundry.utils.deepClone(attributes.hp)
        if (isMonitorEnabled(SETTING.MONITOR_AC) && attributes?.ac) stash.ac = attributes.ac.value ?? null
        if (isMonitorEnabled(SETTING.MONITOR_ABILITY) && abilities) {
            stash.abilities = revalueMap(abilities, (v) => v.value)
        }
        if (isMonitorEnabled(SETTING.MONITOR_SPELL_SLOTS) && spells) {
            stash.spells = revalueMap(spells, (v) => ({ value: v.value, max: v.max }))
        }
        return stash
    }

    extractStash(actor, update, options) {
        const stash = this._derivedValues(actor)
        if ('isAdvancement' in options) return stash

        const sys = actor.system

        // Current HP and spent slots are logged only when the actor itself was updated
        if (will(update, 'system.attributes.hp')) stash.hpUpdated = true
        if (will(update, 'system.spells')) stash.spellsUpdated = true

        if (will(update, 'system.details.xp.value') && isMonitorEnabled(SETTING.MONITOR_XP)) {
            stash.xp = sys.details.xp.value
        }

        if (will(update, 'system.currency') && isMonitorEnabled(SETTING.MONITOR_CURRENCY)) {
            stash.currency = foundry.utils.deepClone(sys.currency)
        }

        if (will(update, 'system.abilities') && isMonitorEnabled(SETTING.MONITOR_SAVE_PROF)) {
            stash.saves = revalueMap(sys.abilities, (v) => v.proficient)
        }

        if (will(update, 'system.skills') && isMonitorEnabled(SETTING.MONITOR_SKILL_PROF)) {
            stash.skills = revalueMap(sys.skills, (v) => v.value)
        }

        if (will(update, 'system.tools') && isMonitorEnabled(SETTING.MONITOR_TOOL_PROF)) {
            stash.tools = revalueMap(sys.tools, (v) => v.value ?? 0)
        }

        if (
            actor.type === 'group' &&
            will(update, 'system.members') &&
            isMonitorEnabled(SETTING.MONITOR_PARTY_MEMBERS)
        ) {
            stash.members = this._getMembers(sys.members)
        }

        if (will(update, 'system.attributes.inspiration') && isMonitorEnabled(SETTING.MONITOR_INSPIRATION)) {
            stash.inspiration = sys.attributes.inspiration
        }

        if (will(update, 'system.attributes.death') && isMonitorEnabled(SETTING.MONITOR_DEATH_SAVE)) {
            stash.death = {
                success: sys.attributes.death.success,
                failure: sys.attributes.death.failure,
            }
        }

        return stash
    }

    _getMembers(members) {
        const result = []
        for (const member of members ?? []) {
            const ref = member?.actor ?? member
            const id = typeof ref === 'string' ? ref : ref?.id
            if (!id) continue
            const name = (typeof ref === 'string' ? game.actors.get(id)?.name : ref?.name) ?? id
            result.push({ id, name })
        }
        return result
    }

    async processChanges(actor, old) {
        const sys = actor.system
        const log = (entry) => Logger.log(actor, entry)
        const profName = (value) => String(CONFIG.DND5E.proficiencyLevels?.[value] ?? value ?? '')

        /* HP */
        if (old.hp !== undefined) {
            const hp = sys.attributes.hp
            const kinds = { value: 'hp', max: 'maxHp', temp: 'tempHp', tempmax: 'tempMaxHp' }
            for (const [field, kind] of Object.entries(kinds)) {
                if (!old.hpUpdated && field !== 'max' && field !== 'tempmax') continue
                const prev = old.hp[field] ?? 0
                const curr = hp[field] ?? 0
                if (curr === prev) continue
                const label = _loc(`${MODULE_ID}.ChatMessage.HP.${field.charAt(0).toUpperCase()}${field.slice(1)}`)
                log(numeric(kind, label, prev, curr))
            }
        }

        /* AC */
        if (old.ac !== undefined) {
            const curr = sys.attributes.ac.value
            if ((curr ?? null) !== old.ac) {
                log(numeric('ac', _loc('DND5E.ArmorClass'), old.ac ?? 0, curr ?? 0))
            }
        }

        /* XP */
        if (old.xp !== undefined) {
            const curr = sys.details.xp.value
            if (curr !== old.xp) {
                log(numeric('xp', _loc('DND5E.ExperiencePoints.Label'), old.xp ?? 0, curr ?? 0))
            }
        }

        /* Abilities */
        if (old.abilities !== undefined) {
            for (const abil in old.abilities) {
                const prev = old.abilities[abil]
                const curr = sys.abilities[abil]?.value
                if (curr === prev || curr === undefined) continue
                const label = CONFIG.DND5E.abilities[abil]?.label ?? abil
                log(numeric('ability', label, prev ?? 0, curr))
            }
        }

        /* Currency */
        if (old.currency !== undefined) {
            for (const c in old.currency) {
                const prev = old.currency[c]
                const curr = sys.currency[c]
                if (curr === prev) continue
                const label = CONFIG.DND5E.currencies[c]?.label ?? c
                log(numeric('currency', label, prev ?? 0, curr ?? 0))
            }
        }

        /* Spell Slots (including pact slots) */
        if (old.spells !== undefined) {
            for (const lvl in old.spells) {
                const prev = old.spells[lvl]
                const curr = sys.spells[lvl]
                if (!prev || !curr) continue
                if (curr.max === prev.max && (!old.spellsUpdated || curr.value === prev.value)) continue

                const levelLabel = CONFIG.DND5E.spellLevels?.[curr.level]
                const isPact = lvl === 'pact'
                let label = levelLabel ?? lvl
                if (isPact) {
                    label = _loc('DND5E.SPELLCASTING.METHODS.Pact.Full.label')
                    if (levelLabel) label += ` (${levelLabel})`
                }

                log(
                    numeric(isPact ? 'pact' : 'slot', label, prev.value ?? 0, curr.value ?? 0, {
                        max: curr.max ?? 0,
                        oldMax: prev.max ?? 0,
                    }),
                )
            }
        }

        /* Skill Proficiency */
        if (old.skills !== undefined) {
            for (const skl in old.skills) {
                const prev = old.skills[skl]
                const curr = sys.skills[skl]?.value
                if (curr === prev) continue
                const label = CONFIG.DND5E.skills[skl]?.label ?? skl
                log(transition('skill', label, profName(prev), profName(curr)))
            }
        }

        /* Save Proficiency */
        if (old.saves !== undefined) {
            for (const abil in old.saves) {
                const prev = old.saves[abil]
                const curr = sys.abilities[abil]?.proficient ?? 0
                if (curr === prev) continue
                const label = `${_loc('DND5E.SavingThrow')} ${CONFIG.DND5E.abilities[abil]?.label ?? abil}`
                log(transition('save', label, profName(prev), profName(curr)))
            }
        }

        /* Tool Proficiency */
        if (old.tools !== undefined) {
            const prevTools = old.tools
            const currTools = revalueMap(sys.tools, (v) => v.value ?? 0)
            for (const tool in { ...prevTools, ...currTools }) {
                const prev = prevTools[tool] ?? 0
                const curr = currTools[tool] ?? 0

                if (curr === prev) continue
                const toolId = CONFIG.DND5E.tools[tool]?.id
                const label = truncateName(dnd5e.documents.Trait.keyLabel(tool, { trait: 'tool' }) || tool)
                log(transition('tool', label, profName(prev), profName(curr), { ref: toolId }))
            }
        }

        /* Party members */
        if (old.members !== undefined) {
            const prevIds = new Set(old.members.map((m) => m.id))
            const current = this._getMembers(sys.members)
            const currIds = new Set(current.map((m) => m.id))

            const logMember = (member, added) => {
                const memberUuid = game.actors.get(member.id)?.uuid
                log(
                    state(
                        'member',
                        truncateName(member.name),
                        _loc(`${MODULE_ID}.ChatMessage.${added ? 'MemberAdded' : 'MemberRemoved'}`),
                        { ref: memberUuid },
                    ),
                )
            }
            current.filter((m) => !prevIds.has(m.id)).forEach((m) => logMember(m, true))
            old.members.filter((m) => !currIds.has(m.id)).forEach((m) => logMember(m, false))
        }

        /* Inspiration */
        if (old.inspiration !== undefined) {
            const curr = sys.attributes.inspiration
            if (curr !== old.inspiration) {
                log(state('inspiration', _loc('DND5E.Inspiration'), curr ? '+' : '-'))
            }
        }

        /* Death Saves */
        if (old.death !== undefined) {
            const curr = sys.attributes.death
            if (curr.success !== old.death.success) {
                log(
                    numeric(
                        'deathSuccess',
                        _loc('DND5E.DeathSaveSuccessLabel'),
                        old.death.success ?? 0,
                        curr.success ?? 0,
                        { max: DEATH_SAVE_MAX, oldMax: DEATH_SAVE_MAX },
                    ),
                )
            }
            if (curr.failure !== old.death.failure) {
                log(
                    numeric(
                        'deathFailure',
                        _loc('DND5E.DeathSaveFailureLabel'),
                        old.death.failure ?? 0,
                        curr.failure ?? 0,
                        { max: DEATH_SAVE_MAX, oldMax: DEATH_SAVE_MAX },
                    ),
                )
            }
        }
    }
}
