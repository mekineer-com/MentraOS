import {Platform} from "react-native"
import {createMMKV} from "react-native-mmkv"
import {engine} from "@mentra/engine"

import {storage} from "@/utils/storage"
import {createConsumerDeployment} from "./officialManifest"
import {DeploymentStore} from "./store"
import type {DeploymentCandidate} from "./types"

let mockApplicationId = "com.mentra.mentra.openalma"
let mockDirectoryEntries: Record<string, unknown[]> = {}
jest.mock("react-native-mmkv", () => {
  const stores = new Map<string, Map<string, string>>()
  return {
    createMMKV: jest.fn(({id = "default"} = {}) => {
      if (!stores.has(id)) stores.set(id, new Map())
      const values = stores.get(id)!
      return {
        getString: (key: string) => values.get(key),
        set: (key: string, value: string) => values.set(key, value),
        remove: (key: string) => values.delete(key),
        clearAll: () => values.clear(),
        getAllKeys: () => [...values.keys()],
      }
    }),
  }
})
jest.mock("expo-application", () => ({
  get applicationId() {
    return mockApplicationId
  },
}))
jest.mock("expo-file-system", () => ({
  Paths: {document: "file:///disposable/"},
  Directory: jest.fn((_root, name: string) => ({exists: true, list: () => mockDirectoryEntries[name] ?? []})),
}))

const SELECTION_KEY = "mentra.deployment.active.v1"
const LOCAL_ID = "local-12345678-1234-4234-8234-123456789abc"
const PACKAGE = "com.example.recovery"

function snapshot() {
  return Object.fromEntries(
    storage.getAllKeys().map((key) => {
      const loaded = storage.load(key)
      if (loaded.is_error()) throw loaded.error
      return [key, loaded.value]
    }),
  )
}

function workspace(): DeploymentCandidate {
  const origin = "https://workspace.example"
  const manifest = createConsumerDeployment().manifest
  return {
    workspaceOrigin: origin,
    manifestUrl: `${origin}/.well-known/mentra-deployment.json`,
    manifest: {
      ...manifest,
      deploymentId: "test-workspace",
      services: {coreUrl: origin, runtimeUrl: origin},
      auth: {
        mode: "microsoft-entra",
        authorityUrl: "https://login.microsoftonline.com/11111111-2222-4333-8444-555555555555",
        clientId: "11111111-2222-4333-8444-555555555555",
        sessionScopes: ["api://11111111-2222-4333-8444-555555555555/mentra.session"],
        teamsScopes: [],
      },
      features: {...manifest.features, nativeMeetings: false},
    },
  }
}

beforeEach(() => {
  storage.clearAll()
  for (const id of ["mentra-cloud-v2", "mentra-miniapp-installations"]) createMMKV({id}).clearAll()
  mockApplicationId = "com.mentra.mentra.openalma"
  mockDirectoryEntries = {}
  jest.replaceProperty(Platform, "OS", "android")
  Object.defineProperty(globalThis, "crypto", {configurable: true, value: require("node:crypto").webcrypto})
})

afterEach(() => {
  storage.clearAll()
  for (const id of ["mentra-cloud-v2", "mentra-miniapp-installations"]) createMMKV({id}).clearAll()
  jest.restoreAllMocks()
})

it("atomically persists only the local consumer choice and restores its exact populated namespace", () => {
  const save = jest.spyOn(storage, "save")
  const store = new DeploymentStore()
  const active = store.getActive()
  if (active.kind !== "consumer") throw new Error("Expected consumer selection")
  expect(active.localUserId).toMatch(/^local-/)
  expect(save).toHaveBeenCalledTimes(2)
  expect(save.mock.calls.map(([key]) => key)).toEqual([SELECTION_KEY, "mentra.localMiniapp.userId"])
  expect(snapshot()[SELECTION_KEY]).toEqual({
    kind: "consumer",
    source: "embedded",
    localUserId: active.localUserId,
  })
  expect(store.isResolved()).toBe(true)

  storage.save(`mentraos_localstorage_${active.localUserId}_${PACKAGE}_recovery`, "pending work")
  storage.save(`mentraos_blobmeta_${active.localUserId}_${PACKAGE}_image`, {fileName: "pending.jpg", bytes: 42})
  storage.save("onboarding_completed", true)
  mockDirectoryEntries = {mentra_blobs: [{name: active.localUserId}], lmas: [{name: PACKAGE}]}
  const before = snapshot()
  save.mockClear()

  const restarted = new DeploymentStore()
  expect(restarted.getActive()).toEqual(active)
  expect(restarted.isResolved()).toBe(true)
  expect(restarted.getActive().manifest.services).toEqual({coreUrl: null, runtimeUrl: null})
  expect(snapshot()).toEqual(before)
  expect(save).not.toHaveBeenCalled()
})

