import {createElement} from "react"
import {AppState, Linking} from "react-native"
import {act, render, waitFor} from "@testing-library/react-native"

import {showAlert} from "@/contexts/ModalContext"
import {TextField} from "@/components/ignite"
import {storage} from "@/utils/storage/storage"
import {engine} from "@mentra/engine"
import {appRegistry, localMiniappRuntime, miniappLauncher} from "@mentra/engine-host-internal"
import {IrisUpdatePrompt, reportOpenAlmaHost, useFirstConnection} from "./IrisUpdatePrompt"
import {OpenAlmaAddressEditor} from "@/components/settings/OpenAlmaAddressEditor"
import {FirstConnectionBanner} from "@/components/home/FirstConnectionBanner"
import MainSettingsPage from "@/app/miniapps/settings/main"
import {RouteButton} from "@/components/ui/RouteButton"
import {useOpenAlmaHostUpdate} from "@/services/openAlmaHostUpdate"
import {isIrisOffer, openAlmaAddresses, parseIrisSetupOffer} from "./irisUpdateOffer"

let mockApplicationId = "com.mentra.mentra.openalma"
let mockDeploymentKind = "consumer"
let mockLocalProfile = false
let mockForegroundPackage: string | null = null
jest.mock("@/services/deployment", () => ({
  isLocalConsumer: jest.requireActual("@/services/deployment/types").isLocalConsumer,
  deploymentStore: {getActive: () => ({kind: mockDeploymentKind})},
  useDeployment: () => ({activeDeployment: {kind: mockDeploymentKind,
    ...(mockLocalProfile ? {localUserId: "local-fictional"} : {})}}),
}))
jest.mock("expo-application", () => ({
  get applicationId() {
    return mockApplicationId
  },
  nativeApplicationVersion: "3.2.0",
  getAndroidId: () => "test-phone",
}))
jest.mock("expo-device", () => ({__esModule: true, deviceName: "Test Phone", modelName: "Test Model"}))
jest.mock("@/utils/storage/storage", () => ({storage: {
  load: jest.fn(() => ({is_ok: () => false})), save: jest.fn(() => ({is_error: () => false})),
}}))
jest.mock("@/contexts/ModalContext", () => ({showAlert: jest.fn()}))
jest.mock("@/i18n", () => ({
  translate: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
}))
jest.mock("@mentra/engine", () => ({
  engine: {miniapps: {refresh: jest.fn(), setForeground: jest.fn()}},
  SETTINGS: {debug_mode: {key: "debug"}, super_mode: {key: "super"}, appearance_menu_enabled: {key: "appearance"}},
  useSetting: () => [false],
  useForegroundApp: () => mockForegroundPackage ? {packageName: mockForegroundPackage} : null,
}))
jest.mock("@/components/dev/VersionInfo", () => ({VersionInfo: () => null}))
jest.mock("@/components/settings/DeviceSettingsSection", () => ({DeviceSettingsSection: () => null}))
jest.mock("@/components/settings/LocalModeButton", () => ({LocalModeButton: () => null}))
jest.mock("@/components/ui/RouteButton", () => ({RouteButton: jest.fn(() => null)}))
jest.mock("@/components/ui/Spacer", () => ({Spacer: () => null}))
jest.mock("@/contexts/ThemeContext", () => ({useAppTheme: () => ({theme: {
  spacing: {s2: 2, s6: 6, s10: 10}, colors: {secondary_foreground: "white"},
}})}))
jest.mock("@/stores/navigation", () => ({useNavigationStore: {getState: () => ({push: jest.fn()})}}))
jest.mock("@/stores/capsule", () => ({useRegisterCapsule: jest.fn()}))
jest.mock("react-native-gesture-handler", () => ({ScrollView: require("react-native").ScrollView}))
jest.mock("@/components/ui/Group", () => ({Group: require("react-native").View}))
jest.mock("@/components/ignite", () => ({
  Screen: require("react-native").View, Icon: () => null,
  Text: ({tx}: {tx: string}) => require("react").createElement(require("react-native").Text, null, tx),
  TextField: jest.fn(({helper}: {helper: string}) => require("react").createElement(require("react-native").Text, null, helper)),
}))
jest.mock("@mentra/engine-host-internal", () => ({
  appRegistry: {
    installFromJsonUrl: jest.fn(),
    getInstalledMiniapps: jest.fn(async () => []),
    subscribe: jest.fn(() => jest.fn()),
  },
  miniappLauncher: {stop: jest.fn(), ensureConnected: jest.fn()},
  localMiniappRuntime: {getSimpleStorage: jest.fn(), setSimpleStorage: jest.fn()},
}))

beforeEach(() => {
  jest.clearAllMocks()
  useFirstConnection.setState({error: null, irisInstalled: null})
  useOpenAlmaHostUpdate.setState({release: null})
  ;(appRegistry.getInstalledMiniapps as jest.Mock).mockResolvedValue([])
  ;(localMiniappRuntime.getSimpleStorage as jest.Mock).mockReset()
  mockApplicationId = "com.mentra.mentra.openalma"
  mockDeploymentKind = "consumer"
  mockLocalProfile = false
  mockForegroundPackage = null
  ;(storage.load as jest.Mock).mockImplementation(() => ({is_ok: () => false}))
  ;(storage.save as jest.Mock).mockImplementation(() => ({is_error: () => false}))
  Object.defineProperty(AppState, "currentState", {configurable: true, value: "active"})
  global.fetch = jest.fn()
})

