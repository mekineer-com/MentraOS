import {Platform} from "react-native"
import {Directory} from "expo-file-system"
import {createMMKV} from "react-native-mmkv"

import {storage} from "@/utils/storage"
import {createFreshLocalUserId, resolveExistingLocalUserId} from "./localIdentity"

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

it("creates a local UUID only for empty fork data, ignoring boot defaults", () => {
  storage.save("vad_migrated_v1", true)
  storage.save("onboarding_completed", false)
  storage.save("auth_email", "")
  expect(createFreshLocalUserId()).toMatch(
    /^local-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  )
})

it.each([
  ["mentra.deployment.active.v1", null],
  ["mentra.account.accessToken", ""],
  ["mentra.account.refreshToken", "expired-refresh"],
  ["mentra.account.oauth.state", "unfinished-login"],
  ["mentra.account.userProfile", {id: "previous-account"}],
  ["mentra.localMiniapp.userId", "previous-owner"],
  ["authing_session", {}],
  ["supabase.auth.token", ""],
  ["supabase.auth.provider_refresh_token", "legacy-refresh"],
  ["openalma.installed-offer", "previous-offer"],
  ["openalma.server-address", "http://launcher.example:8099"],
  ["mentraos_localstorage_previous_com.example.app_recovery", "saved work"],
  ["mentraos_blobmeta_previous_com.example.app_photo", {}],
  ["onboarding_completed", true],
  ["default_wearable", "Mentra Live"],
  ["pending_wearable", "Mentra Live"],
  ["device_name", "fictional-glasses"],
  ["device_address", "fictional-device"],
  ["auth_email", "previous@example.com"],
  ["onboarding_completed", "malformed"],
  ["device_address", null],
])("does not replace historical state when only %s survives", (key, value) => {
  storage.save(key as string, value)
  expect(createFreshLocalUserId()).toBeNull()
})

it.each(["mentra_blobs", "lmas"])(
  "recognizes %s-only history without identity, metadata or another populated directory",
  (name) => {
    mockDirectoryEntries[name] = [{name: "previous-installation"}]
    expect(storage.getAllKeys()).toEqual([])
    const save = jest.spyOn(storage, "save")
    expect(createFreshLocalUserId()).toBeNull()
    expect(save).not.toHaveBeenCalled()
  },
)

it.each([
  ["mentra-cloud-v2", "historical-refresh"],
  ["mentra-cloud-v2", ""],
  ["mentra-miniapp-installations", "historical-release"],
  ["mentra-miniapp-installations", ""],
])("recognizes %s-only history (%p) without changing any store", (id, value) => {
  const named = createMMKV({id})
  named.set("historical-entry", value)
  const otherId = id === "mentra-cloud-v2" ? "mentra-miniapp-installations" : "mentra-cloud-v2"
  expect(createMMKV({id: otherId}).getAllKeys()).toEqual([])
  expect(storage.getAllKeys()).toEqual([])
  const save = jest.spyOn(storage, "save")
  expect(createFreshLocalUserId()).toBeNull()
  expect(named.getAllKeys()).toEqual(["historical-entry"])
  expect(named.getString("historical-entry")).toBe(value)
  expect(createMMKV({id: otherId}).getAllKeys()).toEqual([])
  expect(storage.getAllKeys()).toEqual([])
  expect(save).not.toHaveBeenCalled()
})

it("propagates failure to inspect cloud credentials rather than creating a namespace", () => {
  jest.mocked(createMMKV).mockImplementationOnce(() => {
    throw new Error("cloud store unavailable")
  })
  expect(() => createFreshLocalUserId()).toThrow("cloud store unavailable")
  expect(storage.getAllKeys()).toEqual([])
})

it("does not interpret an unreadable persisted setting as fresh", () => {
  createMMKV().set("onboarding_completed", "not-json")
  const save = jest.spyOn(storage, "save")
  expect(createFreshLocalUserId()).toBeNull()
  expect(save).not.toHaveBeenCalled()
})

