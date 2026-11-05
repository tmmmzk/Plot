import { t } from "../i18n";
type JsonObject = Record<string, unknown>;

function decodeBase64Url(value: string): ArrayBuffer {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const binary = window.atob(value.replace(/-/g, "+").replace(/_/g, "/") + padding);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

function encodeBase64Url(value: ArrayBuffer): string {
  const bytes = new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return window.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function ensurePasskeySupport() {
  if (!window.PublicKeyCredential || !navigator.credentials) {
    throw new Error(t("common.passkeys.unsupported"));
  }
}

export async function createPasskey(options: JsonObject): Promise<JsonObject> {
  ensurePasskeySupport();
  const user = options.user as JsonObject;
  const excludeCredentials = (options.excludeCredentials as JsonObject[] | undefined) ?? [];
  const publicKey = {
    ...options,
    challenge: decodeBase64Url(String(options.challenge)),
    user: { ...user, id: decodeBase64Url(String(user.id)) },
    excludeCredentials: excludeCredentials.map((credential) => ({
      ...credential,
      id: decodeBase64Url(String(credential.id))
    }))
  } as PublicKeyCredentialCreationOptions;
  const credential = await navigator.credentials.create({ publicKey });
  if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAttestationResponse)) {
    throw new Error(t("common.passkeys.registrationFailed"));
  }
  return {
    id: credential.id,
    rawId: encodeBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      attestationObject: encodeBase64Url(credential.response.attestationObject),
      clientDataJSON: encodeBase64Url(credential.response.clientDataJSON),
      transports: credential.response.getTransports()
    }
  };
}

export async function authenticateWithPasskey(options: JsonObject, signal?: AbortSignal): Promise<JsonObject> {
  ensurePasskeySupport();
  const allowCredentials = (options.allowCredentials as JsonObject[] | undefined) ?? [];
  const publicKey = {
    ...options,
    challenge: decodeBase64Url(String(options.challenge)),
    allowCredentials: allowCredentials.map((credential) => ({
      ...credential,
      id: decodeBase64Url(String(credential.id))
    }))
  } as PublicKeyCredentialRequestOptions;
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({ publicKey, signal });
  } catch (error) {
    if (
      signal?.aborted
      || (error instanceof DOMException && ["AbortError", "NotAllowedError"].includes(error.name))
    ) {
      throw new Error(t("common.passkeys.loginTimedOut"));
    }
    throw error;
  }
  if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAssertionResponse)) {
    throw new Error(t("common.passkeys.loginFailed"));
  }
  return {
    id: credential.id,
    rawId: encodeBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      authenticatorData: encodeBase64Url(credential.response.authenticatorData),
      clientDataJSON: encodeBase64Url(credential.response.clientDataJSON),
      signature: encodeBase64Url(credential.response.signature),
      userHandle: credential.response.userHandle ? encodeBase64Url(credential.response.userHandle) : null
    }
  };
}

// The WebAuthn Signal API keeps a password manager's passkeys in step with the ones Plot accepts.
type PasskeySignals = {
  signalAllAcceptedCredentials?: (options: { rpId: string; userId: string; allAcceptedCredentialIds: string[] }) => Promise<void>;
  signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void>;
};

function passkeySignals() {
  return window.PublicKeyCredential as unknown as PasskeySignals | undefined;
}

/** Names every passkey of the signed-in user that Plot still accepts; the manager hides the others. */
export function signalAcceptedPasskeys(rpId: string, userId: string, credentialIds: string[]) {
  void passkeySignals()?.signalAllAcceptedCredentials?.({ rpId, userId, allAcceptedCredentialIds: credentialIds }).catch(() => {});
}

/** Names one passkey Plot has no record of, after a sign-in with it was refused. */
export function signalUnknownPasskey(rpId: string, credentialId: string) {
  void passkeySignals()?.signalUnknownCredential?.({ rpId, credentialId }).catch(() => {});
}