test.each([
  [" Test Model ", "Test Phone", "Test Model"],
  [null, "Test Phone", "Test Phone"],
  [" ", " Test Phone ", "Test Phone"],
  [null, null, "Phone"],
])("host label prefers the model and falls back when absent (%s)", async (model, name, expected) => {
  const device = jest.requireMock("expo-device")
  const modelProperty = jest.replaceProperty(device, "modelName", model)
  const nameProperty = jest.replaceProperty(device, "deviceName", name)
  try {
    global.fetch = jest.fn(async () => ({ok: true, json: async () => ({user_id: "Test User"})})) as unknown as typeof fetch
    await reportOpenAlmaHost("http://test.example")
    const report = (global.fetch as jest.Mock).mock.calls.find(([url]) => url.endsWith("/host/seen"))
    expect(JSON.parse(report[1].body).default_name).toBe(expected)
  } finally {
    modelProperty.restore()
    nameProperty.restore()
  }
})

test.each([false, true])("Settings preserves address/update controls for local=%s, hiding only account actions", async (local) => {
  mockLocalProfile = local
  global.fetch = jest.fn(async () => {
    throw new Error("Network unavailable")
  }) as unknown as typeof fetch
  const view = render(createElement(MainSettingsPage))
  await waitFor(() => expect(view.getByText('firstconnection:unreachable {"address":"http://10.77.0.1"}')).toBeTruthy())
  expect(
    (TextField as jest.Mock).mock.calls.every(
      ([props]) => props.labelTx === "firstconnection:serverAddress" && props.value === "http://10.77.0.1",
    ),
  ).toBe(true)
  expect(storage.load).toHaveBeenCalledWith("openalma.server-address")
  expect(storage.save).not.toHaveBeenCalled()
  expect((RouteButton as jest.Mock).mock.calls.some(([props]) => props.label === "settings:profileSettings")).toBe(!local)
  expect((RouteButton as jest.Mock).mock.calls.some(([props]) => props.label === "settings:feedback")).toBe(!local)
  expect((RouteButton as jest.Mock).mock.calls.some(([props]) => props.label === "settings:appAppearance")).toBe(true)
  expect((RouteButton as jest.Mock).mock.calls.some(([props]) => props.label === "mentraUpdate:update")).toBe(false)
  const downloadUrl = "https://github.com/mekineer-com/MentraOS/releases/download/v3.2.2/OpenAlma.apk"
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined)
  act(() => useOpenAlmaHostUpdate.setState({release: {version: "3.2.2", buildNumber: 54000002, downloadUrl}}))
  const [update] = (RouteButton as jest.Mock).mock.calls.find(([props]) => props.label === "mentraUpdate:update")!
  await act(async () => update.onPress())
  expect(open).toHaveBeenCalledWith(downloadUrl)
  open.mockRestore()
  view.unmount()
})

test("does nothing in the stock Mentra build", () => {
  mockApplicationId = "com.mentra.mentra"
  const view = render(createElement(IrisUpdatePrompt))
  expect(global.fetch).not.toHaveBeenCalled()
  expect(AppState.addEventListener).not.toHaveBeenCalled()
  view.unmount()
})

test("workspace mode neither starts the private updater nor accepts a waiting offer", async () => {
  mockDeploymentKind = "workspace"
  const view = render(createElement(IrisUpdatePrompt))
  expect(global.fetch).not.toHaveBeenCalled()
  expect(appRegistry.installFromJsonUrl).not.toHaveBeenCalled()
  expect(AppState.addEventListener).not.toHaveBeenCalled()
  view.unmount()

  mockDeploymentKind = "consumer"
  global.fetch = jest.fn(async (url: string) => {
    if (url.includes("/integration/mentra/status?")) return {ok: true, json: async () => ({active: false, starting: false})}
    if (url.endsWith("/owner")) return {ok: true, json: async () => ({user_id: "Test User"})}
    if (url.endsWith("/miniapp.json")) return {ok: true, json: async () => ({packageName: "com.openalma.mentra", version: "0.1.10"})}
    if (url.endsWith("/openalma-offer.json")) return {ok: true, json: async () => ({offerId: "pending", deviceSessionId: "android-test-phone"})}
    return {ok: true}
  }) as unknown as typeof fetch
  ;(localMiniappRuntime.getSimpleStorage as jest.Mock).mockImplementation(async () => {
    mockDeploymentKind = "workspace"
    return null
  })
  const pending = render(createElement(IrisUpdatePrompt))
  await waitFor(() => expect(localMiniappRuntime.getSimpleStorage).toHaveBeenCalled())
  expect(appRegistry.installFromJsonUrl).not.toHaveBeenCalled()
  pending.unmount()
})

