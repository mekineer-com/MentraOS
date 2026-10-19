import {act, render} from "@testing-library/react-native"

import {AuthProvider, useAuth} from "./AuthContext"

const mockGetSession = jest.fn()
const mockOnAuthStateChange = jest.fn()
const mockEnsureDevModeForUser = jest.fn()
const mockSetAuthEmail = jest.fn()
const mockSetSentryUser = jest.fn()
const mockLoad = jest.fn()
const mockCreateDeploymentAuthProvider = jest.fn()
const mockConsumerUnsubscribe = jest.fn()
const mockWorkspaceUnsubscribe = jest.fn()
const mockWorkspaceAuth = {
  getSession: jest.fn(),
  onStateChange: jest.fn(() => mockWorkspaceUnsubscribe),
}
const mockStore = {
  isLocalModePending: jest.fn(() => false),
  isSelectingWorkspace: jest.fn(() => false),
  restoreConsumerSessionSelection: jest.fn(),
}
let mockDeployment = {
  kind: "consumer",
  localUserId: undefined as string | undefined,
  manifest: {telemetry: true},
}

jest.mock("@sentry/react-native", () => ({
  setUser: (...args: unknown[]) => mockSetSentryUser(...args),
}))
jest.mock("@mentra/engine", () => ({
  SETTINGS: {auth_email: {key: "auth_email"}},
  useSetting: () => [undefined, mockSetAuthEmail],
}))
jest.mock("@/services/deployment", () => ({
  isLocalConsumer: jest.requireActual("@/services/deployment/types").isLocalConsumer,
  useDeployment: () => ({activeDeployment: mockDeployment, selectionResolved: true, store: mockStore}),
  createDeploymentAuthProvider: (...args: unknown[]) => mockCreateDeploymentAuthProvider(...args),
}))
jest.mock("@/services/deployment/debugOverrides", () => ({clearDeploymentDebugOverrides: jest.fn()}))
jest.mock("@/utils/LogoutUtils", () => ({LogoutUtils: {}}))
jest.mock("@/utils/storage", () => ({storage: {load: (...args: unknown[]) => mockLoad(...args)}}))
jest.mock("@/utils/auth/authClient", () => ({
  __esModule: true,
  default: {
    getSession: (...args: unknown[]) => mockGetSession(...args),
    onAuthStateChange: (...args: unknown[]) => mockOnAuthStateChange(...args),
  },
}))
jest.mock("@/utils/dev/devModeAllowlist", () => ({
  ensureDevModeForUser: (...args: unknown[]) => mockEnsureDevModeForUser(...args),
}))

let auth: ReturnType<typeof useAuth>
function Probe() {
  auth = useAuth()
  return null
}

async function mountProvider() {
  const tree = render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  )
  await act(async () => {})
  return tree
}

beforeEach(() => {
  jest.clearAllMocks()
  mockStore.isLocalModePending.mockReturnValue(false)
  mockDeployment = {kind: "consumer", localUserId: undefined, manifest: {telemetry: true}}
  mockCreateDeploymentAuthProvider.mockReturnValue(mockWorkspaceAuth)
  mockGetSession.mockResolvedValue({is_error: () => false, value: null})
  mockOnAuthStateChange.mockResolvedValue({
    is_error: () => false,
    value: {unsubscribe: mockConsumerUnsubscribe},
  })
})

