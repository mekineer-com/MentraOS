# Deployment configuration

Every active deployment has a schema-v1 `DeploymentManifest`:

- **Official Mentra:** `officialManifest.ts` embeds the consumer defaults. Expo's
  `EXPO_PUBLIC_CLOUD_CORE_URL` and `EXPO_PUBLIC_CLOUD_RUNTIME_URL` still take
  precedence over the shared Cloud Dev defaults. Store links respect the existing
  regional app configuration. The selection is persisted, but the official
  manifest is reconstructed from the installed build, never restored from an old
  build's cached values.
- **Workspace:** the resolver downloads and validates the customer's manifest.
  Consumer environment variables do not change these defaults. The cached source
  manifest remains unchanged when debugging.

Fresh Android OpenAlma installs persist a consumer `localUserId` alongside the
selection. This is a storage namespace and the sole account-participation choice,
not a cloud credential. Local defaults keep OTA, local apps and QR installation,
but disable Mentra cloud services; `localOnly` prevents even lazy construction.
The manifest's account auth mode is not proof of participation. Historical data
is never automatically adopted into a new namespace. An Android OpenAlma consumer
can explicitly choose "Use without Mentra account" from Settings, startup or
login. This saves the corroborated existing namespace for the next full runtime
restart without changing or stopping the current session. A warm Activity/root
remount does not apply it. Ambiguous identity evidence is rejected without writes.

Cold local startup pins the cache to the saved scope and ignores dormant account
credentials. This is not account deletion or confirmed remote sign-out. Pairing,
settings, installed apps and Iris recovery data are retained; account-only apps
are skipped during restoration without clearing their saved running flags.
Returning from local mode to an account is not implemented. Ordinary account
sign-out/reset remains destructive, and is excluded while a local choice is pending.
After reset, an explicit local choice can create a fresh namespace without
adopting orphaned app data; installed app code and the retained server address
alone do not block that choice. Automatic fresh-install detection stays strict.

`debugOverrides.ts` resolves the selected manifest with the active Core/Runtime
overrides. `cloudClient.ts` adapts that effective manifest for the engine. Login's
Core requests, boot's Runtime version check, Debug Settings, startup, and manual
or automatic cloud reconnects all use the same endpoint resolver. Manifest
fields also supply the app's links, wallpapers, feature settings, and allowlists.
Authentication still selects the provider appropriate to the manifest's mode;
the remote workspace validator continues to require Microsoft Entra.

## Debug overrides

The existing `cloud_core_url` and `cloud_runtime_url` settings remain the only
stored URL overrides. `cloud_url_deployment` identifies their owning deployment
(consumer, or workspace ID plus origin). Older, unscoped values remain valid for
consumer mode only. Build-environment changes still clear these settings.

Debug Settings shows baseline and effective URLs for both deployment types:

- **Save & Test** verifies both endpoints, saves the overrides together, and
  reconnects. A probe completed after an organization switch cannot save into
  the new deployment.
- **Reset** clears the overrides and restores the selected manifest's URLs. It
  clears the old backend's cached version requirement before retrying and does
  not leave the workspace. URL writes own cache invalidation so a delayed React
  effect cannot erase a freshly fetched requirement.
- **Restart** keeps the overrides. `metro-auto` resolves against the current
  Metro host each time; if unavailable, it uses the selected manifest's defaults.
- **Logout or organization selection** clears active Core, Runtime, and OTA
  overrides. Credential expiry alone does not change deployment configuration.
  Reconfirming consumer login keeps its overrides. Deployment changes wait for
  the clear to persist. A failed write leaves the selection unchanged and
  restores the previous overrides for retry; storage failure during restoration
  is reported too.

`engine.dev` uses the host resolver when present; other engine hosts retain their
existing explicit URL behavior. A partial URL update preserves the other override
only when both belong to the same deployment (including legacy consumer values).
An explicit `cloudClientService.reconnect({core, runtime})` pins those endpoints;
`reconnect(null)` resumes the live manifest resolver. Endpoint overrides do not change Entra authority,
scopes, feature policy, or miniapp configuration. The target backend must support
the selected deployment's authentication.

## OTA compatibility

The official manifest reads `EXPO_PUBLIC_ASG_OTA_VERSION_URL`. Android and iOS PR apps instead
read `extra.mentraPrBuild.otaManifestUrl` from Expo's packaged `app.config` asset,
which CI can replace before re-signing a matching existing APK or IPA. Malformed PR
configuration is rejected; it never falls back to a previous bundled pin.
The selected pin still goes through the existing host/engine adapter.
Its engine adapter
preserves the existing embedded-engine release fallback and pre-39 glasses
protocol behavior. Workspace OTA uses the manifest's source, with `null` meaning
disabled. A deliberate OTA debug override takes precedence for workspaces too,
and remains gated by Super Mode. Reset restores the manifest policy; absent an
override, workspaces never inherit an official/device-reported OTA URL.

STT/TTS model base URL fields remain reserved as described in the deployment
manifest reference; this change does not add model hosting support.
