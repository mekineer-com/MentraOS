/// <reference types="bun-types" />

import {describe, expect, test} from "bun:test"
import {readFileSync} from "node:fs"
import {MiniappRequestType, MiniappResponseType} from "../../../../miniapp/src/protocol"
import {parseEnvelope, serializeEnvelope} from "../../../../miniapp/src/envelope"

// Run the shipped dispatch and handler, faking only file/native I/O like the other runtime suites.
const source = readFileSync(new URL("../LocalMiniappRuntime.ts", import.meta.url), "utf8")
const methods = ["handleRawMessage", "handleSaveImage"].map(name => {
  const start = source.search(new RegExp(`^  (?:private|public) (?:async )?${name}\\(`, "m"))
  if (start < 0) throw new Error(`Missing ${name}`)
  const rest = source.slice(start)
  return rest.slice(0, rest.search(/^  }$/m) + 3)
}).join("\n")
const compiled = new Bun.Transpiler({loader: "ts"}).transformSync(`class Host { ${methods} }`)

type Receipt = {success: boolean; platform?: string; uri?: string; identifier?: string; error?: string}
const request = {base64: "AQIDBA==", mimeType: "image/jpeg", filename: "original.jpg", creationTime: 1700000000123}

function fixture(save: (uri: string, time?: number) => Promise<Receipt>, writeFails = false) {
  const files: FakeFile[] = []
  class FakeFile {
    uri: string
    exists = false
    bytes = Buffer.alloc(0)
    constructor(directory: string, name: string) {
      this.uri = `${directory}/${name}`
      files.push(this)
    }
    write(base64: string, options: {encoding: string}) {
      expect(options).toEqual({encoding: "base64"})
      this.exists = true
      this.bytes = Buffer.from(base64, "base64")
      if (writeFails) throw new Error("Temporary write failed")
    }
    delete() { this.exists = false }
  }
  const Host = new Function("File", "Paths", "MediaLibraryPermissions", "MiniappRequestType", "MiniappResponseType",
    "parseEnvelope", "LOG_TAG", `${compiled}; return Host`)(
    FakeFile, {cache: "file:///test-cache"}, {saveToLibraryWithReceipt: save}, MiniappRequestType, MiniappResponseType,
    parseEnvelope, "test")
  const host = new Host()
  const results: Array<{packageName: string; id: string; ok: boolean; data: Receipt}> = []
  host.handlePong = () => {}
  host.sendResult = (packageName: string, id: string, ok: boolean, data: Receipt) => {
    results.push({packageName, id, ok, data})
  }
  return {host, results, files}
}

