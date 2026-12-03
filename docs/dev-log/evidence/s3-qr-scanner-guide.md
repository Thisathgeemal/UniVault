# Evidence guide: the wallet's QR scanner (S3)

What to do for each screenshot of the wallet's scanner and its classifier ([mobile-wallet.md](../../frontend/mobile-wallet.md) §23, [offer-scanning.md](../../security/offer-scanning.md)). Save each one in
this folder under the file name given.

## Before you start

1. Backend as in [s3-verification-request-guide.md](s3-verification-request-guide.md) steps 1 and 6 (`db:seed`, `keys:init`, `PUBLIC_BASE_URL` and the wallet's `EXPO_PUBLIC_API_BASE_URL` on the same LAN address; Metro restarted with
   `npx expo start -c`). The issuer portal for an offer, the verifier portal for a request.
2. The synthetic codes the scanner must refuse: `node scripts/evidence/s3-qr-samples.mjs` writes them to `scripts/evidence/out/` (git-ignored; only `example.com`, nothing that can be redeemed), with `s3-qr-samples.txt`
   naming the reason each one must give. Open a PNG full screen on the PC and scan it from there.
3. Never put a QR code of a real offer or request in a screenshot (the offer holds a one-time code; blur it if it shows).

## Screenshots

| #   | File name                          | What to do                                                                | What must be visible                                                                                                                                         |
| --- | ---------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `s3-scan-offer.png`                | Issuer portal: a wallet offer QR for a pending credential; scan it        | The offer summary: "Offered by" and the issuer's host, the types, Continue and Cancel                                                                        |
| 2   | `s3-scan-request.png`              | Verifier portal: New verification → Start; scan the QR code               | The request screen: who asks (badge), what is asked for, the matching credential, the time left                                                              |
| 3   | `s3-scan-invalid-link.png`         | Scan `s3-qr-plain-link.png`                                               | "This code can't be used" / "This isn't a UniVault code. … UniVault never opens links from QR codes.", **Scan again**; no browser opened, the link not shown |
| 4   | `s3-scan-invalid-missing.png`      | Scan again; scan `s3-qr-missing-request-uri.png`                          | "This request is incomplete or damaged. …", **Scan again**                                                                                                   |
| 5   | `s3-scan-unsupported-by-value.png` | Scan again; scan `s3-qr-request-by-value.png`                             | "UniVault can't check who sent this request, so it won't use it. Nothing was shared."                                                                        |
| 6   | `s3-scan-tests.png`                | `cd wallet; npm test -- test/classify.test.ts test/scan-routing.test.tsx` | Both suites passed                                                                                                                                           |

Optional, without screenshots: `s3-qr-http-request-uri.png` ("This request's address is not secure"), `s3-qr-duplicate-client-id.png` ("a part of it appears twice") and `s3-qr-plain-text.png` ("This isn't a UniVault code").
After a successful read the camera stays off until you go back to the Scan tab or tap Scan again: one code, one flow.