it("resolves a selected local consumer without restoring or subscribing to an account", async () => {
  mockDeployment.localUserId = "local-fictional-device"
  mockDeployment.manifest.telemetry = false

  const tree = await mountProvider()

  expect(auth.loading).toBe(false)
  expect(auth.user).toEqual({id: "local-fictional-device", name: "On this device", provider: "local"})
  expect(auth.session).toEqual({user: auth.user})
  expect(auth.session).not.toHaveProperty("token")
  const localUser = auth.user
  const localSession = auth.session
  await act(async () => {
    await expect(auth.logout()).rejects.toThrow("No Mentra account is connected to this local profile")
  })
  expect(auth.user).toBe(localUser)
  expect(auth.session).toBe(localSession)
  expect(mockGetSession).not.toHaveBeenCalled()
  expect(mockOnAuthStateChange).not.toHaveBeenCalled()
  expect(mockEnsureDevModeForUser).not.toHaveBeenCalled()
  expect(mockCreateDeploymentAuthProvider).not.toHaveBeenCalled()
  expect(mockLoad).not.toHaveBeenCalled()
  expect(mockStore.restoreConsumerSessionSelection).not.toHaveBeenCalled()
  expect(mockSetAuthEmail).not.toHaveBeenCalled()
  expect(mockSetSentryUser).toHaveBeenLastCalledWith(null)
  tree.unmount()
})

it("retains real account restoration and subscription for an existing consumer", async () => {
  const session = {
    token: "fictional-account-token",
    user: {id: "fictional-account", name: "Test User", email: "test@example.invalid", provider: "google"},
  }
  mockGetSession.mockResolvedValue({is_error: () => false, value: session})

  const tree = await mountProvider()

  expect(auth.loading).toBe(false)
  expect(auth.session).toEqual(session)
  expect(auth.user).toEqual(session.user)
  expect(mockGetSession).toHaveBeenCalledTimes(1)
  expect(mockOnAuthStateChange).toHaveBeenCalledTimes(1)
  expect(mockEnsureDevModeForUser).toHaveBeenCalledWith(session.user.email)
  expect(mockSetAuthEmail).toHaveBeenCalledWith(session.user.email)
  expect(mockCreateDeploymentAuthProvider).not.toHaveBeenCalled()
  tree.unmount()
  expect(mockConsumerUnsubscribe).toHaveBeenCalledTimes(1)
})

it("retains workspace identity and credentials without using the consumer account provider", async () => {
  mockDeployment.kind = "workspace"
  // A local marker must not turn a workspace into a local consumer.
  mockDeployment.localUserId = "local-fictional-device"
  mockWorkspaceAuth.getSession.mockResolvedValue({
    accessToken: "fictional-workspace-token",
    identity: {
      deploymentId: "fictional-workspace",
      issuer: "https://identity.example.invalid",
      subject: "fictional-subject",
      email: "workspace@example.invalid",
      displayName: "Workspace User",
    },
  })

  const tree = await mountProvider()

  expect(auth.loading).toBe(false)
  expect(auth.session?.token).toBe("fictional-workspace-token")
  expect(auth.user).toEqual({
    id: "workspace:fictional-workspace:https%3A%2F%2Fidentity.example.invalid:fictional-subject",
    email: "workspace@example.invalid",
    name: "Workspace User",
    provider: "microsoft-entra",
  })
  expect(mockCreateDeploymentAuthProvider).toHaveBeenCalledWith(mockDeployment)
  expect(mockWorkspaceAuth.getSession).toHaveBeenCalledTimes(1)
  expect(mockWorkspaceAuth.onStateChange).toHaveBeenCalledTimes(1)
  expect(mockGetSession).not.toHaveBeenCalled()
  expect(mockOnAuthStateChange).not.toHaveBeenCalled()
  expect(mockEnsureDevModeForUser).not.toHaveBeenCalled()
  tree.unmount()
  expect(mockWorkspaceUnsubscribe).toHaveBeenCalledTimes(1)
})

it("keeps the current account session intact when logout is blocked by a queued local switch", async () => {
  const session = {token: "fictional-account-token", user: {id: "fictional-account", name: "Test User"}}
  mockGetSession.mockResolvedValue({is_error: () => false, value: session})
  const tree = await mountProvider()
  mockStore.isLocalModePending.mockReturnValue(true)
  await act(async () => {
    await expect(auth.logout()).rejects.toThrow("Local mode is saved")
  })
  expect(auth.session).toBe(session)
  expect(auth.user).toBe(session.user)
  tree.unmount()
})
