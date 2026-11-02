import {act, render} from "@testing-library/react-native"
import * as Linking from "expo-linking"
import mentraAuth from "@/utils/auth/authClient"
import * as nativeIntent from "@/app/+native-intent"

import {DeeplinkProvider, useDeeplink} from "./DeeplinkContext"

const mockSetSplashEnabled = jest.fn()
const mockReplaceAll = jest.fn()
const mockReplace = jest.fn()
const mockPush = jest.fn()
const mockCompleteOAuthHandoff = jest.fn()
const mockWorkspaceSession = jest.fn()
const mockShowAlert = jest.fn()
let mockPendingRoute: string | null = null
let mockLocalProfile = false
let mockPathname = "/miniapps/settings/main"
let mockCurrentRoute: string | null | undefined
let mockWorkspace = false
jest.mock("expo-router", () => ({usePathname: () => mockPathname}))

jest.mock("@/services/deployment", () => ({
  deploymentStore: {getActive: () => ({kind: mockWorkspace ? "workspace" : "consumer", ...(mockLocalProfile ? {localUserId: "local-fictional"} : {})})},
  isLocalConsumer: (deployment: {localUserId?: string}) => Boolean(deployment.localUserId),
  createDeploymentAuthProvider: () => ({getSession: () => mockWorkspaceSession()}),
}))

jest.mock("expo-linking", () => ({
  addEventListener: jest.fn(() => ({remove: jest.fn()})),
  getInitialURL: jest.fn(async () => null),
}))
jest.mock("expo-web-browser", () => ({dismissBrowser: jest.fn()}))
jest.mock("@/i18n", () => ({translate: (key: string) => key}))
jest.mock("@/utils/AlertUtils", () => ({__esModule: true, default: (...args: unknown[]) => mockShowAlert(...args)}))
jest.mock("@mentra/engine", () => ({
  BgTimer: {setTimeout: (callback: () => void, delay: number) => setTimeout(callback, delay)},
}))
jest.mock("@/contexts/SplashLoaderProvider", () => ({
  useSplashLoader: () => ({setSplashEnabled: mockSetSplashEnabled}),
}))
jest.mock("@/stores/navigation", () => ({
  useNavigationStore: {
    getState: () => ({
      replaceAll: mockReplaceAll,
      replace: mockReplace,
      push: mockPush,
      setAnimation: jest.fn(),
      setPendingRoute: (url: string) => {
        mockPendingRoute = url
      },
      getPendingRoute: () => mockPendingRoute,
      getCurrentRoute: () => mockCurrentRoute === undefined ? mockPathname : mockCurrentRoute,
    }),
  },
}))
jest.mock("@/utils/auth/authClient", () => ({
  __esModule: true,
  default: {
    getSession: jest.fn(async () => ({is_error: () => false, value: {token: undefined}})),
    completeOAuthHandoff: (...args: unknown[]) => mockCompleteOAuthHandoff(...args),
  },
}))

let processUrl: ReturnType<typeof useDeeplink>["processUrl"]
let waitForInitialUrl: ReturnType<typeof useDeeplink>["waitForInitialUrl"]
function Probe() {
  processUrl = useDeeplink().processUrl
  waitForInitialUrl = useDeeplink().waitForInitialUrl
  return null
}

const callback = "com.mentra://auth/callback?code=test-handoff&state=test-state"

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  mockCompleteOAuthHandoff.mockResolvedValue({is_error: () => false})
  mockPendingRoute = null
  mockLocalProfile = false
  mockWorkspace = false
  mockPathname = "/miniapps/settings/main"
  mockCurrentRoute = undefined
  mockWorkspaceSession.mockResolvedValue(null)
  jest.mocked(Linking.getInitialURL).mockResolvedValue(null)
  ;(mentraAuth.getSession as jest.Mock).mockResolvedValue({is_error: () => false, value: {token: undefined}})
})

afterEach(() => jest.useRealTimers())

it("shares one initial URL discovery across the effect and repeated startup waits", async () => {
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => { await Promise.all([waitForInitialUrl(), waitForInitialUrl()]) })
  expect(Linking.getInitialURL).toHaveBeenCalledTimes(1)
})

