import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { it, expect, vi } from "vitest";
import { handleDocumentSanitizerHttpRequest } from "./document-sanitizer-http.js";
import { authorizeControlUiReadRequestOrReply } from "./http-auth-utils.js";
const auth = { mode: "token" as const, token: "synthetic-expected", allowTailscale: false };
const cfg = { gateway: { auth: { mode: "token" as const, token: "synthetic-expected" } } };
function fixture() {
  const req = new IncomingMessage(new Socket());
  req.url = "/api/document-sanitizer/session";
  req.method = "GET";
  req.headers = { host: "127.0.0.1", authorization: "Bearer synthetic-wrong" };
  return { req, res: new ServerResponse(req) };
}
it.each([false, true])(
  "real owner null grant has replyOnFailure=%s semantics",
  async (replyOnFailure) => {
    const { req, res } = fixture();
    try {
      expect(
        await authorizeControlUiReadRequestOrReply({
          req,
          res,
          auth,
          cfg,
          allowQueryToken: false,
          replyOnFailure,
        }),
      ).toBeNull();
      expect(res.writableEnded).toBe(replyOnFailure);
    } finally {
      req.destroy();
      res.destroy();
    }
  },
);
it("handler retains the real owner silent rejection without IO or a synthetic error reply", async () => {
  const { req, res } = fixture();
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    expect(
      await handleDocumentSanitizerHttpRequest(req, res, { auth, cfg, replyOnFailure: false }),
    ).toBe(true);
    expect(res.writableEnded).toBe(false);
    expect(res.statusCode).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
    req.destroy();
    res.destroy();
  }
});
