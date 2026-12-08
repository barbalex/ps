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

/**
 * What a Mac's menu bar has for an image, in points. The working area of a
 * menu bar extra is 22 points whatever the bar's height, and 16 is said to
 * make a round item feel the same weight as the system's own (Bjango,
 * "Designing macOS menu bar extras"; Electron's documentation: 16×16 and
 * 32×32@2x "work well for most icons"). A Retina display has two pixels to
 * the point.
 */
export const MENU_BAR_POINTS = 16

/**
 * What the sizing needs of one of Electron's images — said as the sizing
 * says it, so that a stand-in needs nothing else of Electron
 */
export type Image = {
  resize(options: { width: number; height: number }): Image
  toPNG(): Buffer
  addRepresentation(options: { scaleFactor: number; buffer: Buffer }): void
}

/**
 * The image the tray shows. Linux's and Windows' trays scale what they are
 * given; a Mac's menu bar draws an image at its own size, in points, and
 * scales nothing: handed the tray's 64 pixels, it showed the rose nearly
 * three times the menu bar's height (the owner, 7 December 2026). So there
 * the image is the menu bar's points, with a second representation — twice
 * the pixels — for a Retina display; elsewhere it is the image as it is.
 */
export const trayImage = <T extends Image>(
  image: T,
  empty: T,
  mac: boolean,
): T => {
  if (!mac) return image
  for (const scaleFactor of [1, 2]) {
    const pixels = MENU_BAR_POINTS * scaleFactor
    empty.addRepresentation({
      scaleFactor,
      buffer: image.resize({ width: pixels, height: pixels }).toPNG(),
    })
  }
  return empty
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
  const tray = new Tray(
    trayImage(
      nativeImage.createFromPath(icon),
      nativeImage.createEmpty(),
      process.platform === 'darwin',
    ),
  )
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
