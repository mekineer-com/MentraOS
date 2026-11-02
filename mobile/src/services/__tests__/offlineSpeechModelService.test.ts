import BluetoothSdk from "@mentra/bluetooth-sdk/internal"
import localSttFallbackCoordinator from "../../../modules/engine/src/services/LocalSttFallbackCoordinator"
import offlineSpeechModelService from "../../../modules/engine/src/services/OfflineSpeechModelService"
import sttModelManager from "../../../modules/engine/src/services/STTModelManager"

let mockModelAvailable = false
jest.mock("../../../modules/engine/src/services/STTModelManager", () => ({
  __esModule: true,
  default: {
    getCurrentLanguageFromPreferences: async () => "en",
    getCurrentLanguage: () => "en",
    isModelAvailable: async () => mockModelAvailable,
    activateLanguage: jest.fn(async () => {}),
    downloadModel: jest.fn(),
  },
}))
jest.mock("../../../modules/engine/src/services/TTSModelManager", () => ({__esModule: true, default: {}}))
jest.mock("../../../modules/engine/src/services/CloudClientService", () => ({
  cloudClientService: {isConnected: () => true, onStatusChanged: jest.fn()},
}))

beforeEach(async () => {
  localSttFallbackCoordinator.onSubscriptionChange(false, null)
  await localSttFallbackCoordinator.reconcile()
  jest.clearAllMocks()
  mockModelAvailable = false
  jest.mocked(sttModelManager.downloadModel).mockImplementation(async () => { mockModelAvailable = true })
})

it.each([false, true])("starts an existing local subscriber when its model becomes ready (already downloaded=%s)", async cached => {
  localSttFallbackCoordinator.onSubscriptionChange(true, "en-US", true)
  await localSttFallbackCoordinator.reconcile()
  expect(localSttFallbackCoordinator.isActive()).toBe(false)
  mockModelAvailable = cached
  await offlineSpeechModelService.ensureSttModel()
  expect(sttModelManager.activateLanguage).toHaveBeenCalledWith("en")
  expect(sttModelManager.downloadModel).toHaveBeenCalledTimes(cached ? 0 : 1)
  expect(BluetoothSdk.restartTranscriber).toHaveBeenCalledTimes(1)
  expect(localSttFallbackCoordinator.isActive()).toBe(true)
  // Rechecking an already active model must not restart the transcriber again.
  await offlineSpeechModelService.ensureSttModel()
  expect(BluetoothSdk.restartTranscriber).toHaveBeenCalledTimes(1)
})

it("does not start speech for a subscription removed while the model downloads", async () => {
  let finish!: () => void
  let began!: () => void
  const started = new Promise<void>(resolve => { began = resolve })
  const download = new Promise<void>(resolve => { finish = resolve })
  jest.mocked(sttModelManager.downloadModel).mockImplementation(() => { began(); return download })
  localSttFallbackCoordinator.onSubscriptionChange(true, "en-US", true)
  await localSttFallbackCoordinator.reconcile()
  const ready = offlineSpeechModelService.ensureSttModel()
  await started
  localSttFallbackCoordinator.onSubscriptionChange(false, null)
  mockModelAvailable = true
  finish()
  await ready
  expect(localSttFallbackCoordinator.isActive()).toBe(false)
  expect(BluetoothSdk.restartTranscriber).not.toHaveBeenCalled()
})

it("does not activate local speech for cloud-only subscribers when the model arrives", async () => {
  localSttFallbackCoordinator.onSubscriptionChange(true, "en-US", false)
  await offlineSpeechModelService.ensureSttModel()
  expect(localSttFallbackCoordinator.isActive()).toBe(false)
  expect(BluetoothSdk.restartTranscriber).not.toHaveBeenCalled()
})

it("does not start speech when downloading fails, and can retry", async () => {
  localSttFallbackCoordinator.onSubscriptionChange(true, "en-US", true)
  await localSttFallbackCoordinator.reconcile()
  jest.mocked(sttModelManager.downloadModel).mockRejectedValueOnce(new Error("fictional download failure"))
  await expect(offlineSpeechModelService.ensureSttModel()).rejects.toThrow("fictional download failure")
  expect(localSttFallbackCoordinator.isActive()).toBe(false)
  expect(BluetoothSdk.restartTranscriber).not.toHaveBeenCalled()
  await offlineSpeechModelService.ensureSttModel()
  expect(localSttFallbackCoordinator.isActive()).toBe(true)
})
