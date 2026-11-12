import {render} from "@testing-library/react-native"
import {readFileSync} from "node:fs"
import {join} from "node:path"
import {StyleSheet, View} from "react-native"

import {colors as light} from "@/theme/colors"
import {colors as dark} from "@/theme/colorsDark"
import {TextField} from "./TextField"

let mockColors = light
jest.mock("@/contexts/ThemeContext", () => ({useAppTheme: () => ({
  theme: {colors: mockColors},
  themed: (styles: unknown) => [styles].flat(Infinity).filter(Boolean).map(style =>
    typeof style === "function" ? style({colors: mockColors, typography: {primary: {normal: "test"}}, spacing: {s2: 4, s3: 8}}) : style),
})}))
jest.mock("@/theme", () => ({$styles: {row: {flexDirection: "row"}}}))
jest.mock("@/i18n", () => ({isRTL: false, translate: (key: string) => key}))
jest.mock("./Text", () => ({Text: require("react-native").Text}))

test("miniapp URL input uses the defined foreground and background utilities", () => {
  const source = readFileSync(join(__dirname, "../../app/miniapps/miniappdev/developer-url.tsx"), "utf8")
  const input = source.match(/<TextInput\b[\s\S]*?\/>/)?.[0] ?? ""
  expect(input).toContain("text-foreground")
  expect(input).toContain("bg-background")
  expect(input).not.toMatch(/\btext-text\b/)
})

describe.each([["light", light], ["dark", dark]] as const)("TextField in %s mode", (_name, colors) => {
  test.each([false, true])("uses matching theme colors (disabled=%s)", disabled => {
    mockColors = colors
    const view = render(<TextField testID="address" value="http://192.0.2.1" editable={!disabled} />)
    const input = view.getByTestId("address")
    expect(StyleSheet.flatten(input.props.style).color).toBe(disabled ? colors.muted_foreground : colors.foreground)
    expect(input.props.placeholderTextColor).toBe(colors.muted_foreground)
    const wrapper = view.UNSAFE_getAllByType(View).find(node => StyleSheet.flatten(node.props.style)?.backgroundColor)
    expect(StyleSheet.flatten(wrapper!.props.style)).toMatchObject({backgroundColor: colors.input, borderColor: colors.border})
    expect(StyleSheet.flatten(input.props.style).color).not.toBe(colors.input)
  })
})