describe.each(["workspace", "disposed"])("a %s updater cannot continue a retired handoff", (retirement) => {
  test.each(["offer", "stored-offer", "install", "handoff", "status", "stop", "connect", "refresh", "foreground", "ack"])(
    "retires while awaiting %s", async (boundary) => {
      let release!: () => void
      const held = new Promise<void>((resolve) => { release = resolve })
      let waiting = false, installCompleted = false, statusReads = 0
      const steps: string[] = []
      const step = async (name: string) => {
        steps.push(name)
        if (name === boundary) {
          waiting = true
          await held
        }
      }
      ;(appRegistry.installFromJsonUrl as jest.Mock).mockImplementation(async () => {
        await step("install")
        installCompleted = true
        return {is_error: () => false}
      })
      ;(localMiniappRuntime.getSimpleStorage as jest.Mock).mockImplementation(async () => {
        await step("stored-offer")
        return null
      })
      ;(localMiniappRuntime.setSimpleStorage as jest.Mock).mockImplementation(async (_package, key, value) => {
        if (key === "openalma.installed-offer") await step(value ? "handoff" : "clear")
      })
      ;(miniappLauncher.stop as jest.Mock).mockImplementation(() => step("stop"))
      ;(miniappLauncher.ensureConnected as jest.Mock).mockImplementation(() => step("connect"))
      ;(engine.miniapps.refresh as jest.Mock).mockImplementation(() => step("refresh"))
      ;(engine.miniapps.setForeground as jest.Mock).mockImplementation(() => step("foreground"))
      global.fetch = jest.fn(async (url: string) => {
        if (url.endsWith("/owner")) return {ok: true, json: async () => ({user_id: "Test User"})}
        if (url.endsWith("/host/seen")) return {ok: true}
        if (url.endsWith("/miniapp.json")) return {ok: true, json: async () => ({packageName: "com.openalma.mentra", version: "0.1.10"})}
        if (url.endsWith("/openalma-offer.json")) return {ok: true, json: async () => {
          await step("offer")
          return {offerId: "retired-offer", deviceSessionId: "android-test-phone"}
        }}
        if (url.includes("/status?")) return {ok: true, json: async () => {
          await step(++statusReads === 1 ? "preflight" : "status")
          return {active: false, starting: false}
        }}
        expect(url).toBe("http://10.77.0.1:6789/__mentra_release/installed")
        await step("ack")
        return {ok: true}
      }) as unknown as typeof fetch
      const view = render(createElement(IrisUpdatePrompt))
      try {
        await waitFor(() => expect(waiting).toBe(true))
        const admitted = [...steps]
        if (retirement === "workspace") mockDeploymentKind = "workspace"
        else view.unmount()
        await act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 0)) })
        expect(steps).toEqual(admitted)
        if (boundary === "install") expect(installCompleted).toBe(true)
        expect(showAlert).not.toHaveBeenCalled()
      } finally {
        release()
        view.unmount()
        for (const mock of [appRegistry.installFromJsonUrl, localMiniappRuntime.getSimpleStorage,
          localMiniappRuntime.setSimpleStorage, miniappLauncher.stop, miniappLauncher.ensureConnected,
          engine.miniapps.refresh, engine.miniapps.setForeground]) (mock as jest.Mock).mockReset()
      }
    },
  )
})

test("accepts the launcher-selected Iris release regardless of version ordering", () => {
  expect(isIrisOffer({packageName: "com.openalma.mentra", version: "0.1.9"}, "offer-2", null)).toBe(true)
  expect(isIrisOffer({packageName: "com.openalma.mentra", version: "0.1.8"}, "offer-2", "offer-1")).toBe(true)
  expect(isIrisOffer({packageName: "wrong", version: "0.1.9"}, "offer-2", null)).toBe(false)
  expect(isIrisOffer({packageName: "com.openalma.mentra", version: "invalid"}, "offer-2", null)).toBe(false)
  expect(isIrisOffer({packageName: "com.openalma.mentra", version: "0.1.9"}, "offer-1", "offer-1")).toBe(false)
})

test("derives one installer address without losing IPv6 or hostnames", () => {
  for (const [baseUrl, installerUrl] of [
    ["http://10.77.0.1:8099", "http://10.77.0.1:6789"],
    ["https://[fd00::1]:8099", "http://[fd00::1]:6789"],
    ["https://openalma.example", "http://openalma.example:6789"],
    ["http://100.64.0.1:8099", "http://100.64.0.1:6789"],
    ["http://127.0.0.1:8099", "http://127.0.0.1:6789"],
    ["https://203.0.113.1:8099", "http://203.0.113.1:6789"],
  ]) expect(openAlmaAddresses(baseUrl)).toEqual({baseUrl, installerUrl})
  for (const invalid of ["http://user:password@example", "ftp://openalma.example",
    "http://openalma.example:0", "http://openalma.example:65536", "http://openalma.example/path"]) {
    expect(() => openAlmaAddresses(invalid)).toThrow()
  }
})