it("keeps a pending credential-bearing link intact without logging it", () => {
  const {useNavigationStore} = jest.requireActual("@/stores/navigation") as typeof import("@/stores/navigation")
  const nav = useNavigationStore.getState()
  const log = jest.spyOn(console, "info").mockImplementation(() => {})
  const url = "com.mentra://auth/callback#access_token=fictional-secret&refresh_token=fictional-refresh"
  try {
    nav.setPendingRoute(url)
    expect(nav.getPendingRoute()).toBe(url)
    nav.setPendingRoute(null)
    expect(log.mock.calls).toEqual([
      ["NAV: setPendingRoute()", "set"],
      ["NAV: setPendingRoute()", "cleared"],
    ])
  } finally {
    nav.setPendingRoute(null)
    log.mockRestore()
  }
})

it.each(["com.mentra://welcome", "https://apps.mentra.glass/welcome", "com.mentra://onboarding/welcome"])(
  "opens the canonical onboarding screen for a public welcome link: %s", async url => {
    jest.mocked(Linking.getInitialURL).mockResolvedValue(url)
    render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
    await act(async () => { await jest.advanceTimersByTimeAsync(1000) })
    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith("/onboarding/welcome")
    expect(mockReplace).not.toHaveBeenCalled()
    expect(mockReplaceAll).not.toHaveBeenCalled()
    expect(mockPendingRoute).toBeNull()
  },
)

const appLinks = [
  "com.mentra://apps/com.fictional.reader",
  "com.mentra://apps/com.fictional.reader/settings",
  "https://apps.mentra.glass/apps/com.fictional.reader",
  "https://apps.mentra.glass/apps/com.fictional.reader/settings",
  "/apps/com.fictional.reader/settings",
]

it.each(appLinks)("consumes a fast startup replay exactly once: %s", async url => {
  mockLocalProfile = true
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  let startup!: Promise<void>
  await act(async () => {
    startup = processUrl(url, true)
    await processUrl(url)
  })
  expect(mockPendingRoute).toBe(url)
  expect(mockPush).not.toHaveBeenCalled()
  await act(async () => {
    await processUrl(url, false, true)
    await jest.advanceTimersByTimeAsync(1000)
    await startup
    await processUrl(url)
  })
  expect(mockPush).toHaveBeenCalledTimes(1)
  expect(mockPush).toHaveBeenCalledWith("/applet/settings?packageName=com.fictional.reader")
  expect(mockPendingRoute).toBeNull()
  await act(async () => {
    await jest.advanceTimersByTimeAsync(3000)
    await processUrl(url)
  })
  expect(mockPush).toHaveBeenCalledTimes(2)
})

it.each([appLinks[3], appLinks[4]])("defers app info and claims concurrent sign-in replays: %s", async url => {
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => { await processUrl(url) })
  expect(mockPendingRoute).toBe(url)
  expect(mockPush).not.toHaveBeenCalled()
  await act(async () => { await jest.advanceTimersByTimeAsync(100) })
  expect(mockReplace).toHaveBeenCalledWith("/auth/start")
  const pending = mockPendingRoute!

  let authenticate!: (value: unknown) => void
  ;(mentraAuth.getSession as jest.Mock).mockReturnValue(new Promise(resolve => { authenticate = resolve }))
  let replay!: Promise<void>
  await act(async () => {
    replay = processUrl(pending, false, true)
    await jest.advanceTimersByTimeAsync(3500)
    await processUrl(pending, false, true)
    await processUrl(url)
    authenticate({is_error: () => false, value: {token: "fictional-token"}})
    await replay
  })
  expect(mentraAuth.getSession).toHaveBeenCalledTimes(2)
  expect(mockPush).toHaveBeenCalledTimes(1)
  expect(mockPush).toHaveBeenCalledWith("/applet/settings?packageName=com.fictional.reader")
  expect(mockPendingRoute).toBeNull()
})

it("clears a nonprotected cold-start callback after handling it without an InitScreen replay", async () => {
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  let startup!: Promise<void>
  await act(async () => { startup = processUrl(callback, true) })
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000)
    await startup
  })
  expect(mockCompleteOAuthHandoff).toHaveBeenCalledTimes(1)
  expect(mockPendingRoute).toBeNull()
})

