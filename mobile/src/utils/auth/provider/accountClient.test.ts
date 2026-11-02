/* eslint-disable import/first -- Jest module mocks must be registered before these imports. */
jest.mock("@/services/cloudClient", () => ({
  resolvedEndpoints: () => ({core: "https://core.example.test", runtime: "wss://runtime.example.test"}),
}))

// accountClient.ts and authClient.ts import each other. The provider overrides
// the methods used by these focused tests, so an extendable stub is sufficient.
jest.mock("@/utils/auth/authClient", () => ({AuthClient: class {}}))

import {AccountAuthProvider} from "./accountClient"
import {storage} from "@/utils/storage"
import {Platform} from "react-native"
import {deploymentStore} from "@/services/deployment/store"
import * as host from "@/services/openAlmaHostUpdate"

type TestableProvider = {
  performRefresh(refresh: string): Promise<{access: string; refresh: string} | null>
}

describe("AccountAuthProvider deletion exclusion", () => {
  const originalFetch = global.fetch
  const fetchMock = jest.fn()
  const accountId = "fictional-deletion-account"
  const credentials = ["mentra.account.accessToken", "mentra.account.refreshToken", "mentra.account.userProfile"]
  const response = (status = 200) => ({ok: status < 400, status, json: async () => ({error: "deletion rejected"})})
  const snapshot = () =>
    Object.fromEntries(
      storage.getAllKeys().map((key) => {
        const value = storage.load(key)
        if (value.is_error()) throw value.error
        return [key, value.value]
      }),
    )
  let provider: AccountAuthProvider
  let listener: jest.Mock
  let unsubscribe: () => void

  const invoke = (method: "request" | "confirm") =>
    method === "request" ? provider.requestAccountDeletion() : provider.confirmAccountDeletion("123456")

  beforeEach(async () => {
    storage.clearAll()
    jest.replaceProperty(Platform, "OS", "android")
    jest.spyOn(host, "isOpenAlmaHost").mockReturnValue(true)
    await deploymentStore.returnToMentra()
    storage.save("mentra.localMiniapp.userId", accountId)
    storage.save(credentials[0], "fictional-access")
    storage.save(credentials[1], "fictional-refresh")
    storage.save(credentials[2], JSON.stringify({id: accountId}))
    fetchMock.mockReset().mockResolvedValue(response())
    global.fetch = fetchMock as unknown as typeof fetch
    provider = new AccountAuthProvider()
    listener = jest.fn()
    const sub = provider.onAuthStateChange(listener)
    if (sub.is_error()) throw sub.error
    unsubscribe = sub.value.unsubscribe
  })

  afterEach(() => {
    unsubscribe()
    global.fetch = originalFetch
    storage.clearAll()
    jest.restoreAllMocks()
  })

  it("blocks the deletion request before auth/network work when local mode is pending", async () => {
    deploymentStore.requestLocalMode()
    const before = snapshot()
    const end = jest.spyOn(deploymentStore, "endAccountReset")
    const result = await invoke("request")
    expect(result.is_error()).toBe(true)
    if (result.is_error()) expect(result.error.message).toContain("Local mode is saved")
    expect(fetchMock).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
    expect(end).not.toHaveBeenCalled()
    expect(snapshot()).toEqual(before)
  })

  it.each([
    ["request", "access"],
    ["request", "deletion"],
    ["confirm", "access"],
    ["confirm", "deletion"],
  ] as const)("preserves normal %s success during deferred %s work", async (method, phase) => {
    let release!: (value: ReturnType<typeof response>) => void
    const held = new Promise<ReturnType<typeof response>>((resolve) => {
      release = resolve
    })
    fetchMock.mockImplementation((url: string) =>
      url.endsWith(phase === "access" ? "/me" : `/delete/${method}`)
        ? held
        : Promise.resolve(response(method === "request" ? 202 : 200)),
    )
    const result = invoke(method)
    try {
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(fetchMock).toHaveBeenCalledTimes(phase === "access" ? 1 : 2)
      if (method === "request") {
        if (phase === "access") expect(() => deploymentStore.requestLocalMode()).toThrow("Sign-out is still finishing")
        else expect(() => deploymentStore.requestLocalMode()).not.toThrow()
      }
    } finally {
      release(response(method === "request" ? 202 : 200))
      await result
    }
    expect((await result).is_ok()).toBe(true)
    expect(fetchMock.mock.calls[1]).toEqual([
      `https://core.example.test/api/account/delete/${method}`,
      {
        method: "POST",
        headers: {"content-type": "application/json", "authorization": "Bearer fictional-access"},
        body: JSON.stringify(method === "request" ? {} : {code: "123456"}),
      },
    ])
    if (method === "confirm") {
      expect(listener).toHaveBeenCalledWith("SIGNED_OUT", {token: undefined})
      expect(credentials.every((key) => storage.load(key).is_error())).toBe(true)
    } else {
      expect(listener).not.toHaveBeenCalled()
      expect(credentials.every((key) => storage.load(key).is_ok())).toBe(true)
    }
    expect(() => deploymentStore.requestLocalMode()).not.toThrow()
  })

  it.each([
    ["request", "access"],
    ["request", "network"],
    ["request", "rejected"],
    ["confirm", "access"],
    ["confirm", "network"],
    ["confirm", "rejected"],
  ] as const)("preserves account state and permits local scheduling after %s %s failure", async (method, failure) => {
    if (failure === "access") fetchMock.mockRejectedValueOnce(new Error("offline"))
    else {
      fetchMock.mockResolvedValueOnce(response())
      if (failure === "network") fetchMock.mockRejectedValueOnce(new Error("offline"))
      else fetchMock.mockResolvedValueOnce(response(403))
    }
    expect((await invoke(method)).is_error()).toBe(true)
    expect(listener).not.toHaveBeenCalled()
    expect(credentials.every((key) => storage.load(key).is_ok())).toBe(true)
    expect(() => deploymentStore.requestLocalMode()).not.toThrow()
  })

  it("keeps an outer confirmation-screen reservation held through the sign-out event", async () => {
    deploymentStore.beginAccountReset()
    try {
      let localModeError: unknown
      listener.mockImplementation(() => {
        try {
          deploymentStore.requestLocalMode()
        } catch (error) {
          localModeError = error
        }
      })
      expect((await invoke("confirm")).is_ok()).toBe(true)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(localModeError).toEqual(expect.objectContaining({message: expect.stringContaining("Sign-out is still finishing")}))
      expect(() => deploymentStore.requestLocalMode()).toThrow("Sign-out is still finishing")
    } finally {
      deploymentStore.endAccountReset()
    }
    expect(() => deploymentStore.requestLocalMode()).not.toThrow()
  })
})