test("accepts only a targeted offer", () => {
  const deviceSessionId = "android-test-phone"
  expect(parseIrisSetupOffer({offerId: "offer-1", deviceSessionId: deviceSessionId})).toEqual({offerId: "offer-1", deviceSessionId: deviceSessionId})
  expect(parseIrisSetupOffer({offerId: "offer-1", deviceSessionId: "bad id"})).toBeNull()
  expect(parseIrisSetupOffer({offerId: "offer-1", profile: {deviceSessionId}})).toBeNull()
})

test("retries acknowledgement without reinstalling Iris", async () => {
  const timers = jest.spyOn(global, "setTimeout")
  let firstAckSignal: AbortSignal | undefined
  const deviceSessionId = "android-test-phone"
  let acknowledgements = 0
  let active = false
  let offerId = "offer-1"
  let activate!: () => void
  ;(miniappLauncher.ensureConnected as jest.Mock).mockReturnValueOnce(new Promise<void>((resolve) => {activate = resolve}))
  ;(appRegistry.installFromJsonUrl as jest.Mock).mockResolvedValue({is_error: () => false})
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/integration/mentra/status?")) return {ok: true, json: async () => ({active, starting: active})}
    if (url.endsWith("/owner")) return {ok: true, json: async () => ({user_id: "Test User"})}
    if (url.endsWith("/miniapp.json")) {
      return {ok: true, json: async () => ({packageName: "com.openalma.mentra", version: "0.1.10"})}
    }
    if (url.endsWith("/openalma-offer.json")) {
      return {ok: true, json: async () => ({offerId, deviceSessionId: deviceSessionId})}
    }
    if (url.endsWith("/integration/mentra/host/seen")) return {ok: true}
    acknowledgements += 1
    if (acknowledgements === 1) {
      firstAckSignal = init!.signal!
      return await new Promise((_resolve, reject) => {
        firstAckSignal!.addEventListener("abort", () => reject(new Error("ACK timeout")), {once: true})
      })
    }
    return {ok: acknowledgements > 2, status: 503}
  }) as unknown as typeof fetch

  const view = render(createElement(IrisUpdatePrompt))
  await waitFor(() => expect(miniappLauncher.ensureConnected).toHaveBeenCalled())
  expect(acknowledgements).toBe(0)
  expect(engine.miniapps.setForeground).not.toHaveBeenCalled()
  activate()
  await waitFor(() => expect(firstAckSignal).toBeDefined())
  const timeout = timers.mock.calls.filter(([, delay]) => delay === 2000).at(-1)![0] as () => void
  timeout()
  await waitFor(() => expect(showAlert).toHaveBeenCalledWith(expect.objectContaining({
    title: "irisUpdate:completionFailedTitle",
  })))
  const onAppState = (AppState.addEventListener as jest.Mock).mock.calls[0][1]
  active = true
  ;(localMiniappRuntime.getSimpleStorage as jest.Mock).mockImplementation(async (_package, key) =>
    key === "openalma:gemini-session-v1" ? "new sitting journal" : null)
  onAppState("active")
  await waitFor(() => expect(acknowledgements).toBe(2))
  expect(showAlert).toHaveBeenCalledTimes(1)
  onAppState("active")
  await waitFor(() => expect(acknowledgements).toBe(3))

  expect(appRegistry.installFromJsonUrl).toHaveBeenCalledTimes(1)
  expect(appRegistry.installFromJsonUrl).toHaveBeenCalledWith("http://10.77.0.1:6789/offer-1")
  expect(
    (global.fetch as jest.Mock).mock.calls.filter(([url]) => url.endsWith("/integration/mentra/host/seen")),
  ).toHaveLength(3)
  expect(global.fetch).toHaveBeenCalledWith(
    "http://10.77.0.1/integration/mentra/host/seen",
    expect.objectContaining({
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({
        user_id: "Test User",
        device_session_id: "android-test-phone",
        host_package: "com.mentra.mentra.openalma",
        host_version: "3.2.0",
        default_name: "Test Model",
      }),
    }),
  )
  expect(localMiniappRuntime.setSimpleStorage).not.toHaveBeenCalledWith(
    "com.openalma.mentra", "openalma.connection-profile", expect.anything(),
  )
  expect(miniappLauncher.ensureConnected).toHaveBeenCalledTimes(1)
  expect(miniappLauncher.stop).toHaveBeenCalledTimes(1)
  expect(engine.miniapps.setForeground).toHaveBeenCalledTimes(1)
  expect((global.fetch as jest.Mock).mock.calls.filter(([url]) => url.includes("/status?"))).toHaveLength(2)
  for (const [url, init] of (global.fetch as jest.Mock).mock.calls) {
    expect(init.headers ?? {}).toEqual(url.endsWith("/host/seen") || url.endsWith("/__mentra_release/installed")
      ? {"Content-Type": "application/json"} : {})
    if (url.endsWith("/host/seen")) expect(JSON.parse(init.body)).toEqual({
      user_id: "Test User", device_session_id: deviceSessionId,
      host_package: "com.mentra.mentra.openalma", host_version: "3.2.0", default_name: "Test Model",
    })
  }
  offerId = "offer-2"
  await act(async () => {onAppState("active"); await new Promise((resolve) => setTimeout(resolve, 0))})
  expect(acknowledgements).toBe(3)
  expect(appRegistry.installFromJsonUrl).toHaveBeenCalledTimes(1)
  view.unmount()
  timers.mockRestore()
})

