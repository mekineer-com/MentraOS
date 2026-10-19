import {Directory, Paths} from "expo-file-system"
import {Platform} from "react-native"
import {createMMKV} from "react-native-mmkv"

import {isOpenAlmaHost} from "@/services/openAlmaHostUpdate"
import {storage} from "@/utils/storage"

const PROFILE_SETTINGS = [
  "onboarding_completed",
  "auth_email",
  "pending_wearable",
  "default_wearable",
  "device_name",
  "device_address",
]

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

/** No surviving profile/data means a new namespace, never adoption of an old one. */
export function createFreshLocalUserId(): string | null {
  if (Platform.OS !== "android" || !isOpenAlmaHost()) return null

  // These stores deliberately survive account logout/default-store clearing.
  for (const id of ["mentra-cloud-v2", "mentra-miniapp-installations"]) {
    if (createMMKV({id}).getAllKeys().length > 0) return null
  }

  const keys = storage.getAllKeys()
  if (
    keys.some(
      (key) =>
        key === "mentra.deployment.active.v1" ||
        key === "mentra.localMiniapp.userId" ||
        key === "authing_session" ||
        key === "openalma.installed-offer" ||
        key === "openalma.server-address" ||
        key.startsWith("mentra.account.") ||
        key.startsWith("supabase.auth.") ||
        key.startsWith("mentraos_localstorage_") ||
        key.startsWith("mentraos_blobmeta_"),
    )
  ) {
    return null
  }

  for (const key of PROFILE_SETTINGS) {
    if (!keys.includes(key)) continue
    const result = storage.load<unknown>(key)
    if (result.is_error()) return null
    const value = result.value
    if (key === "onboarding_completed" ? value !== false : typeof value !== "string" || value.trim() !== "") {
      return null
    }
  }

  // Look without creating directories or inferring an owner from sanitized names.
  for (const name of ["mentra_blobs", "lmas"]) {
    const directory = new Directory(Paths.document, name)
    if (directory.exists && directory.list().length > 0) return null
  }

  return `local-${randomUuid()}`
}