describe("host gallery save", () => {
  test("injected globals advertise saving without probing the native saver", () => {
    const globalsSource = readFileSync(new URL("../../utils/miniappGlobals.ts", import.meta.url), "utf8")
      .replace(/^import .*from "react-native"\r?\n/m, "").replace(/^export /gm, "")
    const compiledGlobals = new Bun.Transpiler({loader: "ts"}).transformSync(globalsSource)
    const build = new Function("Dimensions", "Platform", `${compiledGlobals}; return buildMiniappGlobalsScript`)(
      {get: () => ({width: 400})}, {OS: "android"})
    const options = {safeAreaInsets: {top: 0, bottom: 0, left: 0, right: 0}}
    const capabilities = (script: string) => JSON.parse(script.match(/window\.MentraOS = (.*);/)![1]).capabilities
    expect(capabilities(build(options))).toContain("save_image_to_gallery")
    expect(capabilities(build({...options, capabilities: ["share"]}))).toEqual(["share"])
  })

  test("save requests use the existing envelope dispatch", async () => {
    let finish!: () => void
    const saved = new Promise<void>(resolve => {finish = resolve})
    const {host, files, results} = fixture(async () => {
      finish()
      return {success: true, platform: "android", uri: "content://media/images/17"}
    })
    host.handleRawMessage("com.test.gallery", serializeEnvelope({requestId: "save",
      payload: {...request, type: MiniappRequestType.SAVE_IMAGE}}))
    await saved
    await Promise.resolve()
    expect(files[0].exists).toBe(false)
    expect(results[0]).toEqual({packageName: "com.test.gallery", id: "save", ok: true,
      data: {success: true, platform: "android", uri: "content://media/images/17"}})
  })

  test.each(["image/jpeg", "image/png"])("saves exact %s bytes and date before deleting only its temporary file", async mimeType => {
    const receipt = {success: true, platform: "android", uri: "content://media/images/17", identifier: "17"}
    const {host, files, results} = fixture(async (uri, date) => {
      expect(uri).toBe(files[0].uri)
      expect(date).toBe(request.creationTime)
      expect(files[0].exists).toBe(true)
      expect(files[0].bytes).toEqual(Buffer.from([1, 2, 3, 4]))
      return receipt
    })
    await host.handleSaveImage("com.test.gallery", {...request, mimeType}, "save")
    expect(files[0].uri.endsWith(mimeType === "image/png" ? ".png" : ".jpg")).toBe(true)
    expect(files[0].exists).toBe(false)
    expect(results).toEqual([{packageName: "com.test.gallery", id: "save", ok: true, data: receipt}])
  })

  test.each(["permission denied", "native export failed"])("returns %s and cleans temporary bytes", async error => {
    const receipt = {success: false, platform: "ios", error}
    const {host, files, results} = fixture(async () => receipt)
    await host.handleSaveImage("com.test.gallery", request, "save")
    expect(results[0].data).toEqual(receipt)
    expect(files[0].exists).toBe(false)
  })

  test.each([
    ["../../outside.jpg", "______outside"],
    ["..\\..\\outside.png", "______outside"],
    ["holiday photo:<1>.jpg", "holiday_photo__1_"],
  ])("sanitizes filename %s without escaping the temporary cache directory", async (filename, stem) => {
    const {host, files, results} = fixture(async () => ({success: true, platform: "android"}))
    await host.handleSaveImage("com.test.gallery", {...request, filename}, "save")
    expect(files[0].uri).toStartWith("file:///test-cache/gallery-")
    expect(files[0].uri.slice("file:///test-cache/".length)).not.toMatch(/[/\\]/)
    expect(files[0].uri).toEndWith(`-${stem}.jpg`)
    expect(files[0].exists).toBe(false)
    expect(results[0].data.success).toBe(true)
  })

  test.each(["AQI!", "AQI_", "AQI\n"])("rejects invalid base64 characters despite valid length: %j", async base64 => {
    expect(base64.length % 4).toBe(0)
    const {host, files, results} = fixture(async () => { throw new Error("Must not save") })
    await host.handleSaveImage("com.test.gallery", {...request, base64}, "save")
    expect(files).toEqual([])
    expect(results[0].data).toEqual({success: false, error: "Invalid image save request"})
  })

  test.each([8_640_000_000_000_001, -8_640_000_000_000_001])("rejects finite creationTime outside the date range: %s", async creationTime => {
    expect(Number.isFinite(creationTime)).toBe(true)
    const {host, files, results} = fixture(async () => { throw new Error("Must not save") })
    await host.handleSaveImage("com.test.gallery", {...request, creationTime}, "save")
    expect(files).toEqual([])
    expect(results[0].data).toEqual({success: false, error: "Invalid image save request"})
  })

  test.each([false, true])("cleans partial files after thrown I/O (write failure=%s)", async writeFails => {
    const {host, files, results} = fixture(async () => { throw new Error("Native save threw") }, writeFails)
    await host.handleSaveImage("com.test.gallery", request, "save")
    expect(results[0].data).toEqual({success: false, error: writeFails ? "Temporary write failed" : "Native save threw"})
    expect(files[0].exists).toBe(false)
  })

  test("waits for the native save to settle before cleanup and returning its receipt", async () => {
    let finish!: (receipt: Receipt) => void
    const {host, files, results} = fixture(() => new Promise(resolve => {finish = resolve}))
    const saving = host.handleSaveImage("com.test.gallery", request, "save")
    expect(files[0].exists).toBe(true)
    expect(results).toEqual([])
    finish({success: true, platform: "android", uri: "content://media/images/18"})
    await saving
    expect(files[0].exists).toBe(false)
    expect(results[0].data.success).toBe(true)
  })

  test.each([
    {base64: ""}, {base64: "invalid"}, {mimeType: "image/webp"}, {creationTime: NaN},
    {creationTime: Infinity}, {creationTime: "today"}, {filename: 42},
  ])("rejects invalid external arguments with an explicit failure", async invalid => {
    const {host, files, results} = fixture(async () => { throw new Error("Must not save") })
    await host.handleSaveImage("com.test.gallery", {...request, ...invalid}, "save")
    expect(files).toEqual([])
    expect(results[0].data).toEqual({success: false, error: "Invalid image save request"})
  })
})