it.each(["com.mentra://unsupported-feature", "com.mentra://home", callback, ...appLinks])(
  "lets only DeeplinkProvider handle the native event %s", async url => {
    const {subscribe} = jest.requireActual("expo-router/build/link/linking")
    const listeners: Array<(event: {url: string}) => unknown> = []
    jest.mocked(Linking.addEventListener).mockImplementation((_event, listener) => {
      listeners.push(listener)
      return {remove: jest.fn()}
    })
    const routerNavigate = jest.fn()
    const unsubscribe = subscribe(nativeIntent)(routerNavigate)
    mockLocalProfile = url !== callback
    render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
    await act(async () => {
      await Promise.all(listeners.map(listener => listener({url})))
      await jest.runAllTimersAsync()
    })
    expect(routerNavigate).not.toHaveBeenCalled()
    if (url.includes("unsupported-feature")) {
      expect(mockShowAlert).toHaveBeenCalledTimes(1)
      expect(mockReplaceAll).not.toHaveBeenCalled()
      expect(mentraAuth.getSession).not.toHaveBeenCalled()
    } else if (url.includes("/apps/")) {
      expect(mockPush).toHaveBeenCalledTimes(1)
      expect(mockPush).toHaveBeenCalledWith("/applet/settings?packageName=com.fictional.reader")
    } else if (url.endsWith("home")) {
      expect(mockReplaceAll).toHaveBeenCalledWith("/home")
    } else {
      expect(mockCompleteOAuthHandoff).toHaveBeenCalledTimes(1)
      expect(mockReplaceAll).toHaveBeenCalledWith("/")
    }
    unsubscribe()
    jest.mocked(Linking.addEventListener).mockImplementation(() => ({remove: jest.fn()}))
  },
)

it.each(["com.mentra://unsupported-feature", "com.mentra://home", callback])(
  "starts Router at the normal boot route for native URL %s", async url => {
    const {getLinkingConfig} = jest.requireActual("expo-router/build/getLinkingConfig")
    const context = Object.assign(() => nativeIntent, {keys: () => ["./+native-intent.ts"]})
    const config = getLinkingConfig(
      {type: "layout", route: "", children: [], dynamic: null, contextKey: "./_layout.tsx", loadRoute: () => ({})},
      context,
      jest.fn(),
      {serverUrl: url, skipGenerated: true},
    )
    expect(await config.getInitialURL()).toBe("/")
    expect(mockCompleteOAuthHandoff).not.toHaveBeenCalled()
  },
)

it.each(["local", "signed-in", "signed-out"])("leaves %s users in place for an unknown link", async mode => {
  mockLocalProfile = mode === "local"
  ;(mentraAuth.getSession as jest.Mock).mockResolvedValue({
    is_error: () => false, value: {token: mode === "signed-in" ? "fictional-token" : undefined},
  })
  mockPendingRoute = "com.mentra://settings"
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => {
    await processUrl("com.mentra://unsupported-feature")
    await jest.runAllTimersAsync()
  })
  expect(mockShowAlert).toHaveBeenCalledWith("common:notAvailable", "common:unsupportedLink", [{text: "common:ok"}])
  expect(mockPendingRoute).toBe("com.mentra://settings")
  expect(mentraAuth.getSession).not.toHaveBeenCalled()
  expect(mockReplaceAll).not.toHaveBeenCalled()
  expect(mockReplace).not.toHaveBeenCalled()
  expect(mockPush).not.toHaveBeenCalled()
})

it.each(["com.mentra://unsupported-feature", "/unsupported-feature", "not a URL"])(
  "does not queue an unsupported initial link (%s)", async url => {
    mockLocalProfile = true
    jest.mocked(Linking.getInitialURL).mockResolvedValue(url)
    render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
    await act(async () => { await Promise.resolve() })
    await act(async () => { await jest.runAllTimersAsync() })
    expect(mockPendingRoute).toBeNull()
    expect(mockShowAlert).toHaveBeenCalledTimes(1)
    expect(mentraAuth.getSession).not.toHaveBeenCalled()
    expect(mockReplaceAll).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
    expect(mockPush).not.toHaveBeenCalled()
    await act(async () => { await processUrl(url) })
    expect(mockShowAlert).toHaveBeenCalledTimes(1)
  },
)

it.each([
  ["com.mentra://settings", "/miniapps/settings/main"],
  ["com.mentra://miniapps/settings/theme", "/miniapps/settings/appearance"],
  ["com.mentra://miniapps/settings/unknown", "/miniapps/settings/main"],
  ["com.mentra://miniapps/settings/developer", "/miniapps/settings/main"],
  ["com.mentra://miniapps/settings/stress-test?autorun=1&url=https%3A%2F%2Fexample.invalid", "/miniapps/settings/stress-test"],
  ["com.mentra://pairing/wifi-setup", "/wifi/scan"],
])("opens a current destination for %s", async (url, destination) => {
  mockLocalProfile = true
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => { await processUrl(url) })
  expect(mockPush).toHaveBeenCalledWith(destination)
})

