import {act, fireEvent, render} from "@testing-library/react-native"
import type {ReactNode} from "react"
import {TextInput} from "react-native"
import {result as Res} from "typesafe-ts"

import ConfirmDeletionScreen from "@/app/miniapps/settings/confirm-deletion"
import {deploymentStore} from "@/services/deployment/store"
import showAlert from "@/utils/AlertUtils"
import mentraAuth from "@/utils/auth/authClient"
import {LogoutUtils} from "@/utils/LogoutUtils"

const mockReplaceAll = jest.fn()
jest.mock("@/services/deployment/store", () => ({
  deploymentStore: {beginAccountReset: jest.fn(), endAccountReset: jest.fn()},
}))
jest.mock("@/utils/auth/authClient", () => ({__esModule: true, default: {confirmAccountDeletion: jest.fn()}}))
jest.mock("@/utils/LogoutUtils", () => ({LogoutUtils: {performCompleteLogout: jest.fn(async () => {})}}))
jest.mock("@/utils/settleFrame", () => ({settleFrame: jest.fn(async () => {})}))
jest.mock("@/utils/AlertUtils", () => ({__esModule: true, default: jest.fn()}))
jest.mock("@/utils/auth/authErrors", () => ({mapAuthError: () => "Translated backend error"}))
jest.mock("@/i18n", () => ({translate: (key: string) => key}))
jest.mock("@/contexts/ThemeContext", () => ({
  useAppTheme: () => ({theme: {colors: {}}, themed: () => ({})}),
}))
jest.mock("@/stores/navigation", () => ({
  useNavigationStore: {getState: () => ({goBack: jest.fn(), replaceAll: mockReplaceAll})},
}))
jest.mock("@/stores/capsule", () => ({useCapsuleStore: {getState: () => ({})}}))
jest.mock("@/components/ui/Spacer", () => ({Spacer: () => null}))
jest.mock("@/components/ignite", () => {
  const {Button, Text, View} = require("react-native")
  return {
    Screen: View,
    Header: () => null,
    Text: ({children}: {children: ReactNode}) => <Text>{children}</Text>,
    Button: ({text, onPress, disabled}: {text: string; onPress: () => void; disabled: boolean}) => (
      <Button title={text} onPress={onPress} disabled={disabled} />
    ),
  }
})

beforeEach(() => jest.resetAllMocks())
afterEach(() => jest.restoreAllMocks())

async function submit() {
  const view = render(<ConfirmDeletionScreen />)
  fireEvent.changeText(view.UNSAFE_getByType(TextInput), "123456")
  await act(async () => fireEvent.press(view.getByText("profileSettings:deleteAccountConfirmButton")))
  return view
}

it("explains a pending switch without deleting, navigating or releasing an unacquired reset", async () => {
  const reason = "Local mode is saved. Use Android Settings > Apps > OpenAlma > Force stop, then reopen the app."
  jest.spyOn(console, "error").mockImplementation(() => {})
  jest.mocked(deploymentStore.beginAccountReset).mockImplementation(() => {
    throw new Error(reason)
  })
  const view = await submit()
  expect(showAlert).toHaveBeenCalledWith("common:error", reason, [{text: "common:ok"}])
  expect(mentraAuth.confirmAccountDeletion).not.toHaveBeenCalled()
  expect(mockReplaceAll).not.toHaveBeenCalled()
  expect(LogoutUtils.performCompleteLogout).not.toHaveBeenCalled()
  expect(deploymentStore.endAccountReset).not.toHaveBeenCalled()
  expect(view.getByRole("button")).toBeEnabled()
})

it("keeps normal backend errors translated and releases the reset for retry", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {})
  jest.mocked(mentraAuth.confirmAccountDeletion).mockResolvedValue(Res.error(new Error("Fictional backend error")))
  await submit()
  expect(showAlert).toHaveBeenCalledWith("common:error", "Translated backend error", [{text: "common:ok"}])
  expect(mockReplaceAll).not.toHaveBeenCalled()
  expect(deploymentStore.endAccountReset).toHaveBeenCalledTimes(1)
})

it.each([false, true])("holds and releases the reset through local cleanup (failure=%s)", async (failure) => {
  jest.spyOn(console, "error").mockImplementation(() => {})
  jest.mocked(mentraAuth.confirmAccountDeletion).mockResolvedValue(Res.ok(undefined))
  let resetCallsDuringCleanup: number[] = []
  jest.mocked(LogoutUtils.performCompleteLogout).mockImplementation(async () => {
    resetCallsDuringCleanup = [
      jest.mocked(deploymentStore.beginAccountReset).mock.calls.length,
      jest.mocked(deploymentStore.endAccountReset).mock.calls.length,
    ]
    if (failure) throw new Error("Fictional cleanup failure")
  })
  await submit()
  expect(resetCallsDuringCleanup).toEqual([1, 0])
  expect(LogoutUtils.performCompleteLogout).toHaveBeenCalledTimes(1)
  expect(mockReplaceAll).toHaveBeenCalledWith("/auth/start")
  expect(deploymentStore.endAccountReset).toHaveBeenCalledTimes(1)
})
