import fs from 'node:fs'
import path from 'node:path'

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {themeManager} from '~/theme'

import background1 from './background1.jpg'
import background1Light from './background1-light.jpg'
import background2 from './background2.jpg'
import background2Light from './background2-light.jpg'
import {Slideshow} from './slideshow'
import styles from './slideshow.module.css'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const THEME_KEY = 'sepal:theme'
// Vitest does not process CSS, so the theme's custom properties are loaded from the stylesheet itself.
const THEME_CSS = path.join(import.meta.dirname, '../../../style/theme.css')

describe('the landing slideshow', () => {
    let root, container, storedTheme, previousPreference

    beforeEach(() => {
        storedTheme = localStorage.getItem(THEME_KEY)
        previousPreference = themeManager.preference
    })
    afterEach(() => {
        act(() => root.unmount())
        container.remove()
        themeManager.setPreference(previousPreference)
        storedTheme === null ? localStorage.removeItem(THEME_KEY) : localStorage.setItem(THEME_KEY, storedTheme)
    })

    it('shows the night images in the dark theme', () => {
        themeManager.setPreference('dark')

        render()

        expect(images()).toEqual([background1, background2])
    })

    it('shows the daytime images in the light theme', () => {
        themeManager.setPreference('light')

        render()

        expect(images()).toEqual([background1Light, background2Light])
    })

    it('swaps both images in place when the theme changes, so their animations keep running', () => {
        themeManager.setPreference('dark')
        render()
        const [image1, image2] = imageElements()

        act(() => themeManager.setPreference('light'))
        expect(images()).toEqual([background1Light, background2Light])
        expect(imageElements()[0]).toBe(image1)
        expect(imageElements()[1]).toBe(image2)

        act(() => themeManager.setPreference('dark'))
        expect(images()).toEqual([background1, background2])
        expect(imageElements()[0]).toBe(image1)
        expect(imageElements()[1]).toBe(image2)
        expect(imageClasses()).toEqual([styles.image1, styles.image2])
    })

    const render = () => {
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        act(() => root.render(<Slideshow/>))
    }

    const imageElements = () => [...container.querySelectorAll('img')]
    const images = () => imageElements().map(img => img.getAttribute('src'))
    const imageClasses = () => imageElements().map(img => img.className)
})

describe('the landing veil', () => {
    let style, previousTheme

    beforeEach(() => {
        previousTheme = document.documentElement.dataset.theme
        style = document.createElement('style')
        style.textContent = fs.readFileSync(THEME_CSS, 'utf8')
        document.head.appendChild(style)
    })
    afterEach(() => {
        style.remove()
        previousTheme === undefined
            ? delete document.documentElement.dataset.theme
            : document.documentElement.dataset.theme = previousTheme
    })

    it('leaves the daytime images unfiltered in the light theme', () => {
        document.documentElement.dataset.theme = 'light'

        expect(veilColor()).toBe('transparent')
    })

    it('darkens the night images in the dark theme', () => {
        document.documentElement.dataset.theme = 'dark'

        expect(veilColor()).toBe('rgba(1, 1, 1, 0.65)')
    })

    const veilColor = () =>
        getComputedStyle(document.documentElement).getPropertyValue('--landing-veil-color').trim()
})
