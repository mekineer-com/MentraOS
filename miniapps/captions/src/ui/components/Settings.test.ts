import {expect, test} from "bun:test"
import {createElement} from "react"
import {renderToStaticMarkup} from "react-dom/server"

import {Settings} from "./Settings"

test.each([undefined, true, false])("shows speech policy %s without rewriting the preference", cloudSpeech => {
  const settings = {
    language: "auto", languageHints: [], useOfflineStt: false, displayLines: 3,
    displayWidth: 1 as const, captionPosition: "top" as const,
    wordBreaking: false, captionTimeoutSeconds: 40,
  }
  const save = async () => true
  const html = renderToStaticMarkup(createElement(Settings, {
    settings, cloudSpeech, canPosition: false, displayPreview: null,
    onUpdateUseOfflineStt: save, onUpdateDisplayLines: save, onUpdateDisplayWidth: save,
    onUpdateCaptionPosition: save, onUpdateWordBreaking: save, onUpdateCaptionTimeoutSeconds: save,
  }))
  expect(html.includes("Cloud speech is unavailable in this setup.")).toBe(cloudSpeech === false)
  expect(html.includes('aria-label="Use Offline Speech to Text Models"')).toBe(cloudSpeech !== false)
  expect(settings.useOfflineStt).toBe(false)
})
