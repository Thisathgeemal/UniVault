# Evidence guide: session creation and the request_uri (S3 audit)

How to take each screenshot ([verification-sessions-api.md](../../api/verification-sessions-api.md) §0, §3, §4.1–§4.4). Save each one in this folder under the file name given. Commands are for **PowerShell** on the development PC.

## Before you start

1. Backend running with `npm run dev` (`db:seed` and `keys:init` done), verifier portal running (`npm run dev -w verifier-portal`).
2. Log in to the verifier portal as the Lanka Talent Bridge officer (`officer@lanka-talent-bridge.example`; synthetic, **development only**). Never show the password.
3. Build crypto-core once if `crypto-core/dist` is missing: `npm run build -w crypto-core` (the backend needs it anyway).
4. **Never paste a token, a request object or a QR content into a website** such as jwt.io or a "JWT decoder": that sends it to someone else's server. Decode it only with the script below, on this PC.
5. Keep request objects in `$env:TEMP`, not in the repository, and delete them afterwards (step "Cleaning up"). A QR content or request object in a screenshot has expired (5 minutes) by the time the picture is published; still cancel every session you open.

## Getting the request_uri (browser DevTools)

1. In the portal open **New verification**, press **F12** (DevTools) and select the **Network** tab. Tick **Preserve log**.
2. Choose **Employment verification** and click **Start verification**.
3. In the Network list click the request **`sessions`** (method `POST`, status `201`), then the **Response** (or **Preview**) tab. The answer has `sessionId`, `status: "pending"`, `expiresAt` and `qrContent`.
4. `qrContent` is `openid4vp://?client_id=…&request_uri=…`. Copy it and take the `request_uri` out of it in PowerShell (it is URL-encoded):

   ```powershell
   $qr = 'openid4vp://?client_id=...&request_uri=...'   # paste qrContent between the quotes
   $u = [System.Uri]::UnescapeDataString(($qr -split 'request_uri=')[1])
   $u   # http://<host>:4000/api/v1/verifications/<43 characters>/request
   ```

   Do not open `$u` in the browser: every fetch counts (§4.2).

> **`evidence:decode-request` needs a running backend.** The file it reads is a request object (a JWT) that a
> running backend signed: fetch it from `$u` while `npm run dev` runs (screenshot 2), within the session's
> lifetime and before the third fetch. The script then checks the signature and the attestation against that
> same backend's platform keys (`GET <origin>/.well-known/univault-platform`), so the backend must still be running.
> Without a backend, `npm run evidence:decode-request` only prints its usage; there is no offline fixture on
> purpose (a request signed by a throwaway key would not prove the platform's signature).

## Screenshots

| #   | File name                       | What to do                                                                                                                                                                                                                                            | What must be visible                                                                                                                                                                                                                                                            |
| --- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-api-create-network.png`     | Steps 1–3 above                                                                                                                                                                                                                                       | DevTools Network: `POST …/api/v1/verifier/sessions` **201**, the request body `{"templateId":"employment-verification"}` (Payload tab) and the response with `sessionId`, `status`, `expiresAt`, `qrContent`                                                                    |
| 2   | `s3-api-request-decoded.png`    | `curl.exe -s $u -o $env:TEMP\request.jwt` then `npm run evidence:decode-request -- $env:TEMP\request.jwt` (repository root). Another backend: add its origin, e.g. `npm run evidence:decode-request -- $env:TEMP\request.jwt http://192.168.1.3:4000` | The header (`typ` `oauth-authz-req+jwt`, `alg` ES256, `kid`, the attestation), the payload with `nonce` and `state` cut to 6 characters, and **every check `pass`** ("21 of 21 checks passed")                                                                                  |
| 3   | `s3-api-request-single-use.png` | Right after 2: `curl.exe -s -o NUL -w "%{http_code}\n" $u` three times                                                                                                                                                                                | `200`, `200`, then **`404`**: three fetches in all (the decode was the first), each with a new nonce; after that the address is refused (§4.2; RFC 9101 prefers one, UniVault allows 3 for a lost answer). The portal shows "Opened" ("The holder’s wallet opened the request") |
| 4   | `s3-api-request-expired.png`    | Start a new verification (DevTools again), take its `$u`, wait until the portal shows it expired (5 minutes), then `curl.exe -s -i $u`                                                                                                                | `HTTP/1.1 404`, `Cache-Control: no-store`, the body `VERIFICATION_REQUEST_NOT_AVAILABLE` / `This request is not available`                                                                                                                                                      |
| 5   | `s3-api-request-unknown.png`    | `curl.exe -s -i http://localhost:4000/api/v1/verifications/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/request`, next to screenshot 4                                                                                                                 | The **same** 404 and body as for the expired one (only `requestId` differs): nothing tells unknown from expired, cancelled or completed                                                                                                                                         |
| 6   | `s3-api-conformance-tests.png`  | `cd backend; npx vitest run test/verification-session-conformance.test.ts --reporter=verbose`                                                                                                                                                         | 24 passed: the request object claims and header, "1,000 sessions", "answers exactly alike", the rate limit and the creation refusals                                                                                                                                            |

## Cleaning up

```powershell
Remove-Item $env:TEMP\request.jwt
Remove-Variable qr, u
```

Cancel any session still open in the portal (Active verifications → Cancel).

## Notes

- **The session id is not in the request_uri.** The address holds a separate 256-bit handle; the session id (in DevTools and the portal's address bar) opens nothing at the wallet endpoints.
- **`aud` is `https://self-issued.me/v2`** (OpenID4VP §5.8, a wallet whose metadata the verifier has not learnt), not the wallet's own identifier.
- The script fetches only the platform's public keys (`/.well-known/univault-platform`); it never reads `.env` or a key file and never writes the token anywhere.
- Not taken yet when this guide was written (3 Dec 2026).
