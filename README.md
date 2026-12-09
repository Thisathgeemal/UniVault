# UniVault

### A Privacy-Preserving Self-Sovereign Identity Wallet for Sri Lanka

[![Security tests](https://github.com/Thisathgeemal/UniVault/actions/workflows/security-tests.yml/badge.svg)](https://github.com/Thisathgeemal/UniVault/actions/workflows/security-tests.yml)

UniVault is a privacy-preserving digital identity wallet designed to enable secure, portable and selective sharing of verified digital credentials in Sri Lanka.

The system follows a Self-Sovereign Identity (SSI) approach, allowing individuals to securely store their digital credentials and share only the information required by a verifier. It aims to reduce unnecessary disclosure of personal information during identity verification processes.

## Project Overview

UniVault implements a digital identity ecosystem based on three main participants:

- **Issuer:** An organisation that verifies identity information and issues digitally signed credentials.
- **Holder:** An individual who receives and securely stores credentials in the UniVault mobile wallet.
- **Verifier:** An organisation that requests and verifies selected credential attributes.

The system focuses on two primary use cases:

1. Employee Identity Verification
2. Financial Institution Customer Due Diligence (KYC)

## Key Features

- Secure digital credential issuance.
- Self-sovereign identity wallet.
- SD-JWT-based selective disclosure.
- RS256 digital signatures.
- QR-based credential issuance and verification.
- Encrypted credential storage using AES-256.
- PIN and biometric authentication.
- Credential revocation and status checking.
- Verification history and audit events.
- AI-based anomaly detection for suspicious verification activities.
- English and Sinhala language support.

## Technology Stack

| Component                   | Technology                  |
| --------------------------- | --------------------------- |
| Mobile Wallet               | React Native (Expo)         |
| Issuer Portal               | React.js                    |
| Verifier Portal             | React.js                    |
| Backend API                 | Node.js, Express.js         |
| Cryptographic Core          | TypeScript / JavaScript     |
| AI Anomaly Detection        | Python, Flask, Scikit-learn |
| Machine Learning Algorithm  | Isolation Forest            |
| Credential Format           | SD-JWT                      |
| Digital Signature           | RS256                       |
| Local Credential Encryption | AES-256                     |

## System Architecture

UniVault follows an Issuer–Holder–Verifier architecture.

1. The issuer creates and digitally signs a credential.
2. The holder receives the credential through the mobile wallet using a QR-based issuance process.
3. The holder securely stores the credential on their device.
4. A verifier requests specific identity attributes.
5. The holder reviews the request, provides consent and shares selected attributes.
6. The verifier validates the credential, signature, disclosures and credential status.
7. Verification events are recorded and analysed by the AI anomaly detection service.

## Repository Structure

```text
UniVault/
│
├── crypto-core/       # Shared SD-JWT cryptographic library
│
├── claims-validation/ # Shared claim validation (backend + issuer portal, same schemas)
│
├── backend/           # Node.js / Express backend API
│
├── issuer-portal/     # React.js issuer application
│
├── portal-ui/         # Shared layout package for the two web portals
│
├── portal-core/       # Shared sign-in, session and API client of the two web portals
│
├── wallet/            # React Native mobile wallet (Expo SDK 58, Expo Router; see wallet/README.md)
│
├── verifier-portal/   # React.js verifier application (sign-in and frame; see verifier-portal/README.md)
│
├── ai-service/        # Python / Flask anomaly scoring service (stateless, 127.0.0.1:5001; see ai-service/README.md)
│
├── docs/              # Project documentation
│
├── README.md          # Project overview and documentation
│
└── .gitignore         # Files excluded from Git tracking
```

## Development Setup

See [docs/development-setup.md](docs/development-setup.md) for prerequisites, ports,
environment variables and the shared lint/format/secrets scripts. To run the mobile wallet on a
phone with Expo Go (LAN IP or tunnel, firewall ports 4000 and 8081), see
[wallet/README.md](wallet/README.md).

## Development Roadmap

The development follows an Agile methodology adapted for a solo developer, organised into five sprints.

| Sprint   | Focus                                             |
| -------- | ------------------------------------------------- |
| Sprint 1 | Foundations, cryptographic core and issuer portal |
| Sprint 2 | Mobile wallet and credential issuance             |
| Sprint 3 | Verifier portal and selective disclosure          |
| Sprint 4 | AI anomaly detection and additional features      |
| Sprint 5 | Testing, security hardening and release           |

Daily progress, sprint reviews and design decisions are recorded in the
[development log](docs/dev-log/README.md).

## Security and Privacy

UniVault is designed with privacy and security as core principles.

- Selective disclosure to minimise unnecessary information sharing.
- Cryptographic verification of issued credentials.
- Encrypted local credential storage.
- Secure private key handling.
- PIN and biometric authentication.
- Credential status and revocation checking.
- Data minimisation aligned with Sri Lanka's Personal Data Protection Act, No. 9 of 2022.

Presentation replay and tampering protection is tested as 19 named scenarios on three layers (crypto-core, the
backend engine, HTTP end to end): `npm run test:security` runs them and `npm run test:security-report` writes
[docs/testing/security-test-report.md](docs/testing/security-test-report.md) (plan:
[docs/testing/security-test-plan.md](docs/testing/security-test-plan.md)). CI runs them on every push and pull request.

The Employment credential's verification is tested end to end on a real phone with seven cases
([docs/testing/e2e/employment-e2e-test-plan.md](docs/testing/e2e/employment-e2e-test-plan.md)) and without a phone by
`cd verifier-portal && npm run test:e2e -- e2e/employment-verification.spec.ts` (the portal and a programmatic wallet).
`npm run evidence:session-summary -- <reference>` prints one verification session (names and codes only) for the test report.
KYC and age verification follow the same pattern ([docs/testing/e2e/kyc-age-e2e-test-plan.md](docs/testing/e2e/kyc-age-e2e-test-plan.md);
`cd verifier-portal && npm run test:e2e -- e2e/kyc-age-verification.spec.ts`), including a data minimisation proof: an age check receives `age_over_18` and nothing else.

## AI Anomaly Detection

`ai-service/` is a stateless Python (Flask + waitress) service that scores each verification event for anomalous behaviour
(FR-VER-04). The backend computes the features (codes, counts and times only, never personal data) and calls `POST /score`
with a shared service token on 127.0.0.1; the score is **advisory**: it never overrides a cryptographic result and the
verification completes without it if the service is unavailable. The REST contract (JSON Schemas, examples, versioning) is in
[docs/api/ai-service/README.md](docs/api/ai-service/README.md), the design in [docs/ai/ai-service-design.md](docs/ai/ai-service-design.md).
The current scorer, `baseline-0`, is a transparent rule placeholder until the Isolation Forest is trained. Checks from the root:
`npm run ai:test`, `npm run ai:lint`, `npm run ai:typecheck` (after the set-up in [ai-service/README.md](ai-service/README.md)).

## Project Status

**Development in progress.**

This repository is maintained as part of the COMP60011 Final Year Project.

## License

This project is currently developed for academic purposes. Licensing details will be added where applicable.