test("foreground ticks do not repeat a failed install or its alert", async () => {
  const interval = jest.spyOn(global, "setInterval")
  let available = true
  ;(appRegistry.installFromJsonUrl as jest.Mock).mockResolvedValue({is_error: () => true, error: new Error("ZIP failed")})
  global.fetch = jest.fn(async (url: string) => {
    if (url.endsWith("/owner")) return {ok: true, json: async () => ({user_id: "Test User"})}
    if (url.endsWith("/miniapp.json")) return {ok: true, json: async () => ({packageName: "com.openalma.mentra", version: "0.1.10"})}
    if (url.endsWith("/openalma-offer.json")) return {ok: available, json: async () => ({offerId: "failed", deviceSessionId: "android-test-phone"})}
    if (url.includes("/status?")) return {ok: true, json: async () => ({active: false, starting: false})}
    return {ok: true}
  }) as unknown as typeof fetch
  const view = render(createElement(IrisUpdatePrompt))
  try {
    await waitFor(() => expect(showAlert).toHaveBeenCalledTimes(1))
    const tick = interval.mock.calls[0][0] as () => void
    available = false
    await act(async () => {tick(); await new Promise((resolve) => setTimeout(resolve, 0))})
    available = true
    for (let n = 0; n < 3; n++) {
      await act(async () => {tick(); await new Promise((resolve) => setTimeout(resolve, 0))})
    }
    expect(appRegistry.installFromJsonUrl).toHaveBeenCalledTimes(1)
    expect(showAlert).toHaveBeenCalledTimes(1)
  } finally {
    view.unmount()
    interval.mockRestore()
  }
})

test.each(["active", "starting", "active-after-install", "starting-after-install"])("does not replace Iris with %s work", async (work) => {
  ;(appRegistry.installFromJsonUrl as jest.Mock).mockResolvedValue({is_error: () => false})
  global.fetch = jest.fn(async (url: string) => {
    if (url.endsWith("/owner")) return {ok: true, json: async () => ({user_id: "Test User"})}
    if (url.endsWith("/miniapp.json")) return {ok: true, json: async () => ({packageName: "com.openalma.mentra", version: "0.1.10"})}
    if (url.endsWith("/openalma-offer.json")) return {ok: true, json: async () => ({offerId: "busy", deviceSessionId: "android-test-phone"})}
    if (url.includes("/integration/mentra/status?")) return {ok: true, json: async () => ({
      starting: work === "starting" || (work === "starting-after-install" && (appRegistry.installFromJsonUrl as jest.Mock).mock.calls.length > 0),
      active: work === "active" || (work === "active-after-install" && (appRegistry.installFromJsonUrl as jest.Mock).mock.calls.length > 0),
    })}
    return {ok: true}
  }) as unknown as typeof fetch
  const view = render(createElement(IrisUpdatePrompt))
  await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/status?"), expect.anything()))
  if (work.endsWith("after-install")) {
    await waitFor(() => expect((global.fetch as jest.Mock).mock.calls.filter(([url]) => url.includes("/status?"))).toHaveLength(2))
    expect(appRegistry.installFromJsonUrl).toHaveBeenCalledTimes(1)
  } else expect(appRegistry.installFromJsonUrl).not.toHaveBeenCalled()
  expect(miniappLauncher.stop).not.toHaveBeenCalled()
  view.unmount()
})

test("a saved phone backup does not block installation and is not cleared", async () => {
  ;(appRegistry.installFromJsonUrl as jest.Mock).mockResolvedValue({is_error: () => false})
  ;(localMiniappRuntime.getSimpleStorage as jest.Mock).mockImplementation(async (_package, key) =>
    key === "openalma:gemini-session-v1" ? "saved backup" : null)
  global.fetch = jest.fn(async (url: string) => {
    if (url.endsWith("/owner")) return {ok: true, json: async () => ({user_id: "Test User"})}
    if (url.endsWith("/miniapp.json")) return {ok: true, json: async () => ({packageName: "com.openalma.mentra", version: "0.1.10"})}
    if (url.endsWith("/openalma-offer.json")) return {ok: true, json: async () => ({offerId: "recover", deviceSessionId: "android-test-phone"})}
    if (url.includes("/status?")) return {ok: true, json: async () => ({active: false, starting: false})}
    return {ok: true}
  }) as unknown as typeof fetch
  const view = render(createElement(IrisUpdatePrompt))
  await waitFor(() => expect(engine.miniapps.setForeground).toHaveBeenCalled())
  expect(appRegistry.installFromJsonUrl).toHaveBeenCalledWith("http://10.77.0.1:6789/recover")
  expect(localMiniappRuntime.setSimpleStorage).not.toHaveBeenCalledWith(
    "com.openalma.mentra", "openalma:gemini-session-v1", expect.anything())
  view.unmount()
})

