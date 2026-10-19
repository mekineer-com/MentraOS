import {CloudClient, setNativeHttp, setNativeUdp} from "@mentra/cloud-client/react-native"

import {configure, resetForTests} from "../../modules/engine/src/runtime/bootstrap"
import {cloudClientService} from "../../modules/engine/src/services/CloudClientService"
import {LocalMiniappStorage} from "../../modules/engine/src/services/LocalMiniappStorage"
import {storage} from "@/utils/storage"

jest.mock("@mentra/cloud-client/react-native", () => ({
  CloudClient: jest.fn(() => {
    throw new Error("Unexpected cloud construction")
  }),
  setNativeHttp: jest.fn(),
  setNativeUdp: jest.fn(),
  setSecureStorage: jest.fn(),
}))
jest.mock("@mentra/cloud-client", () => ({DEFAULT_REFRESH_TOKEN_KEY: "fictional-cloud-token"}))
jest.mock("../../modules/engine/src/utils/cloudClient/RnUdpAdapter", () => ({createCloudUdpSocket: jest.fn()}))

const localUserId = "local-12345678-1234-4234-8234-123456789abc"
const authWatch = jest.fn()
const token = jest.fn()

beforeEach(() => {
  resetForTests()
  storage.clearAll()
  jest.clearAllMocks()
  configure({
    auth: {getUserId: () => localUserId, onStateChange: authWatch, getSubjectToken: token},
    config: {localOnly: true, coreUrl: null, runtimeUrl: null},
  })
})
afterEach(() => {
  cloudClientService.stop()
  resetForTests()
  storage.clearAll()
})

it("never constructs cloud clients or auth watchers at boot, reconnect or lazy access", async () => {
  cloudClientService.init()
  cloudClientService.reconnect({core: "https://unexpected.example", runtime: "https://unexpected.example"})
  expect(cloudClientService.hasCore()).toBe(false)
  expect(() => cloudClientService.core.supportProfile.update({} as never)).toThrow("local-only")
  await expect(cloudClientService.createTeamsMeeting({})).rejects.toThrow("local-only")
  await expect(cloudClientService.syncCoreTokenToBluetooth()).rejects.toThrow("local-only")
  await expect(cloudClientService.getMiniappAuthToken("com.example.local")).rejects.toThrow()
  expect(CloudClient).not.toHaveBeenCalled()
  expect(setNativeHttp).not.toHaveBeenCalled()
  expect(setNativeUdp).not.toHaveBeenCalled()
  expect(authWatch).not.toHaveBeenCalled()
  expect(token).not.toHaveBeenCalled()
})

it("keeps real local storage in the same namespace after engine stop/start", async () => {
  const local = new LocalMiniappStorage({
    getUserId: () => cloudClientService.resolveMentraUserId(),
    backend: {
      get: (key) => {
        const value = storage.load(key)
        return value.is_ok() ? value.value : null
      },
      has: (key) => storage.getAllKeys().includes(key),
      set: (key, value) => {
        storage.save(key, value)
      },
      remove: (key) => {
        storage.remove(key)
      },
      keys: () => storage.getAllKeys(),
    },
  })
  cloudClientService.init()
  await local.set("com.example.local", "pending-work", "fictional recovery")
  expect(cloudClientService.getMentraUserId()).toBe(localUserId)
  cloudClientService.stop()
  cloudClientService.init()
  expect(await local.get("com.example.local", "pending-work")).toBe("fictional recovery")
  expect(cloudClientService.getMentraUserId()).toBe(localUserId)
  expect(CloudClient).not.toHaveBeenCalled()
})
