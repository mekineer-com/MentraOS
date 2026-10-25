/// <reference types="bun-types" />

import {describe, expect, test} from "bun:test"

import {MiniappRequestType} from "../protocol"
import type {MiniappSession} from "../session"
import {SystemModule} from "./system"

function mockSession<T>(result: T) {
  const requestCalls: object[] = []
  const requestOptions: (object | undefined)[] = []
  const session = {
    sendRequest: (payload: object, options?: object) => {
      requestCalls.push(payload)
      requestOptions.push(options)
      return Promise.resolve(result)
    },
  } as unknown as MiniappSession

  return {session, requestCalls, requestOptions}
}

describe("SystemModule.scanQr", () => {
  test("sends miniapp_scan_qr with no host timeout", async () => {
    const {session, requestCalls, requestOptions} = mockSession({data: "https://meet.google.com/abc-defg-hij"})
    const system = new SystemModule(session)

    await expect(system.scanQr({title: "Scan meeting QR", hint: "Point the camera"})).resolves.toEqual({
      data: "https://meet.google.com/abc-defg-hij",
    })
    expect(requestCalls).toEqual([
      {
        type: MiniappRequestType.SCAN_QR,
        title: "Scan meeting QR",
        hint: "Point the camera",
      },
    ])
    expect(requestOptions).toEqual([{timeoutMs: 0}])
  })

  test("treats a missing result as cancelled", async () => {
    const {session} = mockSession(undefined)
    const system = new SystemModule(session)
    await expect(system.scanQr()).resolves.toEqual({cancelled: true})
  })
})

describe("SystemModule gallery saving", () => {
  test.each([
    {success: true, platform: "android", uri: "content://media/images/17"},
    {success: false, platform: "ios", error: "permission denied"},
  ])("forwards original image and capture date, returning the native receipt", async receipt => {
    const {session, requestCalls} = mockSession(receipt)
    const options = {base64: "AQID", mimeType: "image/jpeg" as const,
      filename: "capture.jpg", creationTime: 1700000000123}
    await expect(new SystemModule(session).saveImage(options)).resolves.toEqual(receipt)
    expect(requestCalls).toEqual([{...options, type: MiniappRequestType.SAVE_IMAGE}])
  })

  test("a missing native receipt cannot become success", async () => {
    const {session} = mockSession(undefined)
    await expect(new SystemModule(session).saveImage({base64: "AQID", mimeType: "image/png"}))
      .resolves.toEqual({success: false, error: "No gallery save receipt returned"})
  })
})