test("reports its own identity before Iris exists and ignores another installation's offer", async () => {
  global.fetch = jest.fn(async (url: string) => {
    if (url.includes("/integration/mentra/status?")) return {ok: true, json: async () => ({active: false, starting: false})}
    if (url.endsWith("/owner")) return {ok: true, json: async () => ({user_id: "Test User"})}
    if (url.endsWith("/miniapp.json")) return {ok: true, json: async () => ({packageName: "com.openalma.mentra", version: "0.1.10"})}
    if (url.endsWith("/openalma-offer.json")) return {ok: true, json: async () => ({offerId: "foreign", deviceSessionId: "other-installation"})}
    return {ok: true}
  }) as unknown as typeof fetch

  const view = render(createElement(IrisUpdatePrompt))
  await waitFor(() =>
    expect(global.fetch).toHaveBeenCalledWith(
      "http://10.77.0.1/integration/mentra/host/seen",
      expect.objectContaining({method: "POST"}),
    ),
  )
  expect(appRegistry.installFromJsonUrl).not.toHaveBeenCalled()
  const report = (global.fetch as jest.Mock).mock.calls.find(([url]) => url.endsWith("/host/seen"))
  expect(JSON.parse(report[1].body)).toMatchObject({
    device_session_id: "android-test-phone", default_name: "Test Model",
  })
  expect(localMiniappRuntime.setSimpleStorage).toHaveBeenCalledTimes(1)
  expect(localMiniappRuntime.setSimpleStorage).toHaveBeenCalledWith(
    "com.openalma.mentra", "openalma.host", JSON.stringify({
      host_package: "com.mentra.mentra.openalma", host_version: "3.2.0", deviceSessionId: "android-test-phone",
    }),
  )
  expect((localMiniappRuntime.setSimpleStorage as jest.Mock).mock.invocationCallOrder[0])
    .toBeLessThan((global.fetch as jest.Mock).mock.invocationCallOrder[0])
  expect(localMiniappRuntime.getSimpleStorage).not.toHaveBeenCalled()
  view.unmount()
})

test("does not claim an installer without an automatic offer", async () => {
  ;(localMiniappRuntime.getSimpleStorage as jest.Mock).mockResolvedValue(null)
  global.fetch = jest.fn(async (url: string) =>
    url.endsWith("/owner") ? {ok: true, json: async () => ({user_id: "Test User"})}
    : url.endsWith("/miniapp.json") || url.endsWith("/host/seen") ? {ok: true, status: 200} : {ok: false, status: 404},
  ) as unknown as typeof fetch

  const view = render(createElement(IrisUpdatePrompt))
  await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
    "http://10.77.0.1:6789/openalma-offer.json", expect.anything()))
  expect(showAlert).not.toHaveBeenCalled()
  expect(appRegistry.installFromJsonUrl).not.toHaveBeenCalled()
  expect(useFirstConnection.getState().error).toBeNull()
  view.unmount()
})

test.each(["network", "timeout", "body-timeout"])("host reports preserve the raw %s cause", async (failure) => {
  const cause = new Error(failure === "network" ? "Network unavailable" : "Aborted")
  let abort!: () => void
  const timeout = jest.spyOn(global, "setTimeout").mockImplementation(((callback: () => void) => {
    abort = callback
    return 1
  }) as typeof setTimeout)
  global.fetch = jest.fn(async (_url, init) => {
    if (failure === "network") throw cause
    const waitForAbort = () => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(cause))
      abort()
    })
    return failure === "body-timeout" ? {ok: true, json: waitForAbort} : waitForAbort()
  }) as unknown as typeof fetch
  try {
    await expect(reportOpenAlmaHost("http://test.example:8099")).rejects.toMatchObject({
      message: 'firstconnection:unreachable {"address":"http://test.example:8099"}',
      cause,
    })
  } finally {
    timeout.mockRestore()
  }
})

test.each(["owner", "host/seen"])("an HTTP error from %s is not a network failure", async (endpoint) => {
  global.fetch = jest.fn(async (url: string) =>
    url.endsWith(`/${endpoint}`) ? {ok: false, status: 503} : {ok: true, json: async () => ({user_id: "Test User"})},
  ) as unknown as typeof fetch
  await expect(reportOpenAlmaHost("http://test.example:8099")).rejects.toMatchObject({
    message: 'firstconnection:httpError {"status":503}',
  })
})

test("an unconfigured owner remains an explicit launcher setup error", async () => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({user_id: null})})) as unknown as typeof fetch
  await expect(reportOpenAlmaHost("http://test.example:8099")).rejects.toThrow("firstconnection:ownerNotConfigured")
  expect(global.fetch).toHaveBeenCalledTimes(1)
})

