import {act, fireEvent, render} from "@testing-library/react-native"
import {result as Res} from "typesafe-ts"

import ResetPasswordScreen from "@/app/auth/reset-password"

const mockReset = jest.fn()
const mockSignIn = jest.fn()
const mockReplaceAll = jest.fn()
const mockAlert = jest.fn()
const email = "fictional@example.test"

jest.mock("@react-navigation/native", () => ({useRoute: () => ({params: {email: "fictional@example.test"}})}))
jest.mock("@expo/vector-icons", () => ({FontAwesome: () => null}))
jest.mock("@/components/ui/Spacer", () => ({Spacer: () => null}))
jest.mock("@/components/ignite", () => {
  const {Pressable, Text, View} = require("react-native")
  return {
    Screen: View, Header: () => null, Icon: () => null,
    Text: ({tx, text}: {tx?: string; text?: string}) => <Text>{tx ?? text}</Text>,
    Button: ({tx, onPress, disabled}: {tx: string; onPress: () => void; disabled: boolean}) => (
      <Pressable onPress={onPress} disabled={disabled}><Text>{tx}</Text></Pressable>
    ),
  }
})
jest.mock("@/contexts/ThemeContext", () => ({
  useAppTheme: () => ({theme: {colors: {foreground: "black", text: "black", textDim: "gray"}}, themed: () => ({})}),
}))
jest.mock("@/theme", () => ({spacing: {s1: 4, s6: 24}}))
jest.mock("@/i18n", () => ({translate: (key: string) => key}))
jest.mock("@/stores/navigation", () => ({
  useNavigationStore: {getState: () => ({goBack: jest.fn(), replaceAll: mockReplaceAll})},
}))
jest.mock("@/utils/AlertUtils", () => ({__esModule: true, default: (...args: unknown[]) => mockAlert(...args)}))
jest.mock("@/utils/auth/authErrors", () => ({mapAuthError: (error: Error) => error.message}))
jest.mock("@/utils/auth/authClient", () => ({
  __esModule: true,
  default: {
    resetPasswordByCode: (...args: unknown[]) => mockReset(...args),
    signInWithPassword: (...args: unknown[]) => mockSignIn(...args),
  },
}))

beforeEach(() => {
  jest.clearAllMocks()
  mockReset.mockResolvedValue(Res.ok(undefined))
  mockSignIn.mockResolvedValue(Res.ok(undefined))
})

function filledForm() {
  const view = render(<ResetPasswordScreen />)
  fireEvent.changeText(view.getByPlaceholderText("login:verificationCodePlaceholder"), " 123456 ")
  fireEvent.changeText(view.getByPlaceholderText("profileSettings:enterNewPassword"), "fictional-password")
  fireEvent.changeText(view.getByPlaceholderText("profileSettings:confirmNewPassword"), "fictional-password")
  return view
}

it("retains code-based reset and explicit sign-in with the submitted password", async () => {
  const view = render(<ResetPasswordScreen />)
  await act(async () => { fireEvent.press(view.getByText("login:resetPassword")) })
  expect(mockReset).not.toHaveBeenCalled()
  fireEvent.changeText(view.getByPlaceholderText("login:verificationCodePlaceholder"), " 123456 ")
  fireEvent.changeText(view.getByPlaceholderText("profileSettings:enterNewPassword"), "fictional-password")
  fireEvent.changeText(view.getByPlaceholderText("profileSettings:confirmNewPassword"), "fictional-password")
  await act(async () => { fireEvent.press(view.getByText("login:resetPassword")) })
  expect(view.getByDisplayValue(email).props.editable).toBe(false)
  expect(mockReset).toHaveBeenCalledWith(email, "123456", "fictional-password")
  expect(mockSignIn).toHaveBeenCalledWith({email, password: "fictional-password"})
  expect(mockAlert).toHaveBeenCalledWith("login:passwordResetSuccess", "login:loggingYouIn", expect.any(Array))
  mockAlert.mock.calls[0][2][0].onPress()
  expect(mockReplaceAll).toHaveBeenCalledWith("/")
})

it("keeps the submitted form for retry when the reset code is rejected", async () => {
  mockReset.mockResolvedValue(Res.error(new Error("fictional invalid code")))
  const view = filledForm()
  await act(async () => { fireEvent.press(view.getByText("login:resetPassword")) })
  expect(mockSignIn).not.toHaveBeenCalled()
  expect(mockReplaceAll).not.toHaveBeenCalled()
  expect(view.getByPlaceholderText("login:verificationCodePlaceholder").props.value).toBe(" 123456 ")
  mockReset.mockResolvedValue(Res.ok(undefined))
  await act(async () => { fireEvent.press(view.getByText("login:resetPassword")) })
  expect(mockSignIn).toHaveBeenCalledTimes(1)
})

it("offers normal sign-in if automatic sign-in after code reset fails", async () => {
  mockSignIn.mockResolvedValue(Res.error(new Error("fictional sign-in failure")))
  const view = filledForm()
  await act(async () => { fireEvent.press(view.getByText("login:resetPassword")) })
  expect(mockAlert).toHaveBeenCalledWith("login:passwordResetSuccess", "login:redirectingToLogin", expect.any(Array))
  mockAlert.mock.calls[0][2][0].onPress()
  expect(mockReplaceAll).toHaveBeenCalledWith("/auth/start")
})
