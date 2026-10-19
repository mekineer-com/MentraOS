import {fireEvent, render} from "@testing-library/react-native"

import LoginScreen from "@/app/auth/start"

const mockSetPendingRoute = jest.fn()
const mockReplaceAll = jest.fn()
const mockSelectAccount = jest.fn()
const mockBeginWorkspace = jest.fn()
const mockSignIn = jest.fn()
let mockDeployment: {kind: string; localUserId?: string}

jest.mock("expo-router", () => ({useLocalSearchParams: () => ({})}))
jest.mock("@/contexts/NavigationHistoryContext", () => ({focusEffectPreventBack: jest.fn()}))
jest.mock("@/stores/navigation", () => ({
  useNavigationStore: {getState: () => ({
    push: jest.fn(), setAnimation: jest.fn(),
    setPendingRoute: mockSetPendingRoute, replaceAll: mockReplaceAll,
  })},
}))
jest.mock("@/services/deployment", () => ({
  useDeployment: () => ({
    activeDeployment: mockDeployment,
    store: {returnToMentra: mockSelectAccount, beginWorkspaceSelection: mockBeginWorkspace},
  }),
  isLocalConsumer: (deployment: typeof mockDeployment) => deployment.kind === "consumer" && !!deployment.localUserId,
}))
jest.mock("@/components/ignite", () => {
  const {Button, Text} = require("react-native")
  return {
    Screen: ({children}: {children: React.ReactNode}) => children,
    Text: ({text, children}: {text?: string; children?: React.ReactNode}) => <Text>{text ?? children}</Text>,
    Button: ({text, onPress}: {text: string; onPress: () => void}) => <Button title={text} onPress={onPress} />,
    Icon: () => null,
  }
})
jest.mock("@/contexts/ThemeContext", () => ({useAppTheme: () => ({theme: {colors: {background: "white"}}})}))
jest.mock("@/i18n", () => ({translate: (key: string) => key}))
jest.mock("@mentra/engine", () => ({SETTINGS: {china_deployment: {key: "china"}}, useSetting: () => [false]}))
jest.mock("@/utils/AlertUtils", () => ({__esModule: true, default: jest.fn()}))
jest.mock("@/utils/auth/authClient", () => ({
  __esModule: true, default: {googleSignIn: mockSignIn, appleSignIn: mockSignIn},
}))
jest.mock("@/utils/auth/authErrors", () => ({mapAuthError: (value: string) => value}))
jest.mock("@/components/settings/LocalModeButton", () => ({LocalModeButton: () => null}))
jest.mock("@/components/brands/MentraLogoStandalone", () => ({MentraLogoStandalone: () => null}))
jest.mock("assets/icons/component/AppleIcon", () => ({__esModule: true, default: () => null}))
jest.mock("assets/icons/component/GoogleIcon", () => ({__esModule: true, default: () => null}))

beforeEach(() => {
  jest.clearAllMocks()
  mockDeployment = {kind: "consumer", localUserId: "fictional-local-profile"}
})

it("cancels local login without replaying the abandoned link or changing accounts", () => {
  const deployment = mockDeployment
  const view = render(<LoginScreen />)
  fireEvent.press(view.getByText("common:cancel"))
  expect(mockSetPendingRoute).toHaveBeenCalledWith(null)
  expect(mockReplaceAll).toHaveBeenCalledWith("/")
  expect(mockSetPendingRoute.mock.invocationCallOrder[0]).toBeLessThan(mockReplaceAll.mock.invocationCallOrder[0])
  expect(mockDeployment).toBe(deployment)
  expect(mockSelectAccount).not.toHaveBeenCalled()
  expect(mockBeginWorkspace).not.toHaveBeenCalled()
  expect(mockSignIn).not.toHaveBeenCalled()
})

it.each([{kind: "consumer"}, {kind: "workspace"}])("does not bypass account-mode login (%j)", deployment => {
  mockDeployment = deployment
  expect(render(<LoginScreen />).queryByText("common:cancel")).toBeNull()
  expect(mockReplaceAll).not.toHaveBeenCalled()
})
