import { Menu, Tray, nativeImage } from 'electron'

import { menuOf, tooltipOf, type MenuId } from './menu.ts'
import type { SupervisorView } from './supervisor.ts'

/**
 * The tray: the companion's state at a glance, and what can be done about
 * it. For the pilot a tray application is enough — it keeps running when
 * the window is closed (local-postgis-sync-proposal.md, §6). On a desktop
 * without a place to show it, creating it throws: index.ts then lets the
 * window's close end the app, as on any application.
 */

export type TrayHandle = {
  update(view: SupervisorView): void
  destroy(): void
}

export const createTray = ({
  icon,
  onClick,
}: {
  /** a PNG on disk */
  icon: string
  /** the menu entry chosen; a click on the icon itself is "show" */
  onClick: (id: MenuId) => void
}): TrayHandle => {
  const tray = new Tray(nativeImage.createFromPath(icon))
  tray.on('click', () => onClick('show'))
  /** what the tray shows: rebuilt only once it is something else — the agent reports every round */
  let shown = ''
  return {
    update(view) {
      const menu = menuOf(view)
      const tooltip = tooltipOf(view)
      const next = JSON.stringify([menu, tooltip])
      if (next === shown) return
      shown = next
      tray.setToolTip(tooltip)
      tray.setContextMenu(
        Menu.buildFromTemplate(
          menu.map((item) => ({
            id: item.id,
            label: item.label,
            enabled: item.enabled,
            click: () => onClick(item.id),
          })),
        ),
      )
    },
    destroy: () => tray.destroy(),
  }
}
