import {expect, mock, test} from "bun:test"
import {readFileSync} from "node:fs"

import {CaptionsController} from "../../../../../../miniapps/captions/src/background/controllers/CaptionsController"
import {RecorderController} from "../../../../../../miniapps/recorder/src/background/controllers/RecorderController"
import {TeleprompterController} from "../../../../../../miniapps/teleprompter/src/background/controllers/TeleprompterController"
import {parseEnvelope, serializeEnvelope} from "../../../../miniapp/src/envelope"
import {MiniappRequestType, MiniappResponseType} from "../../../../miniapp/src/protocol"
import {MiniappSession} from "../../../../miniapp/src/session"
import type {Transport, TransportMessageHandler} from "../../../../miniapp/src/transport/types"
import {transcriptionDeliveryRoute} from "../TranscriptionRouting"

// Exercise shipped host handlers and SDK routing together, not two agreeing fakes.
const source = readFileSync(new URL("../LocalMiniappRuntime.ts", import.meta.url), "utf8")
const methods = ["handleConnect", "handleSubscribe"].map(name => {
  const start = source.search(new RegExp(`^  private (?:async )?${name}\\(`, "m"))
  if (start < 0) throw new Error(`Missing runtime method ${name}`)
  const rest = source.slice(start)
  const end = rest.search(/^  }$/m)
  if (end < 0) throw new Error(`Missing end of runtime method ${name}`)
  return rest.slice(0, end + 3)
}).join("\n")
const compiled = new Bun.Transpiler({loader: "ts"}).transformSync(`class Host { ${methods} }`)

async function fixture(cloudSpeech: boolean | undefined, onDeviceSpeech = true) {
  const Host = new Function(
    "isFeatureEnabled", "useSettingsStore", "ISLAND_SETTINGS_KEYS", "DeviceTypes",
    "getModelCapabilities", "computeDeclaredPermissionRecord", "getMiniappConfiguration",
    "MiniappResponseType", "MiniappErrorCode", "locationRateRank", "logPermissionNotDeclared", "LOG_TAG",
    `${compiled}; return Host`,
  )(
    (feature: string) => feature === "cloudSpeech" ? cloudSpeech !== false : onDeviceSpeech,
    {getState: () => ({getSetting: () => undefined})}, {defaultWearable: "default_wearable"}, {NONE: "none"},
    () => null, () => ({microphone: true}), () => ({}), MiniappResponseType,
    {NOT_IMPLEMENTED: "NOT_IMPLEMENTED", PERMISSION_NOT_DECLARED: "PERMISSION_NOT_DECLARED"},
    () => 0, () => {}, "TEST",
  )
  const host = new Host()
  const packageName = "com.test.speech"
  const app = {
    installedManifest: {permissions: [{type: "MICROPHONE"}]},
    subscriptions: new Set<string>(),
    forceLocalTranscriptionStreams: new Set<string>(),
    cloudTranscriptionStreams: new Set<string>(),
  }
  Object.assign(host, {
    connectedApps: new Map([[packageName, app]]), handshookApps: new Set(),
    currentVisiblePackage: () => packageName, requestMiniappAuth: async () => null,
  })
  for (const method of ["clearMiniappAuthDeliveryRetry", "deliverInitialMiniappAuth", "sendCloudStatusToMiniapp",
    "flushConnectWaiters", "replaceStreamSubscribers", "recomputeMicRequirements", "updateCloudSubscriptions",
    "recomputeHeadingSubscription", "recomputeImuSubscription", "recomputeLocationTier", "emitInitialSnapshots"]) {
    host[method] = () => {}
  }
  const results: Array<{ok: boolean; error?: {message: string}}> = []
  host.sendResult = (_package: string, _id: unknown, ok: boolean, _data: unknown, error?: {message: string}) => {
    results.push({ok, error})
  }
  let receive!: TransportMessageHandler
  const transport: Transport = {
    open: async () => {}, close() {}, isOpen: () => true, onDisconnect() {},
    onMessage(handler) { receive = handler },
    send(raw) {
      const {payload, requestId} = parseEnvelope(raw)!
      if (payload.type === MiniappRequestType.CONNECT) void host.handleConnect(packageName, payload, requestId)
      if (payload.type === MiniappRequestType.SUBSCRIBE) host.handleSubscribe(packageName, payload, requestId)
    },
  }
  host.sendToMiniapp = (_package: string, payload: Record<string, unknown>, requestId: string) => {
    expect(payload.hostFeatures).toMatchObject({cloudSpeech: cloudSpeech !== false})
    // An older host has no advertised speech policy.
    if (cloudSpeech === undefined) delete (payload.hostFeatures as Record<string, unknown>).cloudSpeech
    receive(serializeEnvelope({payload, requestId} as never))
  }
  const session = new MiniappSession({transport, packageName})
  await session.connect()
  const deliver = (route: "default" | "forceLocal" | "all") => receive(serializeEnvelope({payload: {
    type: MiniappResponseType.EVENT, streamType: [...app.subscriptions][0],
    data: {text: "fictional speech", isFinal: true}, transcriptionRoute: route,
  }} as never))
  return {session, app, results, host, deliver}
}