it("allows an absent blob directory without creating it or persisting an identity", () => {
  const list = jest.fn()
  jest.mocked(Directory).mockImplementationOnce(() => ({exists: false, list} as unknown as Directory))
  const save = jest.spyOn(storage, "save")
  expect(createFreshLocalUserId()).toMatch(/^local-/)
  expect(list).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

it.each(["construct", "list"])("propagates blob %s errors rather than assuming fresh data", (operation) => {
  jest.mocked(Directory).mockImplementationOnce(() => {
    if (operation === "construct") throw new Error("filesystem unavailable")
    return {
      exists: true,
      list: () => {
        throw new Error("filesystem unavailable")
      },
    } as unknown as Directory
  })
  const save = jest.spyOn(storage, "save")
  expect(() => createFreshLocalUserId()).toThrow("filesystem unavailable")
  expect(save).not.toHaveBeenCalled()
})

it("leaves stock Android and iOS unchanged", () => {
  mockApplicationId = "com.mentra.mentra"
  expect(createFreshLocalUserId()).toBeNull()
  mockApplicationId = "com.mentra.mentra.openalma"
  jest.replaceProperty(Platform, "OS", "ios")
  expect(createFreshLocalUserId()).toBeNull()
})

describe("existing namespace adoption", () => {
  const coreId = "core_account_with_arbitrary_underscores"
  const profileKey = (id: string) => `mentraos_localstorage_${id}_com.openalma.mentra_openalma.connection-profile`
  const irisProfile = JSON.stringify({
    userId: "fictional-owner",
    deviceSessionId: "fictional-phone",
    baseUrl: "http://launcher.example",
  })

  function rawSnapshot() {
    const mmkv = createMMKV()
    return Object.fromEntries(mmkv.getAllKeys().map((key) => [key, mmkv.getString(key)]))
  }

  it.each([false, true])("preserves an exact cached Core ID with account corroboration=%s", (withAccount) => {
    storage.save("mentra.localMiniapp.userId", coreId)
    storage.save(profileKey(coreId), irisProfile)
    if (withAccount) storage.save("mentra.account.userProfile", JSON.stringify({id: coreId}))
    const before = rawSnapshot()
    const save = jest.spyOn(storage, "save")
    const remove = jest.spyOn(storage, "remove")
    expect(resolveExistingLocalUserId()).toBe(coreId)
    expect(rawSnapshot()).toEqual(before)
    expect(save).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    "recovers a missing cache from one exact Iris key with account corroboration=%s",
    (withAccount) => {
      storage.save(profileKey(coreId), irisProfile)
      if (withAccount) storage.save("mentra.account.userProfile", JSON.stringify({id: coreId}))
      const before = rawSnapshot()
      expect(resolveExistingLocalUserId()).toBe(coreId)
      expect(rawSnapshot()).toEqual(before)
    },
  )

  it("uses a matching current cache and account to disambiguate an older unrelated Iris profile", () => {
    storage.save("mentra.localMiniapp.userId", coreId)
    storage.save("mentra.account.userProfile", JSON.stringify({id: coreId}))
    storage.save(profileKey(coreId), irisProfile)
    storage.save(profileKey("previous_account"), irisProfile)
    const before = rawSnapshot()
    expect(resolveExistingLocalUserId()).toBe(coreId)
    expect(rawSnapshot()).toEqual(before)
  })

  it.each([
    [
      "cached/account disagreement",
      {"mentra.localMiniapp.userId": coreId, "mentra.account.userProfile": JSON.stringify({id: "other-account"})},
    ],
    ["cached/Iris disagreement", {"mentra.localMiniapp.userId": coreId, [profileKey("other-account")]: irisProfile}],
    [
      "missing cache with multiple profiles",
      {[profileKey(coreId)]: irisProfile, [profileKey("other-account")]: irisProfile},
    ],
    ["account profile alone", {"mentra.account.userProfile": JSON.stringify({id: coreId})}],
    ["lookalike suffix", {[`${profileKey(coreId)}:backup`]: irisProfile}],
    ["empty namespace", {[profileKey("")]: irisProfile}],
    ["blank cache despite usable Iris", {"mentra.localMiniapp.userId": "", [profileKey(coreId)]: irisProfile}],
    ["whitespace cache", {"mentra.localMiniapp.userId": ` ${coreId}`}],
    ["null cache", {"mentra.localMiniapp.userId": null}],
    ["numeric cache", {"mentra.localMiniapp.userId": 42}],
    ["malformed inner account JSON", {"mentra.localMiniapp.userId": coreId, "mentra.account.userProfile": "not-json"}],
    [
      "account ID absent",
      {
        "mentra.localMiniapp.userId": coreId,
        "mentra.account.userProfile": JSON.stringify({email: "fictional@example.com"}),
      },
    ],
    [
      "numeric account ID",
      {"mentra.localMiniapp.userId": coreId, "mentra.account.userProfile": JSON.stringify({id: 42})},
    ],
    [
      "blank account ID",
      {"mentra.localMiniapp.userId": coreId, "mentra.account.userProfile": JSON.stringify({id: " "})},
    ],
    ["blob metadata only", {[`mentraos_blobmeta_${coreId}_com.openalma.mentra_image`]: {fileName: "photo.jpg"}}],
  ])("rejects %s without writes or deleting evidence", (_name, evidence) => {
    for (const [key, value] of Object.entries(evidence)) storage.save(key, value)
    const before = rawSnapshot()
    const save = jest.spyOn(storage, "save")
    const remove = jest.spyOn(storage, "remove")
    expect(() => resolveExistingLocalUserId()).toThrow(/Nothing was changed/)
    expect(rawSnapshot()).toEqual(before)
    expect(save).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })

  it.each(["mentra.localMiniapp.userId", "mentra.account.userProfile"])(
    "does not ignore unreadable outer JSON at %s",
    (key) => {
      storage.save(profileKey(coreId), irisProfile)
      createMMKV().set(key, "not-json")
      const before = rawSnapshot()
      expect(() => resolveExistingLocalUserId()).toThrow(/unreadable/)
      expect(rawSnapshot()).toEqual(before)
    },
  )

  it("does not adopt a backup key as the identity of an explicit fresh profile", () => {
    storage.save(`backup_${profileKey(coreId)}`, irisProfile)
    const before = rawSnapshot()
    expect(resolveExistingLocalUserId()).toMatch(/^local-/)
    expect(rawSnapshot()).toEqual(before)
  })

  it("does not create a fresh profile over committed files without metadata", () => {
    mockDirectoryEntries = {mentra_blobs: ["orphaned-file"]}
    expect(() => resolveExistingLocalUserId()).toThrow("Nothing was changed")
    expect(storage.getAllKeys()).toEqual([])
  })
})
