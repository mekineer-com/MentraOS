// DeeplinkProvider owns native URLs, including auth and startup deferral.
// Expo Router must not independently navigate to the same incoming URL.
export function redirectSystemPath({initial}: {path: string; initial: boolean}): string | null {
  return initial ? "/" : null
}