test.each(["network", "html", "null", "missing-owner", "invalid-owner", "array"])("MCP %s failure shows an editable banner and registry installation hides it even offline", async (failure) => {
  global.fetch = jest.fn(async () => {
    if (failure === "network") throw new Error("Offline")
    return {ok: true, json: async () => {
      if (failure === "html") throw new SyntaxError("Unexpected token '<'")
      return failure === "null" ? null : failure === "missing-owner" ? {} : failure === "array" ? [] : {user_id: 123}
    }}
  }) as unknown as typeof fetch
  const unsubscribe = jest.fn()
  let registryChanged!: () => void
  ;(appRegistry.subscribe as jest.Mock).mockImplementationOnce((callback) => {
    registryChanged = callback
    return unsubscribe
  })
  const view = render(
    createElement(() =>
      createElement("View", null, createElement(IrisUpdatePrompt), createElement(FirstConnectionBanner)),
    ),
  )
  await waitFor(() => expect(view.getByText("firstconnection:title")).toBeTruthy())
  expect(useFirstConnection.getState().error).toBe(failure === "network"
    ? 'firstconnection:unreachable {"address":"http://10.77.0.1"}' : "firstconnection:invalidResponse")
  expect(global.fetch).toHaveBeenCalledTimes(1)
  expect(TextField).toHaveBeenCalled()
  expect(storage.save).not.toHaveBeenCalled()
  expect(showAlert).not.toHaveBeenCalled()
  ;(appRegistry.getInstalledMiniapps as jest.Mock).mockResolvedValue([{packageName: "com.openalma.mentra"}])
  await act(async () => registryChanged())
  expect(view.queryByText("firstconnection:title")).toBeNull()
  view.unmount()
  expect(unsubscribe).toHaveBeenCalledTimes(1)
})

test("already-installed local Iris suppresses host guidance on MCP failure", async () => {
  ;(appRegistry.getInstalledMiniapps as jest.Mock).mockResolvedValue([{packageName: "com.openalma.mentra"}])
  global.fetch = jest.fn(async () => {
    throw new Error("Offline")
  }) as unknown as typeof fetch
  const view = render(
    createElement(() =>
      createElement("View", null, createElement(IrisUpdatePrompt), createElement(FirstConnectionBanner)),
    ),
  )
  await waitFor(() => expect(useFirstConnection.getState().error).not.toBeNull())
  expect(view.queryByText("firstconnection:title")).toBeNull()
  expect(showAlert).not.toHaveBeenCalled()
  view.unmount()
})

test("a stale registry read cannot resurrect guidance after an install event", async () => {
  let finishOldRead!: (apps: unknown[]) => void
  let registryChanged!: () => void
  ;(appRegistry.getInstalledMiniapps as jest.Mock).mockReturnValueOnce(
    new Promise((resolve) => {
      finishOldRead = resolve
    }),
  )
  ;(appRegistry.subscribe as jest.Mock).mockImplementationOnce((callback) => {
    registryChanged = callback
    return jest.fn()
  })
  global.fetch = jest.fn(async () => {
    throw new Error("Offline")
  }) as unknown as typeof fetch
  const view = render(
    createElement(() =>
      createElement("View", null, createElement(IrisUpdatePrompt), createElement(FirstConnectionBanner)),
    ),
  )
  await waitFor(() => expect(useFirstConnection.getState().error).not.toBeNull())
  ;(appRegistry.getInstalledMiniapps as jest.Mock).mockResolvedValue([{packageName: "com.openalma.mentra"}])
  await act(async () => registryChanged())
  await act(async () => finishOldRead([]))
  expect(useFirstConnection.getState().irisInstalled).toBe(true)
  expect(view.queryByText("firstconnection:title")).toBeNull()
  view.unmount()
})

test("the editor saves only the normalized phone address and clears guidance on success", async () => {
  ;(storage.save as jest.Mock).mockImplementation((_key, value) => {
    ;(storage.load as jest.Mock).mockReturnValue({is_ok: () => true, value})
    return {is_error: () => false}
  })
  useFirstConnection.setState({error: "Offline", irisInstalled: false})
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({user_id: "Test User"}),
  })) as unknown as typeof fetch
  const view = render(createElement(OpenAlmaAddressEditor, {probeOnMount: false}))
  await act(async () => {
    const [props] = (TextField as jest.Mock).mock.calls.at(-1)
    props.onChangeText(" https://test.example:8099/ ")
  })
  await act(async () => {
    const [props] = (TextField as jest.Mock).mock.calls.at(-1)
    props.onEndEditing()
  })
  expect(storage.save).toHaveBeenCalledTimes(1)
  expect(storage.save).toHaveBeenCalledWith("openalma.server-address", "https://test.example:8099")
  expect(useFirstConnection.getState().error).toBeNull()
  expect(localMiniappRuntime.setSimpleStorage).toHaveBeenCalledTimes(1)
  expect(localMiniappRuntime.setSimpleStorage).toHaveBeenCalledWith(
    "com.openalma.mentra",
    "openalma.host",
    expect.any(String),
  )
  view.unmount()
})