it.each(["/glasses", "/pairing", "/pairing/guide", "/pairing/bluetooth", "/pairing/prep", "/mirror/gallery", "/mirror/video/fictional", "/search?q=fictional"])(
  "rejects a removed destination without navigating: %s", async path => {
    mockLocalProfile = true
    render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
    await act(async () => { await processUrl(`com.mentra://${path.slice(1)}`) })
    expect(mockShowAlert).toHaveBeenCalledWith("common:notAvailable", "common:unsupportedLink", [{text: "common:ok"}])
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
    expect(mockPendingRoute).toBeNull()
  },
)

it.each([null, "/", "/onboarding/welcome", "/onboarding/os", "/pairing/prep", "/pairing/success"])(
  "holds warm protected links until setup reaches Home from %s", async current => {
    mockLocalProfile = true
    mockPathname = current ?? "/"
    mockCurrentRoute = current
    const url = appLinks[0]
    const tree = render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
    await act(async () => { await processUrl(url) })
    expect(mockPendingRoute).toBe(url)
    expect(mockPush).not.toHaveBeenCalled()
    mockPathname = "/home"
    mockCurrentRoute = undefined
    tree.rerender(<DeeplinkProvider><Probe /></DeeplinkProvider>)
    await act(async () => {})
    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith("/applet/settings?packageName=com.fictional.reader")
    expect(mockPendingRoute).toBeNull()
  },
)

it("does not replay at transient Home while the pairing flow has already pushed its next setup screen", async () => {
  mockLocalProfile = true
  mockPathname = "/home"
  mockCurrentRoute = "/onboarding/os"
  mockPendingRoute = appLinks[0]
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => {})
  expect(mockPendingRoute).toBe(appLinks[0])
  expect(mockPush).not.toHaveBeenCalled()
})

it.each([false, true])("uses workspace authentication rather than the consumer account (signed in=%s)", async signedIn => {
  mockWorkspace = true
  mockWorkspaceSession.mockResolvedValue(signedIn ? {accessToken: "fictional-workspace-token"} : null)
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => {
    await processUrl(appLinks[0])
    await jest.advanceTimersByTimeAsync(100)
  })
  expect(mentraAuth.getSession).not.toHaveBeenCalled()
  expect(mockWorkspaceSession).toHaveBeenCalledTimes(1)
  if (signedIn) {
    expect(mockPush).toHaveBeenCalledWith("/applet/settings?packageName=com.fictional.reader")
    expect(mockReplace).not.toHaveBeenCalled()
  } else {
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockReplace).toHaveBeenCalledWith("/auth/workspace-signin")
    expect(mockPendingRoute).toBe(appLinks[0])
  }
})

it.each([false, true])("never adopts reset-link tokens (cold start=%s)", async initial => {
  ;(mentraAuth.getSession as jest.Mock).mockResolvedValue({is_error: () => false, value: {token: "fictional-owner-token"}})
  const url = "com.mentra://auth/reset-password#access_token=other-access&refresh_token=other-refresh&type=recovery"
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => {
    const processing = processUrl(url, initial)
    await jest.advanceTimersByTimeAsync(1000)
    await processing
  })
  expect(mockReplace).toHaveBeenCalledWith("/auth/start?authError=invalid_reset_link")
})

it.each(["callback", "reset-password"])("keeps %s error text within its query parameter", async route => {
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => {
    await processUrl(`com.mentra://auth/${route}#error_code=expired%26extra%3Dvalue`)
  })
  expect(mockReplace).toHaveBeenCalledWith("/auth/start?authError=expired%26extra%3Dvalue")
})

it.each(["com.fictional.reader&appName=Other", "com.fictional.reader%26appName%3DOther"])("keeps link-supplied app identifiers within their query parameter: %s", async packageName => {
  mockLocalProfile = true
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => { await processUrl(`com.mentra://apps/${packageName}`) })
  expect(mockPush).toHaveBeenCalledWith("/applet/settings?packageName=com.fictional.reader%26appName%3DOther")
})

it("decodes escaped package-name characters exactly once", async () => {
  mockLocalProfile = true
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => { await processUrl("com.mentra://apps/com%2Efictional%2Ereader") })
  expect(mockPush).toHaveBeenCalledWith("/applet/settings?packageName=com.fictional.reader")
})

