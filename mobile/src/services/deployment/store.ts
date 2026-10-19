import {storage} from "@/utils/storage/storage"
import {isOpenAlmaHost} from "@/services/openAlmaHostUpdate"
import {Platform} from "react-native"

import type {ActiveDeployment, DeploymentCandidate, WorkspaceDeployment} from "./types"
import {isLocalConsumer} from "./types"
import {createFreshLocalUserId} from "./localIdentity"
import {withClearedDeploymentDebugOverrides} from "./debugOverrides"
import {createConsumerDeployment} from "./officialManifest"
import {deploymentManifestSchema} from "./schema"
import {validateDeploymentManifest} from "./resolver"

const ACTIVE_DEPLOYMENT_KEY = "mentra.deployment.active.v1"
type PersistedDeploymentSelection = ActiveDeployment

export interface DeploymentStorage {
  load(): unknown | null
  save(value: PersistedDeploymentSelection): void
  remove(): void
}

class MmkvDeploymentStorage implements DeploymentStorage {
  load(): unknown | null {
    const result = storage.load<unknown>(ACTIVE_DEPLOYMENT_KEY)
    return result.is_ok() ? result.value : null
  }

  save(value: PersistedDeploymentSelection): void {
    // Consumer defaults belong to this build, never to a persisted snapshot.
    const result = storage.save(
      ACTIVE_DEPLOYMENT_KEY,
      value.kind === "consumer"
        ? {kind: "consumer", source: "embedded", ...(value.localUserId ? {localUserId: value.localUserId} : {})}
        : value,
    )
    if (result.is_error()) throw result.error
  }

  remove(): void {
    const result = storage.remove(ACTIVE_DEPLOYMENT_KEY)
    if (result.is_error()) throw result.error
  }
}

export class DeploymentStore {
  private active: ActiveDeployment
  private resolved: boolean
  private selectingWorkspace = false
  private readonly listeners = new Set<(deployment: ActiveDeployment, resolved: boolean) => void>()

  constructor(private readonly persistence: DeploymentStorage = new MmkvDeploymentStorage()) {
    const saved = persistence.load()
    let restored = restoreDeploymentSelection(saved)
    if (saved === null) {
      const localUserId = createFreshLocalUserId()
      if (localUserId) {
        restored = createConsumerDeployment(localUserId)
        persistence.save(restored)
      }
    }
    this.active = restored ?? createConsumerDeployment()
    this.resolved = restored !== null
  }

  getActive(): ActiveDeployment {
    return this.active
  }

  /** False only while a fresh install is waiting for Mentra vs workspace selection. */
  isResolved(): boolean {
    return this.resolved
  }

  /** True while the user is deliberately replacing a consumer selection. */
  isSelectingWorkspace(): boolean {
    return this.selectingWorkspace
  }

  /** Whether Mentra-owned telemetry may initialize for the current selection. */
  isTelemetryAllowed(): boolean {
    if (!this.resolved || isOpenAlmaHost()) return false
    return this.active.manifest.telemetry
  }

  async activate(candidate: DeploymentCandidate): Promise<WorkspaceDeployment> {
    this.requireAccountProfile()
    const deployment: WorkspaceDeployment = {
      kind: "workspace",
      source: "manual",
      workspaceOrigin: candidate.workspaceOrigin,
      manifestUrl: candidate.manifestUrl,
      manifest: candidate.manifest,
      activatedAt: new Date().toISOString(),
    }
    await withClearedDeploymentDebugOverrides(() => this.persistence.save(deployment))
    this.selectingWorkspace = false
    this.setActive(deployment)
    return deployment
  }

  async returnToMentra(): Promise<void> {
    this.requireAccountProfile()
    // Login buttons also reconfirm an existing consumer after token expiry.
    // Only an actual deployment switch should discard its debug configuration.
    const deployment = createConsumerDeployment()
    if (this.active.kind === "workspace" || this.selectingWorkspace) {
      await withClearedDeploymentDebugOverrides(() => this.persistence.save(deployment))
    } else {
      this.persistence.save(deployment)
    }
    this.selectingWorkspace = false
    this.setActive(deployment, true)
  }

  /** Upgrade an existing consumer login without treating restoration as a switch. */
  restoreConsumerSessionSelection(): void {
    if (this.active.kind !== "consumer" || this.resolved || this.selectingWorkspace) return
    this.persistence.save(this.active)
    this.setActive(this.active, true)
  }

  /** Enter discovery without allowing cached consumer credentials to opt back in. */
  async beginWorkspaceSelection(): Promise<void> {
    this.requireAccountProfile()
    await withClearedDeploymentDebugOverrides(() => this.persistence.remove())
    this.selectingWorkspace = true
    this.setActive(createConsumerDeployment(), false)
  }

  /** Return to the neutral selector without opting into consumer telemetry. */
  async clearSelection(): Promise<void> {
    this.requireAccountProfile()
    await withClearedDeploymentDebugOverrides(() => this.persistence.remove())
    this.selectingWorkspace = false
    this.setActive(createConsumerDeployment(), false)
  }

  subscribe(listener: (deployment: ActiveDeployment, resolved: boolean) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private setActive(deployment: ActiveDeployment, resolved = true): void {
    this.active = deployment
    this.resolved = resolved
    for (const listener of this.listeners) listener(deployment, resolved)
  }

  private requireAccountProfile(): void {
    if (isLocalConsumer(this.active)) {
      throw new Error("Account switching is not available for this local profile")
    }
  }
}

function restoreDeploymentSelection(value: unknown): PersistedDeploymentSelection | null {
  if (!value || typeof value !== "object") return null
  const persisted = value as Partial<PersistedDeploymentSelection>
  if (persisted.kind === "consumer" && persisted.source === "embedded") {
    if (!("localUserId" in persisted)) return createConsumerDeployment()
    const localUserId = (persisted as {localUserId?: unknown}).localUserId
    if (
      typeof localUserId !== "string" ||
      !/^local-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(localUserId)
    ) {
      throw new Error("Saved local profile identity is invalid; existing data has not been changed")
    }
    if (Platform.OS !== "android" || !isOpenAlmaHost()) return null
    return createConsumerDeployment(localUserId)
  }

  const candidate = value as Partial<WorkspaceDeployment>
  if (
    candidate.kind !== "workspace" ||
    candidate.source !== "manual" ||
    typeof candidate.workspaceOrigin !== "string" ||
    typeof candidate.manifestUrl !== "string" ||
    typeof candidate.activatedAt !== "string" ||
    !candidate.manifest ||
    candidate.manifest.schemaVersion !== 1
  ) {
    return null
  }
  const parsedManifest = deploymentManifestSchema.safeParse(candidate.manifest)
  if (!parsedManifest.success) return null
  try {
    const workspaceOrigin = new URL(candidate.workspaceOrigin)
    const manifestUrl = new URL(candidate.manifestUrl)
    if (
      workspaceOrigin.origin !== candidate.workspaceOrigin ||
      manifestUrl.origin !== candidate.workspaceOrigin ||
      manifestUrl.pathname !== "/.well-known/mentra-deployment.json"
    ) {
      return null
    }
    validateDeploymentManifest(parsedManifest.data, candidate.workspaceOrigin)
  } catch {
    return null
  }
  return {...(candidate as WorkspaceDeployment), manifest: parsedManifest.data}
}

export const deploymentStore = new DeploymentStore()