test("retained address editors resnapshot on overlay changes and unchanged blur cannot overwrite a save", async () => {
  let savedAddress = "http://alpha.example"
  ;(storage.load as jest.Mock).mockImplementation(() => ({is_ok: () => true, value: savedAddress}))
  ;(storage.save as jest.Mock).mockImplementation((_key, value) => {
    savedAddress = value
    return {is_error: () => false}
  })
  global.fetch = jest.fn(async () => {throw new Error("Offline")}) as unknown as typeof fetch
  const pair = () => createElement("View", null,
    createElement(OpenAlmaAddressEditor, {probeOnMount: false}),
    createElement(OpenAlmaAddressEditor, {probeOnMount: false}))
  const view = render(pair())
  mockForegroundPackage = "com.mentra.settings"
  view.rerender(pair())
  await act(async () => view.UNSAFE_getAllByType(TextField)[1].props.onChangeText("http://bravo.example"))
  await act(async () => view.UNSAFE_getAllByType(TextField)[1].props.onEndEditing())
  expect(savedAddress).toBe("http://bravo.example")
  mockForegroundPackage = null
  view.rerender(pair())
  expect(view.UNSAFE_getAllByType(TextField)[0].props.value).toBe("http://bravo.example")
  await act(async () => view.UNSAFE_getAllByType(TextField)[0].props.onEndEditing())
  expect(savedAddress).toBe("http://bravo.example")
  expect(storage.save).toHaveBeenCalledTimes(1)
  view.unmount()
})

test("foreground change before native end-edit preserves and saves a dirty address", async () => {
  let savedAddress = "http://alpha.example"
  ;(storage.load as jest.Mock).mockImplementation(() => ({is_ok: () => true, value: savedAddress}))
  ;(storage.save as jest.Mock).mockImplementation((_key, value) => {
    savedAddress = value
    return {is_error: () => false}
  })
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({user_id: "Test User"})})) as unknown as typeof fetch
  const editor = () => createElement(OpenAlmaAddressEditor, {probeOnMount: false})
  const view = render(editor())
  await act(async () => view.UNSAFE_getByType(TextField).props.onChangeText("http://bravo.example"))
  mockForegroundPackage = "com.mentra.settings"
  view.rerender(editor())
  expect(view.UNSAFE_getByType(TextField).props.value).toBe("http://bravo.example")
  await act(async () => view.UNSAFE_getByType(TextField).props.onEndEditing())
  expect(savedAddress).toBe("http://bravo.example")
  expect(storage.save).toHaveBeenCalledTimes(1)
  expect(global.fetch).toHaveBeenCalledWith("http://bravo.example/integration/mentra/owner", expect.anything())
  view.unmount()
})

test("an old address failure cannot restore guidance after a new address succeeds", async () => {
  let savedAddress = "http://alpha.example"
  let rejectOld!: (error: Error) => void
  ;(storage.load as jest.Mock).mockImplementation(() => ({is_ok: () => true, value: savedAddress}))
  global.fetch = jest.fn((url: string) => url.startsWith(savedAddress) && savedAddress.includes("alpha")
    ? new Promise((_resolve, reject) => {rejectOld = reject})
    : Promise.resolve({ok: true, json: async () => ({user_id: "Test User"})})) as unknown as typeof fetch
  const view = render(createElement(IrisUpdatePrompt))
  await waitFor(() => expect(rejectOld).toBeDefined())
  savedAddress = "http://bravo.example"
  await reportOpenAlmaHost(savedAddress)
  useFirstConnection.setState({error: null})
  await act(async () => rejectOld(new Error("Offline")))
  expect(useFirstConnection.getState().error).toBeNull()
  view.unmount()
})

test("resumes acknowledgement from a persisted installed offer without reinstalling", async () => {
  const deviceSessionId = "android-test-phone"
  let active = true
  ;(localMiniappRuntime.getSimpleStorage as jest.Mock).mockImplementation(async (_package, key) =>
    key === "openalma.installed-offer" ? "offer-4" : null)
  global.fetch = jest.fn(async (url: string) => {
    if (url.includes("/integration/mentra/status?")) return {ok: true, json: async () => ({active, starting: false})}
    if (url.endsWith("/owner")) return {ok: true, json: async () => ({user_id: "Test User"})}
    if (url.endsWith("/miniapp.json")) return {ok: true, json: async () => ({packageName: "com.openalma.mentra", version: "0.1.10"})}
    if (url.endsWith("/openalma-offer.json")) return {ok: true, json: async () => ({offerId: "offer-4", deviceSessionId: deviceSessionId})}
    if (url.endsWith("/integration/mentra/host/seen")) return {ok: true}
    return {ok: true}
  }) as unknown as typeof fetch

  const view = render(createElement(IrisUpdatePrompt))
  await act(async () => {await new Promise((resolve) => setTimeout(resolve, 0))})
  expect(miniappLauncher.stop).not.toHaveBeenCalled()
  expect(engine.miniapps.setForeground).not.toHaveBeenCalled()
  expect((global.fetch as jest.Mock).mock.calls.some(([url]) => url.endsWith("/__mentra_release/installed"))).toBe(false)
  active = false
  const onAppState = (AppState.addEventListener as jest.Mock).mock.calls[0][1]
  onAppState("active")
  await waitFor(() => expect(engine.miniapps.setForeground).toHaveBeenCalledWith("com.openalma.mentra"))

  expect(appRegistry.installFromJsonUrl).not.toHaveBeenCalled()
  expect(localMiniappRuntime.setSimpleStorage).toHaveBeenCalledWith(
    "com.openalma.mentra", "openalma.installed-offer", "",
  )
  view.unmount()
})
