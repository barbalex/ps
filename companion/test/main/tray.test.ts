import { Buffer } from 'node:buffer'

import { describe, expect, it } from 'vitest'

import { MENU_BAR_POINTS, trayImage, type Image } from '../../src/main/tray.ts'

// The tray's image. Linux's and Windows' trays scale what they are given; a
// Mac's menu bar draws an image at its own size, in points: with the tray's 64
// pixels the rose stood nearly three times the menu bar's height (the owner,
// 7 December 2026, macOS).

/** the tray's image on disk, in pixels */
const TRAY_PNG = 64

/** one of Electron's images, as a stand-in: what it was asked is kept */
const anImage = (pixels: number): Image & { asked: string[] } => {
  const asked: string[] = []
  return {
    asked,
    resize: ({ width, height }) => {
      asked.push(`resized to ${width}×${height}`)
      return anImage(width)
    },
    toPNG: () => Buffer.from(`${pixels} pixels`),
    addRepresentation: ({ scaleFactor, buffer }) => {
      asked.push(`at ${scaleFactor}: ${buffer.toString()}`)
    },
  }
}

describe('the tray’s image', () => {
  it('is the image as it is on Linux and on Windows, whose trays scale it', () => {
    const given = anImage(TRAY_PNG)
    const empty = anImage(0)
    expect(trayImage(given, empty, false)).toBe(given)
    expect(given.asked).toEqual([])
    expect(empty.asked).toEqual([])
  })

  it('is the menu bar’s points on a Mac — twice the pixels on a Retina display', () => {
    const given = anImage(TRAY_PNG)
    const points = MENU_BAR_POINTS
    expect(given.asked).toEqual([])
    const sized = trayImage(given, anImage(0), true)
    // two representations of the given image, each cut to its own pixels
    expect(given.asked).toEqual([
      `resized to ${points}×${points}`,
      `resized to ${2 * points}×${2 * points}`,
    ])
    expect(sized.asked).toEqual([
      `at 1: ${points} pixels`,
      `at 2: ${2 * points} pixels`,
    ])
  })

  it('is a round item the working area of a menu bar extra holds, 22 points', () => {
    expect(MENU_BAR_POINTS).toBeGreaterThan(0)
    expect(MENU_BAR_POINTS).toBeLessThanOrEqual(22)
    expect(MENU_BAR_POINTS).toBeLessThan(TRAY_PNG)
  })
})
