import {useState} from "react"
import {View} from "react-native"

import {Button, Text} from "@/components/ignite"
import {showAlert} from "@/contexts/ModalContext"
import {useDeployment} from "@/services/deployment"

/** Schedule only: this must never change or stop the currently running session. */
export function LocalModeButton() {
  const {store} = useDeployment()
  const [pending, setPending] = useState(() => store.isLocalModePending())
  const [busy, setBusy] = useState(false)
  if (!store.canRequestLocalMode()) return null

  const request = async () => {
    setBusy(true)
    try {
      const choice = await showAlert({
        title: "Use without Mentra account?",
        message:
          "Keep Iris data, settings and pairing on this phone. The change applies after fully stopping and restarting the app. Your current conversation continues until then; Mentra cloud features will no longer be available.",
        buttons: [{text: "Cancel", style: "cancel"}, {text: "Use local mode"}],
      })
      if (choice !== 1) return
      store.requestLocalMode()
      setPending(true)
    } catch (error) {
      console.error("Could not schedule local mode:", error)
      await showAlert({
        title: "Local mode was not saved",
        message: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <View className="gap-2">
      {pending ? (
        <Text text="Saved. Finish your conversation, then fully stop and reopen the app. Do not sign out or clear app data." />
      ) : (
        <Button preset="secondary" text="Use without Mentra account" disabled={busy} onPress={() => void request()} />
      )}
    </View>
  )
}
