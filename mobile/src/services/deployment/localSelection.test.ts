import {Platform} from "react-native"
import {createMMKV} from "react-native-mmkv"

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
  expect(save).toHaveBeenCalledTimes(1)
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
  storage.save(SELECTION_KEY, {kind: "consumer", source: "embedded", localUserId: "local-invalid"})
  storage.save(`mentraos_localstorage_${LOCAL_ID}_${PACKAGE}_recovery`, "pending work")
  const before = snapshot()
  const save = jest.spyOn(storage, "save")
  const remove = jest.spyOn(storage, "remove")
  expect(() => new DeploymentStore()).toThrow("Saved local profile identity is invalid")
  expect(snapshot()).toEqual(before)
  expect(save).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
})

it.each([undefined, null, "", " local-12345678-1234-4234-8234-123456789abc", "local-invalid", 42, {}])(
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
