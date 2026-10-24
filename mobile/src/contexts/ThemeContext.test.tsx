import {act, render} from "@testing-library/react-native"
import {Text} from "react-native"
import {Uniwind} from "uniwind"

import {ThemeProvider, useAppTheme, type ThemeType} from "./ThemeContext"

let mockPreference: ThemeType = "light"
let mockSystem: "light" | "dark" = "dark"
let mockOverride: "light" | "dark" | undefined

jest.mock("react-native", () => Object.create(jest.requireActual("react-native"), {
  useColorScheme: {value: () => mockOverride ?? mockSystem},
  Appearance: {value: {getColorScheme: () => mockOverride ?? mockSystem}},
}))
jest.mock("uniwind", () => ({Uniwind: {setTheme: jest.fn((theme: ThemeType) => {
  mockOverride = theme === "system" ? undefined : theme
})}}))
jest.mock("@mentra/engine", () => ({
  SETTINGS: {theme_preference: {key: "theme_preference"}},
  useSetting: () => [mockPreference],
  BgTimer: {setTimeout: (callback: () => void, delay: number) => setTimeout(callback, delay)},
}))
jest.mock("expo-system-ui", () => ({setBackgroundColorAsync: jest.fn()}))
jest.mock("expo-navigation-bar", () => ({setBackgroundColorAsync: jest.fn(), setStyle: jest.fn()}))
jest.mock("expo-status-bar", () => ({setStatusBarStyle: jest.fn()}))

function CurrentTheme() {
  return <Text testID="theme">{useAppTheme().themeContext}</Text>
}

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  mockOverride = undefined
})
afterEach(() => {
  jest.clearAllTimers()
  jest.useRealTimers()
})

test.each([["light", "dark"], ["dark", "light"]] as const)(
  "switching from %s to System follows Android's %s setting and later changes",
  (explicit, system) => {
    mockPreference = explicit
    mockSystem = system
    const tree = () => <ThemeProvider><CurrentTheme /></ThemeProvider>
    const view = render(tree())
    act(() => jest.advanceTimersByTime(1000))
    expect(view.getByTestId("theme").props.children).toBe(explicit)

    mockPreference = "system"
    view.rerender(tree())
    expect(Uniwind.setTheme).toHaveBeenLastCalledWith("system")
    expect(mockOverride).toBeUndefined()
    expect(view.getByTestId("theme").props.children).toBe(system)

    mockSystem = explicit
    view.rerender(tree())
    expect(view.getByTestId("theme").props.children).toBe(explicit)
  },
)

test("System follows an appearance update during startup", () => {
  mockPreference = "system"
  mockSystem = "light"
  const tree = () => <ThemeProvider><CurrentTheme /></ThemeProvider>
  const view = render(tree())
  mockSystem = "dark"
  view.rerender(tree())
  expect(view.getByTestId("theme").props.children).toBe("dark")
})
