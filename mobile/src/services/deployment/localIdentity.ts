import {Directory, Paths} from "expo-file-system"
import {Platform} from "react-native"
import {createMMKV} from "react-native-mmkv"

import {isOpenAlmaHost} from "@/services/openAlmaHostUpdate"
import {IRIS_PACKAGE} from "@/effects/irisUpdateOffer"
import {storage} from "@/utils/storage"

const PROFILE_SETTINGS = [
  "onboarding_completed",
  "auth_email",
  "pending_wearable",
  "default_wearable",
  "device_name",
  "device_address",
]

export function isStorageUserId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value
}

/** Explicit local choice: preserve a namespace, or create one only without account/app data. */
export function resolveExistingLocalUserId(): string {
  const keys = storage.getAllKeys()
  const read = (key: string): unknown => {
    const result = storage.load<unknown>(key)
    if (result.is_error()) throw new Error("Saved identity information is unreadable. Nothing was changed.")
    return result.value
  }
  const cached = keys.includes("mentra.localMiniapp.userId") ? read("mentra.localMiniapp.userId") : undefined
  if (cached !== undefined && !isStorageUserId(cached)) {
    throw new Error("Saved app-data identity is invalid. Nothing was changed.")
  }
  let accountId: unknown
  if (keys.includes("mentra.account.userProfile")) {
    try {
      // AccountAuthProvider stores its cached profile as an already-encoded JSON string.
      const profile = JSON.parse(read("mentra.account.userProfile") as string)
      accountId = profile?.id
    } catch {
      throw new Error("Saved account information is unreadable. Nothing was changed.")
    }
    if (!isStorageUserId(accountId)) throw new Error("Saved account identity is invalid. Nothing was changed.")
  }

  const prefix = "mentraos_localstorage_"
  const suffix = `_${IRIS_PACKAGE}_openalma.connection-profile`
  const scopes = [
    ...new Set(
      keys
        .filter((key) => key.startsWith(prefix) && key.endsWith(suffix))
        .map((key) => key.slice(prefix.length, -suffix.length)),
    ),
  ]
  if (
    (cached === undefined && scopes.length > 1) ||
    (cached !== undefined && scopes.length > 0 && !scopes.includes(cached))
  ) {
    throw new Error(
      "Saved app data points to more than one identity. Nothing was changed. Ask for help before switching.",
    )
  }
  const selected = cached ?? scopes[0] ?? createFreshLocalUserId(true)
  if (!isStorageUserId(selected)) throw new Error("No saved app-data identity is available. Nothing was changed.")
  if (accountId !== undefined && accountId !== selected) {
    throw new Error(
      "Saved account and app-data identities disagree. Nothing was changed. Ask for help before switching.",
    )
  }
  return selected
}

// Adapted from audreyt/easy2see's localIdentity.ts (8df322c).
function randomUuid(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0"))
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex
    .slice(8, 10)
    .join("")}-${hex.slice(10, 16).join("")}`
}

/** An explicit choice may reuse installed code/settings, never account or miniapp data. */
export function createFreshLocalUserId(explicitRequest = false): string | null {
  if (Platform.OS !== "android" || !isOpenAlmaHost()) return null

  // These stores deliberately survive account logout/default-store clearing.
  if (!explicitRequest) {
    for (const id of ["mentra-cloud-v2", "mentra-miniapp-installations"]) {
      if (createMMKV({id}).getAllKeys().length > 0) return null
    }
  }

  const keys = storage.getAllKeys()
  if (
    keys.some(
      (key) =>
        (!explicitRequest &&
          ["mentra.deployment.active.v1", "openalma.installed-offer", "openalma.server-address"].includes(key)) ||
        key === "mentra.localMiniapp.userId" ||
        key === "authing_session" ||
        key.startsWith("mentra.account.") ||
        key.startsWith("supabase.auth.") ||
        key.startsWith("mentraos_localstorage_") ||
        key.startsWith("mentraos_blobmeta_"),
    )
  ) {
    return null
  }

  if (!explicitRequest) {
    for (const key of PROFILE_SETTINGS) {
      if (!keys.includes(key)) continue
      const result = storage.load<unknown>(key)
      if (result.is_error()) return null
      const value = result.value
      if (key === "onboarding_completed" ? value !== false : typeof value !== "string" || value.trim() !== "") {
        return null
      }
    }
  }

  // Look without creating directories or inferring an owner from sanitized names.
  for (const name of explicitRequest ? ["mentra_blobs"] : ["mentra_blobs", "lmas"]) {
    const directory = new Directory(Paths.document, name)
    if (directory.exists && directory.list().length > 0) return null
  }

  return `local-${randomUuid()}`
}