it.each([
  ["mentra.account.refreshToken", "historical-refresh"],
  ["authing_session", {}],
  ["supabase.auth.token", ""],
  ["supabase.auth.provider_refresh_token", "legacy-refresh"],
  ["openalma.installed-offer", "previous-offer"],
  ["openalma.server-address", "http://launcher.example:8099"],
  ["mentraos_localstorage_previous_com.example.recovery_journal", "pending work"],
  ["mentraos_blobmeta_previous_com.example.recovery_image", {fileName: "pending.jpg"}],
])("leaves historical %s unchanged when deployment and identity caches are missing", (key, value) => {
  storage.save(key, value)
  const before = snapshot()
  const save = jest.spyOn(storage, "save")
  const store = new DeploymentStore()
  expect(store.isResolved()).toBe(false)
  expect(store.getActive()).not.toHaveProperty("localUserId")
  expect(snapshot()).toEqual(before)
  expect(save).not.toHaveBeenCalled()
})

it.each(["mentra_blobs", "lmas"])("does not initialize a local selection from %s-only history", (name) => {
  mockDirectoryEntries[name] = [{name: "previous-installation"}]
  const before = snapshot()
  const save = jest.spyOn(storage, "save")
  expect(new DeploymentStore().isResolved()).toBe(false)
  expect(snapshot()).toEqual(before)
  expect(save).not.toHaveBeenCalled()
})

it.each(["mentra-cloud-v2", "mentra-miniapp-installations"])(
  "leaves %s-only history unchanged when the default store is empty",
  (id) => {
    const named = createMMKV({id})
    named.set("historical-entry", "historical-value")
    const otherId = id === "mentra-cloud-v2" ? "mentra-miniapp-installations" : "mentra-cloud-v2"
    expect(createMMKV({id: otherId}).getAllKeys()).toEqual([])
    expect(storage.getAllKeys()).toEqual([])
    const save = jest.spyOn(storage, "save")
    const store = new DeploymentStore()
    expect(store.isResolved()).toBe(false)
    expect(store.getActive()).not.toHaveProperty("localUserId")
    expect(storage.getAllKeys()).toEqual([])
    expect(named.getString("historical-entry")).toBe("historical-value")
    expect(createMMKV({id: otherId}).getAllKeys()).toEqual([])
    expect(save).not.toHaveBeenCalled()
  },
)

it.each(["stock Android", "OpenAlma iOS"])("leaves fresh %s unresolved without persisting a local choice", (host) => {
  if (host === "stock Android") mockApplicationId = "com.mentra.mentra"
  else jest.replaceProperty(Platform, "OS", "ios")
  const save = jest.spyOn(storage, "save")
  const store = new DeploymentStore()
  expect(store.isResolved()).toBe(false)
  expect(store.getActive()).not.toHaveProperty("localUserId")
  expect(save).not.toHaveBeenCalled()
})

it("preserves a saved account consumer and a saved workspace without local adoption", async () => {
  storage.save(SELECTION_KEY, {kind: "consumer", source: "embedded"})
  storage.save("mentra.account.accessToken", "historical-access")
  const before = snapshot()
  const store = new DeploymentStore()
  expect(store.isResolved()).toBe(true)
  expect(store.getActive()).not.toHaveProperty("localUserId")
  expect(snapshot()).toEqual(before)
  const selected = await store.activate(workspace())
  const workspaceState = snapshot()
  expect(new DeploymentStore().getActive()).toEqual(selected)
  expect(snapshot()).toEqual(workspaceState)
})

it.each(["activate", "returnToMentra", "clearSelection", "beginWorkspaceSelection"] as const)(
  "rejects %s without changing a saved local profile or notifying listeners",
  async (method) => {
    storage.save(SELECTION_KEY, {kind: "consumer", source: "embedded", localUserId: LOCAL_ID})
    storage.save(`mentraos_localstorage_${LOCAL_ID}_${PACKAGE}_recovery`, "pending work")
    const store = new DeploymentStore()
    const active = store.getActive()
    const before = snapshot()
    const listener = jest.fn()
    store.subscribe(listener)
    const save = jest.spyOn(storage, "save")
    const remove = jest.spyOn(storage, "remove")
    await expect(method === "activate" ? store.activate(workspace()) : store[method]()).rejects.toThrow(
      "Account switching is not available for this local profile",
    )
    expect(store.getActive()).toBe(active)
    expect(store.isResolved()).toBe(true)
    expect(store.isSelectingWorkspace()).toBe(false)
    expect(snapshot()).toEqual(before)
    expect(save).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
  },
)

