import { registerSettings } from './settings.js'
import { SocketHandler } from './socket.js'
import { ActorMonitor } from './monitors/actor.js'
import { MODULE_ID } from './config.js'
import { ItemMonitor } from './monitors/item.js'
import { EffectMonitor } from './monitors/effect.js'
import { hydrateMessage } from './hydrate.js'
import { addContextOptions } from './context-menu.js'

Hooks.once('init', () => {
    registerSettings()
    // eslint-disable-next-line no-console
    console.log(`[${MODULE_ID}] initialized.`)
})

Hooks.once('ready', () => {
    // ActorMonitor is the last one: the chat shows a changed item or effect first, then what it did to the actor
    for (const Monitor of [ItemMonitor, EffectMonitor, ActorMonitor]) {
        try {
            new Monitor()
        } catch (err) {
            console.error(`${MODULE_ID} | Failed to start ${Monitor.name}`, err)
        }
    }
})

SocketHandler.init()

Hooks.on('renderChatMessageHTML', (msg, html) => {
    hydrateMessage(msg, html)
})

Hooks.on('getChatMessageContextOptions', (app, menuItems) => {
    addContextOptions(app, menuItems)
})