describe("AccountAuthProvider refresh requests", () => {
  const originalFetch = global.fetch
  const fetchMock = jest.fn()
  let provider: TestableProvider

  beforeEach(() => {
    storage.clearAll()
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
    provider = new AccountAuthProvider() as unknown as TestableProvider
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  it("sends the form body as a string for React Native fetch", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({access_token: "new-access", refresh_token: "new-refresh"}),
    })

    await expect(provider.performRefresh("old-refresh")).resolves.toEqual({
      access: "new-access",
      refresh: "new-refresh",
    })
    expect(fetchMock).toHaveBeenCalledWith(
      "https://core.example.test/api/client/auth/refresh",
      expect.objectContaining({
        headers: {"content-type": "application/x-www-form-urlencoded"},
        body: "grant_type=refresh_token&refresh_token=old-refresh",
      }),
    )
  })

  it("does not treat a malformed refresh request as an expired session", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({error: "unsupported_grant_type"}),
    })

    await expect(provider.performRefresh("still-live")).rejects.toThrow(
      "refresh failed without rejecting session: HTTP 400 (unsupported_grant_type)",
    )
  })

  it("returns null for an actual invalid_grant", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({error: "invalid_grant"}),
    })

    await expect(provider.performRefresh("dead-refresh")).resolves.toBeNull()
  })
})
