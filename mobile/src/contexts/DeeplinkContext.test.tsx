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
const mockCompleteSignupVerification = jest.fn()
const mockShowAlert = jest.fn()
let mockPendingRoute: string | null = null
let mockLocalProfile = false

jest.mock("@/services/deployment", () => ({
  deploymentStore: {getActive: () => ({kind: "consumer", ...(mockLocalProfile ? {localUserId: "local-fictional"} : {})})},
  isLocalConsumer: (deployment: {localUserId?: string}) => Boolean(deployment.localUserId),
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
    }),
  },
}))
jest.mock("@/utils/auth/authClient", () => ({
  __esModule: true,
  default: {
    getSession: jest.fn(async () => ({is_error: () => false, value: {token: undefined}})),
    completeOAuthHandoff: (...args: unknown[]) => mockCompleteOAuthHandoff(...args),
    completeSignupVerification: (...args: unknown[]) => mockCompleteSignupVerification(...args),
  },
}))

let processUrl: ReturnType<typeof useDeeplink>["processUrl"]
function Probe() {
  processUrl = useDeeplink().processUrl
  return null
}

const callback = "com.mentra://auth/callback?code=test-handoff&state=test-state"

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  mockCompleteOAuthHandoff.mockResolvedValue({is_error: () => false})
  mockCompleteSignupVerification.mockResolvedValue({is_error: () => false})
  mockPendingRoute = null
  mockLocalProfile = false
  jest.mocked(Linking.getInitialURL).mockResolvedValue(null)
  ;(mentraAuth.getSession as jest.Mock).mockResolvedValue({is_error: () => false, value: {token: undefined}})
})

afterEach(() => jest.useRealTimers())

it.each(["com.mentra://unsupported-feature", "com.mentra://home", callback])(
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

it("admits local home and pairing links without asking Mentra for a session", async () => {
  mockLocalProfile = true
  render(<DeeplinkProvider><Probe /></DeeplinkProvider>)
  await act(async () => {
    await processUrl("com.mentra://home")
    await processUrl("com.mentra://pairing/guide")
  })
  expect(mockReplaceAll).toHaveBeenCalledWith("/home")
  expect(mockPush).toHaveBeenCalledWith("/pairing/guide")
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

const signupCallback = "com.mentra://auth/callback#access_token=signup-token&refresh_token=provider-refresh&type=signup"

it("waits for signup sign-in before navigating and ignores duplicate callbacks", async () => {
  let finish!: (result: {is_error: () => boolean}) => void
  mockCompleteSignupVerification.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  render(
    <DeeplinkProvider>
      <Probe />
    </DeeplinkProvider>,
  )
  let processing!: Promise<void>
  await act(async () => {
    processing = processUrl(signupCallback)
  })
  expect(mockCompleteSignupVerification).toHaveBeenCalledWith("signup-token")
  expect(mockReplaceAll).not.toHaveBeenCalled()
  await act(async () => {
    finish({is_error: () => false})
    await processing
    await processUrl(signupCallback)
  })
  expect(mockCompleteSignupVerification).toHaveBeenCalledTimes(1)
  expect(mockReplaceAll).toHaveBeenCalledWith("/")
  expect(mockSetSplashEnabled).toHaveBeenLastCalledWith(false)
})

it("completes a signup link that launches the app", async () => {
  jest.mocked(Linking.getInitialURL).mockResolvedValue(signupCallback)
  render(
    <DeeplinkProvider>
      <Probe />
    </DeeplinkProvider>,
  )
  await act(async () => {
    await Promise.resolve()
  })
  await act(async () => {
    await jest.runAllTimersAsync()
  })
  expect(mockCompleteSignupVerification).toHaveBeenCalledWith("signup-token")
  expect(mockReplaceAll).toHaveBeenCalledWith("/")
})

it("shows a login error when signup exchange fails", async () => {
  mockCompleteSignupVerification.mockResolvedValue({is_error: () => true, error: new Error("expired")})
  render(
    <DeeplinkProvider>
      <Probe />
    </DeeplinkProvider>,
  )
  await act(async () => {
    await processUrl(signupCallback)
  })
  expect(mockReplace).toHaveBeenCalledWith("/auth/start?authError=invalid_grant")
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
  expect(mockCompleteSignupVerification).not.toHaveBeenCalled()
  expect(mockReplace).toHaveBeenCalledWith("/auth/start?authError=otp_expired")
})
