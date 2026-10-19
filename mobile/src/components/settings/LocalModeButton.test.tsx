import {act, fireEvent, render} from "@testing-library/react-native"

import {LocalModeButton} from "./LocalModeButton"

const mockShowAlert = jest.fn()
const mockCanRequest = jest.fn()
const mockRequest = jest.fn()
let mockPending = false
const mockStore = {
  canRequestLocalMode: () => mockCanRequest(),
  isLocalModePending: () => mockPending,
  requestLocalMode: () => mockRequest(),
}

jest.mock("@/services/deployment", () => ({useDeployment: () => ({store: mockStore})}))
jest.mock("@/contexts/ModalContext", () => ({
  showAlert: (...args: unknown[]) => mockShowAlert(...args),
}))
jest.mock("@/components/ignite", () => {
  const {Button, Text} = require("react-native")
  return {
    Button: ({text, disabled, onPress}: {text: string; disabled: boolean; onPress: () => void}) => (
      <Button title={text} disabled={disabled} onPress={onPress} />
    ),
    Text: ({text}: {text: string}) => <Text>{text}</Text>,
  }
})

const action = "Use without Mentra account"
const saved =
  "Saved. Finish your conversation, then open Android Settings > Apps > OpenAlma > Force stop and reopen the app. Swiping the app away is not enough. Do not sign out or clear app data."

beforeEach(() => {
  jest.resetAllMocks()
  mockPending = false
  mockCanRequest.mockReturnValue(true)
  mockRequest.mockImplementation(() => {
    mockPending = true
  })
})

afterEach(() => jest.restoreAllMocks())

it("confirms before saving and shows the persisted choice after remount", async () => {
  let confirm!: (choice: number) => void
  mockShowAlert.mockReturnValue(
    new Promise<number>((resolve) => {
      confirm = resolve
    }),
  )
  const view = render(<LocalModeButton />)

  fireEvent.press(view.getByText(action))
  expect(mockRequest).not.toHaveBeenCalled()
  expect(mockShowAlert).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "Use without Mentra account?",
      message: expect.stringContaining("Your current conversation continues"),
      buttons: [{text: "Cancel", style: "cancel"}, {text: "Use local mode"}],
    }),
  )
  expect(mockShowAlert.mock.calls[0][0].message).toContain("Force stop")
  expect(mockShowAlert.mock.calls[0][0].message).toContain("cannot currently be cancelled or switched back")
  fireEvent.press(view.getByText(action))
  expect(mockShowAlert).toHaveBeenCalledTimes(1)

  await act(async () => {
    confirm(1)
  })

  expect(mockRequest).toHaveBeenCalledTimes(1)
  expect(view.getByText(saved)).toBeTruthy()
  expect(view.queryByText(action)).toBeNull()
  view.unmount()

  const remounted = render(<LocalModeButton />)
  expect(remounted.getByText(saved)).toBeTruthy()
  expect(remounted.queryByText(action)).toBeNull()
  expect(mockRequest).toHaveBeenCalledTimes(1)
})

it.each([0, undefined])("does not save when confirmation is cancelled or dismissed (%s)", async (choice) => {
  mockShowAlert.mockResolvedValue(choice)
  const view = render(<LocalModeButton />)

  await act(async () => {
    fireEvent.press(view.getByText(action))
  })

  expect(mockRequest).not.toHaveBeenCalled()
  expect(view.queryByText(saved)).toBeNull()
  expect(view.getByText(action)).toBeTruthy()
})

it("logs a failed save, reports the error and permits retry without claiming success", async () => {
  const failure = new Error("Fictional storage failure")
  const errorLog = jest.spyOn(console, "error").mockImplementation(() => {})
  mockShowAlert.mockResolvedValueOnce(1).mockResolvedValueOnce(undefined).mockResolvedValueOnce(1)
  mockRequest.mockImplementationOnce(() => {
    throw failure
  })
  const view = render(<LocalModeButton />)

  await act(async () => {
    fireEvent.press(view.getByText(action))
  })

  expect(errorLog).toHaveBeenCalledWith("Could not schedule local mode:", failure)
  expect(mockShowAlert).toHaveBeenLastCalledWith({title: "Local mode was not saved", message: failure.message})
  expect(mockPending).toBe(false)
  expect(view.queryByText(saved)).toBeNull()

  await act(async () => {
    fireEvent.press(view.getByText(action))
  })
  expect(mockRequest).toHaveBeenCalledTimes(2)
  expect(view.getByText(saved)).toBeTruthy()
})

it.each(["unsupported host", "workspace", "already local"])("is hidden when the store rejects %s", () => {
  mockCanRequest.mockReturnValue(false)
  const view = render(<LocalModeButton />)
  expect(view.toJSON()).toBeNull()
  expect(mockShowAlert).not.toHaveBeenCalled()
  expect(mockRequest).not.toHaveBeenCalled()
})
