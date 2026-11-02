import * as Application from "expo-application"
import {OPENALMA_ADDRESS_KEY, OPENALMA_HOST_PACKAGE} from "@/effects/irisUpdateOffer"
import {LogoutUtils} from "./LogoutUtils"
import {storage} from "@/utils/storage"
import {Platform} from "react-native"
import {engine} from "@mentra/engine"
import {deploymentStore} from "@/services/deployment/store"
import {cloudClient} from "@/services/cloudClient"

let mockDirectories: Record<string, string[]> = {}
let mockDeleteError: Error | undefined
jest.mock("expo-file-system", () => ({
  Paths: {document: "file:///disposable/"},
  Directory: jest.fn((_root: unknown, name: string) => ({
    get exists() { return name in mockDirectories },
    list: () => mockDirectories[name] ?? [],
    delete: () => {
      if (mockDeleteError) throw mockDeleteError
      delete mockDirectories[name]
    },
  })),
}))

jest.mock("expo-application", () => ({applicationId: "com.mentra.mentra.openalma"}))
jest.mock("@mentra/cloud-client", () => ({SessionRevocationError: class extends Error {}}))
jest.mock("@mentra/engine", () => ({
  SETTINGS: Object.fromEntries(
    ["cloud_core_url", "cloud_runtime_url", "cloud_url_deployment", "ota_version_url", "cached_required_version"].map(
      (key) => [key, {key}],
    ),
  ),
  engine: {
    glasses: {disconnect: jest.fn(async () => {}), forget: jest.fn(async () => {})},
    settings: {resetAllLocal: jest.fn(), get: jest.fn()},
    stop: jest.fn(async () => {}),
  },
}))
jest.mock("@/utils/GlobalEventEmitter", () => ({__esModule: true, default: {emit: jest.fn()}}))
jest.mock("@/services/MantleManager", () => ({__esModule: true, default: {cleanup: jest.fn(async () => {})}}))
jest.mock("@/services/cloudClient", () => ({cloudClient: {clearAuthSession: jest.fn(async () => {})}}))
jest.mock("@/utils/auth/authClient", () => ({
  __esModule: true,
  default: {signOut: jest.fn(async () => ({is_error: () => false}))},
}))
jest.mock("@/utils/settleFrame", () => ({settleFrame: jest.fn(async () => {})}))

beforeEach(() => {
  storage.clearAll()
  mockDirectories = {mentra_blobs: ["committed-photo.jpg"], lmas: ["installed-app/index.js"]}
  mockDeleteError = undefined
  jest.spyOn(console, "log").mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

it.each([false, true])("keeps only the fork address through logout (skipAuthSignOut=%s)", async (skipAuthSignOut) => {
  Object.assign(Application, {applicationId: OPENALMA_HOST_PACKAGE})
  storage.save(OPENALMA_ADDRESS_KEY, "http://192.0.2.10:8099")
  for (const key of [
    "mentra.account.accessToken",
    "mentra.account.refreshToken",
    "openalma.installed-offer",
    "openalma.connection-profile",
    "openalma:gemini-session-v1",
    "chosen-soul",
    "camera-enabled",
  ]) {
    storage.save(key, "disposable-test-value")
  }
  await LogoutUtils.performCompleteLogout({skipAuthSignOut})
  expect(storage.load<string>(OPENALMA_ADDRESS_KEY).value).toBe("http://192.0.2.10:8099")
  expect(storage.getAllKeys()).toEqual([OPENALMA_ADDRESS_KEY])
  expect(await LogoutUtils.verifyLogoutSuccess()).toBe(true)
  expect(mockDirectories).toEqual({lmas: ["installed-app/index.js"]})
})

it("reports failed file deletion without discarding the file metadata", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {})
  storage.save("mentraos_blobmeta_fictional_com.example.app_image", {fileName: "committed-photo.jpg"})
  mockDeleteError = new Error("Fictional file deletion failure")
  await expect(LogoutUtils.performCompleteLogout()).rejects.toThrow("Fictional file deletion failure")
  expect(storage.load("mentraos_blobmeta_fictional_com.example.app_image").is_ok()).toBe(true)
  expect(mockDirectories.mentra_blobs).toEqual(["committed-photo.jpg"])
  deploymentStore.beginAccountReset()
  deploymentStore.endAccountReset()
})

it.each([OPENALMA_HOST_PACKAGE, "com.mentra.mentra"])(
  "does not seed an absent address for %s",
  async (applicationId) => {
    Object.assign(Application, {applicationId})
    await LogoutUtils.performCompleteLogout()
    expect(storage.getAllKeys()).toEqual([])
  },
)

it("still clears an address in Stock Mentra", async () => {
  Object.assign(Application, {applicationId: "com.mentra.mentra"})
  storage.save(OPENALMA_ADDRESS_KEY, "http://192.0.2.10")
  await LogoutUtils.performCompleteLogout()
  expect(storage.getAllKeys()).toEqual([])
})

it("cannot schedule local mode beneath an already-running destructive logout", async () => {
  Object.assign(Application, {applicationId: OPENALMA_HOST_PACKAGE})
  jest.replaceProperty(Platform, "OS", "android")
  storage.save("mentra.localMiniapp.userId", "fictional-current-account")
  let finish!: () => void
  jest.spyOn(cloudClient, "clearAuthSession").mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const logout = LogoutUtils.performCompleteLogout()
  expect(() => deploymentStore.requestLocalMode()).toThrow("Sign-out is still finishing")
  expect(deploymentStore.isLocalModePending()).toBe(false)
  finish()
  await logout
  // The finally path released admission even though logout cleared its storage.
  storage.save("mentra.localMiniapp.userId", "fictional-current-account")
  expect(() => deploymentStore.requestLocalMode()).not.toThrow()
})

it("rejects destructive logout after scheduling without clearing data or calling servers", async () => {
  Object.assign(Application, {applicationId: OPENALMA_HOST_PACKAGE})
  jest.replaceProperty(Platform, "OS", "android")
  storage.save("mentra.localMiniapp.userId", "fictional-current-account")
  storage.save("device_address", "fictional-glasses")
  storage.save("mentraos_localstorage_fictional-current-account_com.example.app_pending", "pending work")
  deploymentStore.requestLocalMode()
  const keys = storage.getAllKeys()
  jest.clearAllMocks()
  await expect(LogoutUtils.performCompleteLogout()).rejects.toThrow("Local mode is saved")
  expect(storage.getAllKeys()).toEqual(keys)
  expect(storage.load("device_address").value).toBe("fictional-glasses")
  expect(cloudClient.clearAuthSession).not.toHaveBeenCalled()
  expect(engine.glasses.disconnect).not.toHaveBeenCalled()
  expect(engine.stop).not.toHaveBeenCalled()
  expect(mockDirectories.mentra_blobs).toEqual(["committed-photo.jpg"])
})