it("rejects malformed local identity through the default MMKV restoration without writes", () => {
  storage.save(SELECTION_KEY, {kind: "consumer", source: "embedded", localUserId: " "})
  storage.save(`mentraos_localstorage_${LOCAL_ID}_${PACKAGE}_recovery`, "pending work")
  const before = snapshot()
  const save = jest.spyOn(storage, "save")
  const remove = jest.spyOn(storage, "remove")
  expect(() => new DeploymentStore()).toThrow("Saved local profile identity is invalid")
  expect(snapshot()).toEqual(before)
  expect(save).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
})

it.each([undefined, null, "", " ", " local-12345678-1234-4234-8234-123456789abc", 42, {}])(
  "rejects malformed saved local identity %p without replacing or deleting data",
  (localUserId) => {
    const selection = {kind: "consumer", source: "embedded", localUserId}
    const persistence = {load: () => selection, save: jest.fn(), remove: jest.fn()}
    const save = jest.spyOn(storage, "save")
    expect(() => new DeploymentStore(persistence)).toThrow("Saved local profile identity is invalid")
    expect(selection.localUserId).toBe(localUserId)
    expect(persistence.save).not.toHaveBeenCalled()
    expect(persistence.remove).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  },
)

it.each(["core_account_with_underscores", "local-invalid"])(
  "restores opaque adopted namespace %s without requiring a fresh UUID",
  (localUserId) => {
    storage.save(SELECTION_KEY, {kind: "consumer", source: "embedded", localUserId})
    expect(new DeploymentStore().getActive()).toMatchObject({localUserId})
    expect(snapshot()["mentra.localMiniapp.userId"]).toBe(localUserId)
  },
)

