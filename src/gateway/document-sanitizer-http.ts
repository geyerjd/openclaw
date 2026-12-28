import type { IncomingMessage, ServerResponse } from "node:http";
import { operatorScopeSatisfied } from "../shared/operator-scope-compat.js";
import {
  sanitizerRoute,
  sanitizerPostHeaders,
  validateSanitizerOrigin,
  SanitizerHttpError,
} from "./document-sanitizer-policy.js";
import { forwardSanitizerRequest } from "./document-sanitizer-transport.js";
import { authorizeControlUiReadRequestOrReply } from "./http-auth-utils.js";
type AuthOptions = Omit<Parameters<typeof authorizeControlUiReadRequestOrReply>[0], "req" | "res">;
async function admittedRequest(
  req: IncomingMessage,
  res: ServerResponse,
  opts: AuthOptions,
  route: NonNullable<ReturnType<typeof sanitizerRoute>>,
) {
  if (req.method !== (route.write ? "POST" : "GET")) {
    throw new SanitizerHttpError(405, "METHOD_NOT_ALLOWED");
  }
  const auth = await authorizeControlUiReadRequestOrReply({
    ...opts,
    req,
    res,
    allowQueryToken: false,
  });
  if (!auth) {
    return;
  }
  if (!operatorScopeSatisfied("operator.write", auth.operatorScopes)) {
    throw new SanitizerHttpError(403, "WRITE_SCOPE_REQUIRED");
  }
  validateSanitizerOrigin(req, route.write);
  const headers = route.write ? sanitizerPostHeaders(req, route.path) : {};
  await forwardSanitizerRequest(req, res, route, headers);
}
function failure(res: ServerResponse, error: unknown) {
  if (res.destroyed || res.writableEnded) {
    return;
  }
  const denied =
    error instanceof SanitizerHttpError
      ? error
      : new SanitizerHttpError(502, "SANITIZER_TRANSPORT_FAILED");
  res.writeHead(denied.status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify({ error: denied.message }));
}
export async function handleDocumentSanitizerHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  opts: AuthOptions & { basePath?: string },
): Promise<boolean> {
  try {
    const route = sanitizerRoute(req, opts.basePath);
    if (!route) {
      return false;
    }
    await admittedRequest(req, res, opts, route);
  } catch (error) {
    failure(res, error);
  }
  return true;
}
