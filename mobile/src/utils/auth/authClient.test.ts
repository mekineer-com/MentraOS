import {AppState} from "react-native"

let mockLocalProfile = true
const mockStartRefresh = jest.fn()
const mockStopRefresh = jest.fn()
const mockGetInstance = jest.fn(async () => ({startAutoRefresh: mockStartRefresh, stopAutoRefresh: mockStopRefresh}))
jest.mock("@/services/deployment", () => ({
  deploymentStore: {
    getActive: () => ({kind: "consumer", ...(mockLocalProfile ? {localUserId: "local-fictional"} : {})}),
  },
  isLocalConsumer: jest.requireActual("@/services/deployment/types").isLocalConsumer,
}))
jest.mock("@/utils/auth/provider/accountClient", () => ({AccountAuthProvider: {getInstance: () => mockGetInstance()}}))
jest.mock("@/utils/auth/provider/authingClient", () => ({AuthingWrapperClient: {getInstance: () => mockGetInstance()}}))

it("foreground/background changes skip account refresh locally but preserve it for account profiles", async () => {
  const listener = jest.spyOn(AppState, "addEventListener")
  jest.requireActual("./authClient")
  const callback = listener.mock.calls.find(([event]) => event === "change")![1]
  callback("active")
  callback("background")
  await Promise.resolve()
  expect(mockGetInstance).not.toHaveBeenCalled()

  mockLocalProfile = false
  callback("active")
  callback("background")
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(mockStartRefresh).toHaveBeenCalledTimes(1)
  expect(mockStopRefresh).toHaveBeenCalledTimes(1)
  listener.mockRestore()
})
