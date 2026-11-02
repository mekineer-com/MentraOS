import {act, fireEvent, render} from "@testing-library/react-native"
import * as Linking from "expo-linking"
import {AppState} from "react-native"
import mentraAuth from "@/utils/auth/authClient"

import InitScreen from "@/app/index"
import {DeeplinkProvider} from "@/contexts/DeeplinkContext"

const mockInit = jest.fn()
const mockReplace = jest.fn()
const mockReplaceAll = jest.fn()
const mockGoHome = jest.fn()
const mockFetchMinimumClientVersion = jest.fn()
const mockResolvedEndpoints = jest.fn()
const mockPush = jest.fn()
let mockPendingRoute: string | null = null
let mockUseRealDeeplink = false
let mockAuthLoading = false
let mockSignedOut = false
let mockToken: string | undefined
let mockOnboardingDone = false
let mockPathname = "/"
const mockDeployment = {
  kind: "consumer",
  localUserId: "local-fictional-device" as string | undefined,
  manifest: {
    appUpdates: {storeUrls: {android: null, ios: null}},
    links: {supportUrl: null},
  },
}

jest.mock("expo-router", () => ({useRootNavigationState: () => ({key: "root"}), usePathname: () => mockPathname}))
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => {
    if (mockAuthLoading) return {user: null, session: null, loading: true}
    if (mockSignedOut) return {user: null, session: null, loading: false}
    const user = {id: mockDeployment.localUserId ?? "cloud-fictional-user", name: "On this device", provider: "local"}
    return {user, session: {user, token: mockToken}, loading: false}
  },
}))
jest.mock("@/contexts/DeeplinkContext", () => {
  const actual = jest.requireActual("@/contexts/DeeplinkContext")
  return {...actual, useDeeplink: () => mockUseRealDeeplink ? actual.useDeeplink() : {
    processUrl: jest.fn(), waitForInitialUrl: async () => {},
  }}
})
jest.mock("expo-linking", () => ({
  addEventListener: jest.fn(() => ({remove: jest.fn()})),
  getInitialURL: jest.fn(async () => null),
}))
jest.mock("@/contexts/SplashLoaderProvider", () => ({useSplashLoader: () => ({setSplashEnabled: jest.fn()})}))
jest.mock("@/utils/auth/authClient", () => ({__esModule: true, default: {getSession: jest.fn()}}))
jest.mock("@/utils/AlertUtils", () => ({__esModule: true, default: jest.fn()}))
jest.mock("@/contexts/ThemeContext", () => ({useAppTheme: () => ({theme: {colors: {}}})}))
jest.mock("@/services/deployment", () => ({
  isLocalConsumer: jest.requireActual("@/services/deployment/types").isLocalConsumer,
  useDeployment: () => ({activeDeployment: mockDeployment, selectionResolved: true}),
  deploymentStore: {getActive: () => mockDeployment},
}))
jest.mock("@/services/deployment/debugOverrides", () => ({
  deploymentDebugOverrides: () => ({core: "", runtime: ""}),
  saveDeploymentCloudOverrides: jest.fn(),
}))
jest.mock("@/services/openAlmaHostUpdate", () => ({isOpenAlmaHost: () => true}))
jest.mock("@/stores/navigation", () => ({
  useNavigationStore: {
    getState: () => ({
      replace: mockReplace,
      replaceAll: mockReplaceAll,
      push: mockPush,
      clearHistoryAndGoHome: mockGoHome,
      getPendingRoute: () => mockPendingRoute,
      getCurrentRoute: () => mockPathname,
      setPendingRoute: (url: string | null) => { mockPendingRoute = url },
      setAnimation: jest.fn(),
    }),
  },
}))
jest.mock("@/services/MantleManager", () => ({__esModule: true, default: {init: () => mockInit()}}))
jest.mock("@/services/cloudClient", () => ({resolvedEndpoints: () => mockResolvedEndpoints()}))
jest.mock("@/utils/cloudVersion", () => ({
  fetchMinimumClientVersion: (...args: unknown[]) => mockFetchMinimumClientVersion(...args),
}))
jest.mock("@mentra/engine", () => ({
  SETTINGS: Object.fromEntries(
    ["super_mode", "app_boot_extra_info", "cached_required_version", "onboarding_completed", "default_wearable"].map(
      (key) => [key, {key}],
    ),
  ),
  engine: {settings: {get: (key: string) => key === "onboarding_completed" && mockOnboardingDone}},
  useSetting: () => [false, jest.fn()],
  BgTimer: {setTimeout: (callback: () => void, delay: number) => setTimeout(callback, delay)},
}))
jest.mock("@/i18n", () => ({translate: (key: string) => key}))
jest.mock("@/components/brands/MentraLogoStandalone", () => ({MentraLogoStandalone: () => null}))
jest.mock("@/components/splash/SplashVideo", () => ({SplashVideo: () => null}))
jest.mock("@/components/settings/LocalModeButton", () => ({
  LocalModeButton: () => {
    const {Text} = require("react-native")
    return <Text testID="local-mode-action">Local mode action</Text>
  },
}))
jest.mock("@/components/ignite", () => {
  const {Text, View, Pressable} = require("react-native")
  return {
    Screen: View,
    Header: () => null,
    Icon: () => null,
    Text: ({text}: {text: string}) => <Text>{text}</Text>,
    Button: ({text, tx, onPress, disabled}: {text?: string; tx?: string; onPress: () => void; disabled?: boolean}) => (
      <Pressable onPress={onPress} disabled={disabled}>
        <Text>{text ?? tx}</Text>
      </Pressable>
    ),
  }
})