for (const cloudSpeech of [undefined, true, false]) {
  for (const kind of ["captions", "captions-offline", "captions-language", "captions-fallback", "teleprompter", "recorder"] as const) {
    test(`${kind} honors host speech policy ${cloudSpeech}`, async () => {
      const {session, app, results, deliver} = await fixture(cloudSpeech)
      const heard = mock(async () => {})
      const controller = kind === "teleprompter"
        ? new TeleprompterController(session as never)
        : kind === "recorder" ? new RecorderController(session as never) : new CaptionsController(session as never)
      Object.assign(controller, {handleTranscription: heard, onTranscript: heard})
      if (controller instanceof CaptionsController) {
        const captions = controller as unknown as {
          settings: {language: string; useOfflineStt: boolean}; subscribeTranscription: () => void
        }
        captions.settings.language = kind === "captions-language" ? "fr-FR"
          : kind === "captions-fallback" ? "not-a-language" : "auto"
        captions.settings.useOfflineStt = kind === "captions-offline"
        captions.subscribeTranscription()
        expect(captions.settings.useOfflineStt).toBe(kind === "captions-offline")
        const send = mock(() => {})
        Object.assign(controller, {ui: {send}})
        ;(controller as unknown as {sendSnapshot: () => void}).sendSnapshot()
        expect(send).toHaveBeenCalledWith("captions:snapshot", expect.objectContaining({cloudSpeech}))
      } else if (controller instanceof RecorderController) {
        (controller as unknown as {subscribeTranscription: () => void}).subscribeTranscription()
      } else {
        (controller as unknown as {startVoiceFollow: () => void}).startVoiceFollow()
      }
      expect(results.at(-1)).toEqual({ok: true, error: undefined})
      const forceLocal = cloudSpeech === false || kind === "captions-offline"
      expect(app.forceLocalTranscriptionStreams.size).toBe(forceLocal ? 1 : 0)
      expect(app.cloudTranscriptionStreams.size).toBe(forceLocal ? 0 : 1)
      const routes = {cloud: app.cloudTranscriptionStreams.size > 0, forceLocal: app.forceLocalTranscriptionStreams.size > 0}
      deliver(transcriptionDeliveryRoute(forceLocal ? "local" : "cloud", routes, true)!)
      expect(heard).toHaveBeenCalledTimes(1)
      deliver(forceLocal ? "default" : "forceLocal")
      expect(heard).toHaveBeenCalledTimes(1)
      session.disconnect()
    })
  }
  test(`timed Teleprompter does not subscribe with cloud speech ${cloudSpeech}`, async () => {
    const {session, app} = await fixture(cloudSpeech)
    const startTimer = mock(() => {})
    const controller = new TeleprompterController(session as never)
    Object.assign(controller, {engine: {totalWords: 1}, startTimer, render() {}, broadcastStatus() {}})
    controller.play()
    expect(startTimer).toHaveBeenCalledTimes(1)
    expect(app.subscriptions.size).toBe(0)
    session.disconnect()
  })
}

test("local speech admission still rejects disabled on-device speech and cloud translation", async () => {
  const {session, host, results} = await fixture(false, false)
  session.transcription.on(() => {}, {forceLocal: true})
  expect(results.at(-1)?.error?.message).toBe("On-device speech is disabled by this deployment")
  host.handleSubscribe(session.packageName, {subscriptions: ["translation:auto:en"]})
  expect(results.at(-1)?.error?.message).toBe("Cloud speech is disabled by this deployment")
  session.disconnect()
})