it("does not restore an account or exchange auth links for a local profile", async () => {
  mockLocalProfile = true
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => {
    await processUrl(callback)
    await processUrl("com.mentra://auth/start")
    await processUrl("com.mentra://miniapps/settings/profile")
    await processUrl("com.mentra://miniapps/settings/change-password")
  })
  expect(mentraAuth.getSession).not.toHaveBeenCalled()
  expect(mockCompleteOAuthHandoff).not.toHaveBeenCalled()
  expect(mockReplaceAll).not.toHaveBeenCalled()
  expect(mockPush).not.toHaveBeenCalled()
})

it.each(["profil%65", "change%2Dpassword", "data%2Dexport", "theme?section=profile"])(
  "blocks the decoded account section for a local profile: %s", async section => {
    mockLocalProfile = true
    render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
    await act(async () => { await processUrl(`com.mentra://miniapps/settings/${section}`) })
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
    expect(mentraAuth.getSession).not.toHaveBeenCalled()
  },
)

it("admits local home and supported pairing links without asking Mentra for a session", async () => {
  mockLocalProfile = true
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => {
    await processUrl("com.mentra://home")
    await processUrl("com.mentra://pairing/select-glasses")
  })
  expect(mockReplaceAll).toHaveBeenCalledWith("/home")
  expect(mockPush).toHaveBeenCalledWith("/pairing/select-glasses-model")
  expect(mentraAuth.getSession).not.toHaveBeenCalled()
})

it.each(["", "#", "#_=_"])("completes a warm OAuth callback with suffix %j without a timer", async (suffix) => {
  render(
    <DeeplinkProvider>
      <Probe />
    </DeeplinkProvider>,
  )

  await act(async () => {
    await processUrl(callback + suffix)
  })

  expect(mockCompleteOAuthHandoff).toHaveBeenCalledWith({code: "test-handoff", state: "test-state"})
  expect(mockReplaceAll).toHaveBeenCalledWith("/")
  expect(mockSetSplashEnabled).toHaveBeenLastCalledWith(false)
})

it("does not exchange the same native/session callback twice across a provider render", async () => {
  const tree = render(
    <DeeplinkProvider>
      <Probe />
    </DeeplinkProvider>,
  )
  await act(async () => {
    await processUrl(callback)
  })
  tree.rerender(
    <DeeplinkProvider>
      <Probe />
    </DeeplinkProvider>,
  )
  await act(async () => {
    await processUrl(callback)
  })

  expect(mockCompleteOAuthHandoff).toHaveBeenCalledTimes(1)
})

it("clears the splash when an asynchronous callback handler throws", async () => {
  mockCompleteOAuthHandoff.mockRejectedValue(new Error("unexpected completion failure"))
  render(
    <DeeplinkProvider>
      <Probe />
    </DeeplinkProvider>,
  )
  await act(async () => {
    await processUrl(callback)
  })

  expect(mockCompleteOAuthHandoff).toHaveBeenCalledTimes(1)
  expect(mockSetSplashEnabled).toHaveBeenLastCalledWith(false)
  await act(async () => {
    await jest.advanceTimersByTimeAsync(3000)
    await processUrl(callback)
  })
  expect(mockCompleteOAuthHandoff).toHaveBeenCalledTimes(2)
})

it("removes its native URL subscription on unmount", () => {
  const tree = render(
    <DeeplinkProvider>
      <Probe />
    </DeeplinkProvider>,
  )
  const subscription = jest.mocked(Linking.addEventListener).mock.results[0].value
  tree.unmount()
  expect(subscription.remove).toHaveBeenCalledTimes(1)
})

it.each([false, true])("requires normal sign-in after email verification (cold start=%s)", async initial => {
  const url = "com.mentra://auth/callback#access_token=signup-token&refresh_token=provider-refresh&type=signup"
  if (initial) jest.mocked(Linking.getInitialURL).mockResolvedValue(url)
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => {
    if (!initial) await processUrl(url)
    await jest.runAllTimersAsync()
    await processUrl(url)
  })
  expect(mockReplace).toHaveBeenCalledTimes(1)
  expect(mockReplace).toHaveBeenCalledWith("/auth/start")
  expect(mockReplaceAll).not.toHaveBeenCalled()
  expect(mockSetSplashEnabled).toHaveBeenLastCalledWith(false)
})

it("does not exchange an expired confirmation link", async () => {
  render(
    <DeeplinkProvider>
      <Probe />
    </DeeplinkProvider>,
  )
  await act(async () => {
    await processUrl("com.mentra://auth/callback#error=access_denied&error_code=otp_expired&type=signup")
  })
  expect(mockReplace).toHaveBeenCalledWith("/auth/start?authError=otp_expired")
})