const originalVersion = process.env.EXPO_PUBLIC_MENTRAOS_VERSION
const originalAppState = AppState.currentState
beforeEach(() => {
  jest.clearAllMocks()
  jest.useFakeTimers()
  mockAuthLoading = false
  mockSignedOut = false
  mockToken = undefined
  mockDeployment.localUserId = "local-fictional-device"
  mockOnboardingDone = false
  mockPathname = "/"
  mockPendingRoute = null
  mockUseRealDeeplink = false
  jest.mocked(Linking.getInitialURL).mockResolvedValue(null)
  process.env.EXPO_PUBLIC_MENTRAOS_VERSION = "3.2.1"
  mockInit.mockResolvedValue(undefined)
  mockFetchMinimumClientVersion.mockResolvedValue({is_error: () => false, value: {required: "3.2.1", recommended: "3.2.1"}})
  mockResolvedEndpoints.mockReturnValue({runtime: "https://runtime.example.invalid"})
})

afterEach(() => {
  AppState.currentState = originalAppState
  jest.restoreAllMocks()
  jest.useRealTimers()
  if (originalVersion === undefined) delete process.env.EXPO_PUBLIC_MENTRAOS_VERSION
  else process.env.EXPO_PUBLIC_MENTRAOS_VERSION = originalVersion
})

it.each([false, true])("starts Mantle and follows local startup without a token (onboarded=%s)", async onboarded => {
  mockOnboardingDone = onboarded
  render(<InitScreen />)
  await act(async () => {})
  expect(mockInit).toHaveBeenCalledTimes(1)

  await act(async () => jest.advanceTimersByTime(300))

  if (onboarded) {
    expect(mockReplace).not.toHaveBeenCalled()
    expect(mockGoHome).toHaveBeenCalledWith({transition: "none"})
  } else {
    expect(mockReplace).toHaveBeenCalledWith("/onboarding/welcome", {transition: "fade"})
    expect(mockGoHome).not.toHaveBeenCalled()
  }
  expect(mockReplaceAll).not.toHaveBeenCalled()
  expect(mockFetchMinimumClientVersion).not.toHaveBeenCalled()
  expect(mockResolvedEndpoints).not.toHaveBeenCalled()
})