describe("next-full-runtime local-mode request", () => {
  const coreId = "core_account_with_arbitrary_underscores"
  const irisPrefix = `mentraos_localstorage_${coreId}_com.openalma.mentra_`

  function seedExistingData() {
    storage.save(SELECTION_KEY, {kind: "consumer", source: "embedded"})
    storage.save("mentra.localMiniapp.userId", coreId)
    storage.save("mentra.account.userProfile", JSON.stringify({id: coreId}))
    storage.save("mentra.account.accessToken", "fictional-access")
    storage.save("mentra.account.refreshToken", "fictional-refresh")
    storage.save("default_wearable", "fictional-glasses")
    storage.save("device_address", "fictional-device")
    storage.save("device_name", "fictional-pairing")
    storage.save("onboarding_completed", true)
    storage.save(
      `${irisPrefix}openalma.connection-profile`,
      JSON.stringify({
        userId: "fictional-owner",
        deviceSessionId: "fictional-phone",
        baseUrl: "http://launcher.example",
      }),
    )
    storage.save(
      `${irisPrefix}openalma:gemini-session-v1`,
      JSON.stringify({
        version: 1,
        scope: {userId: "fictional-owner", soulId: "fictional-soul", deviceSessionId: "fictional-phone"},
        pendingImage: {blobKey: "pending-image"},
        pendingTranscripts: [{text: "pending transcript"}],
      }),
    )
    storage.save(`mentraos_blobmeta_${coreId}_com.openalma.mentra_pending-image`, {fileName: "photo.jpg", bytes: 42})
    createMMKV({id: "mentra-cloud-v2"}).set("fictional-refresh", "credential")
    createMMKV({id: "mentra-miniapp-installations"}).set("com.openalma.mentra", "installed")
    mockDirectoryEntries = {
      mentra_blobs: [{name: coreId, files: [{name: "photo.jpg", bytes: [0, 128, 255]}]}],
      lmas: [{name: "com.openalma.mentra"}],
    }
  }

  it("stages one choice without observers, runtime changes or data mutation; only a new store applies it", () => {
    seedExistingData()
    const store = new DeploymentStore()
    const active = store.getActive()
    const before = snapshot()
    const directories = JSON.stringify(mockDirectoryEntries)
    const listener = jest.fn()
    store.subscribe(listener)
    const save = jest.spyOn(storage, "save")
    const remove = jest.spyOn(storage, "remove")
    const configure = jest.spyOn(engine, "configure").mockClear()
    const start = jest.spyOn(engine, "start").mockClear()
    const stop = jest.spyOn(engine, "stop").mockClear()

    store.requestLocalMode()
    expect(save).toHaveBeenCalledTimes(1)
    expect(snapshot()).toEqual({
      ...before,
      [SELECTION_KEY]: {kind: "consumer", source: "embedded", localUserId: coreId},
    })
    expect(store.getActive()).toBe(active)
    expect(store.isResolved()).toBe(true)
    expect(store.isLocalModePending()).toBe(true)
    expect(listener).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(configure).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    expect(stop).not.toHaveBeenCalled()
    expect(JSON.stringify(mockDirectoryEntries)).toBe(directories)
    expect(createMMKV({id: "mentra-cloud-v2"}).getString("fictional-refresh")).toBe("credential")
    expect(createMMKV({id: "mentra-miniapp-installations"}).getString("com.openalma.mentra")).toBe("installed")

    // Activity/root remounts re-read the same singleton; they do not construct a new store.
    const readRemountedProvider = () => ({active: store.getActive(), resolved: store.isResolved()})
    expect(readRemountedProvider()).toEqual({active, resolved: true})
    expect(readRemountedProvider().active).not.toHaveProperty("localUserId")
    store.requestLocalMode()
    expect(save).toHaveBeenCalledTimes(1)

    storage.save("mentra.localMiniapp.userId", "late-cloud-account")
    save.mockClear()
    const restarted = new DeploymentStore()
    expect(restarted.getActive()).toMatchObject({
      localUserId: coreId,
      manifest: {services: {coreUrl: null, runtimeUrl: null}},
    })
    expect(snapshot()).toEqual({
      ...before,
      [SELECTION_KEY]: {kind: "consumer", source: "embedded", localUserId: coreId},
    })
    expect(save.mock.calls).toEqual([["mentra.localMiniapp.userId", coreId]])
    save.mockClear()
    expect(new DeploymentStore().getActive()).toEqual(restarted.getActive())
    expect(save).not.toHaveBeenCalled()
    expect(store.getActive()).toBe(active)
    expect(listener).not.toHaveBeenCalled()
    expect(JSON.stringify(mockDirectoryEntries)).toBe(directories)
  })

  it.each(["activate", "returnToMentra", "clearSelection", "beginWorkspaceSelection"] as const)(
    "prevents %s from overwriting a pending choice",
    async (method) => {
      seedExistingData()
      const store = new DeploymentStore()
      store.requestLocalMode()
      const before = snapshot()
      const listener = jest.fn()
      store.subscribe(listener)
      const save = jest.spyOn(storage, "save")
      const remove = jest.spyOn(storage, "remove")
      await expect(method === "activate" ? store.activate(workspace()) : store[method]()).rejects.toThrow(
        "Local mode is saved",
      )
      expect(snapshot()).toEqual(before)
      expect(save).not.toHaveBeenCalled()
      expect(remove).not.toHaveBeenCalled()
      expect(listener).not.toHaveBeenCalled()
    },
  )

  it("does not let delayed consumer-session restoration overwrite the pending request", () => {
    seedExistingData()
    storage.remove(SELECTION_KEY)
    const store = new DeploymentStore()
    expect(store.isResolved()).toBe(false)
    const active = store.getActive()
    store.requestLocalMode()
    const before = snapshot()
    const save = jest.spyOn(storage, "save")
    const listener = jest.fn()
    store.subscribe(listener)
    store.restoreConsumerSessionSelection()
    expect(snapshot()).toEqual(before)
    expect(save).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
    expect(store.getActive()).toBe(active)
    expect(store.isResolved()).toBe(false)
  })

  it.each(["activate", "returnToMentra", "clearSelection", "beginWorkspaceSelection"] as const)(
    "publishes %s atomically before a persistence-queued local request can run",
    async (method) => {
      seedExistingData()
      let store!: DeploymentStore
      let queued = false
      let staged: ReturnType<typeof snapshot> | undefined
      let requestError: unknown
      let activeAtRequest: ReturnType<DeploymentStore["getActive"]> | undefined
      const order: string[] = []
      const queueRequest = () => {
        if (queued) return
        queued = true
        order.push("persisted")
        queueMicrotask(() => {
          activeAtRequest = store.getActive()
          try {
            store.requestLocalMode()
            order.push("local requested")
          } catch (error) {
            requestError = error
            order.push("local rejected")
          }
          staged = snapshot()
        })
      }
      store = new DeploymentStore({
        load: () => {
          const loaded = storage.load(SELECTION_KEY)
          return loaded.is_ok() ? loaded.value : null
        },
        save: (value) => {
          storage.save(SELECTION_KEY, value)
          queueRequest()
        },
        remove: () => {
          storage.remove(SELECTION_KEY)
          queueRequest()
        },
      })
      const listener = jest.fn(() => {
        order.push("published")
      })
      store.subscribe(listener)
      const mutation = method === "activate" ? store.activate(workspace()) : store[method]()
      await mutation
      order.push("mutation completed")
      const eligible = method === "clearSelection" || method === "returnToMentra"
      expect(order).toEqual([
        "persisted",
        "published",
        eligible ? "local requested" : "local rejected",
        "mutation completed",
      ])
      expect(snapshot()).toEqual(staged)
      expect(store.getActive()).toBe(activeAtRequest)
      expect(store.isResolved()).toBe(method === "activate" || method === "returnToMentra")
      expect(store.isSelectingWorkspace()).toBe(method === "beginWorkspaceSelection")
      expect(store.isLocalModePending()).toBe(eligible)
      expect(listener).toHaveBeenCalledTimes(1)
      if (eligible) {
        expect(requestError).toBeUndefined()
        expect(staged?.[SELECTION_KEY]).toMatchObject({kind: "consumer", localUserId: coreId})
        expect(store.getActive()).not.toHaveProperty("localUserId")
      } else {
        expect(requestError).toBeInstanceOf(Error)
        expect((requestError as Error).message).toBe("Local mode is not available for this deployment")
        if (method === "activate") {
          expect(store.getActive().kind).toBe("workspace")
          expect(staged?.[SELECTION_KEY]).toEqual(store.getActive())
        } else expect(staged).not.toHaveProperty(SELECTION_KEY)
      }
    },
  )

  it.each(["activate", "clearSelection", "beginWorkspaceSelection"] as const)(
    "rejects an already-started %s after delayed debug clearing completes and preserves the request",
    async (method) => {
      seedExistingData()
      const store = new DeploymentStore()
      const active = store.getActive()
      const originalSetMany = jest.mocked(engine.settings.setManyLocal).getMockImplementation()!
      const debug = {
        cloud_core_url: "https://old-core.example",
        cloud_runtime_url: "https://old-runtime.example",
        cloud_url_deployment: "consumer",
        ota_version_url: "https://old-ota.example/manifest.json",
        cached_required_version: "0.0.1",
      }
      await originalSetMany(debug)
      let release!: () => void
      const write = jest
        .spyOn(engine.settings, "setManyLocal")
        .mockClear()
        .mockImplementationOnce(
          (values) =>
            new Promise((resolve) => {
              release = () => {
                void Promise.resolve(originalSetMany(values)).then(resolve)
              }
            }),
        )
      const listener = jest.fn()
      store.subscribe(listener)
      const mutation = method === "activate" ? store.activate(workspace()) : store[method]()
      expect(write).toHaveBeenCalledTimes(1)
      store.requestLocalMode()
      const saved = snapshot()
      const rejected = expect(mutation).rejects.toThrow("Local mode is saved")
      release()
      await rejected
      expect(snapshot()).toEqual(saved)
      expect(Object.fromEntries(Object.keys(debug).map((key) => [key, engine.settings.get(key)]))).toEqual(debug)
      expect(store.getActive()).toBe(active)
      expect(store.isSelectingWorkspace()).toBe(false)
      expect(listener).not.toHaveBeenCalled()
      expect(write).toHaveBeenCalledTimes(2)
      expect(write.mock.calls[1][0]).toEqual(debug)
    },
  )

  it("rejects staging during an account reset and rejects resets after staging", () => {
    seedExistingData()
    const store = new DeploymentStore()
    store.beginAccountReset()
    const before = snapshot()
    expect(() => store.requestLocalMode()).toThrow("Sign-out is still finishing")
    expect(snapshot()).toEqual(before)
    store.endAccountReset()
    store.requestLocalMode()
    expect(() => store.beginAccountReset()).toThrow("Local mode is saved")
  })

  it("rejects conflicting adoption evidence without changing selection, data or observers", () => {
    seedExistingData()
    storage.save("mentra.account.userProfile", JSON.stringify({id: "different-account"}))
    const store = new DeploymentStore()
    const before = snapshot()
    const save = jest.spyOn(storage, "save")
    const listener = jest.fn()
    store.subscribe(listener)
    expect(() => store.requestLocalMode()).toThrow("identities disagree")
    expect(snapshot()).toEqual(before)
    expect(save).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
    expect(store.isLocalModePending()).toBe(false)
  })
})
