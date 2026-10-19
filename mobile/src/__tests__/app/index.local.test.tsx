import {act, fireEvent, render} from "@testing-library/react-native"

import InitScreen from "@/app/index"

const mockInit = jest.fn()
const mockReplace = jest.fn()
const mockReplaceAll = jest.fn()
const mockGoHome = jest.fn()
const mockFetchMinimumClientVersion = jest.fn()
const mockResolvedEndpoints = jest.fn()
let mockAuthLoading = false
let mockOnboardingDone = false
const mockDeployment = {
  kind: "consumer",
  localUserId: "local-fictional-device",
  manifest: {
    appUpdates: {storeUrls: {android: null, ios: null}},
    links: {supportUrl: null},
  },
}

jest.mock("expo-router", () => ({useRootNavigationState: () => ({key: "root"})}))
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => {
    if (mockAuthLoading) return {user: null, session: null, loading: true}
    const user = {id: mockDeployment.localUserId, name: "On this device", provider: "local"}
    return {user, session: {user}, loading: false}
  },
}))
jest.mock("@/contexts/DeeplinkContext", () => ({useDeeplink: () => ({processUrl: jest.fn()})}))
jest.mock("@/contexts/ThemeContext", () => ({useAppTheme: () => ({theme: {colors: {}}})}))
jest.mock("@/services/deployment", () => ({
  isLocalConsumer: jest.requireActual("@/services/deployment/types").isLocalConsumer,
  useDeployment: () => ({activeDeployment: mockDeployment, selectionResolved: true}),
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
      clearHistoryAndGoHome: mockGoHome,
      getPendingRoute: () => null,
      setPendingRoute: jest.fn(),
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
beforeEach(() => {
  jest.clearAllMocks()
  jest.useFakeTimers()
  mockAuthLoading = false
  mockOnboardingDone = false
  process.env.EXPO_PUBLIC_MENTRAOS_VERSION = "3.2.1"
  mockInit.mockResolvedValue(undefined)
  mockResolvedEndpoints.mockReturnValue({runtime: "https://runtime.example.invalid"})
})

afterEach(() => {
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