it.each([100, 1500, 3500])("opens a cold app link once after Mantle finishes in %s ms", async delay => {
  const url = "https://apps.mentra.glass/apps/com.fictional.reader/settings"
  mockUseRealDeeplink = true
  mockOnboardingDone = true
  jest.mocked(Linking.getInitialURL).mockResolvedValue(url)
  let finishInit!: () => void
  mockInit.mockReturnValue(new Promise<void>(resolve => { finishInit = resolve }))
  const tree = render(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
  await act(async () => {})
  expect(mockPendingRoute).toBe(url)
  await act(async () => { await jest.advanceTimersByTimeAsync(delay) })
  expect(mockPush).not.toHaveBeenCalled()
  expect(mockPendingRoute).toBe(url)
  expect(mockGoHome).not.toHaveBeenCalled()
  await act(async () => { finishInit() })
  await act(async () => { await jest.advanceTimersByTimeAsync(300) })
  expect(mockGoHome).toHaveBeenCalledWith({transition: "none"})
  mockPathname = "/home"
  tree.rerender(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
  await act(async () => { await jest.advanceTimersByTimeAsync(1000) })
  expect(mockPush).toHaveBeenCalledTimes(1)
  expect(mockPush).toHaveBeenCalledWith("/applet/settings?packageName=com.fictional.reader")
  expect(mockGoHome.mock.invocationCallOrder[0]).toBeLessThan(mockPush.mock.invocationCallOrder[0])
  expect(mockPendingRoute).toBeNull()
  await act(async () => { await jest.advanceTimersByTimeAsync(5000) })
  expect(mockGoHome).toHaveBeenCalledTimes(1)
  expect(mockPush).toHaveBeenCalledTimes(1)
})

it("does not lose an initial link when native URL discovery finishes after Mantle", async () => {
  const url = "https://apps.mentra.glass/apps/com.fictional.reader/settings"
  mockUseRealDeeplink = true
  mockOnboardingDone = true
  let discoverUrl!: (url: string) => void
  jest.mocked(Linking.getInitialURL).mockReturnValue(new Promise(resolve => { discoverUrl = resolve }))
  const tree = render(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
  await act(async () => {})
  expect(mockInit).toHaveBeenCalledTimes(1)
  await act(async () => { await jest.advanceTimersByTimeAsync(1500) })
  expect(mockGoHome).not.toHaveBeenCalled()
  await act(async () => { discoverUrl(url) })
  await act(async () => { await jest.advanceTimersByTimeAsync(300) })
  mockPathname = "/home"
  tree.rerender(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
  await act(async () => { await jest.advanceTimersByTimeAsync(5000) })
  expect(mockPush).toHaveBeenCalledTimes(1)
  expect(mockPush).toHaveBeenCalledWith("/applet/settings?packageName=com.fictional.reader")
  expect(mockPendingRoute).toBeNull()
  expect(Linking.getInitialURL).toHaveBeenCalledTimes(1)
})

it.each([false, true])("replays a protected link after onboarding reaches Home (late discovery=%s)", async late => {
  const url = "com.mentra://apps/com.fictional.reader/settings"
  mockUseRealDeeplink = true
  let discover!: (url: string) => void
  jest.mocked(Linking.getInitialURL).mockImplementation(() => late
    ? new Promise(resolve => { discover = resolve }) : Promise.resolve(url))
  const tree = render(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
  await act(async () => { await jest.advanceTimersByTimeAsync(300) })
  expect(mockReplace).toHaveBeenCalledWith("/onboarding/welcome", {transition: "fade"})
  expect(mockPush).not.toHaveBeenCalled()
  mockOnboardingDone = true
  mockPathname = "/home"
  tree.rerender(<DeeplinkProvider><></></DeeplinkProvider>)
  await act(async () => { if (late) discover(url) })
  expect(mockPush).toHaveBeenCalledWith("/applet/settings?packageName=com.fictional.reader")
  expect(mockPendingRoute).toBeNull()
  await act(async () => { await jest.advanceTimersByTimeAsync(5000) })
  expect(mockPush).toHaveBeenCalledTimes(1)
})

it("does not replay into a screen that left Home before discovery finished", async () => {
  const url = "com.mentra://apps/com.fictional.reader/settings"
  let discover!: (url: string) => void
  jest.mocked(Linking.getInitialURL).mockReturnValue(new Promise(resolve => { discover = resolve }))
  mockPathname = "/home"
  const tree = render(<DeeplinkProvider><></></DeeplinkProvider>)
  mockPathname = "/settings"
  tree.rerender(<DeeplinkProvider><></></DeeplinkProvider>)
  await act(async () => { discover(url) })
  expect(mockPush).not.toHaveBeenCalled()
  expect(mockPendingRoute).toBe(url)
  mockPathname = "/home"
  tree.rerender(<DeeplinkProvider><></></DeeplinkProvider>)
  await act(async () => {})
  expect(mockPush).toHaveBeenCalledTimes(1)
  expect(mockPendingRoute).toBeNull()
})

it.each([[true, false], [false, false], [true, true], [false, true]])(
  "does not navigate after leaving Home during auth (authenticated=%s, unmount=%s)", async (authenticated, unmount) => {
    mockDeployment.localUserId = undefined
    mockPathname = "/home"
    jest.mocked(Linking.getInitialURL).mockResolvedValue("com.mentra://apps/com.fictional.reader/settings")
    let authenticate!: (value: unknown) => void
    jest.mocked(mentraAuth.getSession).mockReturnValue(new Promise(resolve => { authenticate = resolve }) as never)
    const tree = render(<DeeplinkProvider><></></DeeplinkProvider>)
    await act(async () => {})
    expect(mentraAuth.getSession).toHaveBeenCalledTimes(1)
    if (unmount) tree.unmount()
    else {
      mockPathname = "/settings"
      tree.rerender(<DeeplinkProvider><></></DeeplinkProvider>)
    }
    await act(async () => {
      authenticate({is_error: () => false, value: authenticated ? {token: "fictional-token"} : null})
      await jest.advanceTimersByTimeAsync(1000)
    })
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
  },
)

it("cancels a delayed login redirect when the user leaves Home", async () => {
  mockDeployment.localUserId = undefined
  mockPathname = "/home"
  jest.mocked(mentraAuth.getSession).mockResolvedValue({is_error: () => false, value: null} as never)
  jest.mocked(Linking.getInitialURL).mockResolvedValue("com.mentra://apps/com.fictional.reader/settings")
  const tree = render(<DeeplinkProvider><></></DeeplinkProvider>)
  await act(async () => {})
  mockPathname = "/settings"
  tree.rerender(<DeeplinkProvider><></></DeeplinkProvider>)
  await act(async () => { await jest.advanceTimersByTimeAsync(100) })
  expect(mockReplace).not.toHaveBeenCalled()
})

it.each([false, true])("respects Home replay lifetime while waiting for the foreground (leave=%s)", async leave => {
  mockPathname = "/home"
  AppState.currentState = "background"
  let foreground!: (state: string) => void
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    foreground = listener
    return {remove: jest.fn()}
  })
  jest.mocked(Linking.getInitialURL).mockResolvedValue("com.mentra://applet/local?packageName=com.fictional.reader")
  const tree = render(<DeeplinkProvider><></></DeeplinkProvider>)
  await act(async () => {})
  expect(foreground).toBeDefined()
  if (leave) {
    mockPathname = "/settings"
    tree.rerender(<DeeplinkProvider><></></DeeplinkProvider>)
  }
  await act(async () => { foreground("active") })
  expect(mockPush).toHaveBeenCalledTimes(leave ? 0 : 1)
})

it.each(["fast", "blur", "unmount"])("does not overwrite a public link after %s startup", async mode => {
  mockUseRealDeeplink = true
  mockOnboardingDone = true
  jest.mocked(Linking.getInitialURL).mockResolvedValue("com.mentra://onboarding/welcome")
  let finishInit!: () => void
  if (mode !== "fast") mockInit.mockReturnValue(new Promise<void>(resolve => { finishInit = resolve }))
  const tree = render(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
  await act(async () => { await jest.advanceTimersByTimeAsync(300) })
  if (mode === "fast") {
    expect(mockGoHome).toHaveBeenCalledTimes(1)
    mockPathname = "/home"
    tree.rerender(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
  }
  await act(async () => { await jest.advanceTimersByTimeAsync(1000) })
  expect(mockPush).toHaveBeenCalledWith("/onboarding/welcome")
  if (mode !== "fast") {
    if (mode === "unmount") tree.unmount()
    else {
      mockPathname = "/onboarding/welcome"
      tree.rerender(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
    }
    await act(async () => { finishInit() })
  }
  await act(async () => { await jest.advanceTimersByTimeAsync(5000) })
  expect(mockGoHome).toHaveBeenCalledTimes(mode === "fast" ? 1 : 0)
  expect(mockPush).toHaveBeenCalledTimes(1)
  expect(mockPendingRoute).toBeNull()
})

it.each([false, true])("does not redirect stale cloud startup after another auth route opens (signed out=%s)", async signedOut => {
  mockDeployment.localUserId = undefined
  mockSignedOut = signedOut
  let finishVersion!: (value: unknown) => void
  mockFetchMinimumClientVersion.mockReturnValue(new Promise(resolve => { finishVersion = resolve }))
  const tree = render(<InitScreen />)
  await act(async () => {})
  expect(mockFetchMinimumClientVersion).toHaveBeenCalledTimes(1)
  mockPathname = "/auth/start"
  tree.rerender(<InitScreen />)
  await act(async () => { finishVersion({is_error: () => false, value: {required: "3.2.1", recommended: "3.2.1"}}) })
  expect(mockReplaceAll).not.toHaveBeenCalled()
  expect(mockGoHome).not.toHaveBeenCalled()
  expect(mockInit).not.toHaveBeenCalled()
})

it.each([
  ["before-version", false], ["before-version", true],
  ["during-init", false], ["during-init", true],
  ["after-init", false], ["after-init", true],
])("recovers cloud startup on Back %s (onboarded=%s)", async (backAt, onboarded) => {
  mockDeployment.localUserId = undefined
  mockToken = "fictional-token"
  mockOnboardingDone = Boolean(onboarded)
  mockUseRealDeeplink = true
  jest.mocked(mentraAuth.getSession).mockResolvedValue({is_error: () => false, value: {token: mockToken}} as never)
  jest.mocked(Linking.getInitialURL).mockResolvedValue("com.mentra://onboarding/welcome")
  let finishVersion!: (value: unknown) => void
  mockFetchMinimumClientVersion.mockReturnValueOnce(new Promise(resolve => { finishVersion = resolve }))
  let finishInit!: () => void
  if (backAt === "during-init") mockInit.mockReturnValue(new Promise<void>(resolve => { finishInit = resolve }))
  const tree = render(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
  await act(async () => { await jest.advanceTimersByTimeAsync(1000) })
  expect(mockPush).toHaveBeenCalledWith("/onboarding/welcome")
  mockPathname = "/onboarding/welcome"
  tree.rerender(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
  if (backAt !== "before-version") {
    await act(async () => { finishVersion({is_error: () => false, value: {required: "3.2.1", recommended: "3.2.1"}}) })
    expect(mockInit).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
    expect(mockReplaceAll).not.toHaveBeenCalled()
    expect(mockGoHome).not.toHaveBeenCalled()
  }
  mockPathname = "/"
  tree.rerender(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
  await act(async () => {
    if (backAt === "before-version") finishVersion({is_error: () => false, value: {required: "3.2.1", recommended: "3.2.1"}})
    if (backAt === "during-init") finishInit()
    await jest.advanceTimersByTimeAsync(300)
  })
  expect(mockFetchMinimumClientVersion).toHaveBeenCalledTimes(backAt === "after-init" ? 2 : 1)
  expect(mockInit).toHaveBeenCalledTimes(backAt === "after-init" ? 2 : 1)
  expect(mockGoHome).toHaveBeenCalledTimes(onboarded ? 1 : 0)
  expect(mockReplace).toHaveBeenCalledTimes(onboarded ? 0 : 1)
  if (!onboarded) expect(mockReplace).toHaveBeenCalledWith("/onboarding/welcome", {transition: "fade"})
  expect(mockReplaceAll).not.toHaveBeenCalled()
  expect(mockPush).toHaveBeenCalledTimes(1)
  expect(Linking.getInitialURL).toHaveBeenCalledTimes(1)
})

it.each([false, true])("recovers cloud sign-in on Back without initializing (signed out=%s)", async signedOut => {
  mockDeployment.localUserId = undefined
  mockSignedOut = signedOut
  let finishVersion!: (value: unknown) => void
  mockFetchMinimumClientVersion.mockReturnValueOnce(new Promise(resolve => { finishVersion = resolve }))
  const tree = render(<InitScreen />)
  await act(async () => {})
  mockPathname = "/onboarding/welcome"
  tree.rerender(<InitScreen />)
  await act(async () => { finishVersion({is_error: () => false, value: {required: "3.2.1", recommended: "3.2.1"}}) })
  expect(mockReplaceAll).not.toHaveBeenCalled()
  mockPathname = "/"
  tree.rerender(<InitScreen />)
  await act(async () => {})
  expect(mockReplaceAll).toHaveBeenCalledTimes(1)
  expect(mockReplaceAll).toHaveBeenCalledWith("/auth/start")
  expect(mockInit).not.toHaveBeenCalled()
  expect(mockGoHome).not.toHaveBeenCalled()
})

it("does not initialize an unmounted authenticated cloud startup after version lookup", async () => {
  mockDeployment.localUserId = undefined
  mockToken = "fictional-token"
  let finishVersion!: (value: unknown) => void
  mockFetchMinimumClientVersion.mockReturnValueOnce(new Promise(resolve => { finishVersion = resolve }))
  const tree = render(<InitScreen />)
  await act(async () => {})
  tree.unmount()
  await act(async () => {
    finishVersion({is_error: () => false, value: {required: "3.2.1", recommended: "3.2.1"}})
    await jest.advanceTimersByTimeAsync(1000)
  })
  expect(mockInit).not.toHaveBeenCalled()
  expect(mockReplace).not.toHaveBeenCalled()
  expect(mockReplaceAll).not.toHaveBeenCalled()
  expect(mockGoHome).not.toHaveBeenCalled()
})

it.each([false, true])("finishes startup without an initial URL (discovery failed=%s)", async failed => {
  mockUseRealDeeplink = true
  mockOnboardingDone = true
  const failure = new Error("Fictional native link discovery failure")
  const log = jest.spyOn(console, "error").mockImplementation(() => {})
  if (failed) jest.mocked(Linking.getInitialURL).mockRejectedValue(failure)
  render(<DeeplinkProvider><InitScreen /></DeeplinkProvider>)
  await act(async () => { await jest.advanceTimersByTimeAsync(1000) })
  expect(mockGoHome).toHaveBeenCalledTimes(1)
  expect(mockPush).not.toHaveBeenCalled()
  expect(mockPendingRoute).toBeNull()
  expect(Linking.getInitialURL).toHaveBeenCalledTimes(1)
  if (failed) expect(log).toHaveBeenCalledWith("Error discovering initial deep link:", failure)
})

it("keeps the local-mode action mounted while account restoration never finishes and has no user", async () => {
  mockAuthLoading = true
  const view = render(<InitScreen />)
  await act(async () => { jest.advanceTimersByTime(60_000) })
  view.rerender(<InitScreen />)

  expect(view.getByTestId("local-mode-action")).toBeTruthy()
  expect(mockInit).not.toHaveBeenCalled()
  expect(mockFetchMinimumClientVersion).not.toHaveBeenCalled()
  expect(mockResolvedEndpoints).not.toHaveBeenCalled()
  expect(mockReplace).not.toHaveBeenCalled()
  expect(mockReplaceAll).not.toHaveBeenCalled()
})

it("retries a failed local startup through Mantle, not the Mentra version endpoint", async () => {
  const failure = new Error("Fictional local startup failure")
  const errorLog = jest.spyOn(console, "error").mockImplementation(() => {})
  mockInit.mockRejectedValueOnce(failure)
  const screen = render(<InitScreen />)
  await act(async () => {})
  expect(mockInit).toHaveBeenCalledTimes(1)
  expect(errorLog).toHaveBeenCalledWith("Local startup failed:", failure)
  expect(screen.getByText("Unable to start the app")).toBeTruthy()
  expect(screen.getByTestId("local-mode-action")).toBeTruthy()
  expect(screen.getByText("The app could not start on this device. Try again.")).toBeTruthy()
  expect(screen.queryByText("versionCheck:connectionErrorDescription")).toBeNull()
  expect(mockReplace).not.toHaveBeenCalled()

  await act(async () => {
    fireEvent.press(screen.getByText("versionCheck:retryConnection"))
  })
  expect(mockInit).toHaveBeenCalledTimes(2)
  await act(async () => jest.advanceTimersByTime(300))

  expect(mockReplace).toHaveBeenCalledWith("/onboarding/welcome", {transition: "fade"})
  expect(mockReplaceAll).not.toHaveBeenCalled()
  expect(mockFetchMinimumClientVersion).not.toHaveBeenCalled()
  expect(mockResolvedEndpoints).not.toHaveBeenCalled()
})
