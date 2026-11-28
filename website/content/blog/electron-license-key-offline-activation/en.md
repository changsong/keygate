## Designing the license key structure

A license key should not be an arbitrary string. Think of it as a self-contained credential. We recommend the format `base64url(payload) + '.' + base64url(signature)`, where `payload` is a JSON object containing fields such as `licenseId`, `product`, `issuedAt`, `expiresAt`, and `deviceHash` (optional, used for device binding). Signatures use Ed25519: the private key stays on the issuing server, and the client embeds the public key for verification.

Ed25519 is a better fit than RSA here because signatures are short (64 bytes), verification is fast, and Node.js supports it natively through the `crypto` module. At issuance time, the server signs a canonicalized JSON string of the `payload` (with keys sorted), so verification never fails because of field ordering differences.

```js
// Issuing side (Node.js)
const { sign, createPrivateKey } = require('crypto');
const privateKey = createPrivateKey(privatePem);
const payload = { licenseId, product, issuedAt, expiresAt, deviceHash };
const data = Buffer.from(JSON.stringify(payload));
const signature = sign(null, data, privateKey);
const licenseKey = `${data.toString('base64url')}.${signature.toString('base64url')}`;
```

On the client, a single call to `verify(null, data, publicKey, signature)` confirms integrity. Note that `data` must match the issued bytes exactly. Include a `version` field in the payload to leave room for future changes.

## Device binding and the offline activation flow

Device binding is what stops a license key from being copied to other machines. In Electron, you can build a fingerprint from a combination of `os.hostname()`, network interface MAC addresses, CPU model, and disk serial number, then hash it with SHA-256 to produce `deviceHash`. On first activation, the client compares this hash against the `deviceHash` in the license key (if present). If the key is not yet bound, the client writes the hash into a local token file.

The typical offline activation flow looks like this: the user enters a license key → the client verifies the signature → it checks `expiresAt` and `deviceHash` → it writes a local token file that includes `activatedAt` (also signed with Ed25519) → on each start, the app reads the token and verifies it. Store the token under `app.getPath('userData')` and use a file lock to prevent concurrent writes from multiple instances.

Watch the edge cases. Hardware fingerprints can shift after driver updates or peripheral changes, so allow some tolerance, for example by intersecting MAC address lists. If the token file is deleted, the user must reactivate. If it is tampered with, signature verification fails and you should route the user back to activation. For products that require periodic online checks, embed a `lastCheck` timestamp in the token and require a network check once a grace period has elapsed.

## Startup verification and tamper resistance

The main process should complete license verification before `app.whenReady()`. Wrap the logic in a standalone module that returns `{ valid: boolean, reason: string }`, so the UI can show a specific message such as "license expired" or "device mismatch." The verification order is: read the token file → parse and verify the signature → check `expiresAt` and `deviceHash` → detect clock rollback by comparing the system time against `lastCheck` in the token.

Tamper resistance works at two levels. First, protect the public key from replacement: hardcode it in source and add code obfuscation at build time to raise the cost of reverse engineering. Second, protect the token file: beyond the signature, you can add a file integrity check such as an HMAC. Electron's `asar` packaging also blocks casual unpacking and modification, but treat it as a speed bump rather than a security boundary. Keep critical logic in the main process and never expose it to the renderer.

One common trade-off is whether to verify in the renderer as well. The answer is no. The renderer is easy to inspect with DevTools, so every security decision belongs in the main process, with results passed over IPC. If verification fails, show an activation window and block the main window from loading.

| Check | Failure handling | Notes |
|-------|------------------|-------|
| Signature verification | Refuse to start, prompt reactivation | Public key embedded |
| Expiry | Prompt renewal or enter read-only mode | Grace period optional |
| Device hash | Report device mismatch, require unbinding | Allow tolerance |
| Clock rollback | Log the anomaly, require online check | Prevents expiry bypass |

## Key management and release process

Protecting the issuing private key is the foundation of the whole system. Store it in a hardware security module (HSM), or at minimum in an encrypted server environment. Never hardcode it in the client. The issuing service should expose an API that accepts order information and returns a license key, and it should log every issuance for auditing. For independent developers, a cloud key management service (KMS) keeps operational overhead low.

During release, make sure the public key embedded in the client matches the private key used by the issuing service. Manage the public key through an environment variable or config file injected at build time so no one has to swap it by hand. If you need key rotation, support multiple public keys on the client (a key list) and allow a transition window.

For a comparison of licensing approaches, see [desktop app licensing](/en/use-cases/desktop-app-licensing/). The [quickstart](/en/docs/quickstart/) has a minimal example if you want to integrate quickly, and JavaScript developers can read the [JavaScript integration guide](/en/docs/guides/javascript/) to learn the SDK. Token storage and expiry limits vary by plan; check [pricing](/en/pricing/) before you design around long-lived tokens.

## Error handling and user communication

Offline activation failures must be explained clearly, or support costs will climb. Map error codes to friendly messages. For example, `LICENSE_EXPIRED` should read "Your license has expired. Please renew and reactivate," and `DEVICE_MISMATCH` should read "This license is bound to another device. Contact support to unbind it." Add a "Copy diagnostic info" button to the activation window so users can send you logs.

For network errors, distinguish between "can continue offline" and "must go online." First activation requires a network connection (or an offline request file), while routine startup can be fully offline as long as the token is valid. If the token is close to expiry, say within seven days, quietly attempt a renewal on startup and prompt the user only if that attempt fails.
